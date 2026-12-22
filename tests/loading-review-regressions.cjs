// Real app markup and scripts, isolated Supabase transport. No live authentication or writes.
const assert = require("node:assert/strict");
const { start } = require("./support/loading-harness.cjs");

(async () => {
  const h = await start();
  const run = script => h.evaluate(`(async () => { ${script} })()`);
  const ready = () => h.waitFor('!document.body.classList.contains("app-auth-pending")', 20000);
  try {
    for (const width of [320, 375, 768, 1280, 1920]) {
      await h.viewport(width);
      for (const [query, expected] of [["delay=20", "cards"], ["empty=1", "empty"], ["fail=saved_services", "error"]]) {
        await h.open(`index.html?${query}#saved`);
        await ready();
        await h.waitFor('Boolean(document.querySelector("#saved-grid :is(.provider-card, .empty-card, [data-loading-retry])"))');
        assert.equal(await h.evaluate('document.querySelectorAll("#saved-grid .sk").length'), 0);
        assert.equal(await h.evaluate('document.querySelector("#saved-grid").hasAttribute("aria-busy")'), false);
        assert.ok(await h.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'));
        if (expected === "cards") assert.equal(await h.evaluate('document.querySelectorAll("#saved-grid .provider-card").length'), 2);
        if (expected === "empty") assert.ok(await h.evaluate('Boolean(document.querySelector("#saved-grid .empty-card"))'));
        if (expected === "error") assert.ok(await h.evaluate('Boolean(document.querySelector("#saved-grid [data-loading-retry]"))'));
      }
    }
    console.log("PASS direct Saved route resolves success, empty and failure at all five widths");

    await h.open('index.html?fail=provider_directory#home'); await ready();
    await h.waitFor('Boolean(document.querySelector("#marketplace-grid [data-loading-retry]"))');
    await run('window.__fake.failing.clear();document.querySelector("#marketplace-grid [data-loading-retry]").click()');
    await h.waitFor('document.querySelectorAll("#marketplace-grid .provider-card").length > 0');
    await h.open('index.html?fail=campus_request_directory#requests'); await ready();
    await h.waitFor('Boolean(document.querySelector("#request-board-grid [data-loading-retry]"))');
    await run('window.__fake.failing.clear();document.querySelector("#request-board-grid [data-loading-retry]").click()');
    await h.waitFor('Boolean(document.querySelector("#request-board-grid :is(.request-card, .empty-card)"))');
    assert.equal(await h.evaluate('document.querySelectorAll("[aria-busy=true]").length'), 0);
    console.log("PASS services and campus requests recover from a failed first load");

    await h.open('admin.html?admin=1'); await h.waitFor('document.body.classList.contains("admin-ready")', 20000);
    await run(`window.__queue=[];window.__from=adminClient.from;
      adminClient.from=table=>table==='support_tickets'?{select(){return this},in(){return this},order(){return this},limit(){return new Promise(done=>window.__queue.push(done))}}:window.__from(table);
      void fetchSupportTickets();void fetchSupportTickets();
      window.__ticket=message=>({data:[{id:message,user_id:'student',category:'Help',message,status:'open',created_at:new Date().toISOString()}],error:null});
      window.__queue[1](window.__ticket('new result'));`); await h.wait(30);
    await run('window.__queue[0](window.__ticket("old result"))'); await h.wait(30);
    assert.ok((await h.evaluate('document.querySelector("#support-ticket-rows").textContent')).includes('new result'));
    assert.ok(!(await h.evaluate('document.querySelector("#support-ticket-rows").textContent')).includes('old result'));
    console.log("PASS admin support queue ignores out-of-order responses");

    await run('window.__inlineExecuted=false;const script=document.createElement("script");script.textContent="window.__inlineExecuted=true";document.head.append(script)');
    assert.equal(await h.evaluate('window.__inlineExecuted'), false);
    assert.deepEqual(h.pageErrors, []);
    console.log("PASS CSP blocks inline scripts while app and Storyset code load without exceptions");
  } finally { await h.close(); }
})().catch(error => { console.error(error); process.exitCode=1; });
