// HealthBridge AI - round-2 bug fixes: fever dictionary phrases, map URL, print-to-PDF,
// translations, scroll landing and honest AI fallback reasons. Node built-ins only.
// Run: node tests/round2.test.mjs
import { spawn, spawnSync } from 'node:child_process';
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

let aiMode = { kind: 'ok', reason: '', tags: ['fever', 'weakness'], summary: 'Fever for two days with weakness' };
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname === '/__mode' && req.method === 'POST') {
    let b = ''; req.on('data', c => { b += c; });
    req.on('end', () => { try { aiMode = JSON.parse(b || '{}'); } catch (e) {} res.setHeader('Content-Type', 'application/json'); res.end('{"ok":true}'); });
    return;
  }
  if (u.pathname === '/api/llm') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (aiMode.kind === 'ok') res.end(JSON.stringify({ configured: true, available: true, tags: aiMode.tags || [], possibleEmergency: false, evidence: '', summary: aiMode.summary || '' }));
    else if (aiMode.kind === 'unconfigured') res.end(JSON.stringify({ configured: false }));
    else res.end(JSON.stringify({ configured: true, available: false, reason: aiMode.reason || 'unreachable' }));
    return;
  }
  if (u.pathname === '/api/facilities') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ available: false, reason: 'test_stub' }));
    return;
  }
  const rel = decodeURIComponent(u.pathname);
  const file = path.join(PROJECT, rel === '/' ? 'index.html' : rel.replace(/^\/+/, ''));
  if (!file.startsWith(PROJECT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; res.end('not found'); return; }
  res.statusCode = 200; res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const ORIGIN = 'http://127.0.0.1:' + server.address().port;
async function setMode(mode) { aiMode = { kind: 'ok', reason: '', tags: [], summary: '', ...mode }; await fetch(ORIGIN + '/__mode', { method: 'POST', body: JSON.stringify(aiMode) }); }

const PORT = 9750 + Math.floor(Math.random() * 80);
const USER_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-r2-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + USER_DIR, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });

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

const HELPERS = `
window.T = {
  setText(v) { const ta = document.getElementById('symptomText'); ta.value = v; ta.dispatchEvent(new Event('input', { bubbles: true })); },
  pick(g, v) { const b = document.querySelector('#pills-' + g + ' .pill[data-value="' + v + '"]'); if (!b) throw new Error('no pill ' + g + ' ' + v); b.click(); },
  answers(a) { ['ageGroup','duration','severity','pregnant'].forEach(k => { if (a && a[k]) this.pick(k, a[k]); }); },
  lang(l) { const s = document.getElementById('langSelect'); s.value = l; s.dispatchEvent(new Event('change', { bubbles: true })); },
  area(id) { const s = document.getElementById('areaSelect'); s.value = id; s.dispatchEvent(new Event('change', { bubbles: true })); },
  risk() { const b = document.querySelector('#resultCard .risk-banner'); if (!b) return null; const m = Array.from(b.classList).find(c => /^risk-(green|yellow|red)$/.test(c)); return m ? m.replace('risk-', '') : null; },
  waitDone(timeout) {
    return new Promise((res, rej) => { const t0 = Date.now(); const iv = setInterval(() => { const st = HB_APP.state; if (!st.running && !document.getElementById('resultSection').hidden && document.querySelector('#resultCard .risk-banner')) { clearInterval(iv); setTimeout(res, 80); } else if (Date.now() - t0 > (timeout || 15000)) { clearInterval(iv); rej(new Error('pipeline timeout')); } }, 60); });
  },
  async run(text, a) {
    document.getElementById('resetBtn').click(); this.setText(text); this.answers(a);
    document.getElementById('sendBtn').click(); await this.waitDone();
    return { risk: this.risk(), tags: HB_APP.state.result.tags.slice(), sources: HB_APP.state.result.sources.map(g => g.title.en), intake: (document.querySelector('#agentTrace .trace-step[data-agent="intake"] .trace-out') || { innerText: '' }).innerText, ai: HB_APP.state.result.ai };
  },
  async langRun(text, a, lang) { if (lang) { this.lang(lang); await new Promise(r => setTimeout(r, 180)); } return this.run(text, a); },
  match(text) { return HB_APP.matchSymptoms(text).tags; },
  map() {
    const el = document.getElementById('tileMap'), o = document.getElementById('mapOpenLink');
    return {
      lat: el ? el.getAttribute('data-lat') : null, lon: el ? el.getAttribute('data-lon') : null,
      tiles: el ? Array.from(el.querySelectorAll('.osmtile')).map(i => i.getAttribute('src')) : [],
      pin: !!(el && el.querySelector('.tilemap-pin')), attrib: !!(el && el.querySelector('.tilemap-attrib a')),
      open: o ? o.getAttribute('href') : null
    };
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
  cdp.on('Runtime.exceptionThrown', p => jsErrors.push(p.exceptionDetails.text + ' ' + ((p.exceptionDetails.exception || {}).description || '')));
  cdp.on('Runtime.consoleAPICalled', p => { if (p.type === 'error') jsErrors.push('console.error: ' + p.args.map(a => a.value || a.description).join(' ')); });
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Network.enable');
  const vp = async (w, h, mobile) => { await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: !!mobile }); await sleep(180); };
  async function ev(expr) {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval: ' + (r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text));
    return r.result.value;
  }
  async function waitFor(expr, timeout = 15000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) { try { if (await ev(expr)) return true; } catch (e) {} await sleep(100); }
    throw new Error('waitFor timeout: ' + expr);
  }
  async function fresh() {
    await cdp.send('Page.navigate', { url: ORIGIN + '/index.html' });
    await waitFor(`document.readyState === 'complete' && !!window.HB_APP`);
    await ev(HELPERS);
    await sleep(200);
  }
  await vp(390, 844, true);
  await fresh();

  // ---------- 1-2: fever dictionary positive + negative context ----------
  try {
    await setMode({ kind: 'unconfigured' });
    const r = await ev(`T.run('do din se jism garam hai aur thakan bohat hai', {ageGroup:'adult', duration:'two3', severity:'moderate', pregnant:'no'})`);
    const pass = r.risk === 'yellow' && r.tags.includes('fever') && r.tags.includes('weakness') && r.sources[0] === 'Fever care' && r.intake.indexOf('Offline dictionary mode') === 0;
    record('Dictionary fever: exact Yellow sentence "jism garam ... thakan" tags fever + weakness, risk stays Yellow, and the first guideline matched is Fever care (not the generic weakness passage)', pass, JSON.stringify(r).slice(0, 450));
  } catch (e) { record('dictionary fever positive', false, e.message); }
  try {
    const r = await ev(`(function(){
      const pos = ['do din se jism garam hai', 'mujhe badan garam hai', 'mujhe garam hai', 'tapish hai', 'mujhe tapish ho rahi hai', 'جسم گرم ہے', 'بدن گرم ہے', 'مجھے تپش ہے', 'mujhe bukhar hai', 'bukhaar hai'];
      const neg = ['garam pani peena hai', 'garam khana khaya', 'pani garam hai', 'khana garam hai', 'garam chai mangayi', 'chai garam hai', 'garam doodh piya', 'doodh garam hai', 'garam kapre pehne', 'گرم پانی پیا', 'کھانا گرم ہے', 'چائے گرم ہے', 'دودھ گرم ہے'];
      const out = { pos: {}, neg: {} };
      pos.forEach(t => out.pos[t] = T.match(t));
      neg.forEach(t => out.neg[t] = T.match(t));
      return out;
    })()`);
    const posOk = Object.values(r.pos).every(tags => tags.includes('fever'));
    const negOk = Object.values(r.neg).every(tags => !tags.includes('fever'));
    record('Fever phrases: jism garam, badan garam, garam hai, tapish and Urdu equivalents all tag fever; garam pani / khana / chai / doodh / kapre (English + Urdu) never tag fever', posOk && negOk, JSON.stringify(r).slice(0, 700));
  } catch (e) { record('dictionary fever negatives', false, e.message); }
  try {
    const r = await ev(`(function(){
      const cases = { cough: 'khansi ho rahi hai', nose: 'naak beh rahi hai', ache: 'badan mein dard hai', chills: 'thand lag rahi hai', vomit: 'ulti aa rahi hai', weak: 'thak gaya hoon', dizzy: 'chakkar aa rahe hain', stomach: 'pait dukh raha hai', head: 'sar bhaari hai', dehydr: 'munh sookh raha hai' };
      const out = {}; Object.keys(cases).forEach(k => out[k] = T.match(cases[k])); return out;
    })()`);
    const expect = { cough: 'cough', nose: 'runny_nose', ache: 'body_ache', chills: 'chills', vomit: 'vomiting', weak: 'weakness', dizzy: 'dizziness', stomach: 'stomach_pain', head: 'headache', dehydr: 'dehydration' };
    const bad = Object.keys(expect).filter(k => !r[k].includes(expect[k]));
    record('Everyday Roman Urdu phrasings audit: khansi, naak beh, badan dard, thand lag, ulti, thak gaya, chakkar, pait dukh, sar bhaari, munh sookh map to their canonical tags', bad.length === 0, JSON.stringify({ bad, sample: r }).slice(0, 500));
  } catch (e) { record('everyday phrase audit', false, e.message); }

  // ---------- 3: map embed URL parameters + fallback link ----------
  try {
    const r = await ev(`(async function(){
      const out = {};
      for (const id of ['larkana', 'faisalabad', 'quetta']) {
        T.area(id); await new Promise(r => setTimeout(r, 100));
        out[id] = T.map();
      }
      Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: function (ok) { ok({ coords: { latitude: 27.56, longitude: 68.21 } }); } } });
      document.getElementById('gpsBtn').click(); await new Promise(r => setTimeout(r, 250));
      out.gps = T.map();
      return out;
    })()`);
    function tileXY(lat, lon, z) {
      const n = Math.pow(2, z), r = lat * Math.PI / 180;
      return [Math.floor((lon + 180) / 360 * n), Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n)];
    }
    function checkMap(m, expLat, expLon) {
      const issue = [];
      if (m.lat !== expLat.toFixed(5) || m.lon !== expLon.toFixed(5)) issue.push('centre ' + m.lat + ',' + m.lon);
      const [x, y] = tileXY(expLat, expLon, 14);
      if (!m.tiles.includes('https://tile.openstreetmap.org/14/' + x + '/' + y + '.png')) issue.push('centre tile');
      if (m.tiles.length !== 9) issue.push('tile count ' + m.tiles.length);
      if (!m.pin || !m.attrib) issue.push('pin/attribution');
      if (!m.open || !m.open.includes('#map=14/' + expLat.toFixed(5) + '/' + expLon.toFixed(5)) || !m.open.includes('mlat=' + expLat.toFixed(5))) issue.push('fallback link');
      return issue;
    }
    const issues = [].concat(checkMap(r.larkana, 27.5590, 68.2120), checkMap(r.faisalabad, 31.4187, 73.0791), checkMap(r.quetta, 30.1798, 66.9750), checkMap(r.gps, 27.56, 68.21));
    record('Map: 9 OpenStreetMap tiles at zoom 14 with the centre tile at Larkana / Faisalabad / Quetta / a GPS fix, pin and attribution centred on the chosen point, plus a zoom-14 OpenStreetMap fallback link (no fragile mobile iframe)', issues.length === 0, JSON.stringify({ issues, larkana: { lat: r.larkana.lat, lon: r.larkana.lon, tiles: r.larkana.tiles.length, pin: r.larkana.pin, open: r.larkana.open } }).slice(0, 500));
  } catch (e) { record('map URL', false, e.message); }

  // ---------- 4: print stylesheet report-only + print-to-PDF ----------
  try {
    await setMode({ kind: 'ok', tags: ['fever'], summary: 'Fever for three days' });
    const run = await ev(`T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'})`);
    await ev(`document.querySelector('#resultCard button[data-action="print"]').click(); true;`);
    await sleep(250);
    await cdp.send('Emulation.setEmulatedMedia', { media: 'print' });
    await sleep(200);
    const media = await ev(`(function(){
      /* A hidden ancestor hides its children too; getClientRects() measures real visibility in print media. */
      const vis = sel => { const el = document.querySelector(sel); return (el && el.getClientRects().length) ? 'block' : 'none'; };
      return { topbar: vis('.topbar'), hero: vis('.hero'), result: vis('#resultSection'), trace: vis('#traceCard'), location: vis('#locationCard'), input: vis('#inputCard'), toolbar: vis('.print-toolbar'), printView: vis('#printView'), sheet: vis('#printSheet'), hint: document.getElementById('printHint').innerText, text: document.getElementById('printSheet').innerText };
    })()`);
    await cdp.send('Emulation.setEmulatedMedia', { media: '' });
    const pdf = await cdp.send('Page.printToPDF', { printBackground: true, format: 'A4', preferCSSPageSize: false });
    const pdfPath = path.join(os.tmpdir(), 'hb-round2-report-' + Date.now() + '.pdf');
    fs.writeFileSync(pdfPath, Buffer.from(pdf.data, 'base64'));
    const pdftotext = spawnSync('pdftotext', [pdfPath, '-'], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
    const pdfText = pdftotext.status === 0 ? pdftotext.stdout : '';
    const pages = ((fs.readFileSync(pdfPath).toString('latin1').match(/\/Count\s+(\d+)/g) || []).join(' '));
    try { fs.unlinkSync(pdfPath); } catch (e) {}
    const need = ['Visit summary - HealthBridge AI', 'Mujhe 3 din se bukhar hai', 'Date and time', 'YELLOW', 'What to do now', 'Where to go', 'Guideline source', 'This is guidance, not medical advice'];
    const missing = need.filter(x => !pdfText.includes(x));
    const forbidden = ['What is bothering you?', 'Emergency: Call 1122', 'How the 6 agents worked', 'Tap a symptom to add it:', 'Get App'];
    const leaked = forbidden.filter(x => pdfText.includes(x));
    const stylesheetOk = ['topbar','hero','result','trace','location','input','toolbar'].every(k => media[k] === 'none') && media.printView !== 'none' && media.sheet !== 'none' && media.hint.length > 20;
    const pdfOk = !!(pdfText.length > 500) && missing.length === 0 && leaked.length === 0 && pdfText.includes('Fever care');
    record('Print: print media hides all app chrome (header, hero, input, result, trace, toolbar) and shows the report only; print-to-PDF contains symptom text, date, risk, guidance, guideline source and disclaimer, no app chrome, and completes successfully', stylesheetOk && pdfOk && run.risk === 'yellow', JSON.stringify({ stylesheetOk, displays: Object.fromEntries(['topbar','hero','result','trace','location','input','toolbar','printView','sheet'].map(k=>[k,media[k]])), missing, leaked, pdfChars: pdfText.length, pages }).slice(0, 650));

    // print button must not wedge the in-page dialog: stub window.print (headless has no preview UI)
    const btn = await ev(`(async function(){
      let called = 0;
      const real = window.print;
      window.print = function () { called++; };
      document.getElementById('printDoBtn').click();
      const immediately = called;
      await new Promise(r => setTimeout(r, 160));
      const after = called;
      const open = !document.getElementById('printView').hidden;
      const closeEnabled = !document.getElementById('printCloseBtn').disabled;
      document.getElementById('printCloseBtn').click();
      const closed = document.getElementById('printView').hidden;
      window.print = real;
      return { immediately, after, open, closeEnabled, closed };
    })()`);
    record('Print button: window.print() is deferred out of the click handler (no modal wedge); with print stubbed the report stays open and usable and Close still dismisses it', btn.immediately === 0 && btn.after === 1 && btn.open && btn.closeEnabled && btn.closed, JSON.stringify(btn));
  } catch (e) { record('print', false, e.message); }

  // ---------- 5: translations + untranslated string scan ----------
  try {
    const r = await ev(`(async function(){
      function lang(l) { T.lang(l); }
      lang('rm'); await new Promise(r => setTimeout(r, 180));
      const rm = { install: document.getElementById('installBtnText').innerText, step1: document.getElementById('step1Tag').innerText, step2: document.getElementById('step2Tag').innerText, update: document.getElementById('cityUpdateBtn').innerText, roadmap: document.getElementById('roadmapTitle').innerText, hint: document.getElementById('answerHint').innerText };
      lang('ur'); await new Promise(r => setTimeout(r, 220));
      const ur = { install: document.getElementById('installBtnText').innerText, step1: document.getElementById('step1Tag').innerText, step2: document.getElementById('step2Tag').innerText, update: document.getElementById('cityUpdateBtn').innerText, roadmap: document.getElementById('roadmapTitle').innerText, hint: document.getElementById('answerHint').innerText, dir: document.documentElement.dir };
      const U = HB_DATA.UI;
      const colour = ['Green','Yellow','Red'];
      const urColour = Object.keys(U).filter(k => U[k] && typeof U[k].ur === 'string' && colour.some(c => new RegExp('\\\\b' + c + '\\\\b').test(U[k].ur)));
      lang('en'); await new Promise(r => setTimeout(r, 180));
      return { rm, ur, urColour };
    })()`);
    const rmOk = r.rm.install === 'Install karein' && r.rm.step1 === 'Qadam 1' && r.rm.step2 === 'Qadam 2' && r.rm.update === 'Update karein' && r.rm.roadmap === 'Agla plan';
    const urOk = /[\u0600-\u06FF]/.test(r.ur.install) && r.ur.step1 === 'مرحلہ 1' && r.ur.step2 === 'مرحلہ 2' && r.ur.update === 'اپ ڈیٹ' && r.ur.hint.includes('پیلا') && !/[A-Za-z]*Yellow/.test(r.ur.hint) && r.ur.dir === 'rtl';
    record('Translations: Install / Update / Step 1 / Step 2 / Roadmap are translated in Roman Urdu and Urdu; the Urdu missing-answer disclaimer says "پیلا" instead of "Yellow"; no colour words remain inside Urdu UI strings', rmOk && urOk && r.urColour.length === 0, JSON.stringify(r).slice(0, 550));
  } catch (e) { record('translations', false, e.message); }

  // ---------- 6: scroll landing below the sticky header ----------
  try {
    await setMode({ kind: 'ok', tags: ['fever'], summary: 'Fever for three days' });
    const measure = async (mobile) => {
      await vp(mobile ? 390 : 1280, mobile ? 740 : 800, mobile);
      const r = await ev(`(async function(){ await T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'}); await new Promise(r => setTimeout(r, 950)); const h = document.querySelector('.topbar').getBoundingClientRect(); const s = document.getElementById('resultSection').getBoundingClientRect(); const banner = document.querySelector('#resultCard .risk-banner').getBoundingClientRect(); return { headerBottom: Math.round(h.bottom), sectionTop: Math.round(s.top), bannerTop: Math.round(banner.top), vh: window.innerHeight }; })()`);
      return r;
    };
    const m = await measure(true), d = await measure(false);
    const ok = (x) => x.sectionTop >= x.headerBottom - 4 && x.sectionTop <= x.headerBottom + 30 && x.bannerTop >= x.headerBottom - 4 && x.sectionTop >= 0 && x.bannerTop < x.vh;
    record('Scroll landing: after a Yellow result the top of the result section lands just below the sticky header (not mid-result) at mobile 390px and desktop 1280px', ok(m) && ok(d), JSON.stringify({ m, d }));
    // Red: big Call 1122 is the first card under the header after landing
    const red = await ev(`(async function(){ await T.run('seene mein dard hai aur saans lene mein mushkil ho rahi hai', {ageGroup:'adult', duration:'today', severity:'mild', pregnant:'no'}); await new Promise(r => setTimeout(r, 950)); const h = document.querySelector('.topbar').getBoundingClientRect(); const s = document.getElementById('resultSection').getBoundingClientRect(); const c = document.getElementById('callNowBtn').getBoundingClientRect(); return { headerBottom: Math.round(h.bottom), sectionTop: Math.round(s.top), callTop: Math.round(c.top), callBottom: Math.round(c.bottom), vh: window.innerHeight, first: (document.getElementById('resultCard').firstElementChild || {}).id }; })()`);
    record('Red scroll landing: Call 1122 remains the first card and is fully visible below the sticky header', red.first === 'callNowBtn' && red.callTop >= red.headerBottom - 4 && red.callBottom <= red.vh && red.sectionTop >= red.headerBottom - 4, JSON.stringify(red));
    await vp(390, 844, true);
  } catch (e) { record('scroll landing', false, e.message); }

  // ---------- 7: specific honest AI fallback reasons ----------
  try {
    const r = await ev(`(async function(){
      const out = {};
      for (const reason of ['rate_limited','timeout','server_error','not_configured']) {
        await fetch('/__mode', { method: 'POST', body: JSON.stringify({ kind: reason === 'not_configured' ? 'unconfigured' : 'unavailable', reason }) });
        const run = await T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'});
        const card = document.getElementById('aiCard');
        out[reason] = { risk: run.risk, ai: run.ai, badge: (card.querySelector('.ai-badge') || {innerText:''}).innerText, text: (card.querySelector('.ai-summary') || {innerText:''}).innerText };
      }
      return out;
    })()`);
    const phrases = { rate_limited: /rate-limit/i, timeout: /too long/i, server_error: /temporary error/i, not_configured: /not set up/i };
    const ok = Object.keys(phrases).every(k => r[k].risk === 'yellow' && r[k].ai.mode === 'dictionary' && r[k].ai.reason === k && phrases[k].test(r[k].text) && /Dictionary mode/i.test(r[k].badge) && !/AI layer on/.test(r[k].badge));
    record('AI fallback: rate_limited / timeout / server_error / not_configured each show its own specific honest message in the AI card, the badge still says Dictionary mode (never "AI layer on"), risk & guidance are unchanged', ok, JSON.stringify(r).slice(0, 800));
  } catch (e) { record('AI fallback reasons', false, e.message); }

  record('Zero console/runtime errors during the round-2 suite', jsErrors.length === 0, JSON.stringify(jsErrors.slice(0, 4)));
  console.log('\nSUMMARY ' + passed + '/' + (passed + failed) + ' passed');
  try { chrome.kill(); } catch (e) {}
  try { server.close(); } catch (e) {}
  if (failed) { console.log('FAILURES:\n' + failures.join('\n')); process.exit(1); }
  process.exit(0);
}
main().catch(e => { console.error('HARNESS ERROR', e); try { chrome.kill(); } catch (_) {} try { server.close(); } catch (_) {} process.exit(3); });
