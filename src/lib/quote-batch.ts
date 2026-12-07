/**
 * 여러 종목 시세를 한 번에 해석한다 (홈 관심 종목용).
 * - 저장된 시세는 한 번의 조회로 모두 읽는다 (종목마다 DB 왕복하던 N+1 제거).
 * - 외부 호출과 저장은 종목 순서대로 하나씩 한다 (KIS 초당 제한, DB 동시 쿼리 회피).
 * - `deferStale`를 주면 만료된 저장 시세는 그대로 먼저 돌려주고, 갱신은 호출자에게 넘긴다(응답 뒤 처리용).
 *   저장값이 아예 없는 종목은 보여 줄 것이 없으므로 지금 바로 조회한다.
 * DB·공급자 의존성은 주입받아 단위 테스트에서 바꿔 끼울 수 있게 한다.
 */
/** cache: 신선한 저장값 / deferred: 만료된 저장값을 먼저 표시하고 갱신 예약 / provider: 외부 조회 / stale-cache: 조회 실패로 저장값 / none: 없음 */
export type QuoteSource = "cache" | "deferred" | "provider" | "stale-cache" | "none";

export interface StoredQuote {
  price: number;
  changePct: number;
  fetchedAt: Date;
}

export interface FreshQuote {
  price: number;
  changePct: number;
  isMock: boolean;
}

export interface QuoteBatchDeps<Q> {
  loadStored(symbols: string[]): Promise<Map<string, StoredQuote>>;
  fetchFresh(symbol: string): Promise<FreshQuote & Record<string, unknown>>;
  save(symbol: string, fresh: FreshQuote): Promise<void>;
  fromStored(symbol: string, name: string, stored: StoredQuote): Q;
  fromFresh(symbol: string, name: string, fresh: FreshQuote & Record<string, unknown>): Q;
  ttlMs: number;
  now?: () => number;
}

export interface QuoteBatchCallbacks {
  onFailure?: (failure: { symbol: string; name: string; message: string; usingCache: boolean }) => void;
  onSource?: (source: QuoteSource) => void;
  /** 주면: 만료된 저장 시세를 먼저 돌려주고, 갱신할 종목 목록을 마지막에 한 번 넘긴다 */
  deferStale?: (items: Array<{ symbol: string; name: string }>) => void;
}

export async function resolveQuotes<Q>(
  items: Array<{ symbol: string; name: string }>,
  deps: QuoteBatchDeps<Q>,
  { onFailure, onSource, deferStale }: QuoteBatchCallbacks = {},
): Promise<Q[]> {
  if (items.length === 0) return [];
  const now = deps.now ?? Date.now;
  const stored = await deps.loadStored([...new Set(items.map((i) => i.symbol))]);
  const out: Q[] = [];
  const deferred: Array<{ symbol: string; name: string }> = [];

  for (const { symbol, name } of items) {
    const cached = stored.get(symbol);
    if (cached && now() - cached.fetchedAt.getTime() < deps.ttlMs) {
      onSource?.("cache");
      out.push(deps.fromStored(symbol, name, cached));
      continue;
    }
    if (cached && deferStale) {
      onSource?.("deferred");
      out.push(deps.fromStored(symbol, name, cached));
      deferred.push({ symbol, name });
      continue;
    }
    try {
      const fresh = await deps.fetchFresh(symbol);
      if (!fresh.isMock) await deps.save(symbol, fresh);
      onSource?.("provider");
      out.push(deps.fromFresh(symbol, name, fresh));
    } catch (e) {
      onFailure?.({ symbol, name, message: e instanceof Error ? e.message : "시세 조회 실패", usingCache: Boolean(cached) });
      onSource?.(cached ? "stale-cache" : "none");
      if (cached) out.push(deps.fromStored(symbol, name, cached)); // 한 종목 실패가 전체를 막지 않도록
    }
  }
  if (deferred.length > 0) deferStale?.(deferred);
  return out;
}
