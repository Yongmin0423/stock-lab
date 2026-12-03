import { and, asc, eq, ilike, sql, type SQL } from "drizzle-orm";
import { cacheLife, cacheTag } from "next/cache";
import { getDb } from "@/lib/db";
import { stocksMaster } from "@/lib/db/schema";
import { createSeedOnce } from "@/lib/seed-once";
import { UNIVERSE_US } from "@/lib/universe";

const PAGE_SIZE = 50;

/**
 * 미국 대형주 시드 (1회) — 전체 종목 목록에 US도 보이도록
 * 확인은 인스턴스당 한 번, 기본키 조회 한 번으로 한다. 예전에는 /stocks 요청마다 캐시 밖에서
 * 인덱스 없는 market 조건으로 count(*)를 실행했고, 이 조회가 statement timeout으로 실패했다.
 * 확인용 종목이 없으면 시드를 다시 넣는다(onConflictDoNothing이라 기존 행은 그대로).
 */
export const seedUsIfEmpty = createSeedOnce({
  async exists() {
    const probe = UNIVERSE_US[0].symbol.replace("US:", "");
    const rows = await getDb()
      .select({ code: stocksMaster.code })
      .from(stocksMaster)
      .where(eq(stocksMaster.code, probe))
      .limit(1);
    return rows.length > 0;
  },
  async seed() {
    await getDb()
      .insert(stocksMaster)
      .values(UNIVERSE_US.map((u) => ({ code: u.symbol.replace("US:", ""), name: u.name, market: "US" as const })))
      .onConflictDoNothing();
  },
});

/** 전체 종목 목록 — 페이지네이션 + 이름/코드 필터 + 시장 필터 */
export async function listMaster(opts: { page?: number; q?: string; market?: "US" | "KR" } = {}) {
  await seedUsIfEmpty();
  return listMasterCached(opts);
}

async function listMasterCached(opts: { page?: number; q?: string; market?: "US" | "KR" }) {
  "use cache";
  cacheLife("days");
  cacheTag("stocks-master");

  const db = getDb();

  const page = Math.max(1, opts.page ?? 1);
  const conds: SQL[] = [];
  if (opts.market) conds.push(eq(stocksMaster.market, opts.market));
  if (opts.q) {
    conds.push(
      /^\d+$/.test(opts.q)
        ? ilike(stocksMaster.code, `${opts.q}%`)
        : ilike(stocksMaster.name, `%${opts.q}%`),
    );
  }
  const cond = conds.length ? and(...conds) : undefined;

  const base = db.select().from(stocksMaster);
  const countBase = db.select({ count: sql<number>`count(*)::int` }).from(stocksMaster);

  const [rows, totalRows] = [
    await (cond ? base.where(cond) : base)
      .orderBy(asc(stocksMaster.market), asc(stocksMaster.name)) // KR 먼저, 이름순
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
    await (cond ? countBase.where(cond) : countBase),
  ];

  const total = totalRows[0]?.count ?? 0;
  return { rows, total, page, pageSize: PAGE_SIZE, totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
}
