import { and, asc, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { getDb } from "./db";
import { candles, financials, news, quotes } from "./db/schema";
import { providerFor } from "./providers/factory";
import { parseSymbol, type Quote } from "./providers/types";
import { after } from "next/server";
import { resolveQuotes, type QuoteBatchCallbacks, type QuoteBatchDeps, type QuoteSource } from "./quote-batch";
import { acceptedNewsEvaluations } from "./news-refresh";
import { NEWS_POOL_LIMIT } from "./news-pool";

const QUOTE_TTL_MS = 2 * 60 * 1000;

/** 시세를 어디서 가져왔는지 (성능 측정용): 신선한 캐시 / 외부 API / 실패 후 낡은 캐시 / 없음 */
export type { QuoteSource };

function cachedQuote(
  symbol: string,
  name: string,
  cached: { price: number; changePct: number; fetchedAt: Date },
): Quote {
  const { market } = parseSymbol(symbol);
  return {
    symbol,
    name,
    market,
    price: cached.price,
    changePct: cached.changePct,
    currency: market === "KR" ? "KRW" : "USD",
    asOf: cached.fetchedAt,
    isMock: false,
  };
}

/**
 * 시세 조회의 유일한 관문 (TTL 캐시).
 * - 캐시가 신선하면 DB 값 반환 (API 호출 0회)
 * - 오래됐으면 Provider 호출 → upsert → 반환
 * - API 실패 시 낡은 캐시라도 반환 (장애 격리)
 * - 모의 데이터는 DB에 저장하지 않음 (키 설정 후 바로 실데이터로 전환되도록)
 */
export async function getQuoteCached(
  symbol: string,
  name: string,
  force = false,
  onFailure?: (message: string, usingCache: boolean) => void,
  onSource?: (source: QuoteSource) => void,
): Promise<Quote | null> {
  const db = getDb();
  const { code } = parseSymbol(symbol);

  const cached = await db.query.quotes.findFirst({
    where: eq(quotes.stockSymbol, symbol),
  });

  if (!force && cached && Date.now() - cached.fetchedAt.getTime() < QUOTE_TTL_MS) {
    onSource?.("cache");
    return cachedQuote(symbol, name, cached);
  }

  try {
    const fresh = await providerFor(symbol).getQuote(code);
    if (!fresh.isMock) {
      await db
        .insert(quotes)
        .values({ stockSymbol: symbol, price: fresh.price, changePct: fresh.changePct, fetchedAt: new Date() })
        .onConflictDoUpdate({
          target: quotes.stockSymbol,
          set: { price: fresh.price, changePct: fresh.changePct, fetchedAt: new Date() },
        });
    }
    onSource?.("provider");
    return { ...fresh, symbol, name };
  } catch (e) {
    onFailure?.(e instanceof Error ? e.message : "시세 조회 실패", Boolean(cached));
    onSource?.(cached ? "stale-cache" : "none");
    if (cached) return cachedQuote(symbol, name, cached);
    return null; // 한 종목 실패가 전체를 막지 않도록
  }
}

/** 이 함수 인스턴스에서 응답 뒤 갱신 중인 종목 (같은 종목을 동시에 두 번 갱신하지 않도록) */
const refreshingQuotes = new Set<string>();

/**
 * 여러 종목 시세 (홈 관심 종목용). 규칙은 getQuoteCached와 같고,
 * 저장된 시세를 한 번에 읽어 종목마다 하던 DB 조회를 없앤다. 외부 호출·저장은 순차.
 *
 * `deferStaleRefresh`: 만료된 저장 시세를 기준 시각과 함께 먼저 보여 주고, 외부 갱신은 응답을 보낸 뒤
 * (`after`) 순차로 한다. 2026-12-07 로컬 측정에서 홈 10.7초 중 8.4초가 만료 시세 13종목의 외부 조회 대기였다.
 * 저장값이 없는 종목은 지금 바로 조회한다.
 */
export async function getQuotesCached(
  items: Array<{ symbol: string; name: string }>,
  callbacks: QuoteBatchCallbacks = {},
  { deferStaleRefresh = false }: { deferStaleRefresh?: boolean } = {},
): Promise<Quote[]> {
  const deferStale = deferStaleRefresh
    ? (stale: Array<{ symbol: string; name: string }>) => {
        const targets = stale.filter((s) => !refreshingQuotes.has(s.symbol));
        if (targets.length === 0) return;
        for (const t of targets) refreshingQuotes.add(t.symbol);
        after(async () => {
          try {
            await resolveQuotes<Quote>(targets, quoteDeps(0), {
              onFailure: ({ symbol, message }) => console.error(`[quotes] 응답 뒤 갱신 실패 ${symbol}: ${message}`),
            });
          } catch (e) {
            console.error(`[quotes] 응답 뒤 갱신 실패: ${e instanceof Error ? e.message : "알 수 없는 오류"}`);
          } finally {
            for (const t of targets) refreshingQuotes.delete(t.symbol);
          }
        });
      }
    : undefined;
  return resolveQuotes<Quote>(items, quoteDeps(QUOTE_TTL_MS), { ...callbacks, deferStale });
}

function quoteDeps(ttlMs: number): QuoteBatchDeps<Quote> {
  const db = getDb();
  return {
    ttlMs,
    async loadStored(symbols) {
      const rows = await db.select().from(quotes).where(inArray(quotes.stockSymbol, symbols));
      return new Map(rows.map((r) => [r.stockSymbol, r]));
    },
    fetchFresh: (symbol) => providerFor(symbol).getQuote(parseSymbol(symbol).code),
    async save(symbol, fresh) {
      await db
        .insert(quotes)
        .values({ stockSymbol: symbol, price: fresh.price, changePct: fresh.changePct, fetchedAt: new Date() })
        .onConflictDoUpdate({
          target: quotes.stockSymbol,
          set: { price: fresh.price, changePct: fresh.changePct, fetchedAt: new Date() },
        });
    },
    fromStored: cachedQuote,
    fromFresh: (symbol, name, fresh) => ({ ...(fresh as unknown as Quote), symbol, name }),
  };
}

const FUND_TTL_MS = 24 * 60 * 60 * 1000;

/** 재무지표 캐시 (24h TTL) */
export async function getFundamentalsCached(symbol: string) {
  const db = getDb();
  const { code, market } = parseSymbol(symbol);

  const cached = await db.query.financials.findFirst({
    where: eq(financials.stockSymbol, symbol),
  });
  if (cached && Date.now() - cached.fetchedAt.getTime() < FUND_TTL_MS) return cached;

  try {
    const f = await providerFor(symbol).getFundamentals(code);

    // 한국: KIS가 안 주는 ROE·부채비율·배당수익률을 DART로 보강 (기획서 §4.4)
    if (market === "KR" && (f.roe == null || f.debtToEquity == null || f.dividendYield == null)) {
      const { dartEnrich } = await import("./providers/dart");
      const q = await db.query.quotes.findFirst({ where: eq(quotes.stockSymbol, symbol) });
      const extra = await dartEnrich(code, q?.price ?? null);
      f.roe ??= extra.roe;
      f.debtToEquity ??= extra.debtToEquity;
      f.dividendYield ??= extra.dividendYield;
    }

    const row = {
      stockSymbol: symbol,
      per: f.per ?? null,
      pbr: f.pbr ?? null,
      eps: f.eps ?? null,
      roe: f.roe ?? null,
      debtToEquity: f.debtToEquity ?? null,
      dividendYield: f.dividendYield ?? null,
      marketCap: f.marketCap ?? null,
      w52High: f.w52High ?? null,
      w52Low: f.w52Low ?? null,
      fetchedAt: new Date(),
    };
    await db.insert(financials).values(row).onConflictDoUpdate({
      target: financials.stockSymbol,
      set: row,
    });
    return row;
  } catch {
    return cached ?? null;
  }
}

/** 일봉 캐시: 최신 캔들이 3일 이내면 DB 사용, 아니면 전체 리페치 후 upsert */
export async function getCandlesCached(symbol: string, days: number) {
  const db = getDb();
  const { code } = parseSymbol(symbol);

  const cutoff = new Date(Date.now() - days * 86400e3).toISOString().slice(0, 10);
  const existing = await db
    .select()
    .from(candles)
    .where(and(eq(candles.stockSymbol, symbol), gte(candles.date, cutoff)))
    .orderBy(asc(candles.date));

  const newest = existing.at(-1)?.date;
  const fresh = newest && Date.now() - new Date(newest).getTime() < 3 * 86400e3;
  if (existing.length > 5 && fresh) return existing;

  const fetched = await providerFor(symbol).getDailyCandles(code, Math.max(days, 400));
  if (fetched.length > 0) {
    // 400일치를 한 번에 받아두면 기간 토글(1M/3M/1Y)시 API 재호출 불필요
    for (let i = 0; i < fetched.length; i += 500) {
      await db
        .insert(candles)
        .values(fetched.slice(i, i + 500).map((c) => ({ stockSymbol: symbol, ...c })))
        .onConflictDoNothing();
    }
  }
  return fetched.filter((c) => c.date >= cutoff).map((c) => ({ stockSymbol: symbol, id: 0, ...c }));
}

const NEWS_TTL_MS = 60 * 60 * 1000;

/** 뉴스 캐시 (1h TTL). AI 평가는 명시적인 뉴스 갱신에서만 실행 */
/**
 * 아직 사전 평가가 없는 이 종목 뉴스를 최신 순으로 최대 `limit`건 평가해 저장하고, 저장한 건수를 돌려준다.
 * AI 키가 없으면 0. 평가 실패는 그대로 던진다(호출부가 처리).
 * 모델이 돌려준 id는 이번에 넘긴 뉴스 id와 대조해 목록 밖·중복 id는 저장하지 않는다.
 */
export async function evaluatePendingNews(symbol: string, name: string, limit = NEWS_POOL_LIMIT): Promise<number> {
  const { hasAiKey } = await import("./ai/analyze");
  if (!hasAiKey()) return 0;
  const db = getDb();

  const unevaluated = await db
    .select({ id: news.id, headline: news.headline, summary: news.summary })
    .from(news)
    .where(and(eq(news.stockSymbol, symbol), isNull(news.sentiment)))
    .orderBy(desc(news.publishedAt))
    .limit(limit);
  if (unevaluated.length === 0) return 0;

  const { evaluateNewsBatch } = await import("./ai/news-eval");
  const { listNotes } = await import("./db/queries/notes");
  const { selectNotesForAI } = await import("./notes-for-ai");
  // 원칙 노트 → 이 종목 관련 노트 → 최근 노트 순으로 태그·제목만 전달
  const digest = selectNotesForAI(await listNotes(), { symbols: [symbol], charBudget: 600, perNoteChars: 0 }).notes
    .map((n) => `[${n.tags.join(",")}] ${n.title}`)
    .join(" / ");
  const evals = acceptedNewsEvaluations(await evaluateNewsBatch(unevaluated, name, digest), unevaluated.map((n) => n.id));
  for (const ev of evals) {
    await db
      .update(news)
      .set({ sentiment: ev.sentiment, importance: ev.importance, aiNote: ev.note || null })
      .where(eq(news.id, ev.id));
  }
  return evals.length;
}

export async function getNewsCached(symbol: string, name: string, evaluate = false) {
  const db = getDb();
  const { market, code } = parseSymbol(symbol);

  const rows = await db
    .select()
    .from(news)
    .where(eq(news.stockSymbol, symbol))
    .orderBy(desc(news.publishedAt))
    .limit(NEWS_POOL_LIMIT);

  const fresh = rows.some((r) => Date.now() - r.fetchedAt.getTime() < NEWS_TTL_MS);
  if (fresh) {
    if (evaluate) await evaluatePendingNews(symbol, name).catch(() => 0); // 평가 실패는 뉴스 표시를 막지 않는다
    return rows;
  }

  try {
    const items =
      market === "KR"
        ? await (await import("./providers/naver-news")).naverNews(name)
        : await providerFor(symbol).getNews(code, name);

    // 한 INSERT 안에 같은 url이 두 번 있으면 ON CONFLICT DO UPDATE가 실패하므로 url 기준으로 중복 제거
    const rowsByUrl = new Map(
      items.map((n) => [
        n.url,
        {
          stockSymbol: symbol,
          headline: n.headline,
          summary: n.summary ?? null,
          source: n.source,
          url: n.url,
          publishedAt: n.publishedAt,
          fetchedAt: new Date(),
        },
      ]),
    );
    if (rowsByUrl.size > 0) {
      await db
        .insert(news)
        .values([...rowsByUrl.values()])
        // 요약이 없던 기존 행도 다시 받으면 채운다 (새 요약이 없으면 기존 값 유지)
        .onConflictDoUpdate({ target: news.url, set: { fetchedAt: new Date(), summary: sql`coalesce(excluded.summary, ${news.summary})` } });
    }

    if (evaluate) await evaluatePendingNews(symbol, name).catch(() => 0); // 평가 실패는 뉴스 표시를 막지 않는다

    return db.select().from(news).where(eq(news.stockSymbol, symbol)).orderBy(desc(news.publishedAt)).limit(NEWS_POOL_LIMIT);
  } catch {
    return rows; // 실패 시 기존 캐시
  }
}
