import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createSeedOnce } from "../src/lib/seed-once.ts";

// 회귀: /stocks 요청마다 시드 확인 쿼리(count(*))를 실행하다 statement timeout이 났다.
// 확인은 인스턴스당 한 번만 하고, 동시 요청도 한 번만 확인한다.
let checks = 0;
let seeds = 0;
let present = true;
const ensure = createSeedOnce({
  async exists() {
    checks++;
    await new Promise((r) => setTimeout(r, 5));
    return present;
  },
  async seed() {
    seeds++;
  },
});
await Promise.all([ensure(), ensure(), ensure()]);
await ensure();
assert.equal(checks, 1);
assert.equal(seeds, 0);

// 비어 있으면 한 번 시드하고, 그 뒤로는 확인도 하지 않는다.
checks = 0;
present = false;
const ensureEmpty = createSeedOnce({ exists: async () => (checks++, present), seed: async () => { seeds++; } });
await ensureEmpty();
await ensureEmpty();
assert.deepEqual([checks, seeds], [1, 1]);

// 실패는 기억하지 않는다 (timeout 뒤 다음 요청이 다시 시도).
let fail = true;
checks = 0;
const flaky = createSeedOnce({
  async exists() {
    checks++;
    if (fail) throw new Error("canceling statement due to statement timeout");
    return true;
  },
  async seed() {},
});
await assert.rejects(flaky(), /statement timeout/);
fail = false;
await flaky();
await flaky();
assert.equal(checks, 2);

// 시드 확인은 인덱스 없는 count(*)가 아니라 기본키 조회여야 한다.
const master = await readFile(new URL("../src/lib/db/queries/master.ts", import.meta.url), "utf8");
const seedBlock = master.slice(master.indexOf("export const seedUsIfEmpty"), master.indexOf("/** 전체 종목 목록"));
assert.doesNotMatch(seedBlock, /count\(\*\)/);
assert.match(seedBlock, /eq\(stocksMaster\.code, probe\)/);

console.log("seed-once ok");
