import assert from "node:assert/strict";
import { resolveQuotes } from "../src/lib/quote-batch.ts";
import { createTokenMemo } from "../src/lib/token-memo.ts";

// ── 관심 종목 시세 일괄 해석 ──
const NOW = Date.parse("2026-12-02T01:00:00Z");
const TTL = 2 * 60 * 1000;
const stored = new Map([
  ["US:AAPL", { price: 100, changePct: 1, fetchedAt: new Date(NOW - 30_000) }], // 신선
  ["KR:005930", { price: 70000, changePct: -1, fetchedAt: new Date(NOW - 10 * 60_000) }], // 만료
  ["US:MSFT", { price: 400, changePct: 0, fetchedAt: new Date(NOW - 10 * 60_000) }], // 만료 + 호출 실패
]);
const calls = { load: 0, fetch: [], save: [], active: 0, maxActive: 0 };
const deps = {
  ttlMs: TTL,
  now: () => NOW,
  async loadStored(symbols) {
    calls.load++;
    return new Map(symbols.filter((s) => stored.has(s)).map((s) => [s, stored.get(s)]));
  },
  async fetchFresh(symbol) {
    calls.active++;
    calls.maxActive = Math.max(calls.maxActive, calls.active);
    calls.fetch.push(symbol);
    await new Promise((r) => setTimeout(r, 5));
    calls.active--;
    if (symbol === "US:MSFT" || symbol === "US:NONE") throw new Error("timeout");
    return { price: 71000, changePct: 0.5, isMock: false };
  },
  async save(symbol) {
    calls.save.push(symbol);
  },
  fromStored: (symbol, name, s) => ({ symbol, name, price: s.price, from: "stored" }),
  fromFresh: (symbol, name, f) => ({ symbol, name, price: f.price, from: "fresh" }),
};

const items = [
  { symbol: "US:AAPL", name: "애플" },
  { symbol: "KR:005930", name: "삼성전자" },
  { symbol: "US:MSFT", name: "마이크로소프트" },
  { symbol: "US:NONE", name: "없음" },
];
const sources = [];
const failures = [];
const result = await resolveQuotes(items, deps, {
  onSource: (s) => sources.push(s),
  onFailure: (f) => failures.push(f),
});

// 회귀(N+1): 종목이 4개여도 저장 시세 조회는 한 번
assert.equal(calls.load, 1);
// 신선한 종목은 외부 호출하지 않고, 만료 종목만 순서대로 하나씩 호출한다
assert.deepEqual(calls.fetch, ["KR:005930", "US:MSFT", "US:NONE"]);
assert.equal(calls.maxActive, 1, "외부 호출은 순차");
assert.deepEqual(calls.save, ["KR:005930"]);
// 기존 규칙 유지: 실패 시 낡은 저장값, 저장값도 없으면 제외. 순서 유지
assert.deepEqual(result, [
  { symbol: "US:AAPL", name: "애플", price: 100, from: "stored" },
  { symbol: "KR:005930", name: "삼성전자", price: 71000, from: "fresh" },
  { symbol: "US:MSFT", name: "마이크로소프트", price: 400, from: "stored" },
]);
assert.deepEqual(sources, ["cache", "provider", "stale-cache", "none"]);
assert.deepEqual(failures.map((f) => [f.name, f.usingCache]), [["마이크로소프트", true], ["없음", false]]);

// 모의 데이터는 저장하지 않는다
calls.save.length = 0;
await resolveQuotes([{ symbol: "KR:000660", name: "하이닉스" }], { ...deps, fetchFresh: async () => ({ price: 1, changePct: 0, isMock: true }) });
assert.deepEqual(calls.save, []);

// ── 회귀(2026-12-07 홈 10.7초 중 8.4초가 만료 시세 외부 조회 대기): 만료 저장값은 먼저 보여 주고 갱신은 미룬다 ──
calls.fetch.length = 0;
calls.save.length = 0;
const deferredSources = [];
let deferredItems = null;
const deferredResult = await resolveQuotes(items, deps, {
  onSource: (s) => deferredSources.push(s),
  deferStale: (list) => { deferredItems = list; },
});
// 저장값이 있는 종목은 신선하든 만료됐든 외부 호출 없이 저장값으로 응답한다
assert.deepEqual(calls.fetch, ["US:NONE"], "저장값이 없는 종목만 지금 조회");
assert.deepEqual(calls.save, []);
assert.deepEqual(deferredResult.map((q) => [q.symbol, q.from]), [
  ["US:AAPL", "stored"],
  ["KR:005930", "stored"],
  ["US:MSFT", "stored"],
]);
assert.deepEqual(deferredSources, ["cache", "deferred", "deferred", "none"]);
// 만료 종목만 한 번에 갱신 대상으로 넘긴다
assert.deepEqual(deferredItems, [
  { symbol: "KR:005930", name: "삼성전자" },
  { symbol: "US:MSFT", name: "마이크로소프트" },
]);
// 만료 종목이 없으면 갱신을 예약하지 않는다
deferredItems = null;
await resolveQuotes([{ symbol: "US:AAPL", name: "애플" }], deps, { deferStale: (list) => { deferredItems = list; } });
assert.equal(deferredItems, null);

// 빈 목록은 DB를 조회하지 않는다
calls.load = 0;
assert.deepEqual(await resolveQuotes([], deps), []);
assert.equal(calls.load, 0);

// ── KIS 토큰 메모리 재사용 ──
let clock = NOW;
let loads = 0;
const memo = createTokenMemo(
  async () => {
    loads++;
    await new Promise((r) => setTimeout(r, 5));
    return { token: `t${loads}`, expiresAt: new Date(clock + 60 * 60_000) };
  },
  { now: () => clock },
);
// 동시 요청도 로드는 한 번
assert.deepEqual(await Promise.all([memo(), memo(), memo()]), ["t1", "t1", "t1"]);
assert.equal(loads, 1);
// 유효한 동안은 저장소(DB)를 다시 읽지 않는다
assert.equal(await memo(), "t1");
assert.equal(loads, 1);
// 만료 10분 전부터는 다시 로드
clock += 51 * 60_000;
assert.equal(await memo(), "t2");
assert.equal(loads, 2);

// 로드 실패는 기억하지 않는다
let fail = true;
const flaky = createTokenMemo(async () => {
  if (fail) throw new Error("KIS 토큰 발급 실패");
  return { token: "ok", expiresAt: new Date(Date.now() + 60 * 60_000) };
});
await assert.rejects(flaky());
fail = false;
assert.equal(await flaky(), "ok");

console.log("home-quotes ok");
