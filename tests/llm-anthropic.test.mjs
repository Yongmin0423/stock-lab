import assert from "node:assert/strict";
import { ANTHROPIC_DEFAULT_MODELS, llmJson, toStructuredOutputSchema } from "../src/lib/ai/llm.ts";

// 2026-11-30: 브리핑 응답이 max_tokens에서 잘려 배열 필드가 빠진 채 Zod에서 실패했다.
// 2026-12-02: 기본 모델 claude-sonnet-4-5가 폐기되어 404. Sonnet 5.5로 바꾸면서
//             강제 tool_choice(400) 대신 구조화 출력(output_config.format)으로 JSON을 받는다.
const originalFetch = globalThis.fetch;
const originalEnv = { ...process.env };
const requests = [];
let response;

function message({ stopReason = "end_turn", text, outputTokens = 100, model = "claude-sonnet-5-5", stopDetails = null, thinking = true }) {
  const content = [];
  if (thinking) content.push({ type: "thinking", thinking: "", signature: "sig" });
  if (text !== undefined) content.push({ type: "text", text, citations: null });
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model,
    content,
    stop_reason: stopReason,
    stop_details: stopDetails,
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: outputTokens },
  };
}

const schema = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: ["매수검토", "관망"] },
    confidence: { type: "integer", minimum: 1, maximum: 5 },
    items: {
      type: "array",
      maxItems: 3,
      items: { type: "object", properties: { symbol: { type: "string" } }, required: ["symbol"] },
    },
  },
  required: ["verdict", "confidence", "items"],
};

try {
  process.env.AI_PROVIDER = "anthropic";
  process.env.ANTHROPIC_API_KEY = "test-only";
  for (const key of ["ANTHROPIC_MODEL", "ANTHROPIC_MODEL_BRIEFING", "ANTHROPIC_MODEL_FAST"]) delete process.env[key];
  globalThis.fetch = async (url, options) => {
    const headers = new Headers(options.headers);
    requests.push({ url: String(url), body: JSON.parse(options.body), beta: headers.get("anthropic-beta") });
    return Response.json(response, { headers: { "request-id": "req_test" } });
  };

  // 폐기된 모델을 기본값으로 쓰지 않는다.
  assert.equal(ANTHROPIC_DEFAULT_MODELS.smart, "claude-sonnet-5-5");
  assert.equal(ANTHROPIC_DEFAULT_MODELS.briefing, "claude-sonnet-5-5");
  assert.ok(!Object.values(ANTHROPIC_DEFAULT_MODELS).includes("claude-sonnet-4-5"));

  // 스키마 변환: object마다 additionalProperties=false, 지원하지 않는 제약 제거, 원본은 그대로
  const converted = toStructuredOutputSchema(schema);
  assert.equal(converted.additionalProperties, false);
  assert.equal(converted.properties.items.items.additionalProperties, false);
  assert.equal(converted.properties.confidence.minimum, undefined);
  assert.equal(converted.properties.items.maxItems, undefined);
  // 회귀(2026-12): 범위를 지우기만 하면 모델이 1~5 대신 더 큰 점수를 낸다. 좁은 정수 범위는 enum으로 보존한다.
  assert.deepEqual(converted.properties.confidence.enum, [1, 2, 3, 4, 5]);
  // enum으로 못 바꾸는 제약은 description에 남긴다.
  assert.match(converted.properties.items.description, /최대 3개/);
  const wide = toStructuredOutputSchema({ type: "number", description: "점수", minimum: 0, maximum: 100 });
  assert.equal(wide.enum, undefined);
  assert.equal(wide.minimum, undefined);
  assert.equal(wide.description, "점수 제약: 0 이상 100 이하");
  assert.equal(toStructuredOutputSchema({ type: "integer", minimum: 0, maximum: 1000 }).enum, undefined);
  assert.match(toStructuredOutputSchema({ type: "string", maxLength: 80 }).description, /최대 80자/);
  assert.deepEqual(converted.properties.verdict.enum, ["매수검토", "관망"]);
  assert.equal(schema.properties.confidence.minimum, 1);

  const opts = { system: "sys", user: "usr", schemaName: "submit_test", schema, tier: "briefing", maxTokens: 8000 };

  // 정상: thinking 블록 뒤의 text 블록을 JSON으로 읽는다.
  response = message({ text: '{"verdict":"관망","confidence":3,"items":[]}' });
  assert.deepEqual(await llmJson(opts), { verdict: "관망", confidence: 3, items: [] });
  let req = requests.at(-1);
  assert.equal(req.body.model, "claude-sonnet-5-5");
  assert.equal(req.body.tool_choice, undefined, "강제 tool_choice는 Sonnet 5.5에서 400");
  assert.equal(req.body.tools, undefined);
  assert.equal(req.body.thinking, undefined, "disabled thinking은 Sonnet 5.5에서 400");
  assert.deepEqual(req.body.output_config.format, { type: "json_schema", schema: converted });
  assert.equal(req.body.output_config.effort, "medium");
  assert.equal(req.body.max_tokens, 16000, "생각 토큰 몫까지 출력 한도 확보");
  assert.equal(req.body.fallbacks, "default");
  assert.match(req.beta ?? "", /server-side-fallback-2026-07-01/);

  // smart 티어는 60초 라우트에서 쓰이므로 low
  await llmJson({ ...opts, tier: "smart", maxTokens: 2000 });
  assert.equal(requests.at(-1).body.output_config.effort, "low");
  assert.equal(requests.at(-1).body.max_tokens, 16000);

  // fast 티어(Haiku 4.5)는 effort를 보내지 않고(400) 한도도 그대로, 폴백 없음
  response = message({ text: '{"ok":true}', model: "claude-haiku-4-5-20251001", thinking: false });
  await llmJson({ ...opts, tier: "fast", maxTokens: 700 });
  req = requests.at(-1);
  assert.equal(req.body.model, "claude-haiku-4-5-20251001");
  assert.equal(req.body.output_config.effort, undefined);
  assert.equal(req.body.max_tokens, 700);
  assert.equal(req.body.fallbacks, undefined);

  // 환경변수로 지정한 모델이 우선한다.
  process.env.ANTHROPIC_MODEL_BRIEFING = "claude-sonnet-4-6";
  await llmJson(opts);
  assert.equal(requests.at(-1).body.model, "claude-sonnet-4-6");
  assert.equal(requests.at(-1).body.fallbacks, undefined);
  delete process.env.ANTHROPIC_MODEL_BRIEFING;

  // 출력 한도에 걸린 응답은 파싱 전에 거부한다.
  response = message({ stopReason: "max_tokens", text: '{"verdict":"관', outputTokens: 16000 });
  await assert.rejects(llmJson(opts), /Anthropic 출력 토큰 한도 초과 .*stop_reason=max_tokens, output_tokens=16000/);

  // 거절은 사유 범주와 함께 거부한다.
  response = message({ stopReason: "refusal", text: "", stopDetails: { type: "refusal", category: "general_harms", explanation: null } });
  await assert.rejects(llmJson(opts), /Anthropic 응답 거절 .*stop_reason=refusal.*category=general_harms/);

  // JSON이 아니면 거부하고, 오류에 본문이나 프롬프트를 남기지 않는다.
  response = message({ text: "비밀 본문 not json" });
  await assert.rejects(llmJson(opts), (err) => /JSON 파싱 실패/.test(err.message) && !err.message.includes("비밀") && !err.message.includes("usr"));

  // 결과 텍스트가 없으면 거부한다.
  response = message({ text: undefined });
  await assert.rejects(llmJson(opts), /AI 응답에 결과가 없습니다 .*stop_reason=end_turn/);
} finally {
  globalThis.fetch = originalFetch;
  for (const key of Object.keys(process.env)) {
    if (!(key in originalEnv)) delete process.env[key];
  }
  Object.assign(process.env, originalEnv);
}

console.log("llm-anthropic ok");
