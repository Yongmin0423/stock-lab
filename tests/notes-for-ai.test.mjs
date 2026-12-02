import assert from "node:assert/strict";
import {
  formatNotesForPrompt,
  selectNotesForAI,
  UNVERIFIED_CITATION,
  verifyNoteCitations,
} from "../src/lib/notes-for-ai.ts";

const note = (id, { tags = [], relatedSymbols = [], content = "본문", title = `노트${id}`, daysAgo = 0 } = {}) => ({
  id, title, content, tags, relatedSymbols,
  updatedAt: new Date(Date.UTC(2026, 10, 29) - daysAgo * 86_400_000),
});

// 1. 오래된 원칙 노트가 최근 노트보다 먼저 들어간다
{
  const all = [
    note(1, { daysAgo: 0 }), note(2, { daysAgo: 1 }), note(3, { daysAgo: 2 }),
    note(4, { daysAgo: 3 }), note(5, { daysAgo: 4 }), note(6, { daysAgo: 5 }),
    note(7, { tags: ["원칙"], daysAgo: 300 }),
  ];
  const { notes, omittedCount, totalCount } = selectNotesForAI(all, { charBudget: 30, perNoteChars: 100 });
  assert.equal(notes[0].id, 7, "원칙 노트가 가장 먼저 온다");
  assert.equal(totalCount, 7);
  assert.equal(notes.length + omittedCount, 7);
  assert.ok(omittedCount > 0, "예산을 넘으면 제외 수를 센다");
}

// 2. 우선순위: 원칙 → 관련 종목 → 최근
{
  const all = [
    note(1, { daysAgo: 0 }),
    note(2, { relatedSymbols: ["US:AAPL"], daysAgo: 10 }),
    note(3, { tags: ["원칙"], daysAgo: 20 }),
    note(4, { relatedSymbols: ["KR:005930"], daysAgo: 1 }),
  ];
  const { notes } = selectNotesForAI(all, { symbols: ["US:AAPL"], charBudget: 10_000, perNoteChars: 100 });
  assert.deepEqual(notes.map((n) => n.id), [3, 2, 1, 4]);
}

// 3. 노트 하나의 본문은 perNoteChars로 자르고 표시한다
{
  const { notes } = selectNotesForAI([note(1, { content: "가".repeat(50) })], { charBudget: 10_000, perNoteChars: 10 });
  assert.equal(notes[0].content.length, 10);
  assert.equal(notes[0].truncated, true);
  assert.match(formatNotesForPrompt(notes), /^\[note-1\] 노트1\n가{10} …\(이하 생략\)$/);
}

// 4. perNoteChars 0이면 제목만 넘긴다
{
  const { notes } = selectNotesForAI([note(1, { content: "긴 본문" })], { charBudget: 100, perNoteChars: 0 });
  assert.equal(notes[0].content, "");
}

// 5. 노트가 없으면 빈 선택
{
  assert.deepEqual(selectNotesForAI([], { charBudget: 100, perNoteChars: 10 }), { notes: [], omittedCount: 0, totalCount: 0 });
}

// 6. 넘기지 않은 노트 인용을 걸러낸다
{
  const { result, unverifiedCount } = verifyNoteCitations(
    {
      verdict: "관망",
      cited_notes: ["note-12", "note-99", "[note-15]", "note-12", "잘못된값"],
      reasons: ["[note-12]에 따르면 PER이 높다", "[note-99] 원칙상 회피"],
      risks: ["[note-15] 부채 증가"],
      challenges: ["[note-77]은 과잉일반화"],
    },
    [12, 15],
  );
  assert.deepEqual(result.cited_notes, ["note-12", "note-15"], "넘긴 노트만 남기고 중복 제거");
  assert.equal(result.reasons[0], "[note-12]에 따르면 PER이 높다", "넘긴 노트 인용은 유지");
  assert.equal(result.reasons[1], `${UNVERIFIED_CITATION} 원칙상 회피`);
  assert.equal(result.risks[0], "[note-15] 부채 증가");
  assert.equal(result.challenges[0], `${UNVERIFIED_CITATION}은 과잉일반화`);
  assert.equal(result.verdict, "관망", "다른 필드는 그대로");
  // cited_notes의 note-99·잘못된값 2개 + 본문 note-99·note-77 2개
  assert.equal(unverifiedCount, 4);
}

// 7. 확인되지 않은 인용 표시는 화면의 노트 링크 패턴과 겹치지 않는다
assert.equal(/\[note-\d+\]/.test(UNVERIFIED_CITATION), false);

console.log("notes-for-ai tests passed");
