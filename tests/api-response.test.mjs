import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readApiJson } from "../src/lib/api-response.ts";

// 2026-11-30: 수동 브리핑이 Vercel 시간 한도(120초)에 걸려 텍스트 오류 페이지가 돌아왔고,
// 버튼이 res.json()에서 `Unexpected token 'A', "An error o"...`로 실패해 원인이 가려졌다.
const vercelTimeout = new Response("An error occurred with your deployment\n\nFUNCTION_INVOCATION_TIMEOUT", {
  status: 504,
  headers: { "content-type": "text/plain" },
});
await assert.rejects(readApiJson(vercelTimeout, "브리핑 생성 실패"), /서버 응답 오류 \(HTTP 504, 서버 실행 시간 초과\)/);

await assert.rejects(readApiJson(new Response("<html>bad gateway</html>", { status: 502 }), "x"), /서버 응답 오류 \(HTTP 502\)$/);

// 라우트가 보낸 JSON 오류 메시지는 그대로 보여준다.
await assert.rejects(readApiJson(Response.json({ error: "AI 키 미설정" }, { status: 500 }), "브리핑 생성 실패"), /^Error: AI 키 미설정$/);
await assert.rejects(readApiJson(Response.json({}, { status: 500 }), "브리핑 생성 실패"), /브리핑 생성 실패 \(HTTP 500\)/);

assert.deepEqual(await readApiJson(Response.json({ id: 7, isMock: false }), "x"), { id: 7, isMock: false });

// 수동 브리핑 라우트는 cron과 같은 300초 한도를 쓴다.
const route = await readFile(new URL("../src/app/api/briefing/route.ts", import.meta.url), "utf8");
assert.match(route, /export const maxDuration = 300;/);

console.log("api-response ok");
