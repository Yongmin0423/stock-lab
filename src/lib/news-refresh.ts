/**
 * 브리핑 전 관심 종목 뉴스 수집·사전 평가 (DB·공급자 의존 없음, 호출부가 주입).
 *
 * 사전 평가는 운영자의 "뉴스 갱신" 버튼에서만 돌아서 cron 브리핑은 평가 없는 뉴스를 받아 왔다
 * (2026-12-07 실측: 2026-10-23 이후 평가 0건). 브리핑 cron보다 먼저 이 작업을 돌린다.
 */

export interface NewsRefreshDeps {
  list(): Promise<Array<{ symbol: string; name: string }>>;
  /** 공급자에서 새 뉴스를 받아 저장한다 (TTL 안이면 생략) */
  fetch(symbol: string, name: string): Promise<unknown>;
  /** 평가 없는 뉴스를 평가해 저장하고 저장 건수를 돌려준다 */
  evaluate(symbol: string, name: string): Promise<number>;
  now(): number;
}

export interface NewsRefreshResult {
  stocks: number;
  done: number;
  evaluated: number;
  failed: Array<{ symbol: string; step: "fetch" | "evaluate"; error: string }>;
  /** 시간 예산을 넘겨 처리하지 못한 종목 */
  skipped: string[];
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200);

/** 종목 순서대로 하나씩 처리한다 (KIS·DB 동시 호출 회피). 한 종목의 실패는 다음 종목을 막지 않는다. */
export async function refreshWatchlistNews(deps: NewsRefreshDeps, { budgetMs = 240_000 } = {}): Promise<NewsRefreshResult> {
  const start = deps.now();
  const stocks = await deps.list();
  const result: NewsRefreshResult = { stocks: stocks.length, done: 0, evaluated: 0, failed: [], skipped: [] };

  for (const s of stocks) {
    if (deps.now() - start > budgetMs) {
      result.skipped.push(s.symbol);
      continue;
    }
    try {
      await deps.fetch(s.symbol, s.name);
    } catch (e) {
      result.failed.push({ symbol: s.symbol, step: "fetch", error: message(e) });
      continue;
    }
    try {
      result.evaluated += await deps.evaluate(s.symbol, s.name);
      result.done += 1;
    } catch (e) {
      result.failed.push({ symbol: s.symbol, step: "evaluate", error: message(e) });
    }
  }
  return result;
}

/** 모델이 돌려준 평가 중 이번에 넘긴 뉴스 id만, 처음 나온 것 하나씩 남긴다. */
export function acceptedNewsEvaluations<T extends { id: number }>(evals: T[], requestedIds: number[]): T[] {
  const allowed = new Set(requestedIds);
  const seen = new Set<number>();
  return evals.filter((ev) => {
    if (!allowed.has(ev.id) || seen.has(ev.id)) return false;
    seen.add(ev.id);
    return true;
  });
}
