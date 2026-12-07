/**
 * LLM 공용 레이어 — Anthropic / OpenAI 중 키가 있는 쪽을 사용.
 * 둘 다 있으면 AI_PROVIDER(anthropic|openai)로 선택 (기본: anthropic).
 *
 * 모든 AI 기능(분석·검토·브리핑·발굴·노트→룰·뉴스평가)이 이 파일의 llmJson()을 통과한다.
 * - Anthropic: 구조화 출력(output_config.format)으로 JSON 보장. 강제 tool_choice는 Sonnet 5.5에서 400이라 쓰지 않는다
 * - OpenAI: response_format json_object + 스키마 프롬프트 주입 (결과는 호출부의 zod가 검증)
 */

export type LlmTier = "smart" | "fast" | "briefing";

export function aiProvider(): "anthropic" | "openai" | null {
  const pref = process.env.AI_PROVIDER;
  if (pref === "openai" && process.env.OPENAI_API_KEY) return "openai";
  if (pref === "anthropic" && process.env.ANTHROPIC_API_KEY) return "anthropic";
  if (process.env.ANTHROPIC_API_KEY) return "anthropic";
  if (process.env.OPENAI_API_KEY) return "openai";
  return null;
}

export function hasAiKey(): boolean {
  return aiProvider() !== null;
}

export interface LlmJsonOptions {
  system: string;
  user: string;
  schemaName: string;
  schema: Record<string, unknown>; // JSON Schema (object)
  maxTokens?: number;
  tier?: LlmTier; // smart=일반 분석, fast=경량 작업, briefing=브리핑 전용
  timeoutMs?: number;
}

export async function llmJson(opts: LlmJsonOptions): Promise<unknown> {
  const provider = aiProvider();
  if (!provider) throw new Error("AI 키 미설정 (ANTHROPIC_API_KEY 또는 OPENAI_API_KEY)");
  return provider === "anthropic" ? anthropicJson(opts) : openaiJson(opts);
}

// claude-sonnet-4-5는 2026-11-30 폐기되어 404를 반환한다. 폐기된 모델을 기본값으로 두지 않는다.
export const ANTHROPIC_DEFAULT_MODELS = {
  smart: "claude-sonnet-5-5",
  briefing: "claude-sonnet-5-5",
  fast: "claude-haiku-4-5-20251001",
} as const;

// Sonnet 5.5는 생각(adaptive thinking)이 항상 켜져 있고 effort로 깊이를 조절한다.
// smart는 60초 제한 라우트(분석·노트)에서 쓰이므로 low, briefing은 300초 라우트라 medium.
const ANTHROPIC_EFFORT: Record<LlmTier, "low" | "medium" | "high" | null> = {
  smart: "low",
  briefing: "medium",
  fast: null,
};

/** effort 파라미터를 받지 않는 모델 (Haiku 4.5는 effort를 보내면 400) */
function supportsEffort(model: string): boolean {
  return !model.startsWith("claude-haiku-4-5");
}

/** 서버 측 거절 폴백(beta)을 지원하는 모델 */
function supportsServerFallback(model: string): boolean {
  return /^claude-(sonnet-5-5|opus-5-5|opus-5|fable-5-[12])$/.test(model);
}

const UNSUPPORTED_SCHEMA_KEYS = new Set(["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "minLength", "maxLength", "minItems", "maxItems", "uniqueItems"]);

/**
 * 구조화 출력(output_config.format)용 JSON 스키마로 변환한다.
 * - 모든 object에 additionalProperties: false (필수)
 * - 지원하지 않는 수치·길이·배열 제약은 스키마 키로는 보낼 수 없지만, 모델이 범위를 모르게 되면 안 된다.
 *   (2026-12: 1~5 범위가 지워져 발굴 fit_score가 5를 넘은 사고)
 *   - 좁은 정수 범위(minimum~maximum, 최대 MAX_INT_ENUM개)는 enum으로 바꿔 문법 수준에서 강제한다.
 *   - 나머지 제약은 description에 글로 남긴다.
 *   어느 경우든 호출부의 Zod 스키마가 다시 검증한다.
 */
const MAX_INT_ENUM = 20;

function describeConstraints(src: Record<string, unknown>): string[] {
  const has = (k: string) => typeof src[k] === "number";
  const notes: string[] = [];
  if (has("minimum") && has("maximum")) notes.push(`${src.minimum} 이상 ${src.maximum} 이하`);
  else if (has("minimum")) notes.push(`${src.minimum} 이상`);
  else if (has("maximum")) notes.push(`${src.maximum} 이하`);
  if (has("exclusiveMinimum")) notes.push(`${src.exclusiveMinimum} 초과`);
  if (has("exclusiveMaximum")) notes.push(`${src.exclusiveMaximum} 미만`);
  if (has("multipleOf")) notes.push(`${src.multipleOf}의 배수`);
  if (has("minLength")) notes.push(`최소 ${src.minLength}자`);
  if (has("maxLength")) notes.push(`최대 ${src.maxLength}자`);
  if (has("minItems")) notes.push(`최소 ${src.minItems}개`);
  if (has("maxItems")) notes.push(`최대 ${src.maxItems}개`);
  if (src.uniqueItems === true) notes.push("항목 중복 없음");
  return notes;
}

export function toStructuredOutputSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(toStructuredOutputSchema);
  if (!node || typeof node !== "object") return node;
  const src = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(src)) {
    if (UNSUPPORTED_SCHEMA_KEYS.has(key)) continue;
    out[key] = key === "properties" && value && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).map(([name, child]) => [name, toStructuredOutputSchema(child)]))
      : toStructuredOutputSchema(value);
  }
  if (out.type === "object") out.additionalProperties = false;

  const { minimum: min, maximum: max } = src;
  const intRange =
    out.type === "integer" && out.enum === undefined &&
    Number.isInteger(min) && Number.isInteger(max) && src.multipleOf === undefined &&
    src.exclusiveMinimum === undefined && src.exclusiveMaximum === undefined &&
    (max as number) >= (min as number) && (max as number) - (min as number) < MAX_INT_ENUM;
  if (intRange) {
    out.enum = Array.from({ length: (max as number) - (min as number) + 1 }, (_, i) => (min as number) + i);
  } else {
    const notes = describeConstraints(src);
    if (notes.length) out.description = [out.description, `제약: ${notes.join(", ")}`].filter(Boolean).join(" ");
  }
  return out;
}

async function anthropicJson({ system, user, schema, maxTokens = 2000, tier = "smart", timeoutMs }: LlmJsonOptions) {
  const Anthropic = (await import("@anthropic-ai/sdk")).default;
  const client = new Anthropic();
  const model =
    tier === "fast"
      ? (process.env.ANTHROPIC_MODEL_FAST ?? ANTHROPIC_DEFAULT_MODELS.fast)
      : tier === "briefing"
        ? (process.env.ANTHROPIC_MODEL_BRIEFING ?? process.env.ANTHROPIC_MODEL ?? ANTHROPIC_DEFAULT_MODELS.briefing)
        : (process.env.ANTHROPIC_MODEL ?? ANTHROPIC_DEFAULT_MODELS.smart);

  const effort = supportsEffort(model) ? ANTHROPIC_EFFORT[tier] : null;
  // 생각 토큰도 max_tokens에 포함되므로 본문을 쓸 여유를 남긴다 (비스트리밍 권장 상한 16000).
  const maxOutput = effort ? Math.max(maxTokens, 16000) : maxTokens;
  const fallback = supportsServerFallback(model);

  // 강제 tool_choice는 Sonnet 5.5에서 400이므로, JSON은 구조화 출력으로 받는다.
  const msg = await client.beta.messages.create(
    {
      model,
      max_tokens: maxOutput,
      system,
      messages: [{ role: "user", content: user }],
      output_config: {
        format: { type: "json_schema", schema: toStructuredOutputSchema(schema) as Record<string, unknown> },
        ...(effort ? { effort } : {}),
      },
      // 안전 분류기가 거절하면 같은 요청을 서버가 대체 모델로 다시 실행한다 (거절 사유별 자동 라우팅).
      ...(fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    },
    timeoutMs ? { timeout: timeoutMs, maxRetries: 0 } : undefined,
  );

  const details = `model=${msg.model ?? model}, stop_reason=${msg.stop_reason ?? "unknown"}, output_tokens=${msg.usage?.output_tokens ?? "unknown"}`;
  // 출력 한도에 걸리면 JSON이 중간에 끊긴다. 완성된 결과로 취급하지 않는다.
  if (msg.stop_reason === "max_tokens") throw new Error(`Anthropic 출력 토큰 한도 초과 (${details})`);
  if (msg.stop_reason === "refusal") {
    throw new Error(`Anthropic 응답 거절 (${details}, category=${msg.stop_details?.category ?? "unknown"})`);
  }
  // 응답은 thinking 블록으로 시작할 수 있으므로 type으로 text 블록을 찾는다.
  const text = msg.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
  if (!text.trim()) throw new Error(`AI 응답에 결과가 없습니다 (${details})`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`AI 응답 JSON 파싱 실패 (${details})`);
  }
}

async function openaiJson({ system, user, schemaName, schema, maxTokens = 2000, tier = "smart", timeoutMs }: LlmJsonOptions) {
  const model =
    tier === "fast"
      ? (process.env.OPENAI_MODEL_FAST ?? "gpt-4o-mini")
      : tier === "briefing"
        ? (process.env.OPENAI_MODEL_BRIEFING ?? "gpt-5.6-terra")
        : (process.env.OPENAI_MODEL ?? "gpt-5.6-terra");

  const reasoningBriefing = tier === "briefing" && /^(gpt-[56]|o[134])(?:[.-]|$)/.test(model);
  // 추론 토큰도 출력 한도에 포함되므로 브리핑 본문을 쓸 여유를 남긴다.
  const completionTokens = reasoningBriefing ? Math.max(maxTokens, 12000) : maxTokens;

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model,
      max_completion_tokens: completionTokens,
      ...(reasoningBriefing ? { reasoning_effort: "low" } : {}),
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: `${system}\n\n출력 규칙: 아래 JSON 스키마("${schemaName}")를 따르는 JSON 객체 하나만 출력하라. 설명·마크다운·코드블록 금지.\n${JSON.stringify(schema)}`,
        },
        { role: "user", content: user },
      ],
    }),
    signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined,
  });

  const d = await res.json();
  if (!res.ok) throw new Error(`OpenAI ${res.status}: ${d.error?.message ?? "요청 실패"}`);
  const choice = d.choices?.[0];
  const details = `model=${model}, finish_reason=${choice?.finish_reason ?? "unknown"}, completion_tokens=${d.usage?.completion_tokens ?? "unknown"}, reasoning_tokens=${d.usage?.completion_tokens_details?.reasoning_tokens ?? "unknown"}`;
  if (choice?.finish_reason === "length") {
    throw new Error(`OpenAI 출력 토큰 한도 초과 (${details})`);
  }
  const content = choice?.message?.content;
  if (!content?.trim()) throw new Error(`OpenAI 응답이 비어 있습니다 (${details})`);
  return JSON.parse(content);
}
