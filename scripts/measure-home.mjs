#!/usr/bin/env node
/**
 * 홈 로딩 시간 측정.
 *
 *   node scripts/measure-home.mjs <origin> [--runs 5] [--label "변경 전"] [--out docs/홈_로딩_측정.md]
 *
 * 각 요청에서 다음 시각을 잰다 (요청 시작 기준, ms):
 * - headers: 응답 헤더 도착 (서버가 셸 스트리밍을 시작한 시점)
 * - body:    본문 표식("Watchlist")이 스트림에 나타난 시점 = 대시보드 본문 렌더링 완료
 * - done:    스트림 종료
 * 셸만 오고 본문이 없으면 실패로 센다. --out을 주면 결과 한 줄을 측정 기록 표에 추가한다.
 *
 * 주의: 홈을 요청하면 만료된 시세가 DB에 갱신 저장된다 (일반 방문과 같은 동작).
 */
import { appendFile, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export const BODY_MARKER = "Watchlist";

export async function measureOnce(url, { timeoutMs = 60_000, marker = BODY_MARKER, fetchImpl = fetch, now = () => performance.now() } = {}) {
  const started = now();
  const result = { status: 0, headers: null, body: null, done: null, error: null };
  try {
    const res = await fetchImpl(url, { headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(timeoutMs) });
    result.status = res.status;
    result.headers = now() - started;
    const decoder = new TextDecoder();
    let tail = "";
    for await (const chunk of res.body) {
      if (result.body === null) {
        const text = tail + decoder.decode(chunk, { stream: true });
        if (text.includes(marker)) result.body = now() - started;
        tail = text.slice(-marker.length);
      }
    }
    result.done = now() - started;
  } catch (e) {
    result.error = e instanceof Error ? e.name : "error";
  }
  return result;
}

export function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)];
}

export function summarize(results) {
  const ok = results.filter((r) => r.status === 200 && r.body !== null && r.error === null);
  const pick = (key) => ok.map((r) => r[key]);
  const stat = (key) => ({ median: percentile(pick(key), 50), p90: percentile(pick(key), 90), min: percentile(pick(key), 0), max: percentile(pick(key), 100) });
  return { runs: results.length, failed: results.length - ok.length, headers: stat("headers"), body: stat("body"), done: stat("done") };
}

const sec = (ms) => (ms == null ? "—" : `${(ms / 1000).toFixed(2)}s`);

export function formatRow({ date, label, target, summary, firstBody }) {
  return `| ${date} | ${label} | ${target} | ${summary.runs} | ${sec(firstBody)} | ${sec(summary.body.median)} | ${sec(summary.body.p90)} | ${sec(summary.body.max)} | ${sec(summary.headers.median)} | ${sec(summary.done.median)} | ${summary.failed} |`;
}

function seoulNow() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "short" }).format(new Date());
}

function parseArgs(argv) {
  const args = { origin: null, runs: 5, label: "측정", out: null, timeoutMs: 60_000 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--runs") args.runs = Number(argv[++i]);
    else if (a === "--label") args.label = argv[++i];
    else if (a === "--out") args.out = argv[++i];
    else if (a === "--timeout") args.timeoutMs = Number(argv[++i]);
    else if (!a.startsWith("--")) args.origin = a;
  }
  if (!args.origin) throw new Error("사용법: node scripts/measure-home.mjs <origin> [--runs 5] [--label 라벨] [--out 파일]");
  if (!Number.isInteger(args.runs) || args.runs < 1) throw new Error("--runs는 1 이상의 정수");
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const origin = new URL(args.origin);
  const results = [];
  for (let i = 0; i < args.runs; i++) {
    const url = new URL("/", origin);
    url.searchParams.set("measure", `${Date.now()}-${i}`);
    const r = await measureOnce(url, { timeoutMs: args.timeoutMs });
    results.push(r);
    console.log(`#${i + 1} status=${r.status} headers=${sec(r.headers)} body=${sec(r.body)} done=${sec(r.done)}${r.error ? ` error=${r.error}` : ""}`);
  }
  const summary = summarize(results);
  const row = formatRow({ date: seoulNow(), label: args.label, target: origin.host, summary, firstBody: results[0].body });
  console.log(`\n본문 완성 중앙값 ${sec(summary.body.median)} · p90 ${sec(summary.body.p90)} · 실패 ${summary.failed}/${summary.runs}`);
  console.log(row);
  if (args.out) {
    const existing = await readFile(args.out, "utf8");
    await appendFile(args.out, `${existing.endsWith("\n") ? "" : "\n"}${row}\n`);
    console.log(`기록: ${args.out}`);
  }
  if (summary.failed > 0) process.exitCode = 1;
}

// 경로에 한글이 있으면 import.meta.url이 퍼센트 인코딩되므로 pathToFileURL로 비교한다.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  });
}
