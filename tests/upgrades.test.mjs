// HealthBridge AI - upgrade tests: second AI provider chain (in api-llm.test.mjs), Overpass real
// facilities via /api/facilities, Google Maps embed/directions, privacy, RTL and offline fallbacks.
// Node built-ins only. Run: node tests/upgrades.test.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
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

/* ---------- fixtures: Overpass-shaped responses ---------- */
const LARKANA_FIXTURE = [
  { type: 'node', id: 11, lat: 27.570, lon: 68.220, tags: { name: 'Civil Hospital Larkana', amenity: 'hospital' } },
  { type: 'node', id: 12, lat: 27.5615, lon: 68.2145, tags: { name: 'Larkana City Clinic', amenity: 'clinic', opening_hours: 'Mo-Sa 09:00-17:00' } },
  { type: 'node', id: 13, lat: 27.565, lon: 68.215, tags: { name: 'BHU Sachal Colony', amenity: 'clinic', healthcare: 'health_centre' } },
  { type: 'node', id: 14, lat: 27.560, lon: 68.240, tags: { name: 'THQ Hospital Dokri', amenity: 'hospital' } },
  { type: 'way', id: 15, center: { lat: 27.575, lon: 68.230 }, tags: { name: 'DHQ Hospital Larkana', amenity: 'hospital' } },
  { type: 'node', id: 16, lat: 27.561, lon: 68.2125, tags: { amenity: 'clinic' } },
  { type: 'node', id: 17, lat: 27.30, lon: 68.50, tags: { name: 'Far Clinic', amenity: 'clinic' } },
  { type: 'node', id: 18, lat: 27.562, lon: 68.213, tags: { name: 'City Doctors', amenity: 'doctors' } }
];
const FAISALABAD_FIXTURE = [
  { type: 'node', id: 21, lat: 31.4180, lon: 73.0790, tags: { name: 'Faisalabad City Clinic', amenity: 'clinic' } },
  { type: 'node', id: 22, lat: 31.430, lon: 73.090, tags: { name: 'Allied Hospital Faisalabad', amenity: 'hospital' } }
];

/* ---------- 1. /api/facilities unit tests (mocked Overpass) ---------- */
const facilitiesHandler = require(path.join(PROJECT, 'api', 'facilities.js'));
const facInternals = facilitiesHandler._internals;
function makeRes() {
  return {
    statusCode: 0, headers: {}, body: '', headersSent: false,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    end(chunk) { this.body = chunk ? String(chunk) : ''; this.headersSent = true; }
  };
}
async function callFac(req) {
  const res = makeRes();
  await facilitiesHandler(req, res);
  let json = null; try { json = JSON.parse(res.body); } catch (e) {}
  return { status: res.statusCode, headers: res.headers, body: res.body, json };
}
const FAC_HOST = 'healthbridge-ai-kappa.vercel.app';
const FAC_HEADERS = { host: FAC_HOST, origin: 'https://' + FAC_HOST, 'content-type': 'application/json' };
const FAC_ENDPOINTS = ['https://overpass-api.de/api/interpreter'];
const NOMINATIM_SEARCH = 'https://nominatim.openstreetmap.org/search';
function overpassReply(elements) {
  return { ok: true, status: 200, json: async () => ({ version: 0.6, elements }) };
}

async function apiFacilityTests() {
  const realFetch = global.fetch;
  let calls = [];
  let impl = null;
  global.fetch = async (url, init) => {
    calls.push({ url, init });
    if (impl) return impl(url, init);
    throw new Error('no overpass mock set');
  };
  const logs = [];
  const origLog = console.log, origErr = console.error, origWarn = console.warn, origInfo = console.info;
  async function test(name, fn) {
    try { await fn(); record(name, true); } catch (e) { record(name, false, e.message); }
  }
  function assert(c, m) { if (!c) throw new Error(m || 'assertion failed'); }
  function eq(a, b, m) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || 'not equal') + ': got ' + JSON.stringify(a) + ' want ' + JSON.stringify(b)); }
  function spyStart() { logs.length = 0; console.log = (...a) => logs.push(a.join(' ')); console.error = (...a) => logs.push(a.join(' ')); console.warn = (...a) => logs.push(a.join(' ')); console.info = (...a) => logs.push(a.join(' ')); }
  function spyStop() { console.log = origLog; console.error = origErr; console.warn = origWarn; console.info = origInfo; return logs.slice(); }

  await test('Facilities API: GET -> 200 {configured:true, source:openstreetmap}, no upstream call', async () => {
    facInternals.rateBuckets.clear(); calls = [];
    const r = await callFac({ method: 'GET', headers: { host: FAC_HOST } });
    eq(r.status, 200);
    eq(r.json, { configured: true, source: 'openstreetmap' });
    assert(r.headers['cache-control'] === 'no-store', 'cache-control');
    eq(calls.length, 0);
  });

  await test('Facilities API: POST cross-origin -> 403, invalid coords/body -> 400, no upstream call', async () => {
    facInternals.rateBuckets.clear(); calls = [];
    let r = await callFac({ method: 'POST', headers: { host: FAC_HOST, origin: 'https://evil.example' }, body: { lat: 27.559, lon: 68.212 } });
    eq(r.status, 403);
    r = await callFac({ method: 'POST', headers: FAC_HEADERS, body: { lat: 999, lon: 68.212 } });
    eq(r.status, 400);
    r = await callFac({ method: 'POST', headers: FAC_HEADERS, body: { lat: 27.559, lon: 68.212, extra: 1 } });
    eq(r.status, 400);
    r = await callFac({ method: 'POST', headers: FAC_HEADERS, body: { lat: 'north', lon: 68.212 } });
    eq(r.status, 400);
    eq(calls.length, 0);
  });

  await test('Facilities API: POST Larkana builds a 15 km Overpass query, trims named elements, returns attribution, no logs', async () => {
    facInternals.rateBuckets.clear(); calls = [];
    impl = async () => overpassReply([
      { type: 'node', id: 1, lat: 27.561, lon: 68.213, tags: { name: 'Larkana City Clinic', amenity: 'clinic', opening_hours: 'Mo-Sa 09:00-17:00', phone: '+92...' } },
      { type: 'way', id: 2, center: { lat: 27.570, lon: 68.220 }, tags: { name: 'Civil Hospital Larkana', amenity: 'hospital' } },
      { type: 'node', id: 3, lat: 27.562, lon: 68.214, tags: { amenity: 'clinic' } }
    ]);
    spyStart();
    let r;
    try { r = await callFac({ method: 'POST', headers: FAC_HEADERS, body: { lat: 27.559, lon: 68.212 } }); }
    finally { spyStop(); }
    eq(r.status, 200);
    assert(r.json.available === true && r.json.source === 'openstreetmap' && r.json.attribution === 'OpenStreetMap contributors', 'shape');
    eq(r.json.elements.length, 2, 'unnamed element trimmed');
    eq(r.json.elements[0].tags.name, 'Larkana City Clinic');
    assert(!('phone' in r.json.elements[0].tags), 'only display tags kept');
    eq(r.json.elements[1].lat, 27.57);
    eq(calls.length, 1);
    eq(calls[0].url, FAC_ENDPOINTS[0]);
    eq(calls[0].init.method, 'POST');
    assert(/^HealthBridgeAI\/1\.0 \(\+https:\/\//.test(calls[0].init.headers['User-Agent']), 'custom app User-Agent with contact URL');
    const q = decodeURIComponent(String(calls[0].init.body).replace(/^data=/, ''));
    assert(/around:15000,27\.55900,68\.21200/.test(q), '15 km radius and coordinates in query: ' + q);
    assert(['hospital', 'clinic', 'doctors', 'healthcare'].every(k => q.includes('nwr["amenity"="' + k + '"]')), 'amenity filters in query');
    assert(/out center tags 30/.test(q), 'limited output in query');
    eq(logs.length, 0, 'no server logging');
  });

  await test('Facilities API: Overpass fails -> OpenStreetMap Nominatim bounded fallback (1 req/s, health types only); both failing -> classified fallback', async () => {
    facInternals.rateBuckets.clear(); calls = [];
    impl = async (url) => {
      if (url === FAC_ENDPOINTS[0]) return { ok: false, status: 504, json: async () => ({}) };
      if (url.startsWith(NOMINATIM_SEARCH + '?')) {
        const q = new URL(url).searchParams.get('q');
        if (q === 'hospital') return { ok: true, status: 200, json: async () => ([
          { category: 'amenity', type: 'hospital', name: 'Fallback Hospital', lat: '31.420', lon: '73.080', osm_type: 'node', osm_id: 9, extratags: { opening_hours: '24/7', healthcare: 'hospital' } },
          { category: 'amenity', type: 'pharmacy', name: 'Not A Clinic', lat: '31.421', lon: '73.081', osm_type: 'node', osm_id: 10 },
          { category: 'amenity', type: 'hospital', name: 'Corner Hospital Too Far', lat: '31.55', lon: '73.20', osm_type: 'node', osm_id: 11 }
        ]) };
        return { ok: true, status: 200, json: async () => ([]) };
      }
      throw new Error('unexpected url ' + url);
    };
    const t0 = Date.now();
    let r = await callFac({ method: 'POST', headers: FAC_HEADERS, body: { lat: 31.4187, lon: 73.0791 } });
    const elapsed = Date.now() - t0;
    eq(r.json.available, true);
    eq(r.json.elements.length, 1, 'pharmacy and >15 km viewbox-corner result filtered out');
    eq(r.json.elements[0].tags.name, 'Fallback Hospital');
    eq(r.json.elements[0].tags.opening_hours, '24/7');
    eq(calls.length, 3, 'Overpass once + Nominatim hospital + clinic');
    assert(calls[1].url.startsWith(NOMINATIM_SEARCH + '?'), 'Nominatim search URL');
    const np1 = new URL(calls[1].url).searchParams;
    eq(np1.get('q'), 'hospital');
    eq(np1.get('bounded'), '1');
    eq(np1.get('format'), 'jsonv2');
    assert(/^[-0-9.]+,[-0-9.]+,[-0-9.]+,[-0-9.]+$/.test(np1.get('viewbox')), 'bounded viewbox around coordinates');
    eq(new URL(calls[2].url).searchParams.get('q'), 'clinic');
    assert(/^HealthBridgeAI\/1\.0 \(\+https:\/\//.test(calls[1].init.headers['User-Agent']), 'Nominatim User-Agent');
    assert(elapsed >= 900, 'Nominatim calls spaced about 1 second apart: ' + elapsed + 'ms');

    calls = []; impl = async () => { const e = new Error('aborted'); e.name = 'AbortError'; throw e; };
    r = await callFac({ method: 'POST', headers: FAC_HEADERS, body: { lat: 30.1798, lon: 66.975 } });
    eq(r.status, 200);
    eq(r.json, { available: false, reason: 'timeout' });
    eq(calls.length, 3, 'one Overpass attempt + at most two Nominatim terms, no rapid retries');

    calls = []; impl = async () => ({ ok: true, status: 200, json: async () => ({ version: 0.6, elements: [] }) });
    r = await callFac({ method: 'POST', headers: FAC_HEADERS, body: { lat: 24.86, lon: 67.01 } });
    assert(r.json.available === true && Array.isArray(r.json.elements) && r.json.elements.length === 0, 'empty Overpass result is a valid empty list');
    eq(calls.length, 1, 'zero Overpass results do not trigger extra queries');
  });

  await test('Facilities API: in-memory rate limit 30/min per IP -> 31st returns available:false reason:rate_limited', async () => {
    facInternals.rateBuckets.clear(); calls = [];
    impl = async () => overpassReply([]);
    const headers = Object.assign({}, FAC_HEADERS, { 'x-forwarded-for': '203.0.113.9' });
    for (let i = 0; i < 30; i++) {
      const r = await callFac({ method: 'POST', headers, body: { lat: 27.559, lon: 68.212 } });
      assert(r.json.available === true, 'call ' + i);
    }
    const r31 = await callFac({ method: 'POST', headers, body: { lat: 27.559, lon: 68.212 } });
    eq(r31.json, { available: false, reason: 'rate_limited' });
    const other = await callFac({ method: 'POST', headers: Object.assign({}, FAC_HEADERS, { 'x-forwarded-for': '203.0.113.10' }), body: { lat: 27.559, lon: 68.212 } });
    assert(other.json.available === true, 'other IP not limited');
  });

  global.fetch = realFetch;
}

/* ---------- 2. Browser suite ---------- */
let facMode = { available: true, elements: LARKANA_FIXTURE, reason: '' };
const facPosts = [];
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname === '/__fac') {
    let b = ''; req.on('data', c => { b += c; });
    req.on('end', () => { try { facMode = JSON.parse(b || '{}'); } catch (e) {} res.setHeader('Content-Type', 'application/json'); res.end('{"ok":true}'); });
    return;
  }
  if (u.pathname === '/__facreset') { facPosts.length = 0; res.setHeader('Content-Type', 'application/json'); res.end('{"ok":true}'); return; }
  if (u.pathname === '/api/llm') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ configured: true, available: false, reason: 'rate_limited' }));
    return;
  }
  if (u.pathname === '/api/facilities') {
    let b = ''; req.on('data', c => { b += c; });
    req.on('end', () => {
      let body = null; try { body = JSON.parse(b || '{}'); } catch (e) {}
      facPosts.push(body);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      if (facMode && facMode.available === true) {
        res.end(JSON.stringify({ available: true, source: 'openstreetmap', attribution: 'OpenStreetMap contributors', elements: facMode.elements || [] }));
      } else {
        res.end(JSON.stringify({ available: false, reason: (facMode && facMode.reason) || 'unavailable' }));
      }
    });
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
async function setFac(mode) { facMode = mode; await fetch(ORIGIN + '/__fac', { method: 'POST', body: JSON.stringify(mode) }); }
async function resetFacPosts() { facPosts.length = 0; await fetch(ORIGIN + '/__facreset'); }

const PORT = 9800 + Math.floor(Math.random() * 80);
const USER_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-upg-'));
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
    return { risk: this.risk(), tags: HB_APP.state.result.tags.slice(), ai: HB_APP.state.result.ai, facilities: HB_APP.state.result.facilities };
  },
  async waitFacilities(timeout) {
    const t0 = Date.now();
    while (Date.now() - t0 < (timeout || 4000)) {
      if (document.querySelector('#realFacilityList .real-facility, #nearBhu, #nearGeneric')) return true;
      await new Promise(r => setTimeout(r, 40));
    }
    return false;
  },
  near() {
    const g = id => { const el = document.getElementById(id); return el ? el.innerText : ''; };
    return {
      source: g('realFacilitySource'), note: g('realFacilityNote'), demo: g('nearDemoTag'), bhu: g('nearBhu'), generic: g('nearGeneric'),
      place: g('nearPlace'), loading: g('nearRealLoading'),
      real: Array.from(document.querySelectorAll('#realFacilityList .real-facility')).map(el => ({
        name: (el.querySelector('.real-fac-name') || {}).innerText || '',
        text: el.innerText,
        type: (el.querySelector('.fac-type') || {}).innerText || '',
        dir: el.querySelector('.dir-link') ? el.querySelector('.dir-link').getAttribute('href') : null,
        target: el.querySelector('.dir-link') ? el.querySelector('.dir-link').getAttribute('target') : null,
        rel: el.querySelector('.dir-link') ? el.querySelector('.dir-link').getAttribute('rel') : null
      }))
    };
  },
  resultFacilities() {
    return Array.from(document.querySelectorAll('#resultCard .facility')).map(el => ({
      name: (el.querySelector('.facility-name') || {}).innerText || '',
      type: (el.querySelector('.fac-type') || {}).innerText || '',
      area: (el.querySelector('.facility-area') || {}).innerText || '',
      dir: el.querySelector('.dir-link') ? el.querySelector('.dir-link').getAttribute('href') : null,
      target: el.querySelector('.dir-link') ? el.querySelector('.dir-link').getAttribute('target') : null,
      rel: el.querySelector('.dir-link') ? el.querySelector('.dir-link').getAttribute('rel') : null
    }));
  },
  mapInfo() {
    const f = document.getElementById('googleMapFrame'), t = document.getElementById('tileMap'), pane = document.getElementById('mapOsmPane');
    return {
      google: f ? f.getAttribute('src') : null,
      loading: f ? f.getAttribute('loading') : null,
      iframeHidden: f ? !!f.hidden : null,
      paneHidden: pane ? !!pane.hidden : null,
      tiles: t ? t.querySelectorAll('.osmtile').length : 0,
      lat: t ? t.getAttribute('data-lat') : null,
      open: document.getElementById('mapOpenLink') ? document.getElementById('mapOpenLink').getAttribute('href') : null,
      noteHidden: document.getElementById('mapFallbackNote') ? !!document.getElementById('mapFallbackNote').hidden : null,
      offline: !!document.getElementById('mapOffline')
    };
  }
};
true;
`;

async function main() {
  await apiFacilityTests();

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
    await sleep(250);
  }
  await vp(390, 844, true);
  await fresh();

  // ---------- 3: parser unit checks in the browser ----------
  try {
    const r = await ev(`(function(){
      const f = ${JSON.stringify(LARKANA_FIXTURE)};
      const out = HB_APP.parseOverpassFacilities({ elements: f }, 27.559, 68.212);
      return out.map(x => ({ name: x.name, kind: x.kind, group: x.group, km: x.km, hours: x.openingHours }));
    })()`);
    const names = r.map(x => x.name);
    const sorted = r.every((x, i) => i === 0 || x.km >= r[i - 1].km);
    const by = Object.fromEntries(r.map(x => [x.name, x]));
    const ok = sorted && r.length === 6 && names[0] === 'City Doctors' && by['City Doctors'].kind === 'doctor' && by['City Doctors'].group === 'primary'
      && by['BHU Sachal Colony'].kind === 'bhu' && by['Larkana City Clinic'].kind === 'clinic'
      && by['Civil Hospital Larkana'].kind === 'hospital' && by['Civil Hospital Larkana'].group === 'hospital'
      && by['DHQ Hospital Larkana'].kind === 'dhq' && by['THQ Hospital Dokri'].kind === 'thq'
      && by['Larkana City Clinic'].hours === 'Mo-Sa 09:00-17:00' && by['Civil Hospital Larkana'].hours === ''
      && !names.includes('Far Clinic') && r.every(x => x.km > 0 && x.km <= 15);
    record('Overpass parser: sorts by straight-line km, maps BHU/THQ/DHQ only from OSM tags, keeps Hospital/Clinic/Doctor labels, drops unnamed/out-of-radius, hours only when present', ok, JSON.stringify(r).slice(0, 650));
  } catch (e) { record('overpass parser unit', false, e.message); }

  // ---------- 4: real facilities render + cache + result card + report ----------
  try {
    await setFac({ available: true, elements: LARKANA_FIXTURE });
    await resetFacPosts();
    const r = await ev(`(async function(){
      T.area('larkana');
      await T.waitFacilities();
      const near = T.near();
      const posts1 = null;
      T.lang('rm'); await new Promise(r => setTimeout(r, 200));
      const rmSource = document.getElementById('realFacilitySource') ? document.getElementById('realFacilitySource').innerText : '';
      const rmDir = document.querySelector('#realFacilityList .dir-link') ? document.querySelector('#realFacilityList .dir-link').innerText : '';
      T.lang('en'); await new Promise(r => setTimeout(r, 200));
      T.area(''); T.area('larkana'); await T.waitFacilities(); await new Promise(r => setTimeout(r, 120));
      return { near, rmSource, rmDir };
    })()`);
    const near = r.near;
    const names = near.real.map(x => x.name);
    const kms = near.real.map(x => { const m = /([0-9.]+)\s*km/.exec(x.text); return m ? parseFloat(m[1]) : NaN; });
    const sorted = kms.every((v, i) => i === 0 || v >= kms[i - 1]) && kms.every(v => isFinite(v) && v > 0 && v <= 15);
    const first = near.real[0];
    const clinic = near.real.find(x => x.name.includes('Larkana City Clinic'));
    const hosp = near.real.find(x => x.name.includes('Civil Hospital Larkana'));
    const dir = first && first.dir ? new URL(first.dir) : null;
    const ok = near.source === 'Facility data: OpenStreetMap contributors'
      && /verify before travelling/i.test(near.note) && /incomplete|out of date/i.test(near.note)
      && near.real.length === 5 && sorted && names[0].includes('City Doctors')
      && !near.demo && !near.bhu && !/Demo BHU|Demo RHC|Demo THQ|Demo DHQ/i.test(near.real.map(x => x.text).join(' '))
      && first.type === 'Doctor\'s clinic'
      && dir && /google\.[a-z.]+$/.test(dir.hostname) && dir.pathname === '/maps/dir/' && dir.searchParams.get('api') === '1'
      && /27\.56200,68\.21300/.test(dir.searchParams.get('destination') || '')
      && first.target === '_blank' && /noopener/.test(first.rel || '')
      && clinic && /OSM hours: Mo-Sa 09:00-17:00/.test(clinic.text) && hosp && !/OSM hours/.test(hosp.text)
      && facPosts.length === 1 && Math.abs(facPosts[0].lat - 27.559) < 1e-6 && Math.abs(facPosts[0].lon - 68.212) < 1e-6
      && r.rmSource === 'Facility data: OpenStreetMap contributors' && r.rmDir === 'Directions';
    record('Real facilities (mocked Overpass): nearest first, real names/types/km, OSM hours only when tagged, attribution + verify note, OSM-style Directions links, no demo mixing, one cached lookup per location (no refetch on language switch or re-select)', ok, JSON.stringify({ names, kms, dir: first && first.dir, posts: facPosts, near: { source: near.source, note: near.note, rmSource: r.rmSource, rmDir: r.rmDir } }).slice(0, 800));
  } catch (e) { record('real facilities near box', false, e.message); }

  try {
    const r = await ev(`(async function(){
      const y = await T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'});
      const yFac = T.resultFacilities();
      const yPlace = document.getElementById('facilityPlace') ? document.getElementById('facilityPlace').innerText : '';
      const ySource = document.getElementById('facilitySource') ? document.getElementById('facilitySource').innerText : '';
      const yDemoTag = !!document.querySelector('#resultCard .demo-tag');
      document.querySelector('#resultCard button[data-action="print"]').click();
      await new Promise(r => setTimeout(r, 350));
      const sheet = document.getElementById('printSheet').innerText;
      const printSource = document.getElementById('printFacilitySource') ? document.getElementById('printFacilitySource').innerText : '';
      document.getElementById('printCloseBtn').click();
      const red = await T.run('seene mein dard hai aur saans lene mein mushkil ho rahi hai', {ageGroup:'adult', duration:'today', severity:'severe', pregnant:'no'});
      const rFac = T.resultFacilities();
      const bigCall = document.querySelector('#resultCard .big-call');
      const bigCallFirst = !!(bigCall && bigCall.getAttribute('href') === 'tel:1122' && bigCall.compareDocumentPosition(document.querySelector('#resultCard .facility-list')) & Node.DOCUMENT_POSITION_FOLLOWING);
      return { y, yFac, yPlace, ySource, yDemoTag, sheet, printSource, red, rFac, bigCallFirst, bigCallText: bigCall ? bigCall.innerText : '' };
    })()`);
    const yFirst = r.yFac[0];
    const yDir = yFirst && yFirst.dir ? new URL(yFirst.dir) : null;
    const yOk = r.y.risk === 'yellow' && r.yFac.length >= 1 && yFirst.name === 'City Doctors' && yFirst.type === 'Doctor\'s clinic'
      && yDir && /27\.56200,68\.21300/.test(yDir.searchParams.get('destination') || '') && yFirst.target === '_blank' && /noopener/.test(yFirst.rel || '')
      && /OpenStreetMap contributors/.test(r.ySource) && /OpenStreetMap/.test(r.yPlace) && r.yDemoTag === false
      && r.sheet.includes('City Doctors') && r.sheet.includes('Facility data: OpenStreetMap contributors') && /verify before travelling/i.test(r.sheet)
      && !r.sheet.includes('Demo facility data');
    const rFirst = r.rFac[0];
    const rDir = rFirst && rFirst.dir ? new URL(rFirst.dir) : null;
    const redOk = r.red.risk === 'red' && r.bigCallFirst && /1122/.test(r.bigCallText)
      && r.rFac.length >= 1 && rFirst.name === 'Civil Hospital Larkana' && rFirst.type === 'Hospital'
      && rDir && /27\.57000,68\.22000/.test(rDir.searchParams.get('destination') || '');
    record('Result card + report use real facilities: Yellow picks nearest primary (Doctor\'s clinic) with Directions; Red keeps Call 1122 first and picks nearest hospital (Hospital); report names the facility and prints "Facility data: OpenStreetMap contributors" + verify note; no demo tag when real data is shown', yOk && redOk, JSON.stringify({ yOk, redOk, yFac: r.yFac, rFac: r.rFac, yPlace: r.yPlace, printSource: r.printSource }).slice(0, 950));
  } catch (e) { record('result card real facilities', false, e.message); }

  // ---------- 5: Faisalabad live fixture + empty/timeout/unknown fallbacks ----------
  try {
    await setFac({ available: true, elements: FAISALABAD_FIXTURE });
    const postBefore = facPosts.length;
    const fsd = await ev(`(async function(){ T.area('faisalabad'); await T.waitFacilities(); return T.near(); })()`);
    const fsdOk = fsd.real.length === 2 && fsd.real[0].name.includes('Faisalabad City Clinic') && fsd.source.includes('OpenStreetMap contributors') && facPosts.length === postBefore + 1 && Math.abs(facPosts[postBefore].lat - 31.4187) < 1e-6 && Math.abs(facPosts[postBefore].lon - 73.0791) < 1e-6;

    await setFac({ available: true, elements: [] });
    const empty = await ev(`(async function(){ T.area('multan'); await T.waitFacilities(); await new Promise(r => setTimeout(r, 120)); return { near: T.near(), y: await T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'}), fac: T.resultFacilities(), demoTag: !!document.querySelector('#resultCard .demo-tag') }; })()`);
    const emptyOk = empty.near.real.length === 0 && !empty.near.source && /Demo BHU, Multan \(sample\)/.test(empty.near.bhu) && /Demo facility data/i.test(empty.near.demo) && empty.y.risk === 'yellow' && empty.fac.length >= 2 && /Demo BHU, Multan/.test(empty.fac[0].name) && empty.demoTag;

    await setFac({ available: false, reason: 'timeout' });
    const timeout = await ev(`(async function(){ T.area('quetta'); await T.waitFacilities(); await new Promise(r => setTimeout(r, 120)); return T.near(); })()`);
    const timeoutOk = timeout.real.length === 0 && !timeout.source && /Demo BHU, Quetta \(sample\)/.test(timeout.bhu) && /Demo facility data/i.test(timeout.demo);

    const postsBeforeUnknown = facPosts.length;
    const unknown = await ev(`(async function(){ T.lang('en'); await new Promise(r=>setTimeout(r,150)); const inp=document.getElementById('cityInput'); inp.value='Atlantis'; document.getElementById('cityUpdateBtn').click(); await new Promise(r=>setTimeout(r,150)); return { near: T.near(), loc: HB_APP.state.location, hasMap: !!document.getElementById('googleMapFrame') || !!document.getElementById('tileMap') }; })()`);
    const unknownOk = unknown.near.generic.length > 20 && unknown.near.real.length === 0 && unknown.loc.kind === 'unknown' && !unknown.hasMap && facPosts.length === postsBeforeUnknown;

    record('Facility lookup fallbacks: Faisalabad fixture replaces Larkana data with one new query; empty response and timeout response fall back to labelled demo BHU/RHC/THQ and demo result card; unknown city keeps generic wording, no map and no lookup', fsdOk && emptyOk && timeoutOk && unknownOk, JSON.stringify({ fsdOk, emptyOk, timeoutOk, unknownOk, fsd: fsd.real.map(x => x.name), emptyBhu: empty.near.bhu, timeoutBhu: timeout.bhu, posts: facPosts.length }).slice(0, 850));
  } catch (e) { record('facility fallbacks', false, e.message); }

  // ---------- 6: Google Maps embed, tab/fallback, GPS centring, Directions, offline, privacy/RTL/360px ----------
  try {
    await setFac({ available: true, elements: LARKANA_FIXTURE });
    const r = await ev(`(async function(){
      T.area('larkana'); await T.waitFacilities(); await new Promise(r => setTimeout(r, 120));
      const m0 = T.mapInfo();
      const iframe = document.getElementById('googleMapFrame');
      iframe.dispatchEvent(new Event('error'));
      await new Promise(r => setTimeout(r, 80));
      const afterError = T.mapInfo();
      const osmTabOn = document.getElementById('mapTabOsm').classList.contains('is-on');
      document.getElementById('mapTabGoogle').click(); await new Promise(r => setTimeout(r, 60));
      const googleAgain = T.mapInfo();
      document.getElementById('mapTabOsm').click(); await new Promise(r => setTimeout(r, 60));
      const osmAgain = T.mapInfo();
      const u = new URL(m0.google);
      return { m0, afterError, osmTabOn, googleAgain, osmAgain, url: { host: u.hostname, path: u.pathname, q: u.searchParams.get('q'), z: u.searchParams.get('z'), output: u.searchParams.get('output') } };
    })()`);
    const urlOk = /(^|\.)google\.[a-z.]+$/.test(r.url.host) && r.url.path === '/maps' && r.url.q === '27.55900,68.21200' && r.url.z === '14' && r.url.output === 'embed';
    const mapOk = urlOk && r.m0.loading === 'lazy' && r.m0.tiles === 9 && r.m0.lat === '27.55900'
      && /#map=14\/27\.55900\/68\.21200/.test(r.m0.open || '')
      && r.afterError.iframeHidden === true && r.afterError.paneHidden === false && r.afterError.noteHidden === false && r.osmTabOn
      && r.googleAgain.iframeHidden === false && r.googleAgain.paneHidden === true
      && r.osmAgain.iframeHidden === true && r.osmAgain.paneHidden === false;
    record('Google Maps embed: lazy iframe with output=embed and q=<lat>,<lon> at zoom 14 for Larkana, OSM tile map kept as fallback tab; error event reveals OSM map + note; tabs switch both ways; OSM bigger-map link kept', mapOk, JSON.stringify({ url: r.url, m0: r.m0, afterError: r.afterError, googleAgain: r.googleAgain, osmAgain: r.osmAgain }).slice(0, 800));

    // GPS centring + lookup
    const postsBeforeGps = facPosts.length;
    const gps = await ev(`(async function(){
      Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: function (ok) { ok({ coords: { latitude: 27.56, longitude: 68.21 } }); } } });
      document.getElementById('gpsBtn').click();
      await new Promise(r => setTimeout(r, 80));
      await T.waitFacilities(); await new Promise(r => setTimeout(r, 150));
      const m = T.mapInfo();
      const u = new URL(m.google);
      return { status: document.getElementById('locStatus').innerText, q: u.searchParams.get('q'), near: T.near(), loc: HB_APP.state.location };
    })()`);
    const gpsPosts = facPosts.slice(postsBeforeGps);
    const gpsOk = gps.loc.kind === 'gps' && gps.q === '27.56000,68.21000' && /Larkana/.test(gps.status) && /Location detected/i.test(gps.status)
      && gpsPosts.length === 1 && Math.abs(gpsPosts[0].lat - 27.56) < 1e-6 && Math.abs(gpsPosts[0].lon - 68.21) < 1e-6
      && gps.near.real.length >= 1 && gps.near.source.includes('OpenStreetMap contributors');
    record('GPS success centres the Google embed on the exact GPS coordinates, triggers one facility lookup with those coordinates and renders real facilities with attribution', gpsOk, JSON.stringify({ gps, gpsPosts }).slice(0, 700));
  } catch (e) { record('google maps + gps', false, e.message); }

  try {
    // 360 px no horizontal scroll + privacy line in en/rm/ur + Urdu RTL
    await vp(360, 800, true);
    const r = await ev(`(async function(){
      const out = {};
      for (const lang of ['en', 'rm', 'ur']) {
        T.lang(lang); await new Promise(r => setTimeout(r, 180));
        const line = document.getElementById('privacyLine').innerText;
        out[lang] = { privacy: line, dir: document.documentElement.dir, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, dirLabel: document.querySelector('#realFacilityList .dir-link') ? document.querySelector('#realFacilityList .dir-link').innerText : '', source: document.getElementById('realFacilitySource') ? document.getElementById('realFacilitySource').innerText : '' };
      }
      return out;
    })()`);
    const privacyOk = ['en', 'rm', 'ur'].every(l => /OpenStreetMap/.test(r[l].privacy) && /Google Maps/.test(r[l].privacy) && r[l].privacy.length > 80 && /not store or log|save ya log|محفوظ یا لاگ/.test(r[l].privacy));
    const urOk = r.ur.dir === 'rtl' && r.ur.dirLabel === 'راستہ دیکھیں' && r.ur.source.includes('OpenStreetMap contributors');
    const noScroll = r.en.sw === r.en.cw && r.rm.sw === r.rm.cw && r.ur.sw === r.ur.cw;
    record('Privacy line in English / Roman Urdu / Urdu discloses coordinates go to OpenStreetMap (Overpass + tiles) and Google Maps and are not stored or logged; Urdu is RTL with localized Directions label; 360 px has no horizontal scroll', privacyOk && urOk && noScroll, JSON.stringify({ privacyOk, urOk, noScroll, ur: { dir: r.ur.dir, dirLabel: r.ur.dirLabel, source: r.ur.source }, privacyLen: { en: r.en.privacy.length, rm: r.rm.privacy.length, ur: r.ur.privacy.length } }).slice(0, 600));
    await ev(`T.lang('en'); true;`);
    await vp(390, 844, true);
  } catch (e) { record('privacy rtl 360', false, e.message); }

  try {
    await setFac({ available: true, elements: LARKANA_FIXTURE });
    await ev(`(async function(){ T.area('larkana'); await T.waitFacilities(); await new Promise(r => setTimeout(r, 150)); return true; })()`);
    await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    const off = await ev(`(async function(){ window.dispatchEvent(new Event('offline')); await new Promise(r => setTimeout(r, 220)); return { map: T.mapInfo(), near: T.near(), status: document.getElementById('locStatus').innerText }; })()`);
    const offOk = off.map.offline && off.map.google === null && off.map.tiles === 0
      && off.near.real.length === 0 && off.near.source === '' && /Demo BHU, Larkana \(sample\)/.test(off.near.bhu) && /Demo facility data/i.test(off.near.demo);
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    const on = await ev(`(async function(){ window.dispatchEvent(new Event('online')); await new Promise(r => setTimeout(r, 350)); await T.waitFacilities(); return { map: T.mapInfo(), near: T.near() }; })()`);
    const onOk = !!on.map.google && on.map.tiles === 9 && on.near.real.length >= 1;
    record('Offline hides the Google embed, OSM tile map and map link while labelled demo facility text and search links stay; back online restores the map and real facilities (from cache or lookup)', offOk && onOk, JSON.stringify({ offOk, onOk, offNear: off.near, onMap: on.map }).slice(0, 700));
  } catch (e) { record('offline map/fallback', false, e.message); }

  // ---------- 7: Red safety when the AI layer falls back (both providers): still RED, Call 1122 first ----------
  try {
    const r = await ev(`(async function(){
      const res = await T.run('seene mein dard hai aur saans lene mein mushkil ho rahi hai', {ageGroup:'adult', duration:'today', severity:'severe', pregnant:'no'});
      const call = document.querySelector('#resultCard .big-call');
      const badge = document.querySelector('#aiCard .ai-badge');
      const aiText = document.getElementById('aiCard').innerText;
      const cardHtml = document.getElementById('resultCard').innerHTML;
      return { risk: res.risk, ai: res.ai, callText: call ? call.innerText : '', callHref: call ? call.getAttribute('href') : '', badge: badge ? badge.innerText : '', aiText, callBeforeGuidance: !!(call && document.querySelector('#resultCard .facility-list') && (call.compareDocumentPosition(document.querySelector('#resultCard .facility-list')) & Node.DOCUMENT_POSITION_FOLLOWING)), redFirst: /Call 1122/.test(cardHtml.slice(0, 900)), guidanceSkipped: /skipped/i.test((document.querySelector('#agentTrace .trace-step[data-agent="guidance"]') || {}).innerText || '') };
    })()`);
    const ok = r.risk === 'red' && r.ai.mode === 'dictionary' && r.ai.reason === 'rate_limited' && r.callHref === 'tel:1122'
      && r.callBeforeGuidance && /Dictionary mode/i.test(r.badge) && /rate-limit/i.test(r.aiText) && r.guidanceSkipped;
    record('Safety with both AI providers failing (mocked /api/llm rate_limited): Roman Urdu chest pain + breathing difficulty stays RED, Call 1122 first, guidance skipped, AI card honestly shows Dictionary mode + rate-limited reason', ok, JSON.stringify(r).slice(0, 650));
  } catch (e) { record('red safety with ai fallback', false, e.message); }

  try {
    const ownErrors = jsErrors.filter(e => !/google|gstatic|openstreetmap|googleapis/i.test(e));
    record('Zero console/runtime errors across the upgrade suite (ignoring external map host network noise)', ownErrors.length === 0, JSON.stringify({ ownErrors: ownErrors.slice(0, 3), all: jsErrors.slice(0, 3) }).slice(0, 500));
  } catch (e) { record('console errors', false, e.message); }

  console.log('\nSUMMARY ' + passed + '/' + (passed + failed) + ' passed');
  if (failed) console.log('FAILURES:\n' + failures.join('\n'));
  try { cdp.ws.close(); } catch (e) {}
  try { chrome.kill(); } catch (e) {}
  try { server.close(); } catch (e) {}
  process.exit(failed ? 1 : 0);
}

main().catch(e => { console.error('TEST HARNESS ERROR', e); try { chrome.kill(); } catch (x) {} try { server.close(); } catch (x) {} process.exit(2); });
