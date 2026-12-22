const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { app } = require("../server");

test("public homepage serves without a session while existing app routes remain available", async () => {
  const server = await new Promise(resolve => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const home = await fetch(base, { redirect: "manual" });
    assert.equal(home.status, 200);
    assert.equal(home.headers.get("set-cookie"), null);
    const html = await home.text();
    // The landing page is React; its content is prerendered at build time and
    // checked in tests/production-build-check.cjs. The source page loads its entry.
    assert.match(html, /<script type="module" src="\/src\/pages\/landing\/main\.tsx"><\/script>/);
    assert.doesNotMatch(html, /src="[^\"]*(?:auth\.js|supabase|user\.js)/);
    for (const [route, marker] of [
      // React page: the source shell loads its entry; the build prerenders the form
      // (checked in tests/production-build-check.cjs).
      ["/login.html", 'src="/src/pages/login/main.tsx"'],
      ["/login.html?mode=signup", 'src="/src/pages/login/main.tsx"'],
      ["/index.html", 'src="/src/dashboard/main.tsx"'],
      ["/privacy.html", "Privacy"],
      ["/terms.html", "Terms"],
    ]) {
      const response = await fetch(base + route, { redirect: "manual" });
      assert.equal(response.status, 200, route);
      assert.ok((await response.text()).includes(marker), `${route} keeps its original page`);
    }
    const admin = await fetch(base + "/admin.html", { redirect: "manual" });
    assert.equal(admin.status, 302);
    assert.equal(admin.headers.get("location"), "/login.html?next=admin");
    const paymentQuote = await fetch(base + "/api/payments/quote", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ bookingId: "00000000-0000-4000-8000-000000000000" }),
    });
    assert.equal(paymentQuote.status, 401);
    assert.deepEqual(await paymentQuote.json(), { error: "Sign in to continue with payment." });
    // The noticeboard redesign replaced the ambient aurora backgrounds.
    assert.equal((html.match(/data-aurora/g) || []).length, 0);
    // The page's single stylesheet entry imports landing-home.css.
    assert.match(html, /href="\/src\/pages\/landing\/styles\.css"/);
    assert.match(fs.readFileSync(path.join(__dirname, "../src/pages/landing/styles.css"), "utf8"), /@import "\/landing-home\.css";/);
    assert.equal((await fetch(base + "/landing-home.css")).status, 200);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test("Vercel maps only the public root to the landing page and retains API rewrites", () => {
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, "../vercel.json"), "utf8"));
  assert.deepEqual(config.redirects.find(rule => rule.source === "/"), { source: "/", destination: "/landing.html", permanent: false });
  assert.ok(!config.rewrites.some(rule => rule.source === "/"));
  assert.ok(config.rewrites.some(rule => rule.source === "/api/:path*" && rule.destination === "/api/index?path=:path*"));
  assert.ok(!config.rewrites.some(rule => rule.source === "/index.html" || rule.source === "/login.html"));
});

test("the dashboard loads Paystack without an integrity check", () => {
  // Paystack sends no CORS header, so browsers block a tag with integrity and checkout cannot open.
  const html = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  const tag = html.match(/<script[^>]*js\.paystack\.co[^>]*>/)?.[0];
  assert.ok(tag);
  assert.doesNotMatch(tag, /integrity|crossorigin/);
});
