import { z } from "zod";

/**
 * 브리핑 AI 출력의 형식 강제와 검증.
 *
 * 2026-12-03 아침 cron이 "브리핑 종목 목록이 입력과 일치하지 않습니다"로 실패했다.
 * 구조화 출력은 필드·타입만 강제하고 "입력 종목을 빠짐없이 한 번씩"은 강제하지 못했기 때문이다.
 * - stock_sections는 입력 심볼을 키로 하는 객체로 받는다. 모든 키가 필수이므로 누락·중복·미등록 종목이 구조상 생기지 않는다.
 * - watch_items의 symbol은 입력 심볼 enum으로 제한한다.
 * - 그래도 어긋나면(다른 공급자 경로 등) 어떤 심볼이 문제인지 오류에 남긴다. 심볼 외의 본문은 남기지 않는다.
 */

export const BriefingSchema = z.object({
  market_summary: z.string(),
  stock_sections: z.array(z.object({ symbol: z.string(), summary: z.string() })),
  watch_items: z.array(z.object({ symbol: z.string(), reason: z.string(), basis: z.string() })),
});
export type BriefingResult = z.infer<typeof BriefingSchema>;

export interface BriefingOutputStock {
  symbol: string;
  name: string;
}

export const MAX_WATCH_ITEMS = 3;

const STOCK_SUMMARY_DESCRIPTION =
  "핵심 해석을 먼저 쓰고 관련 지표·뉴스·원칙의 근거와 반대 근거·기존 판단 영향을 연결한 종목별 분석. 다음 확인은 필요할 때만 한 문장";

export function buildBriefingOutputSchema(stocks: BriefingOutputStock[]) {
  const symbols = stocks.map((s) => s.symbol);
  return {
    type: "object",
    properties: {
      market_summary: { type: "string", description: "핵심 해석 → 시장·관심종목 근거 → 불확실성을 연결한 시장 요약 3~5문장" },
      stock_sections: {
        type: "object",
        description: "입력된 관심종목 전부에 대해 하나씩. 키는 종목 심볼, 값은 그 종목 분석",
        properties: Object.fromEntries(
          stocks.map((s) => [s.symbol, { type: "string", description: `${s.name} (${s.symbol}): ${STOCK_SUMMARY_DESCRIPTION}` }]),
        ),
        required: symbols,
      },
      watch_items: {
        type: "array",
        description: `0~${MAX_WATCH_ITEMS}개. 억지로 만들지 말 것`,
        maxItems: MAX_WATCH_ITEMS,
        items: {
          type: "object",
          properties: {
            symbol: { type: "string", enum: symbols },
            reason: { type: "string", description: "지금 왜 주목해야 하는지" },
            basis: { type: "string", description: "근거 출처 (룰/노트/과거 분석/이벤트)" },
          },
          required: ["symbol", "reason", "basis"],
        },
      },
    },
    required: ["market_summary", "stock_sections", "watch_items"],
  };
}

const RawOutputSchema = z.object({
  market_summary: z.string(),
  // 키 기반 객체(현재 형식)와 배열(이전 형식·스키마를 강제하지 않는 공급자) 모두 받는다.
  stock_sections: z.union([
    z.record(z.string(), z.string()),
    z.array(z.object({ symbol: z.string(), summary: z.string() })),
  ]),
  watch_items: z.array(z.object({ symbol: z.string(), reason: z.string(), basis: z.string() })),
});

/** 정확히 일치하지 않으면 시장 접두어를 뺀 코드로 한 종목에만 맞을 때 정식 심볼로 바꾼다 (예: "005930" → "KR:005930"). */
function canonicalizer(symbols: string[]) {
  const set = new Set(symbols);
  const byCode = new Map<string, string[]>();
  for (const s of symbols) {
    const code = s.includes(":") ? s.slice(s.indexOf(":") + 1) : s;
    byCode.set(code.toUpperCase(), [...(byCode.get(code.toUpperCase()) ?? []), s]);
  }
  return (raw: string): string | null => {
    const value = raw.trim();
    if (set.has(value)) return value;
    const code = (value.includes(":") ? value.slice(value.indexOf(":") + 1) : value).toUpperCase();
    const matches = byCode.get(code);
    return matches?.length === 1 ? matches[0] : null;
  };
}

const list = (values: string[]) => `[${values.join(", ")}]`;

/** AI 응답을 검증해 입력 종목 순서의 BriefingResult로 바꾼다. 어긋나면 문제 심볼을 담아 거부한다. */
export function normalizeBriefingOutput(raw: unknown, stocks: BriefingOutputStock[]): BriefingResult {
  const parsed = RawOutputSchema.parse(raw);
  const symbols = stocks.map((s) => s.symbol);
  const canonical = canonicalizer(symbols);

  const entries: Array<[string, string]> = Array.isArray(parsed.stock_sections)
    ? parsed.stock_sections.map((s) => [s.symbol, s.summary])
    : Object.entries(parsed.stock_sections);

  const sections = new Map<string, string>();
  const unknown: string[] = [];
  const duplicated: string[] = [];
  for (const [rawSymbol, summary] of entries) {
    const symbol = canonical(rawSymbol);
    if (!symbol) unknown.push(rawSymbol);
    else if (sections.has(symbol)) duplicated.push(symbol);
    else sections.set(symbol, summary);
  }
  const missing = symbols.filter((s) => !sections.has(s));
  if (unknown.length || duplicated.length || missing.length) {
    throw new Error(
      `브리핑 종목 목록이 입력과 일치하지 않습니다 (입력 ${symbols.length}개, 응답 ${entries.length}개, 누락=${list(missing)}, 중복=${list(duplicated)}, 미등록=${list(unknown)})`,
    );
  }

  const watchItems: BriefingResult["watch_items"] = [];
  const watchUnknown: string[] = [];
  const watchDuplicated: string[] = [];
  for (const item of parsed.watch_items) {
    const symbol = canonical(item.symbol);
    if (!symbol) watchUnknown.push(item.symbol);
    else if (watchItems.some((w) => w.symbol === symbol)) watchDuplicated.push(symbol);
    else watchItems.push({ ...item, symbol });
  }
  if (parsed.watch_items.length > MAX_WATCH_ITEMS || watchUnknown.length || watchDuplicated.length) {
    throw new Error(
      `브리핑 주목 종목이 올바르지 않습니다 (응답 ${parsed.watch_items.length}개, 최대 ${MAX_WATCH_ITEMS}개, 중복=${list(watchDuplicated)}, 미등록=${list(watchUnknown)})`,
    );
  }

  return BriefingSchema.parse({
    market_summary: parsed.market_summary,
    stock_sections: symbols.map((symbol) => ({ symbol, summary: sections.get(symbol)! })),
    watch_items: watchItems,
  });
}
