import assert from "node:assert/strict";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { formatRow, measureOnce, percentile, summarize } from "../scripts/measure-home.mjs";
import { createStepTimer } from "../src/lib/timing.ts";

// 스트리밍 홈을 흉내 내는 서버: 셸을 먼저 보내고, 지연 후 본문 표식을 두 청크에 걸쳐 보낸다.
const server = createServer(async (req, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  res.write("<h1>주식갈피</h1><div>loading</div>");
  if (req.url.startsWith("/shell-only")) return res.end("<p>끝</p>");
  await sleep(150);
  res.write("<h2>Watch");
  await sleep(20);
  res.write("list</h2>");
  await sleep(50);
  res.end("</html>");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

try {
  // 청크 경계에 걸친 표식도 찾고, 셸 → 본문 → 종료 순서로 시각이 기록된다.
  const r = await measureOnce(`${origin}/`);
  assert.equal(r.status, 200);
  assert.equal(r.error, null);
  assert.ok(r.headers < r.body, "본문은 헤더보다 늦게 도착");
  assert.ok(r.body >= 150, `본문 표식은 지연 뒤에 도착: ${r.body}`);
  assert.ok(r.body <= r.done);

  // 셸만 오고 본문 표식이 없으면 실패로 센다.
  const shell = await measureOnce(`${origin}/shell-only`);
  assert.equal(shell.body, null);
  const summary = summarize([r, shell]);
  assert.equal(summary.failed, 1);
  assert.equal(summary.body.median, r.body);

  // 시간 초과는 오류로 기록한다.
  const slow = await measureOnce(`${origin}/`, { timeoutMs: 50 });
  assert.equal(slow.body, null);
  assert.ok(slow.error);
} finally {
  server.close();
}

assert.equal(percentile([5, 1, 3, 2, 4], 50), 3);
assert.equal(percentile([5, 1, 3, 2, 4], 90), 5);
assert.equal(percentile([], 50), null);

const row = formatRow({
  date: "2026-12-02 10:00",
  label: "변경 전",
  target: "example.com",
  firstBody: 9000,
  summary: summarize([{ status: 200, headers: 100, body: 8000, done: 8100, error: null }]),
});
assert.equal(row, "| 2026-12-02 10:00 | 변경 전 | example.com | 1 | 9.00s | 8.00s | 8.00s | 8.00s | 0.10s | 8.10s | 0 |");

// 서버 타이밍: 단계 이름·시간·개수만 한 줄로 남기고, 실패한 단계도 기록한다.
let clock = 0;
const lines = [];
const timer = createStepTimer("home", () => clock, (line) => lines.push(line));
await timer.step("quotes", async () => { clock += 1200; });
await assert.rejects(timer.step("marketBar", async () => { clock += 300; throw new Error("x"); }));
timer.note("symbols", 5);
timer.log();
assert.deepEqual(lines, ["[timing] home total=1500ms quotes=1200ms marketBar=300ms symbols=5"]);

console.log("measure-home ok");
