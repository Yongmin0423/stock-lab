import assert from "node:assert/strict";
import { llmJson } from "../src/lib/ai/llm.ts";

// 2026-11-30 운영 cron: 브리핑 응답이 max_tokens에서 잘려 stock_sections·watch_items가 빠진 채
// Zod 단계에서 실패했다. Anthropic 경로도 잘린 응답을 파싱 전에 거부해야 한다.
const originalFetch = globalThis.fetch;
const originalEnv = { ...process.env };
const requests = [];
let response;

function message({ stopReason, input, outputTokens = 100 }) {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-4-5",
    content: input === undefined ? [] : [{ type: "tool_use", id: "toolu_test", name: "test", input }],
    stop_reason: stopReason,
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: outputTokens },
  };
}

try {
  process.env.AI_PROVIDER = "anthropic";
  process.env.ANTHROPIC_API_KEY = "test-only";
  delete process.env.ANTHROPIC_MODEL;
  delete process.env.ANTHROPIC_MODEL_BRIEFING;
  globalThis.fetch = async (_url, options) => {
    requests.push(JSON.parse(options.body));
    return Response.json(response, { headers: { "request-id": "req_test" } });
  };

  const opts = { system: "test", user: "test", schemaName: "test", schema: { type: "object" }, tier: "briefing", maxTokens: 8000 };

  // 운영에서 본 형태: 첫 필드만 채워진 잘린 tool 입력
  response = message({ stopReason: "max_tokens", input: { market_summary: "요약" }, outputTokens: 8000 });
  await assert.rejects(llmJson(opts), /Anthropic 출력 토큰 한도 초과 .*stop_reason=max_tokens, output_tokens=8000/);
  assert.equal(requests.at(-1).max_tokens, 8000);

  // 오류 메시지에 프롬프트나 본문을 남기지 않는다.
  await assert.rejects(llmJson(opts), (err) => !err.message.includes("요약") && !err.message.includes("test,"));

  response = message({ stopReason: "tool_use", input: { ok: true } });
  assert.deepEqual(await llmJson(opts), { ok: true });

  response = message({ stopReason: "end_turn", input: undefined });
  await assert.rejects(llmJson(opts), /AI 응답에 결과가 없습니다 .*stop_reason=end_turn/);
} finally {
  globalThis.fetch = originalFetch;
  for (const key of Object.keys(process.env)) {
    if (!(key in originalEnv)) delete process.env[key];
  }
  Object.assign(process.env, originalEnv);
}

console.log("llm-anthropic ok");
