// Runs the real frontend in Chrome with isolated local fixtures; never connects to Supabase.
// CHROME_PATH can override the installed browser. Screenshots are written to the OS temp folder.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { spawn } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const { builtReactFile } = require("./support/react-build.cjs");
const output = fs.mkdtempSync(path.join(os.tmpdir(), "skillflex-mobile-"));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const authFixture = `<script>
window.__authCalls=[];
window.__signupCalls=[];
window.__verifyCalls=[];
window.__recoveryVerifyCalls=[];
window.__googleOtpCalls=[];
window.__googleSignOutCalls=0;
window.__serverSessionSyncCalls=0;
window.__setSessionCalls=0;
window.skillflexRestoreSession=async()=>null;
window.syncSkillflexServerSession=async()=>{window.__serverSessionSyncCalls++;};
const originalAuthFetch=window.fetch.bind(window);
window.fetch=async(url,options)=>{
  if(url==="/api/auth/google-2fa"){
    window.__googleOtpCalls.push({body:JSON.parse(options.body),authorization:options.headers.authorization});
    return new Response(JSON.stringify({email:"student@example.test"}),{status:200,headers:{"content-type":"application/json"}});
  }
  if(url==="/api/auth/sign-up"){
    window.__signupCalls.push(JSON.parse(options.body));
    return new Response(JSON.stringify({message:"A six-digit verification code was sent to your email."}),{status:200,headers:{"content-type":"application/json"}});
  }
  if(url==="/api/auth/verify"){
    await new Promise(resolve=>setTimeout(resolve,500));
    if(window.sessionStorage.getItem("skillflex-google-otp-active")==="1"){
      window.__verifyCalls.push(JSON.parse(options.body));
      return new Response(JSON.stringify({provider:"google",session:{access_token:"verified-google-access",refresh_token:"verified-google-refresh"}}),{status:200,headers:{"content-type":"application/json"}});
    }
    if(window.__recoveringPassword){
      window.__recoveryVerifyCalls.push(JSON.parse(options.body));
      return new Response(JSON.stringify({recovery:true}),{status:200,headers:{"content-type":"application/json"}});
    }
    window.__verifyCalls.push(JSON.parse(options.body));
    const invalid=window.__verifyCalls.length===1;
    return new Response(JSON.stringify(invalid?{error:"That code doesn’t match."}:{session:{access_token:"fixture-access-token",refresh_token:"fixture-refresh-token"}}),{status:invalid?400:200,headers:{"content-type":"application/json"}});
  }
  return originalAuthFetch(url,options);
};
window.skillflexSupabase={auth:{onAuthStateChange(callback){window.__authStateChange=callback;},signUp:async(args)=>{window.__authCalls.push(args);return {data:{session:null}};},getSession:async()=>window.__googleSessionMissing?({data:{session:null},error:{message:"Auth session missing!"}}):({data:{session:{access_token:"google-access",refresh_token:"google-refresh",user:{id:"fixture",email:"student@example.test"}}},error:null}),setSession:async()=>{window.__setSessionCalls++;return {data:{session:{access_token:"verified-google-access",refresh_token:"verified-google-refresh",user:{id:"fixture",email:"student@example.test"}}},error:null};},signOut:async()=>{window.__googleSignOutCalls++;return {error:null};},signInWithOAuth:async(args)=>{window.__authCalls.push(args);return {};}}};
</script>`;
const recoveryFixture = `<script>
window.__recoveringPassword=true;
window.__recoveryRequests=[];
window.__passwordUpdateRequests=[];
window.__recoveryVerifyCalls=[];
const recoveryOriginalFetch=window.fetch.bind(window);
window.fetch=async(url,options={})=>{
  if(url==="/api/auth/verify"){
    window.__recoveryVerifyCalls.push(JSON.parse(options.body));
    return new Response(JSON.stringify({recovery:true}),{status:200,headers:{"content-type":"application/json"}});
  }
  if(url==="/api/auth/password-recovery"&&options.method==="POST"){
    window.__recoveryRequests.push(JSON.parse(options.body));
    return new Response(JSON.stringify({message:"If an account uses this email, a six-digit verification code has been sent."}),{status:200,headers:{"content-type":"application/json"}});
  }
  if(url==="/api/auth/password-recovery"&&options.method==="PUT"){
    window.__passwordUpdateRequests.push(JSON.parse(options.body));
    return new Response(JSON.stringify({message:"Password updated"}),{status:200,headers:{"content-type":"application/json"}});
  }
  if(url==="/api/auth/resend")return new Response(JSON.stringify({message:"A new code was sent."}),{status:200,headers:{"content-type":"application/json"}});
  return recoveryOriginalFetch(url,options);
};
</script>`;
const onboardingFixture = `<script>
window.syncSkillflexServerSession=async()=>{};
window.skillflexSupabase={auth:{getSession:async()=>({data:{session:{user:{id:"fixture",email:"student@example.test",app_metadata:{provider:"google"},user_metadata:{full_name:"Test Student"}}}}})},
from(){return {select(){return this;},eq(){return this;},single:async()=>({data:{full_name:"Test Student",university:"",skills:[],avatar_url:"",onboarding_completed:false}}),update(data){sessionStorage.setItem("onboarding-fixture",JSON.stringify(data));return this;}};}};
</script>`;
const server = http.createServer((req, res) => {
  const name = new URL(req.url, "http://localhost").pathname.slice(1) || "index.html";
  if (/^assets\/illustrations\/storyset\/[a-z-]+\.(svg|html)$/.test(name)) {
    try {
      res.setHeader("Content-Type", name.endsWith(".svg") ? "image/svg+xml" : "text/html");
      res.end(fs.readFileSync(path.join(root, name)));
    } catch { res.writeHead(404).end(); }
    return;
  }
  if (/^assets\/fonts\/[\w-]+\.woff2$/.test(name)) {
    try { res.setHeader("Content-Type", "font/woff2"); res.end(fs.readFileSync(path.join(root, name))); }
    catch { res.writeHead(404).end(); }
    return;
  }
  if (/^assets\/[\w-]+\.png$/.test(name)) {
    try {
      res.setHeader("Content-Type", "image/png");
      res.end(fs.readFileSync(path.join(root, name)));
    } catch { res.writeHead(404).end(); }
    return;
  }
  // React pages and their hashed assets come from the build (npm run build).
  const reactFile = builtReactFile(name);
  if (reactFile?.endsWith(".woff2")) { res.setHeader("Content-Type", "font/woff2"); res.end(fs.readFileSync(reactFile)); return; }
  if (!reactFile && !/^[\w-]+\.(html|css|js|svg)$/.test(name)) { res.writeHead(404).end(); return; }
  let content;
  try { content = fs.readFileSync(reactFile || path.join(root, name), "utf8"); }
  catch { res.writeHead(404).end(); return; }
  if (name.endsWith(".html")) {
    content = content.replace(/<script[^>]*src="(?:https:[^"]+|\/assets\/vendor\/supabase-js-[^"]+|supabase-config.js|supabase-client.js[^"]*)"[^>]*><\/script>/g, "");
    // React pages: an inline script runs before the deferred module entry. On
    // login and onboarding it goes last in <body>, after the classic scripts it replaces.
    if (name === "login.html") content = content.replace("</body>", `${authFixture}</body>`);
    if (name === "forgot-password.html") content = content.replace("</head>", `${recoveryFixture}</head>`);
    if (name === "onboarding.html") content = content.replace("</body>", `${onboardingFixture}</body>`);
  }
  if (name === "illustrations.js" && process.argv.includes("--illustrations-only")) {
    // Exercise the documented official-export configuration without shipping test artwork.
    content = content.replace('search: { slug:', 'search: { animatedFile: new URLSearchParams(location.search).has("export-test") ? "search.html" : null, slug:');
  }
  res.setHeader("Content-Type", name.endsWith(".css") ? "text/css" : name.endsWith(".js") ? "application/javascript" : name.endsWith(".svg") ? "image/svg+xml" : "text/html");
  res.end(content);
});

let chrome, socket;
async function main() {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const executable = process.env.CHROME_PATH || [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome", "/usr/bin/chromium",
  ].find(file => fs.existsSync(file));
  assert.ok(executable, "Set CHROME_PATH to an installed Chrome or Chromium browser.");
  chrome = spawn(executable, ["--headless", "--no-sandbox", "--disable-gpu", "--disable-software-rasterizer", "--in-process-gpu", "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=0", `--user-data-dir=${path.join(output, "browser")}`], { windowsHide: true, stdio: "ignore" });
  const portFile = path.join(output, "browser", "DevToolsActivePort");
  for (let i = 0; !fs.existsSync(portFile) && i < 150; i++) await wait(100);
  assert.ok(fs.existsSync(portFile), "Chrome did not start its isolated debugging endpoint.");
  const port = fs.readFileSync(portFile, "utf8").split(/\r?\n/)[0];
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let sequence = 0;
  const pending = new Map(), errors = [];
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    if (pending.has(message.id)) {
      const { resolve, reject, timer } = pending.get(message.id);
      clearTimeout(timer); pending.delete(message.id);
      if (message.error) reject(new Error(JSON.stringify(message.error))); else resolve(message.result);
    }
  };
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Timed out: ${method}`)); }, 15000);
    pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => {
    const result = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const navigate = async route => {
    await call("Page.navigate", { url: `${base}/${route}` });
    for (let i = 0; i < 100; i++) {
      const selector = route.startsWith("login") ? "#auth-submit" : route.startsWith("onboarding") ? "#onboarding-name" : "#marketplace-grid .provider-card";
      if (await evaluate(`document.readyState !== "loading" && !!document.querySelector(${JSON.stringify(selector)})`).catch(() => false)) break;
      await wait(50);
    }
    await wait(200);
  };
  const screenshot = async name => {
    await wait(200);
    const { data } = await call("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(output, `${name}.png`), Buffer.from(data, "base64"));
  };
  const checkWidth = async label => {
    assert.equal(await evaluate('document.querySelectorAll(".brand-logo").length'), 0, `${label}: brand logos are removed`);
    assert.equal(await evaluate('document.querySelector(".brand-name")?.textContent'), "Skill Flex", `${label}: text brand remains visible`);
    const dimensions = await evaluate(`({viewport:innerWidth, document:document.documentElement.scrollWidth, body:document.body.scrollWidth})`);
    assert.ok(dimensions.document <= dimensions.viewport + 1 && dimensions.body <= dimensions.viewport + 1, `${label}: horizontal overflow ${JSON.stringify(dimensions)}`);
    const duplicates = await evaluate(`Array.from(document.querySelectorAll('[id]')).map(e=>e.id).filter((id,i,all)=>all.indexOf(id)!==i)`);
    assert.deepEqual(duplicates, [], `${label}: duplicate IDs`);
  };
  const verifyOtpFlow = async () => {
    await navigate("login.html?mode=signup"); await checkWidth("390:signup");
    assert.equal(await evaluate('document.querySelector("#apple-signin")'), null, "Apple sign-in has been removed");
    assert.equal(await evaluate('document.querySelector("#confirm-password-field").hidden'), true);
    await screenshot("signup-390");
    await evaluate('document.querySelector("#auth-name").value="Test Student";document.querySelector("#auth-university").value="University of Ghana";document.querySelector("#auth-email").value="student@example.test";document.querySelector("#auth-password").value="test-password-123";document.querySelector("#auth-consent").click();document.querySelector("#auth-form").requestSubmit()');
    await wait(100);
    assert.equal(await evaluate('window.__signupCalls.length'), 1);
    assert.equal(await evaluate('"student_id_number" in window.__signupCalls[0]'), false);
    assert.equal(await evaluate('document.querySelector("#auth-otp").hidden'), false, "Signup immediately opens the OTP screen");
    assert.equal(await evaluate('document.querySelector("#otp-title").textContent'), "Verify your email");
    assert.equal(await evaluate('document.querySelectorAll(".auth-otp-inputs input").length'), 6, "Verification displays exactly six digit inputs");
    assert.equal(await evaluate('document.querySelector("#otp-submit").disabled'), true, "Verify remains disabled until six digits are entered");
    await checkWidth("390:otp");
    await call("Emulation.setDeviceMetricsOverride", { width: 320, height: 844, deviceScaleFactor: 1, mobile: true });
    await checkWidth("320:otp");
    await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    const pasteCode = async code => evaluate(`(()=>{const clipboard=new DataTransfer();clipboard.setData("text",${JSON.stringify(code)});document.querySelector('.auth-otp-inputs input').dispatchEvent(new ClipboardEvent("paste",{clipboardData:clipboard,bubbles:true,cancelable:true}));return Array.from(document.querySelectorAll(".auth-otp-inputs input"),input=>input.value).join("")})()`);
    assert.equal(await pasteCode("00a0000"), "000000", "Pasting accepts and distributes only numeric OTP digits");
    await evaluate('document.querySelector("#otp-form").requestSubmit()');
    await screenshot("otp-verifying-390");
    await wait(350);
    assert.equal(await evaluate('document.querySelector("#auth-otp").classList.contains("is-error")'), true, "A rejected code highlights and animates the OTP inputs");
    assert.equal(await evaluate('document.querySelector("#otp-message").textContent'), "That code doesn’t match.");
    assert.equal(await evaluate('document.querySelector("#otp-submit").disabled'), true, "A rejected code clears the digits for a fresh retry");
    await evaluate('document.querySelectorAll(".auth-otp-inputs input").forEach((input,index)=>{input.value=String(index+1);input.dispatchEvent(new Event("input",{bubbles:true}));})');
    await evaluate('document.querySelector("#otp-form").requestSubmit()');
    await wait(550);
    assert.equal(await evaluate('document.querySelector("#auth-otp").classList.contains("is-success")'), true, "A valid code shows the success state");
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".auth-otp-check")).display'), "block", "Success displays the animated checkmark");
    assert.equal(await evaluate('document.querySelector("#otp-submit .auth-submit-spinner").hidden'), true, "Success replaces the loading spinner");
    assert.deepEqual(await evaluate('window.__verifyCalls.map(call=>call.code)'), ["000000", "123456"]);
    let redirected = false;
    for (let attempt = 0; attempt < 15 && !redirected; attempt++) {
      await wait(100);
      redirected = await evaluate('location.pathname.endsWith("/index.html")');
    }
    assert.ok(redirected, "Successful verification redirects into the app");
  };
  const verifyPasswordRecoveryFlow = async () => {
    await navigate("forgot-password.html");
    await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await checkWidth("390:password-recovery");
    await evaluate('document.querySelector("#recovery-email").value="student@example.test";document.querySelector("#forgot-password-form").requestSubmit()');
    await wait(50);
    assert.equal(await evaluate('window.__recoveryRequests.length'), 1);
    assert.equal(await evaluate('window.__recoveryRequests[0].email'), "student@example.test");
    assert.equal(await evaluate('document.querySelectorAll(".recovery-otp-inputs input").length'), 6, "Password recovery uses six OTP inputs");
    assert.equal(await evaluate('document.querySelector("#recovery-verify").disabled'), true);
    const pasteRecoveryCode = async code => evaluate(`(()=>{const clipboard=new DataTransfer();clipboard.setData("text",${JSON.stringify(code)});document.querySelector('.recovery-otp-inputs input').dispatchEvent(new ClipboardEvent("paste",{clipboardData:clipboard,bubbles:true,cancelable:true}));return Array.from(document.querySelectorAll(".recovery-otp-inputs input"),input=>input.value).join("")})()`);
    assert.equal(await pasteRecoveryCode("654321"), "654321");
    assert.equal(await evaluate('document.querySelector("#recovery-verify").disabled'), false);
    await evaluate('document.querySelector("#recovery-code-form").requestSubmit()');
    await wait(400);
    assert.deepEqual(await evaluate('window.__recoveryVerifyCalls.map(call=>call.code)'), ["654321"]);
    assert.equal(await evaluate('document.querySelector("#new-password-form").hidden'), false, "Verified email advances to password selection");
    assert.equal(await evaluate('document.querySelector("#recovery-title").textContent'), "Set a new password");
    await evaluate('document.querySelector("#new-password").value="new-password-123";document.querySelector("#confirm-new-password").value="different-password";document.querySelector("#new-password-form").requestSubmit()');
    assert.equal(await evaluate('document.querySelector("#new-password-message").textContent'), "Your passwords do not match.");
    assert.equal(await evaluate('window.__passwordUpdateRequests.length'), 0, "Mismatched passwords are not sent");
    await evaluate('document.querySelector("#confirm-new-password").value="new-password-123";document.querySelector("#new-password-form").requestSubmit()');
    await wait(50);
    assert.deepEqual(await evaluate('window.__passwordUpdateRequests'), [{ password: "new-password-123" }]);
    assert.equal(await evaluate('document.querySelector("#new-password-message").classList.contains("success")'), true);
  };
  const verifyGoogleOtpFlow = async () => {
    await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await navigate("login.html");
    await evaluate("sessionStorage.clear()"); // Earlier flows leave a sign-in in progress.
    await navigate("login.html");
    await checkWidth("390:google-signin");
    await evaluate('document.querySelector("#auth-consent").click();document.querySelector("#google-signin").click()');
    assert.equal(await evaluate('window.__authCalls[0].provider'), "google");
    assert.equal(await evaluate('new URL(window.__authCalls[0].options.redirectTo).pathname.endsWith("/login.html")'), true);
    assert.equal(await evaluate('new URL(window.__authCalls[0].options.redirectTo).searchParams.get("skillflex-google-otp")'), "1", "OAuth callback preserves the Google verification flow");
    await evaluate('__authStateChange("SIGNED_IN",{access_token:"google-access",refresh_token:"google-refresh",expires_in:3600})');
    await wait(100);
    assert.equal(await evaluate('window.__googleOtpCalls.length'), 1);
    assert.equal(await evaluate('window.__googleOtpCalls[0].authorization'), "Bearer google-access");
    assert.equal(await evaluate('document.querySelector("#auth-otp").hidden'), false);
    assert.equal(await evaluate('document.querySelectorAll(".auth-otp-inputs input").length'), 6);
    await evaluate('window.__googleSessionMissing=true');
    await evaluate('(()=>{const clipboard=new DataTransfer();clipboard.setData("text","246810");document.querySelector(".auth-otp-inputs input").dispatchEvent(new ClipboardEvent("paste",{clipboardData:clipboard,bubbles:true,cancelable:true}));document.querySelector("#otp-form").requestSubmit()})()');
    await wait(550);
    assert.deepEqual(await evaluate('window.__verifyCalls.map(call=>call.code)'), ["246810"]);
    assert.equal(await evaluate('window.__serverSessionSyncCalls'), 1, "Successful OTP reuses and syncs the preserved Google session");
    assert.equal(await evaluate('window.__setSessionCalls'), 1, "Missing local auth state is restored from the server-verified session");
    assert.equal(await evaluate('window.__googleSignOutCalls'), 0, "Google session is not cleared before the OTP is verified");
    assert.equal(await evaluate('sessionStorage.getItem("skillflex-google-otp-active")'), null);
    await wait(600);
    assert.equal(await evaluate('location.pathname.endsWith("/index.html")'), true, "Verified Google user enters the app");
    await call("Emulation.setEmulatedMedia", { features: [] });
  };
  const verifyMissingGoogleSessionFeedback = async () => {
    await navigate("login.html?skillflex-google-otp=1");
    await wait(50);
    assert.equal(await evaluate('document.querySelector("#auth-message").textContent'), "Google sign-in returned without an authenticated session. Please try again.");
    assert.equal(await evaluate('sessionStorage.getItem("skillflex-google-otp-pending")'), null);
    assert.equal(await evaluate('new URL(location.href).searchParams.has("skillflex-google-otp")'), false);
  };
  const verifyStaleGoogleOtpCallback = async () => {
    await evaluate('window.__googleSessionMissing=false');
    await evaluate('sessionStorage.setItem("skillflex-google-otp-active","1")');
    await navigate("login.html?skillflex-google-otp=1");
    assert.equal(await evaluate('sessionStorage.getItem("skillflex-google-otp-active")'), null, "A new OAuth callback clears the stale active flag");
    await evaluate('sessionStorage.setItem("skillflex-google-otp-pending","1");__authStateChange("SIGNED_IN",{access_token:"google-access",refresh_token:"google-refresh",expires_in:3600})');
    await wait(100);
    assert.equal(await evaluate('sessionStorage.getItem("skillflex-google-otp-active")'), "1", "The active flag is restored only after starting a new challenge");
    assert.equal(await evaluate('window.__googleOtpCalls.length'), 1);
    assert.equal(await evaluate('document.querySelector("#auth-otp").hidden'), false, "A stale Google verification flag does not block the callback challenge");
    await evaluate('sessionStorage.removeItem("skillflex-google-otp-active");sessionStorage.removeItem("skillflex-google-otp-pending")');
  };
  await call("Page.enable"); await call("Runtime.enable"); await call("Network.enable");
  await call("Page.bringToFront");
  await call("Network.setBlockedURLs", { urls: ["*supabase.co*", "*supabase.in*", "*fonts.googleapis.com*", "*fonts.gstatic.com*"] });
  if (process.argv.includes("--otp-only")) {
    await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await verifyOtpFlow();
    assert.deepEqual(errors, [], "Uncaught browser errors");
    console.log(`Screenshots: ${output}`);
    console.log("PASS six-digit OTP flow: six inputs, sanitized paste, disabled state, incorrect-code retry, success feedback and redirect");
    return;
  }
  if (process.argv.includes("--recovery-only")) {
    await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await verifyPasswordRecoveryFlow();
    console.log("PASS password recovery: send code, verify six digits, reject mismatched passwords, and set a new password");
    return;
  }
  if (process.argv.includes("--google-only")) {
    await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await verifyGoogleOtpFlow();
    await verifyMissingGoogleSessionFeedback();
    await verifyStaleGoogleOtpCallback();
    console.log("PASS Google sign-in: OAuth, six-digit verification and preserved-session app entry");
    return;
  }
  if (process.argv.includes("--welcome-only")) {
    await require("./login-welcome-checks.cjs")({ call, evaluate, navigate, wait, screenshot, checkWidth });
    assert.deepEqual(errors, [], "Uncaught browser errors");
    console.log(`Screenshots: ${output}`);
    return;
  }
  await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await verifyOtpFlow();
  await navigate("login.html");
  assert.equal(await evaluate('document.querySelectorAll(".auth-social-buttons button").length'), 1);
  assert.ok(await evaluate('document.querySelector("#auth-consent").getClientRects().length>0'), "the policy checkbox is visible before anything is pressed");
  await evaluate('document.querySelector("#google-signin").click()');
  assert.equal(await evaluate('document.activeElement.id+" "+(document.querySelector("#google-signin").getBoundingClientRect().top-document.querySelector("#auth-consent").getBoundingClientRect().bottom<160)'), "auth-consent true", "the policy checkbox is right above the Google button");
  assert.equal(await evaluate('window.__authCalls.length'), 0);
  await evaluate('document.querySelector("#auth-consent").click();document.querySelector("#google-signin").click()');
  assert.equal(await evaluate('window.__authCalls[0].provider'), "google");
  assert.equal(await evaluate('new URL(window.__authCalls[0].options.redirectTo).pathname.endsWith("/login.html")'), true, "Google returns to the verification page before entering the app");
  await evaluate('__authStateChange("SIGNED_IN",{access_token:"google-access",refresh_token:"google-refresh",expires_in:3600})');
  await wait(100);
  assert.equal(await evaluate('window.__googleOtpCalls.length'), 1, "Google callback starts server-side email verification");
  assert.equal(await evaluate('window.__googleOtpCalls[0].authorization'), "Bearer google-access");
  assert.equal(await evaluate('document.querySelector("#auth-otp").hidden'), false, "Google users see the six-digit verification screen");
  await navigate("onboarding.html"); await checkWidth("390:onboarding");
  assert.equal(await evaluate('document.querySelector("#onboarding-name").value'), "Test Student");
  assert.equal(await evaluate('document.querySelector(".onboarding-extras").open'), false);
  await screenshot("onboarding-390");
  await evaluate('document.querySelector("#onboarding-campus").value="University of Ghana";document.querySelector("#onboarding-form").requestSubmit()');
  await wait(150);
  assert.equal(await evaluate('JSON.parse(sessionStorage.getItem("onboarding-fixture")).onboarding_completed'), true);
  assert.equal(await evaluate('JSON.parse(sessionStorage.getItem("onboarding-fixture")).university'), "University of Ghana");
  await verifyPasswordRecoveryFlow();
  await verifyGoogleOtpFlow();
  await verifyMissingGoogleSessionFeedback();
  await verifyStaleGoogleOtpCallback();
  await require("./login-welcome-checks.cjs")({ call, evaluate, navigate, wait, screenshot, checkWidth });
  assert.deepEqual(errors, [], "Uncaught browser errors");
  console.log("PASS sign-up and sign-in codes, Google verification, password recovery, onboarding and the login welcome panel");
  console.log(`Screenshots: ${output}`);
  await call("Browser.close").catch(() => {});
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  socket?.close(); chrome?.kill(); server.close();
});
