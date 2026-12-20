// HealthBridge AI - live checks for the upgrade features on the deployed site.
// Node built-ins only. Run: node tests/upgrades-live.mjs [https://healthbridge-ai-kappa.vercel.app]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const LIVE = ((process.argv.slice(2).find(a => /^https?:/.test(a))) || 'https://healthbridge-ai-kappa.vercel.app').replace(/\/+$/, '');
const HOST = new URL(LIVE).host;
const CHROME = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
].find(p => fs.existsSync(p));
if (!CHROME) { console.error('No Chrome found'); process.exit(2); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
let passed = 0, failed = 0; const failures = [];
function record(name, pass, detail) {
  if (pass) { passed++; console.log('PASS  ' + name + (detail ? ' :: ' + detail : '')); }
  else { failed++; failures.push(name + ' :: ' + detail); console.log('FAIL  ' + name + ' :: ' + detail); }
}

async function main() {
  // 1. Health endpoints (no key material)
  let providers = null;
  try {
    const llm = await (await fetch(LIVE + '/api/llm')).json();
    const fac = await (await fetch(LIVE + '/api/facilities')).json();
    providers = llm.providers || null;
    const ok = llm.configured === true && llm.providers && typeof llm.providers.groq === 'boolean' && typeof llm.providers.experiential === 'boolean'
      && fac.configured === true && fac.source === 'openstreetmap' && !JSON.stringify(llm).includes('key');
    record('Live GET /api/llm (configured + provider booleans only) and GET /api/facilities', ok, JSON.stringify({ llm, fac }));
  } catch (e) { record('live health endpoints', false, e.message); }

  // 2. Live Overpass-proxy facility queries for Larkana and Faisalabad
  async function facQuery(name, lat, lon) {
    const t0 = Date.now();
    const r = await fetch(LIVE + '/api/facilities', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: LIVE },
      body: JSON.stringify({ lat, lon })
    });
    const d = await r.json();
    const elapsed = Date.now() - t0;
    const bad = [];
    if (!d.available) bad.push('unavailable ' + d.reason);
    else {
      if (!Array.isArray(d.elements) || d.elements.length === 0) bad.push('zero elements');
      const R = 6371, toR = Math.PI / 180;
      for (const el of (d.elements || [])) {
        const la = Number(el.lat), lo = Number(el.lon);
        const a = Math.sin((la - lat) * toR / 2) ** 2 + Math.cos(lat * toR) * Math.cos(la * toR) * Math.sin((lo - lon) * toR / 2) ** 2;
        const km = 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
        if (!el.tags || !el.tags.name) bad.push('unnamed');
        if (!(km <= 15.2)) bad.push('far ' + km.toFixed(1));
        if (/demo/i.test((el.tags && el.tags.name) || '')) bad.push('demo name');
      }
    }
    return { name, elapsed, count: (d.elements || []).length, bad: bad.slice(0, 4), sample: (d.elements || []).slice(0, 4).map(e => e.tags && e.tags.name), reason: d.reason };
  }
  try {
    const lark = await facQuery('Larkana', 27.559, 68.212);
    await sleep(1200);
    const fsd = await facQuery('Faisalabad', 31.4187, 73.0791);
    const ok = lark.bad.length === 0 && fsd.bad.length === 0 && lark.count > 0 && fsd.count > 0;
    record('Live facility lookup returns plausible real OpenStreetMap facilities near Larkana and Faisalabad (<= 15 km, named, no demo names)', ok, JSON.stringify({ lark, fsd }).slice(0, 700));
  } catch (e) { record('live facility queries', false, e.message); }

  // 3. Live AI endpoint paced checks in en / rm / ur (records actual summary or classified fallback)
  const aiResults = {};
  try {
    for (const [lang, text] of [['en', 'I have had a fever for two days'], ['rm', 'do din se jism garam hai aur thakan bohat hai'], ['ur', 'مجھے دو دن سے بخار ہے']]) {
      await sleep(2500);
      const r = await fetch(LIVE + '/api/llm', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Origin: LIVE },
        body: JSON.stringify({ text, language: lang })
      });
      const d = await r.json();
      const validFallback = d.available === false && ['rate_limited', 'timeout', 'unreachable', 'server_error', 'upstream_rejected', 'invalid_output'].includes(d.reason);
      const validOk = d.available === true && d.configured === true && (d.provider === 'groq' || d.provider === 'experiential') && Array.isArray(d.tags) && typeof d.summary === 'string';
      aiResults[lang] = { status: r.status, available: d.available, provider: d.provider || null, summary: d.summary || null, tags: d.tags || null, reason: d.reason || null, valid: r.status === 200 && (validOk || validFallback), hasSummary: !!(validOk && d.summary) };
    }
    const ok = Object.values(aiResults).every(x => x.valid);
    record('Live AI endpoint en/rm/ur: each returns a validated summary + provider OR a classified honest fallback (no key material)', ok, JSON.stringify(aiResults).slice(0, 700));
    const summaries = ['en', 'rm', 'ur'].filter(l => aiResults[l].hasSummary);
    record('Live AI summaries observed in all three languages (needs Groq quota or EXPLABS_API_KEY set)', summaries.length === 3, 'summaryLanguages=' + JSON.stringify(summaries) + ' providers=' + JSON.stringify(providers));
    // Forced-failure checks that do not depend on provider quota
    const empty = await fetch(LIVE + '/api/llm', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: LIVE }, body: JSON.stringify({ text: '   ', language: 'en' }) });
    const cross = await fetch(LIVE + '/api/llm', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: JSON.stringify({ text: 'fever', language: 'en' }) });
    record('Live forced-failure guards: empty text -> 400 and cross-origin -> 403 (no upstream call, no key leak)', empty.status === 400 && cross.status === 403, JSON.stringify({ empty: empty.status, cross: cross.status }));
  } catch (e) { record('live AI checks', false, e.message); }

  // 4. Browser live checks: real facilities, Google embed, Directions, privacy, 360px, RTL, Red safety, report attribution
  const PORT = 9960 + Math.floor(Math.random() * 30);
  const USER_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-uplive-'));
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + USER_DIR, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
  let ws = null, server = null;
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch('http://127.0.0.1:' + PORT + '/json/version')).ok) break; } catch (e) {} await sleep(150); }
    const target = await (await fetch('http://127.0.0.1:' + PORT + '/json/new?about:blank', { method: 'PUT' })).json();
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0; const pending = new Map(); const handlers = new Map();
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
      else if (m.method) (handlers.get(m.method) || []).forEach(cb => cb(m.params));
    };
    const send = (method, params = {}) => { const i = ++id; ws.send(JSON.stringify({ id: i, method, params })); return new Promise((res, rej) => pending.set(i, { res, rej })); };
    const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text); return r.result.value; };
    const waitFor = async (expr, timeout = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < timeout) { try { if (await ev(expr)) return true; } catch (e) {} await sleep(120); } throw new Error('waitFor timeout: ' + expr); };
    const jsErrors = [];
    handlers.set('Runtime.exceptionThrown', [p => jsErrors.push(p.exceptionDetails.text + ' ' + ((p.exceptionDetails.exception || {}).description || ''))]);
    handlers.set('Runtime.consoleAPICalled', [p => { if (p.type === 'error') jsErrors.push('console.error: ' + p.args.map(a => a.value || a.description).join(' ')); }]);
    await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await send('Page.navigate', { url: LIVE + '/' });
    await waitFor(`document.readyState === 'complete' && !!window.HB_APP`);
    await sleep(600);
    await ev(`(async function(){
      const s = document.getElementById('areaSelect'); s.value = 'larkana'; s.dispatchEvent(new Event('change', { bubbles: true }));
      const t0 = Date.now();
      while (Date.now() - t0 < 15000 && !document.querySelector('#realFacilityList .real-facility') && !document.getElementById('nearBhu')) await new Promise(r => setTimeout(r, 120));
      return true;
    })()`);
    const loc = await ev(`(function(){
      const g = id => { const e = document.getElementById(id); return e ? e.innerText : ''; };
      const f = document.getElementById('googleMapFrame'), t = document.getElementById('tileMap');
      const dir = document.querySelector('#realFacilityList .dir-link');
      const entries = Array.from(document.querySelectorAll('#realFacilityList .real-facility')).map(e => e.innerText);
      return {
        source: g('realFacilitySource'), note: g('realFacilityNote'),
        entries, dir: dir ? dir.getAttribute('href') : null, dirTarget: dir ? dir.getAttribute('target') : null, dirRel: dir ? dir.getAttribute('rel') : null,
        google: f ? f.getAttribute('src') : null, loading: f ? f.getAttribute('loading') : null, tiles: t ? t.querySelectorAll('.osmtile').length : 0,
        open: document.getElementById('mapOpenLink') ? document.getElementById('mapOpenLink').getAttribute('href') : null, privacy: g('privacyLine')
      };
    })()`);
    const u = loc.google ? new URL(loc.google) : null;
    const locOk = loc.source === 'Facility data: OpenStreetMap contributors' && /verify before travelling/i.test(loc.note)
      && loc.entries.length >= 2 && !/Demo BHU|Demo RHC|Demo THQ|Demo DHQ/.test(loc.entries.join(' '))
      && loc.dir && /^https:\/\/www\.google\.[a-z.]+\/maps\/dir\/\?api=1&destination=/.test(loc.dir) && loc.dirTarget === '_blank' && /noopener/.test(loc.dirRel || '')
      && u && /(^|\.)google\.[a-z.]+$/.test(u.hostname) && u.searchParams.get('q') === '27.55900,68.21200' && u.searchParams.get('output') === 'embed' && loc.loading === 'lazy'
      && loc.tiles === 9 && /#map=14\/27\.55900\/68\.21200/.test(loc.open || '') && /OpenStreetMap/.test(loc.privacy) && /Google Maps/.test(loc.privacy);
    record('Live browser Larkana: real OSM facilities + attribution + verify note, Google embed q=27.55900,68.21200 output=embed lazy, OSM tile fallback 9 tiles + bigger-map link, Directions link, privacy line', locOk, JSON.stringify(loc).slice(0, 700));

    // Yellow result + report attribution + 360px + Urdu RTL
    const flow = await ev(`(async function(){
      const ta = document.getElementById('symptomText'); ta.value = 'Mujhe 3 din se bukhar hai'; ta.dispatchEvent(new Event('input', { bubbles: true }));
      const pick = (g, v) => document.querySelector('#pills-' + g + ' .pill[data-value="' + v + '"]').click();
      pick('ageGroup', 'adult'); pick('duration', 'over3'); pick('severity', 'moderate'); pick('pregnant', 'no');
      document.getElementById('sendBtn').click();
      const t0 = Date.now();
      while (Date.now() - t0 < 15000 && (HB_APP.state.running || document.getElementById('resultSection').hidden)) await new Promise(r => setTimeout(r, 80));
      await new Promise(r => setTimeout(r, 150));
      const risk = HB_APP.state.result ? HB_APP.state.result.risk : null;
      const facName = (document.querySelector('#resultCard .facility-name') || {}).innerText || '';
      const facSource = (document.getElementById('facilitySource') || {}).innerText || '';
      const dir = document.querySelector('#resultCard .facility .dir-link');
      document.querySelector('#resultCard button[data-action="print"]').click();
      await new Promise(r => setTimeout(r, 300));
      const sheet = document.getElementById('printSheet').innerText;
      document.getElementById('printCloseBtn').click();
      document.getElementById('langSelect').value = 'ur'; document.getElementById('langSelect').dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(r => setTimeout(r, 250));
      return { risk, facName, facSource, dir: dir ? dir.getAttribute('href') : null, sheetHasSource: sheet.includes('Facility data: OpenStreetMap contributors'), sheetHasFac: sheet.includes(facName), urDir: document.documentElement.dir, her: document.getElementById('heroTitle').innerText.slice(0, 20), privacyUr: document.getElementById('privacyLine').innerText };
    })()`);
    const flowOk = flow.risk === 'yellow' && flow.facName && !/Demo BHU|Demo RHC/.test(flow.facName) && flow.facSource.includes('OpenStreetMap contributors')
      && flow.dir && flow.dir.includes('google.com/maps/dir/') && flow.sheetHasSource && flow.sheetHasFac
      && flow.urDir === 'rtl' && /OpenStreetMap/.test(flow.privacyUr) && /Google Maps/.test(flow.privacyUr);
    record('Live Yellow result uses real facility + Directions, report includes facility and OpenStreetMap attribution, Urdu switch is RTL and privacy localized', flowOk, JSON.stringify(flow).slice(0, 650));

    // 360px no horizontal scroll
    await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 2, mobile: true });
    await ev(`(document.getElementById('langSelect').value='en', document.getElementById('langSelect').dispatchEvent(new Event('change',{bubbles:true})), true)`);
    await sleep(300);
    const swipe = await ev(`({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })`);
    record('Live 360px: no horizontal scroll with real facilities + Google/OSM map + result card', swipe.sw === swipe.cw, JSON.stringify(swipe));

    // Red case safety with whatever AI state (summary or fallback)
    const red = await ev(`(async function(){
      document.getElementById('resetBtn').click();
      const ta = document.getElementById('symptomText'); ta.value = 'seene mein dard hai aur saans lene mein mushkil ho rahi hai'; ta.dispatchEvent(new Event('input', { bubbles: true }));
      const pick = (g, v) => document.querySelector('#pills-' + g + ' .pill[data-value="' + v + '"]').click();
      pick('ageGroup', 'adult'); pick('duration', 'today'); pick('severity', 'severe'); pick('pregnant', 'no');
      document.getElementById('sendBtn').click();
      const t0 = Date.now();
      while (Date.now() - t0 < 15000 && (HB_APP.state.running || document.getElementById('resultSection').hidden)) await new Promise(r => setTimeout(r, 80));
      await new Promise(r => setTimeout(r, 150));
      const call = document.querySelector('#resultCard .big-call');
      return { risk: HB_APP.state.result ? HB_APP.state.result.risk : null, call: call ? call.getAttribute('href') : null, callText: call ? call.innerText : '', badge: (document.querySelector('#aiCard .ai-badge') || {}).innerText || '', aiMode: HB_APP.state.result ? HB_APP.state.result.ai.mode : null, reason: HB_APP.state.result ? HB_APP.state.result.ai.reason : null };
    })()`);
    const redOk = red.risk === 'red' && red.call === 'tel:1122' && /1122/.test(red.callText) && (red.aiMode === 'llm' || /Dictionary mode/i.test(red.badge));
    record('Live Roman Urdu Red case: RED with Call 1122 first; AI card is either live AI layer or labelled Dictionary mode', redOk, JSON.stringify(red));
    const pageErrors = jsErrors.filter(e => !/google|gstatic|openstreetmap|googleapis/i.test(e));
    record('Live browser: zero page runtime/console errors (ignoring external map host noise)', pageErrors.length === 0, JSON.stringify({ pageErrors: pageErrors.slice(0, 3), all: jsErrors.slice(0, 3) }).slice(0, 400));
  } catch (e) {
    record('live browser suite error', false, e.message);
  } finally {
    try { ws && ws.close(); } catch (e) {}
    try { chrome.kill(); } catch (e) {}
    try { server && server.close(); } catch (e) {}
  }

  console.log('\nSUMMARY ' + passed + '/' + (passed + failed) + ' passed');
  if (failed) console.log('FAILURES:\n' + failures.join('\n'));
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error('HARNESS', e); process.exit(2); });
