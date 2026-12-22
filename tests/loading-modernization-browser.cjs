// Real Chromium rendering with isolated Supabase data; no external writes.
// --baseline records pre-change evidence without requiring the new behavior.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { start } = require("./support/loading-harness.cjs");

const baseline = process.argv.includes("--baseline");
const phase = baseline ? "before" : "after";
const folder = path.resolve(__dirname, "../docs/modernization/screenshots");
const results = [];

(async () => {
  const h = await start();
  const run = script => h.evaluate(`(async () => { ${script} })()`);
  try {
    for (const theme of ["light", "dark"]) {
      await h.setTheme(theme);
      for (const width of [375, 768, 1280]) {
        await h.viewport(width, 900);
        await h.open("index.html?delay=4000#home");
        await h.waitFor('Boolean(document.querySelector(".sk-card"))');
        await h.wait(500);
        const metrics = await h.evaluate(`(() => {
          const root = document.querySelector("#dashboard-loading-skeleton");
          const animations = root.getAnimations({subtree:true}).filter(a=>a.playState === "running" && a.effect.getTiming().iterations === Infinity);
          return { width: innerWidth, theme: document.documentElement.dataset.theme, shapes: root.querySelectorAll(".sk").length, animations: animations.length, overflow: document.documentElement.scrollWidth > innerWidth + 1 };
        })()`);
        results.push(metrics);
        assert.equal(metrics.overflow, false, "loading page fits viewport");
        if (!baseline) assert.ok(metrics.animations <= 12, "loading animation count stays bounded by regions");
        await h.screenshot(path.join(folder, `loading-${phase}-${theme}-${width}.png`));
      }
    }
    await h.emulate({ reducedMotion: true });
    await h.open("index.html?delay=4000#home");
    await h.wait(300);
    assert.equal(await h.evaluate('document.querySelector("#dashboard-loading-skeleton").getAnimations({subtree:true}).filter(a=>a.effect.getTiming().iterations === Infinity).length'), 0);
    await h.screenshot(path.join(folder, `loading-${phase}-reduced-motion.png`));
    await h.emulate({ reducedMotion: false });

    assert.deepEqual(h.pageErrors, [], "no uncaught browser errors");
    fs.writeFileSync(path.join(folder, `loading-${phase}-metrics.json`), JSON.stringify(results, null, 2) + "\n");
    console.log(JSON.stringify(results, null, 2));
    console.log(`PASS loading ${phase} visuals and motion checks`);
  } finally { await h.close(); }
})().catch(error => { console.error(error); process.exitCode=1; });
