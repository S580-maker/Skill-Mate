const assert = require("node:assert/strict");
const { readable } = require("./support/readable.cjs");
module.exports = async ({ call, evaluate, navigate, wait, screenshot, checkWidth }) => {
  for (const width of [320, 390, 768, 1366, 1920]) {
    await call("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: width < 768 });
    for (const mode of ["signin", "signup"]) {
      await navigate(`login.html?mode=${mode}`);
      await checkWidth(`${width}:${mode}`);
      assert.equal(await evaluate('document.body.dataset.authMode'), mode);
      // The welcome panel: the drawing loads, nothing in it is cut off, and it never covers the form.
      await evaluate('document.fonts.ready.then(() => true)');
      const panel = await evaluate(`(async()=>{const e=document.querySelector(".auth-showcase"),art=document.querySelector(".showcase-art");await art.decode();
        const box=e.getBoundingClientRect(),form=document.querySelector("#auth-form").getBoundingClientRect(),inside=[...e.children].filter(c=>c.getClientRects().length).map(c=>c.getBoundingClientRect());
        return {art:art.naturalWidth>0,fits:e.scrollHeight<=e.clientHeight+1&&e.scrollWidth<=e.clientWidth+1,apart:inside.every((a,i)=>inside.every((b,k)=>i===k||a.bottom<=b.top+1||b.bottom<=a.top+1||a.right<=b.left+1||b.right<=a.left+1)),clear:box.right<=form.left||box.bottom<=form.top};})()`);
      assert.deepEqual(panel, { art: true, fits: true, apart: true, clear: true }, `Welcome panel at ${width}px`);
      await evaluate('document.querySelector("#auth-email").focus()');
      assert.equal(await evaluate('document.activeElement.id'), "auth-email");
      await evaluate('scrollTo(0,0)'); await wait(650); await screenshot(`main-${mode}-${width}`);
      await evaluate('document.querySelector("#'+(mode === "signup" ? "signin" : "signup")+'-tab").click()');
      assert.equal(await evaluate('document.body.dataset.authMode'), mode === "signup" ? "signin" : "signup");
    }
    console.log(`PASS login and signup welcome panel: ${width}px`);
  }
  // Every account page is readable, with named controls, in both themes.
  for (const width of [390, 1280]) {
    await call("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 });
    for (const page of ["login.html", "login.html?mode=signup", "forgot-password.html", "reset.html"]) {
      await navigate(page);
      for (const theme of ["light", "dark"]) {
        await evaluate(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`);
        await wait(300);
        // On a phone the theme button overlays the navy panel, which this check cannot see.
        const problems = (await evaluate(readable)).filter(item => width > 700 || !/[☀☾]$/.test(item));
        assert.deepEqual(problems, [], `${page} at ${width}px in the ${theme} theme`);
      }
    }
  }
  console.log("PASS account pages are readable in both themes");
};
