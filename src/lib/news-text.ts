/**
 * 뉴스 요약·브리핑용 뉴스 선택 (DB·공급자 의존 없음).
 *
 * 공급자가 주는 기사 요약(Finnhub `summary`, 네이버 `description`)을 정리해 저장하고,
 * 브리핑에는 제목만이 아니라 요약과 사전 AI 평가를 함께 넘긴다.
 */

export const NEWS_SUMMARY_MAX = 500;

const ENTITIES: Record<string, string> = { quot: '"', amp: "&", lt: "<", gt: ">", apos: "'", nbsp: " ", middot: "·", hellip: "…" };

/** HTML 태그·엔티티를 걷어내고 공백을 정리한다. 비었으면 null. */
export function cleanNewsText(raw: string | null | undefined, max = NEWS_SUMMARY_MAX): string | null {
  if (!raw) return null;
  const text = raw
    .replace(/<[^>]*>/g, "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m)
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** 요약이 제목과 같거나 제목에 포함되면 새 정보가 없으므로 저장하지 않는다. */
export function newsSummary(headline: string, rawSummary: string | null | undefined): string | null {
  const summary = cleanNewsText(rawSummary);
  if (!summary) return null;
  const h = headline.replace(/\s+/g, " ").trim();
  return summary === h || h.includes(summary) ? null : summary;
}

export interface BriefingNewsSource {
  id: number;
  headline: string;
  summary: string | null;
  source: string | null;
  url: string;
  publishedAt: Date | null;
  sentiment: string | null;
  importance: number | null;
  aiNote: string | null;
}

export interface BriefingNewsItem {
  id: string;
  headline: string;
  summary: string | null;
  source: string | null;
  url: string;
  publishedAt: Date | null;
  isNew: boolean;
  /** 수집 시 경량 모델이 제목·요약으로 매긴 사전 평가. 사실이 아니라 참고값 */
  preEval: { sentiment: string; importance: number; principleLink: string | null } | null;
}

/**
 * 브리핑에 넣을 뉴스: 직전 브리핑 이후 뉴스 → 사전 평가 중요도 → 최신 순으로 고른다.
 * 요약은 브리핑 입력 분량을 위해 다시 줄인다.
 */
export function selectBriefingNews(
  rows: BriefingNewsSource[],
  prevBriefingAt: Date | null,
  { limit = 8, summaryChars = 300 }: { limit?: number; summaryChars?: number } = {},
): BriefingNewsItem[] {
  const items = rows.map((n) => ({
    id: `news-${n.id}`,
    headline: n.headline,
    summary: n.summary ? cleanNewsText(n.summary, summaryChars) : null,
    source: n.source,
    url: n.url,
    publishedAt: n.publishedAt,
    isNew: n.publishedAt != null && (!prevBriefingAt || n.publishedAt > prevBriefingAt),
    preEval:
      n.sentiment && n.importance != null
        ? { sentiment: n.sentiment, importance: n.importance, principleLink: n.aiNote || null }
        : null,
  }));
  const time = (d: Date | null) => d?.getTime() ?? 0;
  return items
    .sort(
      (a, b) =>
        Number(b.isNew) - Number(a.isNew) ||
        (b.preEval?.importance ?? 0) - (a.preEval?.importance ?? 0) ||
        time(b.publishedAt) - time(a.publishedAt),
    )
    .slice(0, limit);
}
