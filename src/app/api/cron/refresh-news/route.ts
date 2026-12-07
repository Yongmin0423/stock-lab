import * as Sentry from "@sentry/nextjs";
import { connection, NextResponse } from "next/server";
import { verifyCronAuthorization } from "@/lib/auth";
import { hasAiKey } from "@/lib/ai/analyze";
import { evaluatePendingNews, getNewsCached } from "@/lib/cache";
import { getWatchlist } from "@/lib/db/queries/stocks";
import { refreshWatchlistNews } from "@/lib/news-refresh";

export const maxDuration = 300;

/** Vercel Cron 전용 — 브리핑 20분 전에 관심 종목 뉴스를 받아 사전 평가까지 해 둔다 (vercel.json 참고). */
export async function GET(req: Request) {
  await connection();
  if (!verifyCronAuthorization(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const result = await refreshWatchlistNews({
      list: getWatchlist,
      fetch: (symbol, name) => getNewsCached(symbol, name),
      evaluate: (symbol, name) => evaluatePendingNews(symbol, name),
      now: Date.now,
    });
    if (result.failed.length > 0 || result.skipped.length > 0) {
      console.error("[news-refresh] 일부 실패", JSON.stringify({ failed: result.failed, skipped: result.skipped }));
      Sentry.captureMessage("cron news refresh 일부 실패", {
        level: "warning",
        tags: { task: "cron-news" },
        extra: { failed: result.failed, skipped: result.skipped },
      });
    }
    // 키가 없으면 수집만 하고 평가는 0건이다. 성공처럼 보이지 않게 사유를 함께 돌려준다.
    const warning = hasAiKey() ? undefined : "AI 키 미설정: 뉴스 수집만 하고 사전 평가는 하지 않았습니다.";
    if (warning) console.error(`[news-refresh] ${warning}`);
    return NextResponse.json({ ok: true, ...result, ...(warning ? { warning } : {}) });
  } catch (e) {
    console.error("news refresh 실패:", e);
    Sentry.captureException(e, { tags: { task: "cron-news" } });
    return NextResponse.json({ error: e instanceof Error ? e.message : "갱신 실패" }, { status: 500 });
  }
}
