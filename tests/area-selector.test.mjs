// HealthBridge AI - area selector + per-area demo facilities tests (real headless Chrome).
// Node built-ins only. Run: node tests/area-selector.test.mjs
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

const PORT = 9400 + Math.floor(Math.random() * 100);
const USER_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-area-'));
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
  q(sel) { return document.querySelector(sel); },
  qa(sel) { return Array.from(document.querySelectorAll(sel)); },
  setText(v) { const ta = document.getElementById('symptomText'); ta.value = v; ta.dispatchEvent(new Event('input', { bubbles: true })); },
  pick(g, v) { const b = document.querySelector('#pills-' + g + ' .pill[data-value="' + v + '"]'); if (!b) throw new Error('no pill ' + g + ' ' + v); b.click(); },
  lang(l) { const s = document.getElementById('langSelect'); s.value = l; s.dispatchEvent(new Event('change', { bubbles: true })); },
  wait(ms) { return new Promise(r => setTimeout(r, ms)); },
  area(id) { const s = document.getElementById('areaSelect'); s.value = id; s.dispatchEvent(new Event('change', { bubbles: true })); },
  city(name) { const inp = document.getElementById('cityInput'); inp.value = name; document.getElementById('cityUpdateBtn').click(); },
  answers(a) { ['ageGroup','duration','severity','pregnant'].forEach(k => { if (a && a[k]) this.pick(k, a[k]); }); },
  risk() { const b = document.querySelector('#resultCard .risk-banner'); if (!b) return null; const m = Array.from(b.classList).find(c => /^risk-(green|yellow|red)$/.test(c)); return m ? m.replace('risk-', '') : null; },
  waitDone(timeout) {
    return new Promise((res, rej) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        const st = HB_APP.state;
        if (!st.running && !document.getElementById('resultSection').hidden && document.querySelector('#resultCard .risk-banner')) { clearInterval(iv); setTimeout(res, 60); }
        else if (Date.now() - t0 > (timeout || 15000)) { clearInterval(iv); rej(new Error('pipeline timeout')); }
      }, 60);
    });
  },
  async run(text, a) {
    document.getElementById('resetBtn').click();
    this.setText(text);
    this.answers(a);
    document.getElementById('sendBtn').click();
    await this.waitDone();
    const f = {
      risk: this.risk(),
      place: document.getElementById('facilityPlace') ? document.getElementById('facilityPlace').innerText : '',
      types: this.qa('#resultCard .facility .fac-type').map(e => e.innerText),
      names: this.qa('#resultCard .facility .facility-name').map(e => e.innerText),
      areas: this.qa('#resultCard .facility .facility-area').map(e => e.innerText),
      demo: this.qa('#resultCard .demo-tag').map(e => e.innerText)
    };
    return f;
  },
  near() {
    const g = id => { const el = document.getElementById(id); return el ? el.innerText : ''; };
    const f = document.getElementById('tileMap');
    return {
      frame: f ? (f.getAttribute('data-lat') + ',' + f.getAttribute('data-lon')) : null,
      tiles: f ? f.querySelectorAll('.osmtile').length : 0, iframes: document.querySelectorAll('iframe').length,
      status: document.getElementById('locStatus').innerText, statusCls: document.getElementById('locStatus').className,
      place: g('nearPlace'), bhu: g('nearBhu'), rhc: g('nearRhc'), hosp: g('nearHosp'),
      hours: g('nearBhuHours'), note: g('nearAreaNote'), demo: g('nearDemoTag'), generic: g('nearGeneric'),
      far: !!document.getElementById('nearFar'),
      bhuLink: document.getElementById('mapBhuLink') ? document.getElementById('mapBhuLink').href : '',
      hospLink: document.getElementById('mapHospLink') ? document.getElementById('mapHospLink').href : '',
      nearText: document.getElementById('locBody').innerText,
      sel: document.getElementById('areaSelect').value, selText: document.getElementById('areaSelect').selectedOptions && document.getElementById('areaSelect').selectedOptions[0] ? document.getElementById('areaSelect').selectedOptions[0].innerText : '',
      loc: HB_APP.state.location ? { kind: HB_APP.state.location.kind, cityId: HB_APP.state.location.cityId, label: HB_APP.state.location.label || null } : null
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
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 2, mobile: true });
  async function setVp(w, h, mobile) { await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: !!mobile }); await sleep(180); }
  async function ev(expr) {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text));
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
  const kmOf = (t) => { const m = /([0-9]+(?:\.[0-9]+)?)\s*km/i.exec(t || ''); return m ? parseFloat(m[1]) : NaN; };
  await fresh();

  // ---------- B1: neutral home: area dropdown present, placeholder only, no pre-selected city ----------
  try {
    const r = await ev(`(function(){
      const s = document.getElementById('areaSelect');
      const rect = s.getBoundingClientRect();
      return { opts: s.options.length, val: s.value, first: s.options[0].innerText, label: document.getElementById('areaLabel').innerText, aria: s.getAttribute('aria-label'), h: Math.round(rect.height), sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, loc: HB_APP.state.location, hasFrame: !!document.getElementById('tileMap') };
    })()`);
    const pass = r.opts === 21 && r.val === '' && r.first === 'Select an area (demo list)' && r.label === 'Or pick a demo area' && r.aria === 'Or pick a demo area' && r.h >= 44 && r.sw === r.cw && r.loc === null && r.hasFrame === false;
    record('Area selector on the neutral home: dropdown with 20 demo areas + empty placeholder (nothing pre-selected), localized label, tappable height, no map before a choice, no horizontal scroll at 360px', pass, JSON.stringify(r).slice(0, 400));
  } catch (e) { record('B1 area dropdown home', false, e.message); }

  // ---------- B2: every demo area has plausible local demo BHU + RHC + THQ/DHQ (loop all 20) ----------
  try {
    const r = await ev(`(async function(){
      const out = [];
      const sel = document.getElementById('areaSelect');
      for (let i = 1; i < sel.options.length; i++) {
        const id = sel.options[i].value;
        const label = sel.options[i].innerText;
        T.area(id);
        for (let w = 0; w < 40; w++) { await T.wait(15); if (document.querySelector('#nearBhu, #realFacilityList, #nearGeneric')) break; }
        const n = T.near();
        out.push({ id, label, sel: n.sel, place: n.place, bhu: n.bhu, rhc: n.rhc, hosp: n.hosp, hours: n.hours, demo: n.demo, far: n.far, generic: n.generic, frame: !!n.frame, link: n.bhuLink, kind: n.loc && n.loc.kind, cityId: n.loc && n.loc.cityId, note: n.note });
      }
      return out;
    })()`);
    const issues = [];
    for (const a of r) {
      const kb = kmOf(a.bhu), kr = kmOf(a.rhc), kh = kmOf(a.hosp);
      if (a.sel !== a.id || !a.frame || a.kind !== 'city' || a.cityId !== a.id) issues.push(a.id + ': selection/map');
      if (!a.place.includes(a.label)) issues.push(a.id + ': place ' + a.place);
      if (!a.bhu.includes(a.label) || !/Demo BHU/.test(a.bhu)) issues.push(a.id + ': bhu ' + a.bhu);
      if (!a.rhc.includes(a.label) || !/Demo RHC/.test(a.rhc)) issues.push(a.id + ': rhc ' + a.rhc);
      if (!a.hosp.includes(a.label) || !/Demo (THQ|DHQ) Hospital/.test(a.hosp)) issues.push(a.id + ': hosp ' + a.hosp);
      if (!(kb > 0 && kb < 6) || !(kr >= 6 && kr < 15) || !(kh > 0 && kh < 7)) issues.push(a.id + ': km ' + kb + '/' + kr + '/' + kh);
      if (!/Demo hours/.test(a.hours) || !/Demo facility data/i.test(a.demo) || a.far || a.generic) issues.push(a.id + ': labels');
      if (!a.link.includes('BHU') || !a.link.toLowerCase().includes(encodeURIComponent(a.label).toLowerCase().slice(0, 12))) issues.push(a.id + ': link');
      if (!/straight-line|demo/i.test(a.note)) issues.push(a.id + ': note');
      if (a.hosp.includes('THQ') === a.hosp.includes('DHQ')) issues.push(a.id + ': hosp type');
    }
    record('All 20 demo areas: selecting each one recentres the map on its city, names place, shows demo BHU + RHC + THQ/DHQ with placeholder names containing the city, demo hours, demo label, straight-line note and search links, with plausible local distances (BHU 2.5-4 km, RHC 6.5-11 km, hospital 1.5-3 km; no far note)', r.length === 20 && issues.length === 0, JSON.stringify({ n: r.length, issues: issues.slice(0, 8), sample: r[7] }).slice(0, 700));
    await ev(`T.area(''); true;`);
  } catch (e) { record('B2 all areas plausible', false, e.message); }

  // ---------- B3: Larkana via dropdown: near box + Yellow result facility card + report ----------
  try {
    const near = await ev(`(async function(){ T.area('larkana'); await T.wait(60); return T.near(); })()`);
    const nearOk = near.sel === 'larkana' && near.frame === '27.55900,68.21200' && near.place.includes('Larkana') && near.bhu.includes('Demo BHU, Larkana (sample)') && near.rhc.includes('Demo RHC, Larkana (sample)') && near.hosp.includes('Demo THQ Hospital, Larkana (sample)') && /Demo hours/.test(near.hours) && /Demo facility data/i.test(near.demo) && !near.far && !near.generic;
    const kb = kmOf(near.bhu), kr = kmOf(near.rhc), kh = kmOf(near.hosp);
    const noHuge = !/6[0-9][0-9]\s*km|637|656/.test(near.nearText) && kb < 6 && kr < 15 && kh < 7;
    const y = await ev(`T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'})`);
    const yOk = y.risk === 'yellow' && y.place.includes('Larkana') && y.names.some(n => n.includes('Demo BHU, Larkana (sample)')) && y.names.some(n => n.includes('Demo RHC, Larkana (sample)')) && y.types.includes('BHU') && y.types.includes('RHC') && y.areas.length === 2 && y.areas.every(a => a.includes('Larkana') && /km/.test(a) && /Demo hours/.test(a)) && y.demo.length === 1 && y.areas.every(a => kmOf(a) > 0 && kmOf(a) < 15) && !/6[0-9][0-9]\s*km/.test(y.areas.join(' '));
    const r = await ev(`T.run('seene mein dard hai aur saans lene mein mushkil ho rahi hai', {ageGroup:'adult', duration:'today', severity:'mild', pregnant:'no'})`);
    const rOk = r.risk === 'red' && r.names.length === 1 && r.names[0].includes('Demo THQ Hospital, Larkana (sample)') && r.types[0] === 'THQ' && r.areas[0].includes('Larkana') && kmOf(r.areas[0]) > 0 && kmOf(r.areas[0]) < 7 && r.place.includes('Larkana');
    await ev(`document.querySelector('#resultCard button[data-action="print"]').click(); true;`);
    await sleep(200);
    const p = await ev(`(async function(){ const t = document.getElementById('printSheet').innerText; document.getElementById('printCloseBtn').click(); return t; })()`);
    const pOk = p.includes('Larkana') && p.includes('Demo THQ Hospital, Larkana (sample)') && p.includes('km from Larkana centre') === false || (p.includes('Demo THQ Hospital, Larkana (sample)') && /km/.test(p));
    const pOk2 = p.includes('Larkana') && p.includes('Demo THQ Hospital, Larkana (sample)') && /Approx\. [0-9.]+ km from Larkana centre/.test(p) && p.includes('Demo hours');
    record('Larkana (area dropdown): near box + Yellow result card (BHU + RHC demo) + Red result card (THQ) + formal report all name the Larkana demo facilities with small local distances and demo hours - the old ~637/656 km Jaranwala distances are gone', nearOk && noHuge && yOk && rOk && pOk2, JSON.stringify({ near: { sel: near.sel, bhu: near.bhu.slice(0, 70), rhc: near.rhc.slice(0, 70), hosp: near.hosp.slice(0, 70), km: [kb, kr, kh] }, y: { risk: y.risk, names: y.names, areas: y.areas }, r: { risk: r.risk, names: r.names, areas: r.areas } }).slice(0, 900));
  } catch (e) { record('B3 Larkana', false, e.message); }

  // ---------- B4: Faisalabad via dropdown: DHQ hospital; typed city matches dropdown ----------
  try {
    const fsd = await ev(`(async function(){ T.area('faisalabad'); await T.wait(60); const n = T.near(); const y = await T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'}); const r = await T.run('seene mein dard hai aur saans mushkil ho rahi hai', {ageGroup:'adult', duration:'today', severity:'mild', pregnant:'no'}); return { n, y, r }; })()`);
    const nOk = fsd.n.frame === '31.41870,73.07910' && fsd.n.bhu.includes('Demo BHU, Faisalabad (sample)') && fsd.n.hosp.includes('Demo DHQ Hospital, Faisalabad (sample)') && kmOf(fsd.n.bhu) < 6 && kmOf(fsd.n.hosp) < 7;
    const yOk = fsd.y.risk === 'yellow' && fsd.y.names.every(n => n.includes('Faisalabad')) && fsd.y.areas.every(a => a.includes('Faisalabad') && kmOf(a) > 0 && kmOf(a) < 15);
    const rOk = fsd.r.risk === 'red' && fsd.r.names.length === 1 && fsd.r.names[0].includes('Demo DHQ Hospital, Faisalabad (sample)') && fsd.r.types[0] === 'DHQ' && kmOf(fsd.r.areas[0]) < 7;
    // typed city 'Multan' behaves like selecting Multan in the dropdown
    const typed = await ev(`(async function(){ document.getElementById('resetBtn').click(); T.city('Multan'); await T.wait(60); const n = T.near(); const y = await T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'}); return { n, y }; })()`);
    const tOk = typed.n.sel === 'multan' && typed.n.selText === 'Multan' && typed.n.frame === '30.15750,71.52490' && typed.n.bhu.includes('Demo BHU, Multan (sample)') && typed.y.names.every(n => n.includes('Multan')) && typed.y.areas.every(a => a.includes('Multan') && kmOf(a) > 0 && kmOf(a) < 15);
    record('Faisalabad (dropdown): own demo BHU + RHC + DHQ with small local km in the near box, the Yellow and Red result cards; typed city "Multan" syncs the dropdown and uses the Multan demo facilities', nOk && yOk && rOk && tOk, JSON.stringify({ fsd: { bhu: fsd.n.bhu.slice(0, 60), hosp: fsd.n.hosp.slice(0, 60), rNames: fsd.r.names }, typed: { sel: typed.n.sel, bhu: typed.n.bhu.slice(0, 60), names: typed.y.names } }).slice(0, 700));
  } catch (e) { record('B4 Faisalabad + typed city', false, e.message); }

  // ---------- B5: unknown city: honest generic fallback (no fake distance, no placeholder facility names) ----------
  try {
    const r = await ev(`(async function(){
      T.city('Atlantis');
      await T.wait(80);
      const n = T.near();
      const y = await T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'});
      const rd = await T.run('seene mein dard hai aur saans mushkil ho rahi hai', {ageGroup:'adult', duration:'today', severity:'mild', pregnant:'no'});
      return { n, y, rd };
    })()`);
    const n = r.n;
    const nOk = n.status.includes('Atlantis') && n.statusCls.includes('is-error') && n.frame === null && n.iframes === 0 && n.place.includes('Atlantis') && /Nearest BHU \/ RHC/.test(n.generic) && /not verified/i.test(n.generic) && !n.bhu && !n.rhc && !n.hosp && !/km/.test(n.nearText) && n.bhuLink.toLowerCase().includes('atlantis') && n.hospLink.toLowerCase().includes('atlantis') && n.sel === '' && n.loc.kind === 'unknown';
    const yOk = r.y.risk === 'yellow' && r.y.place.includes('Atlantis') && /no demo data/i.test(r.y.place) && r.y.names.length === 2 && r.y.names.some(x => /^BHU/.test(x)) && r.y.names.some(x => /^RHC/.test(x)) && r.y.names.every(x => !x.includes('Atlantis') && !/Demo /.test(x)) && r.y.areas.every(a => !/km/i.test(a) && /Ask locally/i.test(a));
    const rOk = r.rd.risk === 'red' && r.rd.names.length === 1 && /THQ or DHQ/.test(r.rd.names[0]) && !r.rd.names[0].includes('Atlantis') && !/km/i.test(r.rd.areas[0]);
    record('Unknown city "Atlantis": search links for Atlantis, generic nearest BHU/RHC wording, no map, no demo facility names, no fake distance in the near box or in the Yellow/Red result cards (generic BHU/RHC and THQ/DHQ wording only)', nOk && yOk && rOk, JSON.stringify({ n: { status: n.status.slice(0, 70), generic: n.generic.slice(0, 60), loc: n.loc }, y: { place: r.y.place, names: r.y.names, areas: r.y.areas.map(a => a.slice(0, 40)) }, rd: { names: r.rd.names, areas: r.rd.areas.map(a => a.slice(0, 40)) } }).slice(0, 800));
  } catch (e) { record('B5 unknown city', false, e.message); }

  // ---------- B6: GPS near a demo city and GPS far from every demo city ----------
  try {
    const near = await ev(`(async function(){
      Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: function (ok) { ok({ coords: { latitude: 27.56, longitude: 68.21 } }); } } });
      document.getElementById('gpsBtn').click();
      await T.wait(250);
      const n = T.near();
      const y = await T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'});
      return { n, y };
    })()`);
    const nearOk = near.n.loc.kind === 'gps' && near.n.loc.cityId === 'larkana' && near.n.sel === 'larkana' && near.n.frame === '27.56000,68.21000' && near.n.place.includes('Near Larkana') && near.n.bhu.includes('Demo BHU, Larkana (sample)') && kmOf(near.n.bhu) < 6 && near.y.risk === 'yellow' && near.y.names.every(x => x.includes('Larkana')) && near.y.areas.every(a => kmOf(a) > 0 && kmOf(a) < 15);
    const far = await ev(`(async function(){
      Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: function (ok) { ok({ coords: { latitude: 35.85, longitude: 74.30 } }); } } });
      document.getElementById('gpsBtn').click();
      await T.wait(250);
      const n = T.near();
      const y = await T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'});
      return { n, y };
    })()`);   // Hunza area: nearest demo city is Islamabad, over 250 km away
    const farOk = far.n.loc.kind === 'gps' && far.n.loc.cityId === null && far.n.sel === '' && far.n.frame === '35.85000,74.30000' && far.n.tiles === 9 && far.n.place.includes('Your location') && /not near any demo area/i.test(far.n.status) && /Nearest BHU \/ RHC/.test(far.n.generic) && !far.n.bhu && !far.n.hosp && !/km/.test(far.n.nearText) && far.n.bhuLink.toLowerCase().includes('your%20location') && far.y.risk === 'yellow' && far.y.names.every(x => !/Demo /.test(x)) && far.y.areas.every(a => !/km/i.test(a));
    record('GPS near Larkana: uses the Larkana demo area (dropdown synced, "Near Larkana", small local km, result card Larkana). GPS far from every demo city (Hunza): map on the real position, honest "not near any demo area" status, generic nearest BHU/RHC wording, no fake distance, no demo facility names', nearOk && farOk, JSON.stringify({ near: { loc: near.n.loc, place: near.n.place, bhu: near.n.bhu.slice(0, 60), names: near.y.names }, far: { loc: far.n.loc, place: far.n.place, status: far.n.status.slice(0, 70), generic: far.n.generic.slice(0, 50), yNames: far.y.names, yAreas: far.y.areas.map(a => a.slice(0, 30)) } }).slice(0, 900));
  } catch (e) { record('B6 GPS', false, e.message); }

  // ---------- B7: consistent updates everywhere + reset to placeholder + stale guard ----------
  try {
    const r = await ev(`(async function(){
      T.area('lahore'); await T.wait(60);
      const y1 = await T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'});
      T.area('quetta'); await T.wait(60);
      const afterSwitch = { hidden: document.getElementById('resultSection').hidden, stale: !document.getElementById('staleNotice').hidden, sel: document.getElementById('areaSelect').value, place: T.near().place, bhu: T.near().bhu };
      const y2 = await T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'});
      T.area(''); await T.wait(60);
      const cleared = { loc: HB_APP.state.location, hidden: document.getElementById('resultSection').hidden, hasFrame: !!document.getElementById('tileMap'), empty: document.getElementById('locEmpty') ? document.getElementById('locEmpty').innerText.slice(0, 40) : '', stale: !document.getElementById('staleNotice').hidden, sel: document.getElementById('areaSelect').value, status: document.getElementById('locStatus').innerText };
      return { y1, afterSwitch, y2, cleared };
    })()`);
    const pass = r.y1.risk === 'yellow' && r.y1.names.every(n => n.includes('Lahore')) && r.afterSwitch.hidden && r.afterSwitch.stale && r.afterSwitch.sel === 'quetta' && r.afterSwitch.place.includes('Quetta') && r.afterSwitch.bhu.includes('Demo BHU, Quetta (sample)') && r.y2.risk === 'yellow' && r.y2.names.every(n => n.includes('Quetta')) && r.cleared.loc === null && r.cleared.hidden && r.cleared.hasFrame === false && r.cleared.empty.includes('No area selected yet') && r.cleared.stale && r.cleared.sel === '' && r.cleared.status === '';
    record('Switching the area (Lahore -> Quetta) clears the old result, updates map + near box, and the next result card uses the new area (Quetta); choosing the placeholder again returns to the neutral empty state (no map, empty status, stale notice)', pass, JSON.stringify({ y1: r.y1.names, sw: { hidden: r.afterSwitch.hidden, place: r.afterSwitch.place }, y2: r.y2.names, cleared: r.cleared }).slice(0, 700));
  } catch (e) { record('B7 switching + reset', false, e.message); }

  // ---------- B8: localization (Roman Urdu + Urdu RTL) for dropdown, near box and result card ----------
  try {
    const r = await ev(`(async function(){
      T.lang('rm'); await T.wait(250);
      T.area('larkana'); await T.wait(80);
      const rm = { label: document.getElementById('areaLabel').innerText, first: document.getElementById('areaSelect').options[0].innerText, selText: document.getElementById('areaSelect').selectedOptions[0].innerText, bhu: T.near().bhu, hours: T.near().hours, demo: T.near().demo };
      const y = await T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'});
      T.lang('ur'); await T.wait(300);
      const ur = { label: document.getElementById('areaLabel').innerText, first: document.getElementById('areaSelect').options[0].innerText, selText: document.getElementById('areaSelect').selectedOptions[0].innerText, bhu: T.near().bhu, hours: T.near().hours, place: T.near().place, dir: document.documentElement.dir };
      const y2 = { place: document.getElementById('facilityPlace').innerText, names: T.qa('#resultCard .facility .facility-name').map(e => e.innerText), areas: T.qa('#resultCard .facility .facility-area').map(e => e.innerText), demo: (document.querySelector('#resultCard .demo-tag') || { innerText: '' }).innerText, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth };
      T.lang('en'); await T.wait(250);
      return { rm, y, ur, y2 };
    })()`);
    const urdu = /[\u0600-\u06FF]/;
    const rmOk = r.rm.label.includes('demo ilaqa') && r.rm.first.includes('Ilaqa chunein') && r.rm.selText === 'Larkana' && r.rm.bhu.includes('Demo BHU, Larkana (namoona)') && /km/.test(r.rm.bhu) && r.rm.hours.includes('sirf namoona') && r.y.names.some(n => n.includes('namoona')) && r.y.areas.every(a => a.includes('Larkana'));
    const urOk = urdu.test(r.ur.label) && urdu.test(r.ur.first) && r.ur.selText.includes('لاڑکانہ') && urdu.test(r.ur.bhu) && r.ur.bhu.includes('ڈیمو') && r.ur.hours.includes('صرف نمونہ') && urdu.test(r.ur.place) && r.ur.dir === 'rtl' && r.y2.names.length === 2 && r.y2.names.every(n => urdu.test(n) && n.includes('لاڑکانہ')) && r.y2.areas.every(a => urdu.test(a) && a.includes('لاڑکانہ')) && urdu.test(r.y2.place) && urdu.test(r.y2.demo) && r.y2.sw === r.y2.cw;
    record('Localization: Roman Urdu and Urdu (RTL) labels for the area dropdown, placeholder, near box (demo names, demo hours) and the Yellow result card facility names/areas/place/demo label after a language switch; no horizontal scroll in Urdu at 360px', rmOk && urOk, JSON.stringify({ rm: r.rm, ur: { label: r.ur.label, first: r.ur.first, selText: r.ur.selText, bhu: r.ur.bhu.slice(0, 60) }, y2: { names: r.y2.names, sw: r.y2.sw, cw: r.y2.cw } }).slice(0, 800));
  } catch (e) { record('B8 localization', false, e.message); }

  // ---------- B9: desktop layout: area select visible, near box clean, no horizontal scroll ----------
  try {
    await setVp(1280, 800, false);
    const r = await ev(`(async function(){
      document.getElementById('resetBtn').click();
      T.area('jaranwala'); await T.wait(80);
      const card = document.getElementById('locationCard');
      card.scrollIntoView({ block: 'start', behavior: 'instant' });
      await T.wait(60);
      const s = document.getElementById('areaSelect').getBoundingClientRect();
      const n = T.near();
      return { h: Math.round(s.height), w: Math.round(s.width), sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, bhu: n.bhu, hosp: n.hosp, kmB: /([0-9.]+)\\s*km/.exec(n.bhu) ? parseFloat(/([0-9.]+)\\s*km/.exec(n.bhu)[1]) : NaN, kmH: /([0-9.]+)\\s*km/.exec(n.hosp) ? parseFloat(/([0-9.]+)\\s*km/.exec(n.hosp)[1]) : NaN };
    })()`);
    const pass = r.h >= 44 && r.w > 300 && r.sw === r.cw && r.bhu.includes('Demo BHU, Jaranwala (sample)') && r.hosp.includes('Demo THQ Hospital, Jaranwala (sample)') && r.kmB > 0 && r.kmB < 6 && r.kmH > 0 && r.kmH < 7;
    record('Desktop 1280px: area dropdown spans the location card, Jaranwala shows its own demo BHU/THQ with small local km, no horizontal scroll', pass, JSON.stringify(r).slice(0, 300));
  } catch (e) { record('B9 desktop', false, e.message); }

  record('Zero console/runtime errors during the area-selector suite', jsErrors.length === 0, JSON.stringify(jsErrors.slice(0, 4)));
  console.log('\nSUMMARY ' + passed + '/' + (passed + failed) + ' passed');
  try { chrome.kill(); } catch (e) {}
  try { server.close(); } catch (e) {}
  if (failed) { console.log('FAILURES:\n' + failures.join('\n')); process.exit(1); }
  process.exit(0);
}
main().catch(e => { console.error('HARNESS ERROR', e); try { chrome.kill(); } catch (_) {} try { server.close(); } catch (_) {} process.exit(3); });
