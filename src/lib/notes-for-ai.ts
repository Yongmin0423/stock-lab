/**
 * AI에 넘길 투자 노트 선택과 인용 검증.
 *
 * 모든 AI 기능(분석·브리핑·발굴·질문·뉴스 평가)이 같은 기준으로 노트를 고른다.
 * 1) `원칙` 태그 노트 → 2) 관련 종목 노트 → 3) 나머지 최근 노트 순으로,
 * 개수가 아니라 분량 예산 안에서 고른다. 예산 때문에 빠진 노트 수는 함께 돌려준다.
 */

export const PRINCIPLE_TAG = "원칙";

export const UNVERIFIED_CITATION = "[확인되지 않은 인용]";

export interface NoteSource {
  id: number;
  title: string;
  content: string;
  tags: string[];
  relatedSymbols: string[];
  updatedAt: Date;
}

export interface NoteForAI {
  id: number;
  title: string;
  content: string;
  tags: string[];
  relatedSymbols: string[];
  truncated: boolean;
}

export interface NoteSelection {
  notes: NoteForAI[];
  omittedCount: number;
  totalCount: number;
}

export interface NoteSelectionOptions {
  /** 관련 종목으로 우선할 심볼 (예: ["US:AAPL"]) */
  symbols?: string[];
  /** 제목+본문 글자 수 합계 상한 */
  charBudget: number;
  /** 노트 하나의 본문 최대 글자 수. 0이면 제목만 넘긴다 */
  perNoteChars: number;
}

function priority(note: NoteSource, symbols: Set<string>): number {
  if (note.tags.includes(PRINCIPLE_TAG)) return 0;
  if (note.relatedSymbols.some((symbol) => symbols.has(symbol))) return 1;
  return 2;
}

export function selectNotesForAI(all: NoteSource[], opts: NoteSelectionOptions): NoteSelection {
  const symbols = new Set(opts.symbols ?? []);
  const ordered = all.toSorted(
    (a, b) => priority(a, symbols) - priority(b, symbols) || b.updatedAt.getTime() - a.updatedAt.getTime(),
  );

  let remaining = opts.charBudget;
  const notes: NoteForAI[] = [];
  for (const note of ordered) {
    const content = note.content.slice(0, opts.perNoteChars);
    const cost = note.title.length + content.length;
    if (cost > remaining) continue;
    remaining -= cost;
    notes.push({
      id: note.id,
      title: note.title,
      content,
      tags: note.tags,
      relatedSymbols: note.relatedSymbols,
      truncated: content.length < note.content.length,
    });
  }

  return { notes, omittedCount: all.length - notes.length, totalCount: all.length };
}

/**
 * 브리핑 종목별 관련 노트: 이 종목에 연결된 노트만, 원칙 노트 → 최근 노트 순으로 분량 예산 안에서 고른다.
 * (이전: 연결된 노트 중 최근 3개를 250자씩 — 원칙 노트가 최근 노트에 밀려 빠질 수 있었다)
 */
export function selectStockNotes(
  all: NoteSource[],
  symbol: string,
  { charBudget = 1_200, perNoteChars = 300 } = {},
): Array<{ id: number; title: string; tags: string[]; content: string }> {
  return selectNotesForAI(all.filter((n) => n.relatedSymbols.includes(symbol)), { symbols: [symbol], charBudget, perNoteChars })
    .notes.map((n) => ({ id: n.id, title: n.title, tags: n.tags, content: `${n.content}${n.truncated ? " …" : ""}` }));
}

/** `[note-ID] 제목\n본문` 형식의 프롬프트 블록 */
export function formatNotesForPrompt(notes: NoteForAI[]): string {
  return notes
    .map((n) => {
      const tags = n.tags.length ? ` (${n.tags.join(", ")})` : "";
      return `[note-${n.id}] ${n.title}${tags}\n${n.content}${n.truncated ? " …(이하 생략)" : ""}`;
    })
    .join("\n\n");
}

function noteId(value: string): number | null {
  const match = value.trim().match(/^\[?note-(\d+)\]?$/);
  return match ? Number(match[1]) : null;
}

/**
 * AI 응답의 노트 인용을 실제로 넘긴 노트와 대조한다.
 * 목록 밖 ID는 cited_notes에서 빼고, 본문 속 `[note-N]`은 확인되지 않은 인용 표시로 바꾼다.
 */
export function verifyNoteCitations<T extends { cited_notes: string[]; reasons: string[]; risks: string[]; challenges: string[] }>(
  result: T,
  allowedIds: Iterable<number>,
): { result: T; unverifiedCount: number } {
  const allowed = new Set(allowedIds);
  let unverifiedCount = 0;

  const cited: string[] = [];
  for (const value of result.cited_notes) {
    const id = noteId(value);
    if (id !== null && allowed.has(id)) {
      if (!cited.includes(`note-${id}`)) cited.push(`note-${id}`);
    } else {
      unverifiedCount += 1;
    }
  }

  const clean = (text: string) =>
    text.replace(/\[note-(\d+)\]/g, (match, id: string) => {
      if (allowed.has(Number(id))) return match;
      unverifiedCount += 1;
      return UNVERIFIED_CITATION;
    });

  return {
    result: {
      ...result,
      cited_notes: cited,
      reasons: result.reasons.map(clean),
      risks: result.risks.map(clean),
      challenges: result.challenges.map(clean),
    },
    unverifiedCount,
  };
}
