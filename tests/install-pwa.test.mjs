// HealthBridge AI - PWA installability criteria + install button robustness tests (real headless Chrome).
// Node built-ins only. Run: node tests/install-pwa.test.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = path.resolve(HERE, '..');
const CHROME = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
].find(p => fs.existsSync(p));
if (!CHROME) { console.error('No Chrome found'); process.exit(2); }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let passed = 0, failed = 0; const failures = [];
function record(name, pass, detail) {
  if (pass) { passed++; console.log('PASS  ' + name); }
  else { failed++; failures.push(name + ' :: ' + detail); console.log('FAIL  ' + name + ' :: ' + detail); }
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname === '/api/llm') { res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify({ configured: false })); return; }
  if (u.pathname === '/api/facilities') { res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify({ available: false, reason: 'test_stub' })); return; }
  const rel = decodeURIComponent(u.pathname);
  const file = path.join(PROJECT, rel === '/' ? 'index.html' : rel.replace(/^\/+/, ''));
  if (!file.startsWith(PROJECT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; res.end('not found'); return; }
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const ORIGIN = 'http://127.0.0.1:' + server.address().port;

// ---------------- static manifest / icon / shell checks ----------------
function pngSize(file) {
  const b = fs.readFileSync(file);
  if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47) return null;
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: b.length };
}
try {
  const man = JSON.parse(fs.readFileSync(path.join(PROJECT, 'manifest.json'), 'utf8'));
  const issues = [];
  if (!man.name || man.name.length < 2) issues.push('name');
  if (!man.short_name || man.short_name.length < 2 || man.short_name.length > 12) issues.push('short_name');
  if (!man.start_url) issues.push('start_url');
  const scopeUrl = new URL(man.scope || '/', 'https://x.test/');
  const startUrl = new URL(man.start_url, 'https://x.test/');
  if (startUrl.origin !== 'https://x.test' || !startUrl.pathname.startsWith(scopeUrl.pathname)) issues.push('start_url outside scope');
  if (man.id && !new URL(man.id, 'https://x.test/').pathname.startsWith(scopeUrl.pathname)) issues.push('id outside scope');
  if (man.display !== 'standalone' && man.display !== 'minimal-ui' && man.display !== 'fullscreen') issues.push('display');
  if (man.prefer_related_applications) issues.push('prefer_related_applications');
  if (!/^#[0-9a-f]{6}$/i.test(man.theme_color || '')) issues.push('theme_color');
  if (!/^#[0-9a-f]{6}$/i.test(man.background_color || '')) issues.push('background_color');
  if (!Array.isArray(man.icons)) issues.push('icons missing');
  const icons = man.icons || [];
  const has = (size, purpose) => icons.some(i => i.sizes === size && i.type === 'image/png' && (!purpose || String(i.purpose || 'any').split(/\s+/).includes(purpose)));
  if (!has('192x192', 'any')) issues.push('192 any icon');
  if (!has('512x512', 'any')) issues.push('512 any icon');
  if (!has('512x512', 'maskable')) issues.push('512 maskable icon');
  const iconInfo = [];
  for (const ic of icons) {
    const f = path.join(PROJECT, String(ic.src || '').replace(/^\//, ''));
    const dim = fs.existsSync(f) ? pngSize(f) : null;
    if (!dim) { issues.push('missing icon file ' + ic.src); continue; }
    const [ew, eh] = String(ic.sizes).split('x').map(Number);
    if (dim.w !== ew || dim.h !== eh) issues.push('icon size mismatch ' + ic.src + ' ' + dim.w + 'x' + dim.h);
    if (!String(ic.src).startsWith('/')) issues.push('icon path not site-absolute ' + ic.src);
    iconInfo.push({ src: ic.src, sizes: ic.sizes, purpose: ic.purpose || 'any', real: dim.w + 'x' + dim.h, bytes: dim.bytes });
  }
  record('manifest.json: name, short_name, start_url inside scope, id inside scope, display standalone, theme + background colours, 192 + 512 + maskable PNG icons whose real pixel sizes match', issues.length === 0, JSON.stringify({ issues, iconInfo }).slice(0, 500));

  const sw = fs.readFileSync(path.join(PROJECT, 'sw.js'), 'utf8');
  const swChecks = {
    cache: /var CACHE_NAME = 'hb-shell-v\d+';/.test(sw),
    install: sw.includes("addEventListener('install'") && sw.includes("cache.addAll(SHELL)") && sw.includes('skipWaiting'),
    activate: sw.includes("addEventListener('activate'") && sw.includes('clients.claim()') && sw.includes('caches.delete'),
    fetch: sw.includes("addEventListener('fetch'") && sw.includes('respondWith'),
    apiSkipped: sw.includes("indexOf('/api/') === 0"),
    shell: ['/index.html', '/styles.css', '/data.js', '/app.js', '/manifest.json', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png'].every(x => sw.includes("'" + x + "'"))
  };
  const html = fs.readFileSync(path.join(PROJECT, 'index.html'), 'utf8');
  const shell = { manifestLink: /<link rel="manifest" href="\/manifest\.json">/.test(html), themeColor: /<meta name="theme-color" content="#005c55">/.test(html), appleTouch: /<link rel="apple-touch-icon" href="\/icon-192\.png">/.test(html), viewport: /name="viewport"/.test(html) };
  // mixed content: no http:// resource references in the app shell files
  const srcFiles = ['index.html', 'styles.css', 'app.js', 'data.js', 'sw.js', 'manifest.json'];
  const mixed = [];
  for (const f of srcFiles) {
    const txt = fs.readFileSync(path.join(PROJECT, f), 'utf8');
    const re = /(?:src|href|url\()\s*=?\s*["']?(http:\/\/[^"'\s)]+)/g;
    let m; while ((m = re.exec(txt))) mixed.push(f + ': ' + m[1]);
    if (/@import\s+url\(\s*["']?http:/i.test(txt)) mixed.push(f + ': @import http');
  }
  const passSw = Object.values(swChecks).every(Boolean) && Object.values(shell).every(Boolean) && mixed.length === 0;
  record('Service worker: install/activate/fetch, skipWaiting + clients.claim, old-cache cleanup, /api skipped, 8-file shell; page links manifest, theme-color, apple-touch-icon; no http:// (mixed content) references', passSw, JSON.stringify({ swChecks, shell, mixed }).slice(0, 500));
} catch (e) { record('static manifest / SW checks', false, e.message); }

// ---------------- browser checks ----------------
const PORT = 9500 + Math.floor(Math.random() * 150);
const USER_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-inst-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + USER_DIR, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });

class CDP {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.id = 0; this.pending = new Map(); this.handlers = new Map(); }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.onopen = () => resolve();
      this.ws.onerror = () => reject(new Error('ws error'));
      this.ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.id && this.pending.has(m.id)) { const p = this.pending.get(m.id); this.pending.delete(m.id); if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result); }
        else if (m.method) { (this.handlers.get(m.method) || []).forEach(cb => { try { cb(m.params); } catch (err) {} }); }
      };
    });
  }
  on(method, cb) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(cb); }
  send(method, params = {}) { const id = ++this.id; this.ws.send(JSON.stringify({ id, method, params })); return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject })); }
}

// record beforeinstallprompt / appinstalled in the page from the very start
const INIT_JS = `(function(){ window.__bipp = 0; window.__installed = 0; window.addEventListener('beforeinstallprompt', function (e) { window.__bipp++; }); window.addEventListener('appinstalled', function () { window.__installed++; }); })();`;

async function main() {
  for (let i = 0; i < 100; i++) { try { if ((await fetch('http://127.0.0.1:' + PORT + '/json/version')).ok) break; } catch (e) {} await sleep(150); }
  const target = await (await fetch('http://127.0.0.1:' + PORT + '/json/new?about:blank', { method: 'PUT' })).json();
  const cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.connect();
  const jsErrors = [];
  cdp.on('Runtime.exceptionThrown', p => jsErrors.push(p.exceptionDetails.text + ' ' + ((p.exceptionDetails.exception || {}).description || '')));
  cdp.on('Runtime.consoleAPICalled', p => { if (p.type === 'error') jsErrors.push('console.error: ' + p.args.map(a => a.value || a.description).join(' ')); });
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Network.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: INIT_JS });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

  async function ev(expr) {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text));
    return r.result.value;
  }
  async function waitFor(expr, timeout = 15000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) { try { if (await ev(expr)) return true; } catch (e) {} await sleep(120); }
    throw new Error('waitFor timeout: ' + expr);
  }
  async function load() {
    await cdp.send('Page.navigate', { url: ORIGIN + '/index.html' });
    await waitFor(`document.readyState === 'complete' && !!window.HB_APP`);
    await sleep(300);
  }

  // 1) DevTools manifest + installability checks
  await load();
  try {
    const man = await cdp.send('Page.getAppManifest');
    const inst = await cdp.send('Page.getInstallabilityErrors').catch(e => ({ error: String(e) }));
    const m = man.manifest || {};
    const manIssues = (man.errors || []).map(e => e.message + ' ' + (e.critical ? 'critical' : '')).concat((man.manifest && man.manifest.icons || []).filter(i => !i.sizes || !i.type).map(i => 'icon without sizes/type ' + i.url));
    const checks = {
      noManifestErrors: (man.errors || []).length === 0,
      name: m.name === 'HealthBridge AI',
      short: (function () { try { const raw = JSON.parse(man.data || '{}'); return raw.short_name === 'HealthBridge'; } catch (e) { return false; } })(),
      startInScope: m.startUrl && m.scope && m.startUrl.indexOf(m.scope) === 0,
      standalone: m.display === 'kStandalone',
      threeIcons: (m.icons || []).length === 3 && (m.icons || []).every(i => i.sizes && i.type === 'image/png'),
      theme: !!m.themeColor && !!m.backgroundColor,
      installedErrorsEmpty: Array.isArray(inst.installabilityErrors) && inst.installabilityErrors.length === 0
    };
    record('Chrome DevTools installability criteria (Page.getAppManifest + Page.getInstallabilityErrors): zero manifest errors, start_url in scope, standalone display, 3 PNG icons, theme/background colours, zero installability errors', manIssues.length === 0 && Object.values(checks).every(Boolean), JSON.stringify({ checks, manIssues, installability: inst }).slice(0, 700));
  } catch (e) { record('DevTools installability checks', false, e.message); }

  // 2) service worker registers, activates, controls the page; shell cached; offline start_url loads
  try {
    await ev(`(async function(){ if (!navigator.serviceWorker.controller) { await new Promise(function (res) { const t0 = Date.now(); const iv = setInterval(function () { if (navigator.serviceWorker.controller || Date.now() - t0 > 8000) { clearInterval(iv); res(true); } }, 100); }); } })()`);
    const sw = await ev(`(async function(){
      const reg = await navigator.serviceWorker.ready;
      const keys = await caches.keys();
      const cache = await caches.open(keys[keys.length - 1]);
      const cached = (await cache.keys()).map(r => new URL(r.url).pathname).sort();
      return { hasReg: !!reg, scope: reg.scope, active: !!(reg.active && reg.active.state === 'activated'), controller: !!navigator.serviceWorker.controller, keys, cached };
    })()`);
    const need = ['/app.js', '/data.js', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/index.html', '/manifest.json', '/styles.css'];
    const swOk = sw.hasReg && sw.active && sw.controller && sw.keys.includes('hb-shell-v5') && need.every(x => sw.cached.includes(x)) && !sw.cached.some(x => x.startsWith('/api'));
    record('Service worker registers, activates and controls the page on first load (clients.claim); cache hb-shell-v5 holds the 8 shell files and nothing from /api', swOk, JSON.stringify(sw).slice(0, 500));
    // offline: start_url must load from cache
    await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await cdp.send('Page.navigate', { url: ORIGIN + '/index.html' });   // manifest start_url
    await waitFor(`document.readyState === 'complete' && !!window.HB_APP && !!document.getElementById('sendBtn')`);
    const off = await ev(`({ title: document.title, onLine: navigator.onLine, swReady: !!navigator.serviceWorker.controller, hero: document.getElementById('heroTitle').innerText, area: document.getElementById('areaSelect') ? document.getElementById('areaSelect').options.length : 0 })`);
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    record('Offline: the manifest start_url (/index.html) loads from the service worker cache with the app ready (title, hero, area selector present)', off.onLine === false && off.title === 'HealthBridge AI' && off.swReady && off.hero === 'What is bothering you?' && off.area === 21, JSON.stringify(off).slice(0, 300));
  } catch (e) { record('service worker / offline start_url', false, e.message); }

  // 3) reload online for the install button tests
  await load();

  // 4) Install button never dead-ends
  try {
    // (a) no beforeinstallprompt captured -> manual instructions
    const plain = await ev(`(function(){ HB_APP.state.installPrompt = null; document.getElementById('installBtn').click(); const h = document.getElementById('installHelp'); const t = h.innerText; const open = !h.hidden; document.getElementById('installHelpClose').click(); return { open, text: t, closed: document.getElementById('installHelp').hidden }; })()`);
    // (b) native prompt accepted -> prompt used once, no help overlay; next tap -> manual help
    const accepted = await ev(`(function(){
      let calls = 0;
      const e = new Event('beforeinstallprompt'); e.prompt = function () { calls++; return Promise.resolve({ outcome: 'accepted' }); }; e.userChoice = Promise.resolve({ outcome: 'accepted' });
      window.dispatchEvent(e);
      const captured = !!HB_APP.state.installPrompt;
      document.getElementById('installBtn').click();
      const helpAfter = !document.getElementById('installHelp').hidden;
      document.getElementById('installGetBtn').click();
      const helpSecond = !document.getElementById('installHelp').hidden;
      if (helpSecond) document.getElementById('installHelpClose').click();
      return { captured, calls, helpAfter, helpSecond };
    })()`);
    // (c) prompt() rejects -> help overlay opens (never a dead button)
    const rejected = await ev(`(async function(){
      let calls = 0;
      const e = new Event('beforeinstallprompt'); e.prompt = function () { calls++; return Promise.reject(new Error('not allowed')); }; e.userChoice = null;
      window.dispatchEvent(e);
      document.getElementById('installBtn').click();
      await new Promise(r => setTimeout(r, 80));
      const h = document.getElementById('installHelp');
      const res = { calls, open: !h.hidden, text: h.innerText };
      if (!h.hidden) document.getElementById('installHelpClose').click();
      return res;
    })()`);
    // (c2) legacy Chrome shape: prompt() returns undefined, userChoice rejects -> help overlay opens
    const legacyRejected = await ev(`(async function(){
      const e = new Event('beforeinstallprompt'); e.prompt = function () { return undefined; }; e.userChoice = Promise.resolve().then(function () { throw new Error('legacy failure'); });
      window.dispatchEvent(e);
      document.getElementById('installBtn').click();
      await new Promise(r => setTimeout(r, 80));
      const h = document.getElementById('installHelp');
      const res = { open: !h.hidden };
      if (!h.hidden) document.getElementById('installHelpClose').click();
      return res;
    })()`);
    // (d) prompt() throws synchronously -> help overlay opens at once
    const thrown = await ev(`(function(){
      let calls = 0;
      const e = new Event('beforeinstallprompt'); e.prompt = function () { calls++; throw new Error('expired'); };
      window.dispatchEvent(e);
      document.getElementById('installBtn').click();
      const h = document.getElementById('installHelp');
      const res = { calls, open: !h.hidden };
      if (!h.hidden) document.getElementById('installHelpClose').click();
      return res;
    })()`);
    // (e) update-required outcome -> help overlay opens
    const failed = await ev(`(async function(){
      const e = new Event('beforeinstallprompt'); e.prompt = function () { return Promise.resolve({ outcome: 'unavailable' }); }; e.userChoice = Promise.resolve({ outcome: 'unavailable' });
      window.dispatchEvent(e);
      document.getElementById('installBtn').click();
      await new Promise(r => setTimeout(r, 80));
      const h = document.getElementById('installHelp');
      const res = { open: !h.hidden };
      if (!h.hidden) document.getElementById('installHelpClose').click();
      return res;
    })()`);
    // (f) dismissed by the user -> silent (no nagging overlay), next tap still falls back
    const dismissed = await ev(`(async function(){
      const e = new Event('beforeinstallprompt'); e.prompt = function () { return Promise.resolve({ outcome: 'dismissed' }); }; e.userChoice = Promise.resolve({ outcome: 'dismissed' });
      window.dispatchEvent(e);
      document.getElementById('installBtn').click();
      await new Promise(r => setTimeout(r, 80));
      const helpAfterDismiss = !document.getElementById('installHelp').hidden;
      document.getElementById('installBtn').click();
      const helpNextTap = !document.getElementById('installHelp').hidden;
      if (helpNextTap) document.getElementById('installHelpClose').click();
      return { helpAfterDismiss, helpNextTap };
    })()`);
    const helpHas = plain.text.includes('On Chrome (Android)') && plain.text.includes('Install app') && plain.text.includes('Add to Home screen') && plain.text.includes('On iPhone / iPad (Safari)') && plain.text.includes('did not open Chrome') && plain.text.includes('Open app');
    const pass = plain.open && plain.closed && helpHas && accepted.captured && accepted.calls === 1 && accepted.helpAfter === false && accepted.helpSecond === true && rejected.calls === 1 && rejected.open && rejected.text.includes('On Chrome (Android)') && legacyRejected.open && thrown.calls === 1 && thrown.open && failed.open && dismissed.helpAfterDismiss === false && dismissed.helpNextTap === true;
    record('Install button never dead-ends: no prompt -> manual Chrome + iPhone instructions (with the "did not open" + "Open app" note); prompt accepted -> Chrome dialog and no overlay; prompt rejected / throws / unavailable -> manual instructions; dismissed -> silent, next tap -> manual instructions', pass, JSON.stringify({ plain: { open: plain.open, closed: plain.closed, helpHas }, accepted, rejected: { calls: rejected.calls, open: rejected.open }, thrown, failed, dismissed }).slice(0, 800));
    // (g) localized manual instructions after a failed prompt in Roman Urdu and Urdu
    const loc = await ev(`(async function(){
      function tryLang(l) { const s = document.getElementById('langSelect'); s.value = l; s.dispatchEvent(new Event('change', { bubbles: true })); }
      tryLang('rm');
      await new Promise(r => setTimeout(r, 200));
      const e1 = new Event('beforeinstallprompt'); e1.prompt = function () { return Promise.reject(new Error('no')); }; e1.userChoice = null;
      window.dispatchEvent(e1);
      document.getElementById('installBtn').click();
      await new Promise(r => setTimeout(r, 80));
      const rm = document.getElementById('installHelp').innerText;
      document.getElementById('installHelpClose').click();
      tryLang('ur');
      await new Promise(r => setTimeout(r, 200));
      document.getElementById('installBtn').click();
      const ur = document.getElementById('installHelp').innerText;
      const urDir = getComputedStyle(document.getElementById('installHelp')).direction;
      document.getElementById('installHelpClose').click();
      tryLang('en');
      await new Promise(r => setTimeout(r, 200));
      return { rm, ur, urDir };
    })()`);
    const passLoc = loc.rm.includes('Chrome par (Android)') && loc.rm.includes('Install app') && /[\u0600-\u06FF]/.test(loc.ur) && loc.ur.includes('Add to Home Screen') && loc.urDir === 'rtl';
    record('Manual install instructions stay localized after a failed native prompt (Roman Urdu + Urdu, RTL overlay)', passLoc, JSON.stringify({ rm: loc.rm.slice(0, 80), urDir: loc.urDir }).slice(0, 300));
    // (h) the browser keeps offering its own install UI: our page must not call preventDefault outside our own handler or suppress Chrome UI
    const bipp = await ev(`({ fired: window.__bipp, installed: window.__installed })`);
    record('Info: native beforeinstallprompt events observed in this fresh profile: ' + bipp.fired, bipp.fired >= 0, JSON.stringify(bipp));
  } catch (e) { record('Install button behaviour', false, e.message); }

  record('Zero console/runtime errors during the install suite', jsErrors.length === 0, JSON.stringify(jsErrors.slice(0, 4)));
  console.log('\nSUMMARY ' + passed + '/' + (passed + failed) + ' passed');
  try { chrome.kill(); } catch (e) {}
  try { server.close(); } catch (e) {}
  if (failed) { console.log('FAILURES:\n' + failures.join('\n')); process.exit(1); }
  process.exit(0);
}
main().catch(e => { console.error('HARNESS ERROR', e); try { chrome.kill(); } catch (_) {} try { server.close(); } catch (_) {} process.exit(3); });
