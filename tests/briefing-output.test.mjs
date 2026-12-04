import assert from "node:assert/strict";
import { buildBriefingOutputSchema, normalizeBriefingOutput } from "../src/lib/ai/briefing-output.ts";
import { toStructuredOutputSchema } from "../src/lib/ai/llm.ts";

const stocks = [
  { symbol: "KR:005930", name: "삼성전자" },
  { symbol: "US:AAPL", name: "Apple" },
  { symbol: "KR:000660", name: "SK하이닉스" },
];

// ── 전송 스키마: 입력 종목을 키로 모두 필수, 주목 종목은 enum ──
const schema = buildBriefingOutputSchema(stocks);
assert.deepEqual(Object.keys(schema.properties.stock_sections.properties), ["KR:005930", "US:AAPL", "KR:000660"]);
assert.deepEqual(schema.properties.stock_sections.required, ["KR:005930", "US:AAPL", "KR:000660"]);
assert.deepEqual(schema.properties.watch_items.items.properties.symbol.enum, ["KR:005930", "US:AAPL", "KR:000660"]);
assert.match(schema.properties.stock_sections.properties["KR:005930"].description, /삼성전자/);

// 구조화 출력 변환 뒤에도 키·필수·enum이 유지되고, 지원하지 않는 maxItems는 설명으로 남는다
const sent = toStructuredOutputSchema(schema);
assert.equal(sent.properties.stock_sections.additionalProperties, false);
assert.deepEqual(sent.properties.stock_sections.required, ["KR:005930", "US:AAPL", "KR:000660"]);
assert.equal(sent.properties.stock_sections.properties["US:AAPL"].type, "string");
assert.deepEqual(sent.properties.watch_items.items.properties.symbol.enum, ["KR:005930", "US:AAPL", "KR:000660"]);
assert.equal(sent.properties.watch_items.maxItems, undefined);
assert.match(sent.properties.watch_items.description, /최대 3개/);

// ── 정상: 키 객체를 입력 순서의 배열로 바꾼다 ──
const ok = normalizeBriefingOutput(
  {
    market_summary: "요약",
    stock_sections: { "US:AAPL": "애플", "KR:000660": "하이닉스", "KR:005930": "삼성" },
    watch_items: [{ symbol: "US:AAPL", reason: "r", basis: "b" }],
  },
  stocks,
);
assert.deepEqual(ok.stock_sections.map((s) => s.symbol), ["KR:005930", "US:AAPL", "KR:000660"]);
assert.equal(ok.stock_sections[0].summary, "삼성");
assert.deepEqual(ok.watch_items, [{ symbol: "US:AAPL", reason: "r", basis: "b" }]);

// 이전 형식(배열)과 접두어 없는 심볼은 정식 심볼로 바꿔 받는다
const legacy = normalizeBriefingOutput(
  {
    market_summary: "요약",
    stock_sections: [
      { symbol: "005930", summary: "삼성" },
      { symbol: "aapl", summary: "애플" },
      { symbol: "KR:000660", summary: "하이닉스" },
    ],
    watch_items: [{ symbol: "000660", reason: "r", basis: "b" }],
  },
  stocks,
);
assert.deepEqual(legacy.stock_sections.map((s) => s.symbol), ["KR:005930", "US:AAPL", "KR:000660"]);
assert.equal(legacy.watch_items[0].symbol, "KR:000660");

// ── 회귀(2026-12-03 아침 cron): 어긋나면 거부하고, 어떤 심볼이 문제인지 남긴다 ──
const base = { market_summary: "요약", watch_items: [] };
assert.throws(
  () => normalizeBriefingOutput({ ...base, stock_sections: { "KR:005930": "a", "US:AAPL": "b" } }, stocks),
  /입력 3개, 응답 2개, 누락=\[KR:000660\], 중복=\[\], 미등록=\[\]/,
);
assert.throws(
  () => normalizeBriefingOutput({ ...base, stock_sections: [
    { symbol: "KR:005930", summary: "a" }, { symbol: "005930", summary: "a2" },
    { symbol: "US:AAPL", summary: "b" }, { symbol: "KR:000660", summary: "c" }, { symbol: "US:TSLA", summary: "d" },
  ] }, stocks),
  /중복=\[KR:005930\], 미등록=\[US:TSLA\]/,
);
const full = { "KR:005930": "a", "US:AAPL": "b", "KR:000660": "c" };
assert.throws(
  () => normalizeBriefingOutput({ ...base, stock_sections: full, watch_items: [
    { symbol: "US:AAPL", reason: "", basis: "" }, { symbol: "US:AAPL", reason: "", basis: "" },
  ] }, stocks),
  /주목 종목이 올바르지 않습니다 .*중복=\[US:AAPL\]/,
);
assert.throws(
  () => normalizeBriefingOutput({ ...base, stock_sections: full, watch_items: [1, 2, 3, 4].map(() => ({ symbol: "US:NVDA", reason: "", basis: "" })) }, stocks),
  /응답 4개, 최대 3개/,
);
// 오류에는 심볼·개수만 남기고 본문은 남기지 않는다
try {
  normalizeBriefingOutput({ ...base, stock_sections: { "KR:005930": "비밀스러운 본문" } }, stocks);
  assert.fail("거부돼야 함");
} catch (e) {
  assert.doesNotMatch(e.message, /비밀스러운 본문/);
}

console.log("briefing-output ok");
