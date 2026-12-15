// Legacy pages load classic-script copies generated from src/lib/*.ts.
// A stale copy would ship code that no longer matches its TypeScript source.
const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");

test("generated legacy library files match their TypeScript source", () => {
  const output = execFileSync(process.execPath, [path.join(__dirname, "..", "scripts", "build-legacy-lib.cjs"), "--check"], { encoding: "utf8" });
  assert.match(output, /generated legacy files are current/);
});
