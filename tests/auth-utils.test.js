const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.join(__dirname, "..");
// The helpers themselves are tested in src/lib/auth-utils.test.ts.

test("sign-in and recovery pages load the shared helpers instead of redefining them", () => {
  // Both are React pages: they import the shared module instead of a global.
  for (const page of ["src/pages/login/LoginPage.tsx", "src/pages/forgot-password/ForgotPasswordPage.tsx"]) {
    const source = fs.readFileSync(path.join(root, page), "utf8");
    assert.match(source, /from "\.\.\/\.\.\/lib\/auth-utils"/, page);
    assert.doesNotMatch(source, /function (maskEmail|getResendRetryDelay)\b/, page);
  }
});
