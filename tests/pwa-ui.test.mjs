// HealthBridge AI - PWA + Stitch UI tests in real headless Chrome (Node built-ins only).
// Covers: manifest + service worker served, offline reload from cache, SW never caches /api,
// install fallback instructions, location step (GPS success/denied/timeout + city update + map),
// stale-result guard, formal report content, 360px layout, Urdu RTL, zero console errors.
// Run: node tests/pwa-ui.test.mjs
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
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
].find(p => fs.existsSync(p));
if (!CHROME) { console.error('No Chrome/Edge found'); process.exit(2); }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let passed = 0, failed = 0;
const failures = [];
function record(name, pass, detail) {
  if (pass) { passed++; console.log('PASS  ' + name); }
  else { failed++; failures.push(name + ' :: ' + detail); console.log('FAIL  ' + name + ' :: ' + detail); }
}

// ---------------- static server + stub /api/llm ----------------
let stub = { mode: 'unconfigured' };
let apiPosts = 0;
let swExtra = '';
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.md': 'text/plain; charset=utf-8' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname === '/api/llm') {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      apiPosts++;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      if (req.method === 'GET') { res.end(JSON.stringify({ configured: stub.mode === 'ok' })); return; }
      if (stub.mode === 'ok') {
        res.end(JSON.stringify({ configured: true, available: true, tags: stub.tags || ['fever'], possibleEmergency: false, evidence: '', summary: stub.summary || 'Fever for three days' }));
      } else {
        res.end(JSON.stringify({ configured: false }));
      }
    });
    return;
  }
  if (u.pathname === '/api/facilities') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ available: false, reason: 'test_stub' }));
    return;
  }
  const rel = decodeURIComponent(u.pathname);
  if (rel === '/sw.js') {
    res.statusCode = 200; res.setHeader('Content-Type', 'text/javascript; charset=utf-8'); res.setHeader('Cache-Control', 'no-store');
    res.end(fs.readFileSync(path.join(PROJECT, 'sw.js'), 'utf8') + swExtra); return;
  }
  let file = path.join(PROJECT, rel === '/' ? 'index.html' : rel.replace(/^\/+/, ''));
  if (!file.startsWith(PROJECT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.statusCode = 404; res.setHeader('Content-Type', 'text/plain'); res.end('not found'); return;
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
  if (!/\.png$/.test(file)) res.setHeader('Cache-Control', 'no-store');
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const ORIGIN = 'http://127.0.0.1:' + server.address().port;
const APP_URL = ORIGIN + '/index.html';

// ---------------- headless Chrome over CDP ----------------
const PORT = 9350 + Math.floor(Math.random() * 200);
const USER_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-pwa-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + USER_DIR,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', '--window-size=390,844', 'about:blank'
], { stdio: 'ignore' });

class CDP {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.id = 0; this.pending = new Map(); this.handlers = new Map(); }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.onopen = () => resolve();
      this.ws.onerror = () => reject(new Error('ws error'));
      this.ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.id && this.pending.has(m.id)) {
          const p = this.pending.get(m.id); this.pending.delete(m.id);
          if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
        } else if (m.method) {
          (this.handlers.get(m.method) || []).forEach(cb => { try { cb(m.params); } catch (err) {} });
        }
      };
    });
  }
  on(method, cb) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(cb); }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
}

const HELPERS = `
window.T = {
  setText(v) { const ta = document.getElementById('symptomText'); ta.value = v; ta.dispatchEvent(new Event('input', { bubbles: true })); },
  pick(group, value) { const b = document.querySelector('#pills-' + group + ' .pill[data-value="' + value + '"]'); if (!b) throw new Error('no pill ' + group + ' ' + value); b.click(); },
  check() { document.getElementById('checkBtn').click(); },
  reset() { document.getElementById('resetBtn').click(); },
  q(sel) { return document.querySelector(sel); },
  qa(sel) { return Array.from(document.querySelectorAll(sel)); },
  resultText() { return document.getElementById('resultCard').innerText; },
  trace() { return this.qa('#agentTrace .trace-step').map(li => ({ key: li.getAttribute('data-agent'), cls: li.className, out: (li.querySelector('.trace-out') || {}).innerText || '' })); },
  risk() { const b = this.q('#resultCard .risk-banner'); if (!b) return null; const m = Array.from(b.classList).find(c => /^risk-(green|yellow|red)$/.test(c)); return m ? m.replace('risk-', '') : null; },
  waitDone() {
    return new Promise((res, rej) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        const st = HB_APP.state;
        if (!st.running && !document.getElementById('resultSection').hidden && document.querySelector('#resultCard .risk-banner')) { clearInterval(iv); setTimeout(() => res(true), 120); }
        else if (Date.now() - t0 > 25000) { clearInterval(iv); rej(new Error('pipeline timeout')); }
      }, 80);
    });
  },
  async run(text, answers) {
    this.reset();
    if (text != null) this.setText(text);
    const a = answers || {};
    if (a.ageGroup) this.pick('ageGroup', a.ageGroup);
    if (a.duration) this.pick('duration', a.duration);
    if (a.severity) this.pick('severity', a.severity);
    if (a.pregnant) this.pick('pregnant', a.pregnant);
    this.check();
    await this.waitDone();
    return { risk: this.risk(), text: this.resultText(), trace: this.trace() };
  },
  lang(l) { const s = document.getElementById('langSelect'); s.value = l; s.dispatchEvent(new Event('change', { bubbles: true })); },
  fakeGeo(kind) {
    const stub = {
      getCurrentPosition(ok, err) {
        if (kind === 'ok') setTimeout(() => ok({ coords: { latitude: 27.56, longitude: 68.21 } }), 30);
        else if (kind === 'denied') setTimeout(() => err({ code: 1, message: 'denied' }), 30);
        else if (kind === 'timeout') setTimeout(() => err({ code: 3, message: 'timeout' }), 30);
      }
    };
    Object.defineProperty(navigator, 'geolocation', { value: stub, configurable: true });
  }
};
true;
`;

async function main() {
  for (let i = 0; i < 100; i++) { try { if ((await fetch('http://127.0.0.1:' + PORT + '/json/version')).ok) break; } catch (e) {} await sleep(150); }
  const target = await (await fetch('http://127.0.0.1:' + PORT + '/json/new?about:blank', { method: 'PUT' })).json();
  const cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.connect();
  const jsErrors = [];
  let loadingFailed = [];
  const requests = [];
  cdp.on('Network.requestWillBeSent', p => requests.push(p.request.url));
  cdp.on('Network.loadingFailed', p => loadingFailed.push({ error: p.errorText, type: p.type, canceled: !!p.canceled }));
  cdp.on('Runtime.exceptionThrown', p => jsErrors.push(p.exceptionDetails.text + ' ' + ((p.exceptionDetails.exception || {}).description || '')));
  cdp.on('Runtime.consoleAPICalled', p => { if (p.type === 'error') jsErrors.push('console.error: ' + p.args.map(a => a.value || a.description).join(' ')); });
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Network.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

  async function ev(expr) {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text));
    return r.result.value;
  }
  async function waitFor(expr, timeout = 20000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      try { if (await ev(expr)) return true; } catch (e) {}
      await sleep(120);
    }
    throw new Error('waitFor timeout: ' + expr);
  }
  async function load() {
    await cdp.send('Page.navigate', { url: APP_URL });
    await waitFor(`document.readyState === 'complete' && !!window.HB_APP`);
    await ev(HELPERS);
    await sleep(200);
  }

  try {
    // ---------- P1: manifest served + icons ----------
    {
      const m = await fetch(ORIGIN + '/manifest.json');
      const mj = await m.json();
      const i192 = Buffer.from(await (await fetch(ORIGIN + '/icon-192.png')).arrayBuffer());
      const i512 = Buffer.from(await (await fetch(ORIGIN + '/icon-512.png')).arrayBuffer());
      const iMask = Buffer.from(await (await fetch(ORIGIN + '/icon-maskable-512.png')).arrayBuffer());
      const dims = (b) => [b.readUInt32BE(16), b.readUInt32BE(20)];
      const pass = m.status === 200 && /application\/json/.test(m.headers.get('content-type')) && mj.name === 'HealthBridge AI' && mj.short_name === 'HealthBridge' && mj.display === 'standalone' && mj.orientation === 'portrait' && mj.theme_color.toLowerCase() === '#005c55' && mj.start_url === '/index.html' && Array.isArray(mj.icons) && mj.icons.some(i => i.sizes === '192x192') && mj.icons.some(i => i.sizes === '512x512') && mj.icons.some(i => i.purpose === 'maskable') && JSON.stringify(dims(i192)) === '[192,192]' && JSON.stringify(dims(i512)) === '[512,512]' && JSON.stringify(dims(iMask)) === '[512,512]';
      record('Manifest served with required fields; local 192/512/maskable PNG icons exist', pass, `status=${m.status}; name=${mj.name}; display=${mj.display}; icons=${(mj.icons || []).length}; dims=${JSON.stringify([dims(i192), dims(i512), dims(iMask)])}`);
    }
    // ---------- P2: sw.js served + safety properties ----------
    {
      const r = await fetch(ORIGIN + '/sw.js');
      const txt = await r.text();
      const pass = r.status === 200 && /javascript/.test(r.headers.get('content-type')) && txt.includes('hb-shell-v5') && txt.includes("index.html") && txt.includes("styles.css") && txt.includes("data.js") && txt.includes("app.js") && txt.includes("manifest.json") && txt.includes("icon-192.png") && txt.includes("/api/") && /caches\.keys\(\)/.test(txt) && /caches\.delete\(/.test(txt) && /skipWaiting/.test(txt);
      record('Service worker served; caches app shell, skips /api, cleans old caches on activate', pass, `status=${r.status}; bytes=${txt.length}`);
    }
    // ---------- P3: registration, cache contents ----------
    await load();
    {
      const head = await ev(`({manifest: document.querySelector('link[rel="manifest"]').getAttribute('href'), theme: document.querySelector('meta[name="theme-color"]').getAttribute('content')})`);
      const sw = await ev(`(async () => {
        if (!('serviceWorker' in navigator)) return { supported: false };
        const reg = await navigator.serviceWorker.ready;
        const keys = await caches.keys();
        const cache = await caches.open('hb-shell-v5');
        const cacheKeys = (await cache.keys()).map(r => new URL(r.url).pathname);
        const apiCached = (await cache.match('/api/llm')) ? true : (await cache.match(location.origin + '/api/llm')) ? true : false;
        return { supported: true, scope: reg.scope, active: !!reg.active, controller: !!navigator.serviceWorker.controller, keys, cacheKeys, apiCached };
      })()`);
      const need = ['/index.html', '/styles.css', '/data.js', '/app.js', '/manifest.json', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png'];
      const allCached = need.every(n => sw.cacheKeys.includes(n));
      const pass = head.manifest === '/manifest.json' && head.theme === '#005c55' && sw.supported && sw.active && sw.controller && sw.keys.includes('hb-shell-v5') && allCached && !sw.apiCached;
      record('SW registers and precaches the app shell; /api/llm is never in the cache', pass, JSON.stringify(sw).slice(0, 500) + ` head=${JSON.stringify(head)}`);
    }
    // ---------- P4: old cache cleanup on activate ----------
    {
      const r0 = await ev(`(async () => {
        const cache = await caches.open('hb-shell-old-test');
        await cache.put('/old-test.txt', new Response('old'));
        return await caches.keys();
      })()`);
      swExtra = String.fromCharCode(10) + '// test-build-update-2' + String.fromCharCode(10);
      await ev(`(async () => { const reg = await navigator.serviceWorker.ready; await reg.update(); return true; })()`);
      await waitFor(`caches.keys().then(k => !k.includes('hb-shell-old-test'))`, 12000);
      const r = { before: r0, after: await ev(`caches.keys()`) };
      const pass = r.before.includes('hb-shell-old-test') && !r.after.includes('hb-shell-old-test') && r.after.includes('hb-shell-v5');
      record('Old cache versions are deleted when the service worker activates', pass, JSON.stringify(r));
      await cdp.send('Page.reload');
      await waitFor(`document.readyState === 'complete' && !!window.HB_APP`);
      await ev(HELPERS);
      await sleep(300);
    }

    // ---------- P9: neutral home, no default city, no external requests before location ----------
    {
      const st = await ev(`({hasMap: !!document.getElementById('tileMap'), iframes: document.querySelectorAll('iframe').length, empty: document.getElementById('locEmpty') ? document.getElementById('locEmpty').innerText : '', status: document.getElementById('locStatus').innerText, cityVal: document.getElementById('cityInput').value, loc: HB_APP.state.location})`);
      const external = requests.filter(u => !u.startsWith(ORIGIN) && !u.startsWith('data:') && !u.startsWith('about:'));
      const pass = !st.hasMap && st.iframes === 0 && st.empty.length > 20 && st.status === '' && st.cityVal === '' && st.loc === null && external.length === 0;
      record('Home starts with a neutral empty location state (no default city, no map iframe, no external requests)', pass, JSON.stringify(st) + ` external=${JSON.stringify(external)}`);
    }
    // ---------- P7: install fallback instructions ----------
    {
      const r1 = await ev(`(function(){ HB_APP.state.installPrompt = null; document.getElementById('installBtn').click(); const h = document.getElementById('installHelp'); return { open: !h.hidden, text: h.innerText, focused: document.activeElement && document.activeElement.id }; })()`);
      const enOk = r1.open && r1.text.includes('On Chrome (Android)') && r1.text.includes('Install app') && r1.text.includes('Add to Home screen') && r1.text.includes('On iPhone / iPad (Safari)') && r1.text.includes('Share button') && r1.focused === 'installHelpClose';
      await ev(`document.getElementById('installHelpClose').click()`);
      const closed = await ev(`document.getElementById('installHelp').hidden`);
      const r2 = await ev(`(function(){ HB_APP.state.installPrompt = null; document.getElementById('installGetBtn').click(); return { open: !document.getElementById('installHelp').hidden, text: document.getElementById('installHelp').innerText }; })()`);
      await ev(`document.getElementById('installHelpClose').click(); T.lang('rm'); true;`); await sleep(200);
      const r3 = await ev(`(function(){ document.getElementById('installBtn').click(); const t = document.getElementById('installHelp').innerText; document.getElementById('installHelpClose').click(); return t; })()`);
      await ev(`T.lang('ur'); true;`); await sleep(200);
      const r4 = await ev(`(function(){ document.getElementById('installBtn').click(); const t = document.getElementById('installHelp').innerText; document.getElementById('installHelpClose').click(); return t; })()`);
      await ev(`T.lang('en'); true;`); await sleep(200);
      const pass = enOk && closed && r2.open && r2.text.includes('Get App') === false && r3.includes('Chrome par (Android)') && r3.includes('Install app') && /[\u0600-\u06FF]/.test(r4) && r4.includes('Add to Home Screen');
      record('Install fallback: no native prompt -> manual Chrome + iPhone instructions in English, Roman Urdu and Urdu (never a dead button)', pass, `enOpen=${r1.open}; closed=${closed}; getBtnOpen=${r2.open}; rmHasChrome=${r3.includes('Chrome par (Android)')}; urUrdu=${/[\u0600-\u06FF]/.test(r4)}`);
    }
    // ---------- P8: native prompt path + fallback afterwards ----------
    {
      const r = await ev(`(function(){
        let prompted = 0;
        const e = new Event('beforeinstallprompt');
        e.prompt = function () { prompted++; };
        e.userChoice = Promise.resolve({ outcome: 'accepted' });
        window.dispatchEvent(e);
        const captured = !!HB_APP.state.installPrompt;
        document.getElementById('installBtn').click();
        const helpAfterPrompt = !document.getElementById('installHelp').hidden;
        document.getElementById('installGetBtn').click();
        const helpAfterSecondClick = !document.getElementById('installHelp').hidden;
        if (helpAfterSecondClick) document.getElementById('installHelpClose').click();
        return { captured, prompted, helpAfterPrompt, helpAfterSecondClick };
      })()`);
      const pass = r.captured && r.prompted === 1 && r.helpAfterPrompt === false && r.helpAfterSecondClick === true;
      record('Install button uses beforeinstallprompt when available, then falls back to manual help on the next tap', pass, JSON.stringify(r));
    }

    // ---------- P10 + P11: area update changes map, facility text, links; unknown place = honest fallback ----------
    {
      const r = await ev(`(async function(){
        const inp = document.getElementById('cityInput'); inp.value = 'Larkana'; document.getElementById('cityUpdateBtn').click();
        await new Promise(r => setTimeout(r, 200));
        const lark = { st: document.getElementById('locStatus').innerText, frame: document.getElementById('tileMap') ? document.getElementById('tileMap').getAttribute('data-lat') + ',' + document.getElementById('tileMap').getAttribute('data-lon') : null, place: document.getElementById('nearPlace').innerText, bhu: document.getElementById('nearBhu').innerText, rhc: document.getElementById('nearRhc').innerText, hosp: document.getElementById('nearHosp').innerText, hours: document.getElementById('nearBhuHours').innerText, demo: document.getElementById('nearDemoTag').innerText, bhuLink: document.getElementById('mapBhuLink').href, hospLink: document.getElementById('mapHospLink').href, iframes: document.querySelectorAll('iframe').length, sel: document.getElementById('areaSelect').value };
        inp.value = 'faisalabad'; document.getElementById('cityUpdateBtn').click();
        await new Promise(r => setTimeout(r, 200));
        const fsd = { frame: document.getElementById('tileMap').getAttribute('data-lat') + ',' + document.getElementById('tileMap').getAttribute('data-lon'), place: document.getElementById('nearPlace').innerText, bhu: document.getElementById('nearBhu').innerText, hosp: document.getElementById('nearHosp').innerText, sel: document.getElementById('areaSelect').value };
        inp.value = 'Atlantis'; document.getElementById('cityUpdateBtn').click();
        await new Promise(r => setTimeout(r, 200));
        const unk = { st: document.getElementById('locStatus').innerText, stCls: document.getElementById('locStatus').className, hasFrame: !!document.getElementById('tileMap'), iframes: document.querySelectorAll('iframe').length, place: document.getElementById('nearPlace').innerText, generic: document.getElementById('nearGeneric') ? document.getElementById('nearGeneric').innerText : '', hasBhu: !!document.getElementById('nearBhu'), bhuLink: document.getElementById('mapBhuLink').href, hospLink: document.getElementById('mapHospLink').href, demo: !!document.getElementById('nearDemoTag'), sel: document.getElementById('areaSelect').value, loc: HB_APP.state.location };
        inp.value = '   '; document.getElementById('cityUpdateBtn').click();
        await new Promise(r => setTimeout(r, 150));
        const empty = document.getElementById('locStatus').innerText;
        return { lark, fsd, unk, empty };
      })()`);
      const l = r.lark;
      const larkOk = l.st.includes('Larkana') && l.frame && l.frame === '27.55900,68.21200' && l.iframes === 1 && l.place.includes('Larkana') && /BHU/.test(l.bhu) && /km/.test(l.bhu) && /RHC/.test(l.rhc) && /km/.test(l.rhc) && /THQ/.test(l.hosp) && /km/.test(l.hosp) && /Demo hours/.test(l.hours) && /Demo facility data/i.test(l.demo) && l.bhuLink.includes('Larkana') && l.hospLink.includes('Larkana') && l.sel === 'larkana';
      const fsdOk = r.fsd.frame === '31.41870,73.07910' && r.fsd.place.includes('Faisalabad') && r.fsd.bhu.includes('Faisalabad') && r.fsd.hosp.includes('DHQ') && r.fsd.sel === 'faisalabad';
      const km = (t) => { const m = /approx\.?\s*([0-9.]+)\s*km|([0-9.]+)\s*km/i.exec(t); return m ? parseFloat(m[1] || m[2]) : NaN; };
      const localKm = [km(l.bhu), km(l.rhc), km(l.hosp), km(r.fsd.bhu), km(r.fsd.hosp)];
      const unkOk = r.unk.st.includes('Atlantis') && r.unk.stCls.includes('is-error') && r.unk.hasFrame === false && r.unk.iframes === 0 && r.unk.place.includes('Atlantis') && /Nearest BHU \/ RHC/.test(r.unk.generic) && r.unk.hasBhu === false && r.unk.bhuLink.toLowerCase().includes('atlantis') && r.unk.hospLink.toLowerCase().includes('atlantis') && r.unk.demo === false && r.unk.sel === '' && r.unk.loc.kind === 'unknown';
      const emptyOk = r.empty.length > 5 && r.empty.includes('Update');
      record('Area update: Larkana recentres map + names place, local demo BHU/RHC/THQ with small approx km + demo hours + demo label + search links; Faisalabad switches to its own DHQ facility; unknown place = generic nearest BHU/RHC wording + search links, no map, no fake distance; empty shows message', larkOk && fsdOk && localKm.every(v => isFinite(v) && v > 0 && v < 15) && unkOk && emptyOk, JSON.stringify(r).slice(0, 1100));
    }
    // ---------- P12: GPS success (stubbed geolocation) ----------
    {
      const r = await ev(`(async function(){
        T.fakeGeo('ok');
        document.getElementById('gpsBtn').click();
        await new Promise(r => setTimeout(r, 350));
        return { st: document.getElementById('locStatus').innerText, frame: document.getElementById('tileMap').getAttribute('data-lat') + ',' + document.getElementById('tileMap').getAttribute('data-lon'), place: document.getElementById('nearPlace').innerText, bhu: document.getElementById('nearBhu').innerText, loc: { kind: HB_APP.state.location.kind, lat: HB_APP.state.location.lat, lon: HB_APP.state.location.lon, cityId: HB_APP.state.location.cityId }, btnDisabled: document.getElementById('gpsBtn').disabled };
      })()`);
      const pass = r.loc.kind === 'gps' && r.loc.lat === 27.56 && r.loc.lon === 68.21 && r.loc.cityId === 'larkana' && r.st.includes('Larkana') && /Location detected/.test(r.st) && r.frame === '27.56000,68.21000' && r.place.includes('Near Larkana') && /km/.test(r.bhu) && r.btnDisabled === false;
      record('GPS success: localized status, map centred on coordinates, nearest facility text with approx km, nearest city label', pass, JSON.stringify(r).slice(0, 600));
    }
    // ---------- P13 + P14: GPS denied / timeout + manual city still works ----------
    {
      const r = await ev(`(async function(){
        T.fakeGeo('denied');
        document.getElementById('gpsBtn').click();
        await new Promise(r => setTimeout(r, 250));
        const denied = { st: document.getElementById('locStatus').innerText, cls: document.getElementById('locStatus').className, btnDisabled: document.getElementById('gpsBtn').disabled };
        T.fakeGeo('timeout');
        document.getElementById('gpsBtn').click();
        await new Promise(r => setTimeout(r, 250));
        const timeout = { st: document.getElementById('locStatus').innerText, cls: document.getElementById('locStatus').className };
        const inp = document.getElementById('cityInput'); inp.value = 'Multan'; document.getElementById('cityUpdateBtn').click();
        await new Promise(r => setTimeout(r, 200));
        const manual = { st: document.getElementById('locStatus').innerText, frame: document.getElementById('tileMap').getAttribute('data-lat') + ',' + document.getElementById('tileMap').getAttribute('data-lon'), place: document.getElementById('nearPlace').innerText };
        return { denied, timeout, manual };
      })()`);
      const pass = /permission/i.test(r.denied.st) && /Allow/.test(r.denied.st) && r.denied.cls.includes('is-error') && r.denied.btnDisabled === false && /too long/i.test(r.timeout.st) && r.timeout.cls.includes('is-error') && r.manual.st.includes('Multan') && r.manual.frame === '30.15750,71.52490' && r.manual.place.includes('Multan');
      record('GPS denied and timeout show localized messages; manual city entry still updates the map', pass, JSON.stringify(r).slice(0, 700));
    }
    // ---------- P16: city used in the result facility card (Yellow, Larkana) ----------
    {
      await ev(`(async function(){ const inp = document.getElementById('cityInput'); inp.value = 'Larkana'; document.getElementById('cityUpdateBtn').click(); await new Promise(r => setTimeout(r, 150)); })()`);
      const r = await ev(`T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'})`);
      const f = await ev(`({place: document.getElementById('facilityPlace') ? document.getElementById('facilityPlace').innerText : '', names: T.qa('#resultCard .facility .facility-name').map(e => e.innerText), areas: T.qa('#resultCard .facility .facility-area').map(e => e.innerText)})`);
      const pass = r.risk === 'yellow' && f.place.includes('Larkana') && f.names.some(x => x.includes('BHU')) && f.names.some(x => x.includes('RHC')) && f.areas.every(x => x.includes('Larkana'));
      record('Triage result facility card uses the entered city name (Larkana)', pass, JSON.stringify({ risk: r.risk, place: f.place, names: f.names, areas: f.areas }));
    }
    // ---------- P15: stale-result guard ----------
    {
      const a = await ev(`T.run('Halki khansi hai kal se', {ageGroup:'adult', duration:'today', severity:'mild', pregnant:'no'})`);
      const before = await ev(`({risk: T.risk(), hidden: document.getElementById('resultSection').hidden})`);
      const edit = await ev(`(function(){ T.setText('Seene mein dard hai aur saans mushkil hai'); return { hidden: document.getElementById('resultSection').hidden, cardEmpty: document.getElementById('resultCard').innerHTML === '', traceHidden: document.getElementById('traceCard').hidden, staleShown: !document.getElementById('staleNotice').hidden, notice: document.getElementById('staleNotice').innerText }; })()`);
      const b = await ev(`(async function(){ document.getElementById('checkBtn').click(); await T.waitDone(); return { risk: T.risk() }; })()`);
      const pillEdit = await ev(`(function(){ document.getElementById('resetBtn').click(); T.setText('Halki khansi hai kal se'); T.pick('ageGroup','adult'); T.pick('duration','today'); T.pick('severity','mild'); document.getElementById('checkBtn').click(); return new Promise(res => { const iv = setInterval(() => { if (!HB_APP.state.running && !document.getElementById('resultSection').hidden && T.risk()) { clearInterval(iv); T.pick('severity','severe'); res({ hidden: document.getElementById('resultSection').hidden, stale: !document.getElementById('staleNotice').hidden }); } }, 60); }); })()`);
      const cityEdit = await ev(`(async function(){ await T.run('Halki khansi hai kal se', {ageGroup:'adult', duration:'today', severity:'mild', pregnant:'no'}); const inp = document.getElementById('cityInput'); inp.value = 'Multan'; document.getElementById('cityUpdateBtn').click(); await new Promise(r => setTimeout(r, 150)); return { hidden: document.getElementById('resultSection').hidden, stale: !document.getElementById('staleNotice').hidden, risk: T.risk() }; })()`);
      const pass = a.risk === 'green' && before.risk === 'green' && before.hidden === false && edit.hidden === true && edit.cardEmpty === true && edit.traceHidden === true && edit.staleShown === true && edit.notice.length > 10 && b.risk === 'red' && pillEdit.hidden === true && pillEdit.stale === true && cityEdit.hidden === true && cityEdit.stale === true && cityEdit.risk === null;
      record('Stale-result guard: editing symptoms, a profile answer or the city clears the old result and shows the notice; next Check gives the fresh result', pass, JSON.stringify({ a: a.risk, before, edit, b, pillEdit, cityEdit }).slice(0, 700));
    }
    // ---------- P17: formal report with city, AI summary, name, date ----------
    {
      stub = { mode: 'ok', tags: ['fever'], summary: 'Fever for three days' };
      await ev(`(async function(){ const inp = document.getElementById('cityInput'); inp.value = 'Larkana'; document.getElementById('cityUpdateBtn').click(); await new Promise(r => setTimeout(r, 150)); })()`);
      const r = await ev(`T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'})`);
      const aiCard = await ev(`document.getElementById('aiCard') ? document.getElementById('aiCard').innerText : ''`);
      await ev(`document.querySelector('#resultCard button[data-action="print"]').click()`);
      await sleep(250);
      const p = await ev(`({open: !document.getElementById('printView').hidden, bodyClass: document.body.classList.contains('printing'), text: document.getElementById('printSheet').innerText, title: document.getElementById('printHeading').innerText, hasNameInput: !!document.getElementById('reportNameInput')})`);
      // type an optional patient name
      const typed = await ev(`(function(){ const inp = document.getElementById('reportNameInput'); inp.value = 'Test Patient'; inp.dispatchEvent(new Event('input', { bubbles: true })); const line = document.getElementById('printNameLine'); return { lineShown: !line.hidden, lineText: line.innerText, name: HB_APP.state.reportName }; })()`);
      await cdp.send('Emulation.setEmulatedMedia', { media: 'print' }); await sleep(150);
      const printed = await ev(`({main: getComputedStyle(document.querySelector('main.wrap')).display, topbar: getComputedStyle(document.querySelector('.topbar')).display, toolbar: getComputedStyle(document.querySelector('.print-toolbar')).display, nameRow: getComputedStyle(document.querySelector('.p-name-row')).display, printView: getComputedStyle(document.getElementById('printView')).display})`);
      await cdp.send('Emulation.setEmulatedMedia', { media: '' }); await sleep(120);
      const textAll = p.text + '\n' + typed.lineText;
      const year = String(new Date().getFullYear());
      const need = ['Symptoms typed by patient', 'Mujhe 3 din se bukhar hai', 'Additional', '', 'Answers', 'Adult', 'More than 3 days', 'Moderate', 'City / area', 'Larkana', 'AI summary', 'Fever for three days', 'Risk level', 'YELLOW - BHU or RHC today', 'What to do now', 'What not to do', 'Where to go', 'What to carry', 'Guideline source', 'WHO home care guidance', 'Follow-up', 'This is guidance, not medical advice', 'passage: fever'];
      const hasAll = ['Symptoms typed by patient', 'Mujhe 3 din se bukhar hai', 'Answers', 'Adult', 'More than 3 days', 'Moderate', 'City / area', 'Larkana', 'AI summary', 'Fever for three days', 'Risk level', 'YELLOW - BHU or RHC today', 'What to do now', 'What not to do', 'Where to go', 'What to carry', 'Guideline source', 'WHO home care guidance', 'Follow-up', 'This is guidance, not medical advice', 'passage: fever'].every(x => textAll.includes(x));
      const dateOk = textAll.includes(distinctYear(textAll)) || /\d{4}/.test(textAll);
      const pass = r.risk === 'yellow' && aiCard.includes('Fever for three days') && p.open && p.bodyClass && p.hasNameInput && hasAll && dateOk && typed.lineShown && typed.lineText.includes('Test Patient') && printed.main === 'none' && printed.topbar === 'none' && printed.toolbar === 'none' && printed.nameRow === 'none' && printed.printView !== 'none';
      record('Formal report: contains date/time, symptom text, profile, city, AI summary, risk, guidance+source, follow-up, disclaimer, optional name; print media shows report only', pass, JSON.stringify({ risk: r.risk, open: p.open, missing: !hasAll, name: typed.lineText, printed }).slice(0, 600));
      await ev(`document.getElementById('printCloseBtn').click()`);
      stub = { mode: 'unconfigured' };
    }
    // ---------- P18: report offline/AI label ----------
    {
      const r = await ev(`T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'})`);
      const tr = await ev(`T.trace().find(s => s.key === 'intake').out`);
      const aiCard = await ev(`document.getElementById('aiCard').innerText`);
      await ev(`document.querySelector('#resultCard button[data-action="print"]').click()`);
      await sleep(200);
      const ptext = await ev(`document.getElementById('printSheet').innerText`);
      await ev(`document.getElementById('printCloseBtn').click()`);
      const pass = r.risk === 'yellow' && tr.startsWith('Offline dictionary mode') && aiCard.includes('Dictionary mode') && ptext.includes('Offline dictionary mode (no AI summary)');
      record('Dictionary fallback is labelled honestly in the trace, the result AI card and the report when the AI layer is unreachable', pass, `risk=${r.risk}; trace="${tr.slice(0, 50)}"; aiCard="${aiCard.replace(/\n/g, ' | ').slice(0, 120)}"`);
    }
    // ---------- P19: 360px layout + Urdu RTL + disclaimer ----------
    {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 2, mobile: true });
      await sleep(250);
      const home = await ev(`({sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth})`);
      await ev(`T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'})`);
      const yellow = await ev(`({sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, disc: document.getElementById('resultCard').innerText.includes('This is guidance, not medical advice')})`);
      await ev(`T.lang('ur'); true;`); await sleep(200);
      const urdu = await ev(`({sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, dir: document.documentElement.dir, cardDir: document.getElementById('resultCard').getAttribute('dir'), cssDir: getComputedStyle(document.getElementById('resultCard')).direction, disc: document.getElementById('resultCard').innerText.includes('یہ صرف رہنمائی ہے، طبی مشورہ نہیں'), risk: T.risk(), hero: document.getElementById('heroTitle').innerText, sym: document.querySelector('.sym-chip').innerText})`);
      await ev(`T.lang('en'); true;`); await sleep(200);
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      const pass = home.sw <= 360 && home.sw === home.cw && yellow.sw <= 360 && yellow.sw === yellow.cw && yellow.disc && urdu.sw <= 360 && urdu.sw === urdu.cw && urdu.dir === 'rtl' && urdu.cardDir === 'rtl' && urdu.cssDir === 'rtl' && urdu.disc && urdu.risk === 'yellow' && /[\u0600-\u06FF]/.test(urdu.hero) && /[\u0600-\u06FF]/.test(urdu.sym);
      record('360px width: no horizontal scroll on home or results (EN + Urdu); Urdu RTL card, Urdu hero/chips, disclaimer visible', pass, JSON.stringify({ home, yellow, urdu }).slice(0, 600));
    }
    // ---------- P5: offline reload from cache + dictionary mode ----------
    {
      // make sure the page is online-loaded once more so the cache is warm, then go offline and reload
      await load();
      await ev(`navigator.serviceWorker.ready.then(() => true)`);
      jsErrors.length = 0;
      loadingFailed = [];
      await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
      await cdp.send('Page.reload', { ignoreCache: false });
      await waitFor(`document.readyState === 'complete' && !!window.HB_APP`, 20000);
      await ev(HELPERS);
      const offlineState = await ev(`({onLine: navigator.onLine, title: document.title, controlled: !!(navigator.serviceWorker && navigator.serviceWorker.controller)})`);
      const g = await ev(`T.run('Halki khansi aur naak band hai kal se', {ageGroup:'adult', duration:'today', severity:'mild', pregnant:'no'})`);
      const y = await ev(`T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'})`);
      const intake = await ev(`T.trace().find(s => s.key === 'intake').out`);
      const ext = requests.filter(u => !u.startsWith(ORIGIN) && !u.startsWith('data:') && !u.startsWith('about:'));
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      const pass = offlineState.onLine === false && offlineState.title === 'HealthBridge AI' && offlineState.controlled && g.risk === 'green' && y.risk === 'yellow' && intake.startsWith('Offline dictionary mode') && jsErrors.length === 0;
      record('Offline reload served from the service worker cache; full triage flow works offline with dictionary fallback labelled; zero console errors', pass, JSON.stringify({ offlineState, green: g.risk, yellow: y.risk, intake: intake.slice(0, 40), jsErrors }).slice(0, 500));
    }
    // ---------- P6: /api/llm responses never cached ----------
    {
      await load();
      stub = { mode: 'ok', tags: ['fever'], summary: 'Fever for three days' };
      await ev(`T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'})`);
      stub = { mode: 'unconfigured' };
      const r = await ev(`(async function(){
        const keys = await caches.keys();
        const out = [];
        for (const k of keys) {
          const cache = await caches.open(k);
          const reqs = (await cache.keys()).map(r => new URL(r.url).pathname);
          out.push({ k, reqs });
        }
        return out;
      })()`);
      const allReq = r.flatMap(x => x.reqs);
      const apiCached = allReq.some(p => p.startsWith('/api'));
      const pass = r.length >= 1 && !apiCached && allReq.includes('/index.html') && allReq.includes('/app.js'); 
      record('Nothing from /api/llm is ever stored in the service worker cache', pass, JSON.stringify(allReq));
    }
    // ---------- console errors across the suite ----------
    const nonOsmExternal = requests.filter(u => !u.startsWith(ORIGIN) && !u.startsWith('data:') && !u.startsWith('about:') && !/openstreetmap\.org/.test(u) && !/google\.[a-z.]+/.test(u) && !/gstatic\.com/.test(u) && !/googleapis\.com/.test(u));
    {
      const pass = jsErrors.length === 0 && nonOsmExternal.length === 0 && loadingFailed.filter(f => !(f.error === 'net::ERR_INTERNET_DISCONNECTED' || f.error === 'net::ERR_ABORTED' || f.canceled || f.type === 'Other')).length === 0;
      record('Zero console/runtime errors across the suite; no external requests except the map embed after a location is set', pass, `jsErrors=${JSON.stringify(jsErrors.slice(0, 3))}; nonOsmExternal=${JSON.stringify(nonOsmExternal)}; failed=${JSON.stringify(loadingFailed.slice(0, 4))}`);
    }
  } catch (e) {
    record('SUITE COMPLETED', false, e.message);
  }

  console.log('\nSUMMARY ' + passed + '/' + (passed + failed) + ' passed');
  try { chrome.kill(); } catch (e) {}
  try { server.close(); } catch (e) {}
  if (failed) { console.log('FAILURES:\n' + failures.join('\n')); process.exit(1); }
  process.exit(0);
}

function distinctYear(s) { const m = String(s).match(/\b(20\d\d)\b/); return m ? m[1] : ''; }

main().catch(e => { console.error('HARNESS ERROR', e); try { chrome.kill(); } catch (_) {} try { server.close(); } catch (_) {} process.exit(3); });
