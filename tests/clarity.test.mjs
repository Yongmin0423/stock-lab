import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/clarity.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });

function setup(projectId, existing = []) {
  const scripts = new Map(existing.map((id) => [id, { id }]));
  const window = {};
  const exports = {};
  runInNewContext(outputText, {
    exports, window,
    process: { env: { NODE_ENV: "production", NEXT_PUBLIC_CLARITY_PROJECT_ID: projectId } },
    document: {
      getElementById: (id) => scripts.get(id),
      createElement: () => ({}),
      head: { appendChild: (script) => scripts.set(script.id, script) },
    },
  });
  return { api: exports, window, scripts };
}

// 동의 없이 바로 로드한다.
const { api, window, scripts } = setup();
api.startClarity();
assert.equal(scripts.size, 1, "Clarity must load without a consent step");
assert.equal(scripts.get("clarity-analytics").src, "https://www.clarity.ms/tag/z45hin4a0v");
assert.equal(scripts.get("clarity-analytics").async, true);
const calls = JSON.parse(JSON.stringify(window.clarity.q));
assert.deepEqual(calls, [["set", "environment", "production"]]);
assert.ok(!calls.some(([name]) => name === "consentv2"), "No consent signal is sent on the visitor's behalf");

// 여러 번 불러도 스크립트·호출이 늘지 않는다.
api.startClarity();
assert.equal(scripts.size, 1);
assert.equal(window.clarity.q.length, 1, "Repeated start must not duplicate tracking");

// 이미 스크립트가 있으면 다시 넣지 않는다.
const reused = setup(undefined, ["clarity-analytics"]);
reused.api.startClarity();
assert.equal(reused.scripts.get("clarity-analytics").src, undefined);

// 잘못된 프로젝트 ID는 스크립트를 넣지 않는다.
const invalid = setup("</script><script>alert(1)</script>");
invalid.api.startClarity();
assert.equal(invalid.scripts.size, 0);
console.log("Clarity loads without consent, once, and rejects invalid project IDs");
