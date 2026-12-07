import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { cleanNewsText, newsSummary, selectBriefingNews, NEWS_SUMMARY_MAX } from "../src/lib/news-text.ts";

// ── 공급자 요약 정리 ──
// 네이버 description: <b> 강조 태그와 엔티티
assert.equal(
  cleanNewsText("<b>삼성전자</b>가 &quot;HBM4&quot; 공급을 &amp; 확대&#39;한다&#x2026;  \n 내년"),
  '삼성전자가 "HBM4" 공급을 & 확대\'한다… 내년',
);
assert.equal(cleanNewsText(""), null);
assert.equal(cleanNewsText("   <b></b> "), null);
assert.equal(cleanNewsText(null), null);
// 길면 줄인다
const long = cleanNewsText("가".repeat(NEWS_SUMMARY_MAX + 100));
assert.equal(long.length, NEWS_SUMMARY_MAX);
assert.ok(long.endsWith("…"));
// 제목과 같거나 제목에 포함된 요약은 새 정보가 없으므로 저장하지 않는다 (Finnhub에서 흔함)
assert.equal(newsSummary("Apple beats estimates", "Apple beats estimates"), null);
assert.equal(newsSummary("Apple beats estimates on iPhone", "beats estimates"), null);
assert.equal(newsSummary("Apple beats", "Revenue rose 8% to $95B, services hit a record."), "Revenue rose 8% to $95B, services hit a record.");

// ── 브리핑용 뉴스 선택 ──
const prev = new Date("2026-12-04T07:40:00Z");
const row = (id, at, extra = {}) => ({
  id, headline: `h${id}`, summary: null, source: "s", url: `u${id}`, publishedAt: at ? new Date(at) : null,
  sentiment: null, importance: null, aiNote: null, ...extra,
});
const rows = [
  row(1, "2026-12-04T09:00:00Z"), // 새 뉴스, 평가 없음
  row(2, "2026-12-04T08:00:00Z", { sentiment: "악재", importance: 3, aiNote: "부채 원칙과 관련" }), // 새 뉴스, 중요도 3
  row(3, "2026-12-03T08:00:00Z", { sentiment: "호재", importance: 3 }), // 이전 뉴스, 중요도 3
  row(4, "2026-12-04T10:00:00Z", { sentiment: "중립", importance: 1, summary: "요약 ".repeat(200) }), // 새 뉴스, 중요도 1
  row(5, null),
];
const picked = selectBriefingNews(rows, prev, { limit: 4 });
// 직전 브리핑 이후 뉴스 → 사전 평가 중요도 → 최신 순
assert.deepEqual(picked.map((n) => n.id), ["news-2", "news-4", "news-1", "news-3"]);
assert.deepEqual(picked.map((n) => n.isNew), [true, true, true, false]);
// 사전 평가는 참고값으로 분리해서 전달하고, 평가가 없으면 null
assert.deepEqual(picked[0].preEval, { sentiment: "악재", importance: 3, principleLink: "부채 원칙과 관련" });
assert.equal(picked[2].preEval, null);
// 요약은 브리핑 입력 분량에 맞춰 다시 줄인다
assert.ok(picked[1].summary.length <= 300);
// 직전 브리핑이 없으면 날짜 있는 뉴스는 모두 새 뉴스
assert.ok(selectBriefingNews(rows, null).filter((n) => n.id !== "news-5").every((n) => n.isNew));

// ── 연결 확인: 공급자·저장·평가·브리핑이 요약을 실제로 쓴다 ──
const read = (p) => readFile(new URL(`../${p}`, import.meta.url), "utf8");
assert.match(await read("src/lib/providers/finnhub.ts"), /summary: newsSummary\(n\.headline, n\.summary\)/);
assert.match(await read("src/lib/providers/naver-news.ts"), /summary: newsSummary\(strip\(n\.title\), n\.description\)/);
const cache = await read("src/lib/cache.ts");
assert.match(cache, /summary: n\.summary \?\? null/);
assert.match(cache, /coalesce\(excluded\.summary/);
assert.match(await read("src/lib/ai/news-eval.ts"), /요약: \$\{n\.summary/);
assert.match(await read("src/lib/briefing-run.ts"), /selectBriefingNews\(newsRows, prev\?\.createdAt \?\? null\)/);
assert.match(await read("src/lib/db/schema.ts"), /summary: text\("summary"\)/);

console.log("news-summary ok");
