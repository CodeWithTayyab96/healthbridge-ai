// HealthBridge AI - live production verification (public, signed-out headless browser).
// Usage: node tests/live-check.mjs [https://healthbridge-ai-kappa.vercel.app]
// Node built-ins only. No credentials, no cookies: a fresh temporary browser profile is used.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LIVE = (process.argv[2] || 'https://healthbridge-ai-kappa.vercel.app').replace(/\/+$/, '');
const HOST = new URL(LIVE).host;
const CHROME = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
].find(p => fs.existsSync(p));
if (!CHROME) { console.error('No Chrome found'); process.exit(2); }

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let passed = 0, failed = 0;
const failures = [];
function record(name, pass, detail) {
  if (pass) { passed++; console.log('PASS  ' + name); if (detail) console.log('      ' + detail); }
  else { failed++; failures.push(name + ' :: ' + detail); console.log('FAIL  ' + name + ' :: ' + detail); }
}

async function httpJson(method, url, body, headers) {
  const res = await fetch(url, { method, headers: Object.assign({}, headers || {}), body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) {}
  return { status: res.status, headers: res.headers, text, json };
}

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
        if (!st.running && !document.getElementById('resultSection').hidden && document.querySelector('#resultCard .risk-banner')) {
          clearInterval(iv); setTimeout(() => res(true), 80);
        } else if (Date.now() - t0 > 30000) { clearInterval(iv); rej(new Error('pipeline timeout')); }
      }, 90);
    });
  },
  async run(text, answers) {
    this.reset();
    this.setText(text);
    if (answers.ageGroup) this.pick('ageGroup', answers.ageGroup);
    if (answers.duration) this.pick('duration', answers.duration);
    if (answers.severity) this.pick('severity', answers.severity);
    if (answers.pregnant) this.pick('pregnant', answers.pregnant);
    const t0 = Date.now();
    this.check();
    await this.waitDone();
    return { ms: Date.now() - t0, ai: HB_APP.state.ai, risk: this.risk(), text: this.resultText(), trace: this.trace() };
  },
  lang(l) { const s = document.getElementById('langSelect'); s.value = l; s.dispatchEvent(new Event('change', { bubbles: true })); }
};
true;
`;

async function main() {
  // ---------- 1. HTTP reachability, no login wall ----------
  const page = await fetch(LIVE + '/', { redirect: 'manual' });
  const html = await page.text();
  const isLogin = page.status >= 300 && page.status < 400;
  record('Live page loads over HTTPS, public, no login wall or redirect', page.status === 200 && !isLogin && html.includes('HealthBridge AI') && html.includes('inputCard') && page.url.startsWith(LIVE), `status=${page.status}; finalUrl=${page.url}; bytes=${html.length}`);

  // ---------- 2. GET /api/llm ----------
  const health = await httpJson('GET', LIVE + '/api/llm');
  const healthKeys = health.json ? Object.keys(health.json) : [];
  const configured = !!(health.json && health.json.configured === true);
  const providerShapeOk = health.json && health.json.providers && typeof health.json.providers.groq === 'boolean' && typeof health.json.providers.experiential === 'boolean' && healthKeys.length === 2 && healthKeys.includes('configured') && healthKeys.includes('providers');
  record('GET /api/llm -> 200 JSON {configured, providers:{groq,experiential}} booleans only, no key material', health.status === 200 && health.json && typeof health.json.configured === 'boolean' && providerShapeOk && !/gsk_|bearer|api[_-]?key/i.test(health.text), `status=${health.status}; body=${health.text.slice(0, 80)}; headers content-type=${health.headers.get('content-type')}`);

  // ---------- 3. POST /api/llm (same-origin, as the browser would) ----------
  const originHeaders = { 'Content-Type': 'application/json', 'Origin': LIVE };
  const post1 = await httpJson('POST', LIVE + '/api/llm', { text: 'Mujhe 3 din se bukhar hai', language: 'en' }, originHeaders);
  let postOkay = false, postDescribe = post1.text.slice(0, 200);
  if (configured) {
    postOkay = post1.status === 200 && post1.json && post1.json.configured === true && (post1.json.available === false || (post1.json.available === true && Array.isArray(post1.json.tags) && typeof post1.json.summary === 'string'));
  } else {
    postOkay = post1.status === 200 && post1.json && post1.json.configured === false && Object.keys(post1.json).length === 1;
  }
  record('POST /api/llm same-origin -> 200, clean shape (' + (configured ? 'configured: true' : 'configured: false') + ')', postOkay, `status=${post1.status}; body=${postDescribe}`);
  const post2 = await httpJson('POST', LIVE + '/api/llm', { text: 'fever', language: 'en' }, { 'Content-Type': 'application/json', 'Origin': 'https://evil.example' });
  record('POST /api/llm cross-origin -> 403', post2.status === 403, `status=${post2.status}; body=${post2.text.slice(0, 60)}`);
  const post3 = await httpJson('POST', LIVE + '/api/llm', { text: 'a'.repeat(501), language: 'en' }, originHeaders);
  record('POST /api/llm text > 500 chars -> 413', post3.status === 413, `status=${post3.status}; body=${post3.text.slice(0, 60)}`);

  // ---------- 4. Headless Chrome, fresh signed-out profile ----------
  const PORT = 9300 + Math.floor(Math.random() * 250);
  const USER_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-live-'));
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + USER_DIR, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });
  try {
    for (let i = 0; i < 100; i++) {
      try { if ((await fetch('http://127.0.0.1:' + PORT + '/json/version')).ok) break; } catch (e) {}
      await sleep(150);
    }
    const target = await (await fetch('http://127.0.0.1:' + PORT + '/json/new?about:blank', { method: 'PUT' })).json();
    const cdp = new CDP(target.webSocketDebuggerUrl);
    await cdp.connect();
    const jsErrors = [], failedReqs = [], consoleErrors = [], requests = [];
    cdp.on('Runtime.exceptionThrown', p => jsErrors.push(p.exceptionDetails.text + ' ' + (p.exceptionDetails.exception && p.exceptionDetails.exception.description)));
    cdp.on('Runtime.consoleAPICalled', p => { if (p.type === 'error') consoleErrors.push(p.args.map(a => a.value || a.description).join(' ')); });
    cdp.on('Network.loadingFailed', p => failedReqs.push(p.errorText + ' ' + (p.type || '')));
    cdp.on('Network.requestWillBeSent', p => requests.push(p.request.url));
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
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
    await cdp.send('Page.navigate', { url: LIVE + '/' });
    await waitFor(`document.readyState === 'complete' && !!window.HB_APP`);
    await ev(HELPERS);
    await sleep(200);
    const pageInfo = await ev(`({url: location.href, title: document.title, inputCard: !!document.getElementById('inputCard'), btn: document.getElementById('checkBtnText').innerText})`);
    record('Signed-out browser opens the app (no Vercel login/SSO wall)', pageInfo.url.startsWith(LIVE) && pageInfo.title === 'HealthBridge AI' && pageInfo.inputCard, `url=${pageInfo.url}; title=${pageInfo.title}`);

    const modeOf = (r) => (r.ai && r.ai.mode === 'llm' && r.ai.summary) ? 'llm' : 'dictionary';
    const intakeLine = (r) => (r.trace.find(s => s.key === 'intake') || { out: '' }).out;
    const expectedMode = configured ? null : 'dictionary';

    // Green
    const g = await ev(`T.run('Halki khansi aur naak band hai kal se', {ageGroup:'adult', duration:'today', severity:'mild', pregnant:'no'})`);
    const gs = await ev(`({fac: T.qa('#resultCard .facility').length, src: T.qa('#resultCard .source-box .source-title').map(e=>e.innerText), g: T.trace().find(s=>s.key==='guidance'), disc: T.resultText().includes('This is guidance, not medical advice')})`);
    const gModeOk = modeOf(g) === 'llm' || (modeOf(g) === 'dictionary' && /Offline dictionary mode/.test(intakeLine(g)));
    record('Live Green case: mild cough + blocked nose, today, mild, adult', g.risk === 'green' && gs.fac === 0 && gs.src.length >= 1 && gs.g.cls.includes('is-done') && gs.disc && gModeOk, `risk=${g.risk}; sources=${JSON.stringify(gs.src)}; facilities=${gs.fac}; ai=${modeOf(g)}; intake="${intakeLine(g).slice(0, 110)}"; ms=${g.ms}`);

    // Yellow
    const y = await ev(`T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'})`);
    const ys = await ev(`({fac: T.qa('#resultCard .facility .facility-name').map(e=>e.innerText), src: T.qa('#resultCard .source-box .source-title').map(e=>e.innerText)})`);
    record('Live Yellow case: fever, more than 3 days, moderate -> Yellow with BHU and RHC', y.risk === 'yellow' && ys.fac.some(x => x.includes('BHU')) && ys.fac.some(x => x.includes('RHC')) && ys.src.length >= 1, `risk=${y.risk}; facilities=${JSON.stringify(ys.fac)}; sources=${JSON.stringify(ys.src)}; ai=${modeOf(y)}; intake="${intakeLine(y).slice(0, 110)}"; ms=${y.ms}`);

    // Red (Roman Urdu)
    const r = await ev(`T.run('Seene mein dard hai aur saans lene mein mushkil ho rahi hai', {ageGroup:'adult', duration:'today', severity:'severe', pregnant:'no'})`);
    const rs = await ev(`({firstDo: (T.q('#resultCard .res-section .check-list.numbered li') || {innerText:''}).innerText, g: T.trace().find(s=>s.key==='guidance'), ov: T.trace().find(s=>s.key==='override'), cta: T.qa('#resultCard .call-cta').length, fac: T.qa('#resultCard .facility .facility-name').map(e=>e.innerText)})`);
    record('Live Red case (Roman Urdu): chest pain + breathing difficulty -> Red, Call 1122 first, no home guidance, guidance agent skipped', r.risk === 'red' && rs.firstDo.includes('1122') && rs.g.cls.includes('is-skipped') && rs.g.out.includes('skipped: emergency referral instead') && rs.cta >= 1 && rs.fac.some(x => x.includes('THQ')) && rs.fac.some(x => x.includes('DHQ')) && !r.text.includes('What to watch for'), `risk=${r.risk}; firstDo="${rs.firstDo.replace(/\n/g, ' ')}"; guidance="${rs.g.out}"; facilities=${JSON.stringify(rs.fac)}; ai=${modeOf(r)}; ms=${r.ms}`);

    // Urdu RTL
    await ev(`T.lang('ur')`);
    await sleep(200);
    const u = await ev(`({dir: document.getElementById('resultCard').getAttribute('dir'), cssDir: getComputedStyle(document.getElementById('resultCard')).direction, riskWord: T.risk(), disc: T.resultText().includes('یہ صرف رہنمائی ہے، طبی مشورہ نہیں'), intake: T.trace().find(s=>s.key==='intake').out})`);
    record('Live Urdu switch: result card right-to-left with Urdu disclaimer', u.dir === 'rtl' && u.cssDir === 'rtl' && u.riskWord === 'red' && u.disc, `dir=${u.dir}; cssDir=${u.cssDir}; risk=${u.riskWord}; intake="${u.intake.slice(0, 80)}"`);
    await ev(`T.lang('en')`);
    await sleep(150);
    // note: the red result re-renders in English after switching back

    // 1122 button
    const phone = await ev(`(function(){ const a = document.getElementById('emergencyBtn'); const cs = getComputedStyle(document.querySelector('.topbar')); const r = a.getBoundingClientRect(); return { href: a.getAttribute('href'), visible: r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight, sticky: cs.position, text: a.innerText.trim() }; })()`);
    record('Live 1122 button: tel:1122 link, visible inside the sticky header', phone.href === 'tel:1122' && phone.visible && phone.sticky === 'sticky', JSON.stringify(phone));

    // 360px width
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 2, mobile: true });
    await sleep(250);
    const w = await ev(`({vw: window.innerWidth, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth})`);
    record('Live 360px width: no horizontal scrolling (result card visible)', w.sw <= 360 && w.sw === w.cw, JSON.stringify(w));
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

    // console / network health
    const external = requests.filter(u => !u.startsWith(LIVE) && !u.startsWith('data:') && !u.startsWith('about:'));
    record('Live page: zero console/runtime errors, zero failed requests, zero external requests', jsErrors.length === 0 && consoleErrors.length === 0 && failedReqs.length === 0 && external.length === 0, `jsErrors=${JSON.stringify(jsErrors)}; consoleErrors=${JSON.stringify(consoleErrors)}; failed=${JSON.stringify(failedReqs)}; external=${JSON.stringify(external)}; requests=${requests.length}`);
    try { cdp.ws.close(); } catch (e) {}
  } finally {
    try { chrome.kill(); } catch (e) {}
  }

  console.log('\nLIVE ' + LIVE + '  configured=' + configured);
  console.log('SUMMARY ' + passed + '/' + (passed + failed) + ' passed');
  if (failed) { console.log('FAILURES:\n' + failures.join('\n')); process.exit(1); }
  process.exit(0);
}

main().catch(e => { console.error('LIVE CHECK ERROR', e); process.exit(3); });
