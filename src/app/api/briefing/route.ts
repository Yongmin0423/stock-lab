import * as Sentry from "@sentry/nextjs";
import { operatorApiError } from "@/lib/operator";
import { NextResponse } from "next/server";
import { generateBriefing } from "@/lib/briefing-run";

export const maxDuration = 300; // 데이터 수집 + 브리핑 출력(최대 8000토큰). 120초에서는 시간 초과로 강제 종료된 것으로 추정 (2026-11-30)

export async function POST(req: Request) {
  const denied = await operatorApiError();
  if (denied) return denied;
  try {
    const { slot } = (await req.json()) as { slot?: "morning" | "evening" };
    const resolvedSlot = slot ?? (new Date().getHours() < 12 ? "morning" : "evening");
    const { row, isMock } = await generateBriefing(resolvedSlot);
    return NextResponse.json({ id: row.id, isMock });
  } catch (e) {
    console.error("briefing 실패:", e);
    Sentry.captureException(e, { tags: { task: "manual-briefing" } });
    return NextResponse.json({ error: e instanceof Error ? e.message : "브리핑 실패" }, { status: 500 });
  }
}
