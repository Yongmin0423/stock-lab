import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { acceptedNewsEvaluations, refreshWatchlistNews } from "../src/lib/news-refresh.ts";
import { briefingNewsCoverage, formatNewsCoverage, selectBriefingNews } from "../src/lib/news-text.ts";
import { selectStockNotes } from "../src/lib/notes-for-ai.ts";

// ── 1. 브리핑 전 뉴스 수집·평가 ──
{
  const calls = [];
  let clock = 0;
  const deps = {
    list: async () => [{ symbol: "US:A", name: "A" }, { symbol: "US:B", name: "B" }, { symbol: "US:C", name: "C" }],
    fetch: async (symbol) => { calls.push(`fetch ${symbol}`); clock += 10; if (symbol === "US:B") throw new Error("공급자 오류"); },
    evaluate: async (symbol) => { calls.push(`eval ${symbol}`); clock += 10; return 5; },
    now: () => clock,
  };
  const r = await refreshWatchlistNews(deps);
  // 종목 순서대로 하나씩, 수집 실패 종목은 평가하지 않고 다음 종목으로 넘어간다
  assert.deepEqual(calls, ["fetch US:A", "eval US:A", "fetch US:B", "fetch US:C", "eval US:C"]);
  assert.equal(r.done, 2);
  assert.equal(r.evaluated, 10);
  assert.deepEqual(r.failed, [{ symbol: "US:B", step: "fetch", error: "공급자 오류" }]);
  assert.deepEqual(r.skipped, []);
}
{
  // 평가 실패도 기록하고 계속한다
  const r = await refreshWatchlistNews({
    list: async () => [{ symbol: "US:A", name: "A" }, { symbol: "US:B", name: "B" }],
    fetch: async () => {},
    evaluate: async (s) => { if (s === "US:A") throw new Error("x".repeat(500)); return 1; },
    now: () => 0,
  });
  assert.equal(r.failed[0].step, "evaluate");
  assert.equal(r.failed[0].error.length, 200, "오류 메시지는 잘라서 남긴다");
  assert.equal(r.done, 1);
}
{
  // 시간 예산을 넘기면 남은 종목은 건너뛰고 목록으로 돌려준다 (300초 함수 제한 전에 응답)
  let clock = 0;
  const r = await refreshWatchlistNews({
    list: async () => ["A", "B", "C"].map((c) => ({ symbol: `US:${c}`, name: c })),
    fetch: async () => { clock += 100; },
    evaluate: async () => { clock += 100; return 0; },
    now: () => clock,
  }, { budgetMs: 250 });
  assert.equal(r.done, 2);
  assert.deepEqual(r.skipped, ["US:C"]);
}

// 모델이 돌려준 평가는 이번에 넘긴 id만, 중복 없이 저장한다 (다른 종목 뉴스 id 덮어쓰기 방지)
assert.deepEqual(
  acceptedNewsEvaluations([{ id: 1, v: "a" }, { id: 99, v: "x" }, { id: 1, v: "dup" }, { id: 2, v: "b" }], [1, 2, 3]),
  [{ id: 1, v: "a" }, { id: 2, v: "b" }],
);

// ── 2. 종목별 노트: 원칙 노트 우선, 연결 안 된 노트 제외 ──
{
  const note = (id, { tags = [], relatedSymbols = ["US:A"], content = "본문", daysAgo = 0 } = {}) => ({
    id, title: `노트${id}`, content, tags, relatedSymbols, updatedAt: new Date(Date.UTC(2026, 11, 7) - daysAgo * 86_400_000),
  });
  const notes = [
    note(1, { daysAgo: 0 }),
    note(2, { daysAgo: 1 }),
    note(3, { daysAgo: 2 }),
    note(4, { tags: ["원칙"], daysAgo: 300 }), // 오래된 원칙 노트
    note(5, { relatedSymbols: ["US:B"] }),     // 다른 종목
    note(6, { content: "가".repeat(1000), daysAgo: 3 }),
  ];
  const picked = selectStockNotes(notes, "US:A");
  // 이전 방식(최근 3개)이면 4번 원칙 노트가 빠졌다
  assert.equal(picked[0].id, 4);
  assert.ok(!picked.some((n) => n.id === 5));
  // 긴 노트는 300자로 자르고 표시한다
  const long = picked.find((n) => n.id === 6);
  assert.ok(long && long.content.endsWith(" …") && long.content.length === 302);
  // 분량 예산(제목+본문 1,200자) 안
  assert.ok(picked.reduce((a, n) => a + n.title.length + n.content.replace(/ …$/, "").length, 0) <= 1_200);
  assert.deepEqual(selectStockNotes(notes, "US:Z"), []);
}

// ── 3. 뉴스 전달 범위 ──
{
  const prev = new Date("2026-12-04T14:46:00Z");
  const row = (id, at, extra = {}) => ({
    id, headline: `h${id}`, summary: null, source: "s", url: `u${id}`, publishedAt: new Date(at),
    sentiment: null, importance: null, aiNote: null, ...extra,
  });
  // 주말이 끼어 후보 20건이 모두 새 뉴스 (실측: 2026-12-07 저녁 브리핑 구간 AAPL 37건)
  const allNew = Array.from({ length: 20 }, (_, i) => row(i + 1, `2026-12-06T${String(i).padStart(2, "0")}:00:00Z`,
    i < 5 ? { sentiment: "중립", importance: i < 2 ? 3 : 1 } : {}));
  const picked = selectBriefingNews(allNew, prev);
  const c = briefingNewsCoverage(allNew, prev, picked, 20);
  assert.deepEqual(c, { newCount: 20, moreNewMayExist: true, newEvaluated: 5, newIncluded: 8 });
  assert.match(formatNewsCoverage(c), /새 뉴스 20건 이상 중 8건 전달\(사전 평가 5건\)\. 나머지 새 뉴스는 전달하지 않았으므로/);
  // 중요도 3 뉴스가 최신 뉴스보다 먼저 들어간다
  assert.deepEqual(picked.slice(0, 2).map((n) => n.id), ["news-2", "news-1"]);

  // 새 뉴스가 적으면 모두 전달됐다고만 적는다
  const few = [row(1, "2026-12-05T00:00:00Z", { sentiment: "호재", importance: 2 }), row(2, "2026-12-01T00:00:00Z")];
  const c2 = briefingNewsCoverage(few, prev, selectBriefingNews(few, prev), 20);
  assert.deepEqual(c2, { newCount: 1, moreNewMayExist: false, newEvaluated: 1, newIncluded: 1 });
  assert.equal(formatNewsCoverage(c2), "직전 브리핑 이후 새 뉴스 1건 중 1건 전달(사전 평가 1건).");

  // 평가가 하나도 없으면 최신 순으로 골랐다고 밝힌다
  const unevaluated = [row(1, "2026-12-05T00:00:00Z")];
  assert.match(formatNewsCoverage(briefingNewsCoverage(unevaluated, prev, selectBriefingNews(unevaluated, prev), 20)), /사전 평가가 없어 최신 순으로 골랐다/);
}

// ── 연결 확인 ──
const read = (p) => readFile(new URL(`../${p}`, import.meta.url), "utf8");
const vercel = JSON.parse(await read("vercel.json")).crons;
const at = (path) => vercel.find((c) => c.path === path).schedule;
// 뉴스 갱신은 같은 슬롯 브리핑보다 20분 먼저 (UTC 분·시, 같은 요일)
assert.equal(at("/api/cron/refresh-news?slot=morning"), "40 22 * * 1-5");
assert.equal(at("/api/cron/briefing?slot=morning"), "0 23 * * 1-5");
assert.equal(at("/api/cron/refresh-news?slot=evening"), "20 7 * * 1-5");
assert.equal(at("/api/cron/briefing?slot=evening"), "40 7 * * 1-5");
const route = await read("src/app/api/cron/refresh-news/route.ts");
assert.match(route, /verifyCronAuthorization/);
assert.match(route, /evaluatePendingNews/);
assert.match(route, /export const maxDuration = 300/);
// AI 키가 없으면 평가 0건을 성공처럼 돌려주지 않고 사유를 남긴다 (2026-12-07 로컬 실행에서 evaluated=0으로 조용히 끝남)
assert.match(route, /hasAiKey\(\) \? undefined : "AI 키 미설정/);
const cache = await read("src/lib/cache.ts");
assert.match(cache, /acceptedNewsEvaluations\(await evaluateNewsBatch/);
const run = await read("src/lib/briefing-run.ts");
assert.match(run, /relatedNotes: selectStockNotes\(notes, s\.symbol\)/);
assert.match(run, /newsCoverage: briefingNewsCoverage\(newsRows/);
assert.match(await read("src/lib/ai/briefing.ts"), /뉴스 범위: \$\{formatNewsCoverage/);

console.log("briefing-stage1 ok");
