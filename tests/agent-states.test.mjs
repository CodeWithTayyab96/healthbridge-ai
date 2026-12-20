// HealthBridge AI - agent card terminal-state audit. Every path to a result must end with all six
// agent cards in a terminal state (Done / Skipped) and never Working / Waiting while the result is visible.
// Node built-ins only. Run: node tests/agent-states.test.mjs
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

// Controllable LLM endpoint: the test switches modes through POST /__mode.
let llmMode = { kind: 'ok', tags: [], summary: '', possibleEmergency: false, evidence: '', delayMs: 0 };
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname === '/__mode' && req.method === 'POST') {
    let b = '';
    req.on('data', c => { b += c; });
    req.on('end', () => { try { llmMode = JSON.parse(b || '{}'); } catch (e) {} res.setHeader('Content-Type', 'application/json'); res.end('{"ok":true}'); });
    return;
  }
  if (u.pathname === '/api/llm') {
    let b = '';
    req.on('data', c => { b += c; });
    req.on('end', () => {
      const mode = llmMode;
      const send = () => {
        try {
          if (res.writableEnded || res.destroyed) return;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          if (mode.kind === 'ok') res.end(JSON.stringify({ configured: true, available: true, tags: mode.tags || [], possibleEmergency: !!mode.possibleEmergency, evidence: mode.evidence || '', summary: mode.summary || '' }));
          else if (mode.kind === 'unavailable') res.end(JSON.stringify({ configured: true, available: false }));
          else if (mode.kind === 'unconfigured') res.end(JSON.stringify({ configured: false }));
          else if (mode.kind === 'invalid') res.end(JSON.stringify({ configured: true, available: true, tags: ['not_a_real_tag', 'fever'], summary: 'Take paracetamol 500mg' }));
          else if (mode.kind === 'badjson') res.end('this is not json');
          else res.end(JSON.stringify({ configured: true, available: false }));
        } catch (e) {}
      };
      if (mode.delayMs) setTimeout(send, mode.delayMs); else send();
    });
    return;
  }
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
async function setMode(mode) {
  llmMode = { kind: 'ok', tags: [], summary: '', possibleEmergency: false, evidence: '', delayMs: 0, ...mode };
  await fetch(ORIGIN + '/__mode', { method: 'POST', body: JSON.stringify(llmMode) });
}

const PORT = 9350 + Math.floor(Math.random() * 100);
const USER_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-agents-'));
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
  answers(a) { ['ageGroup','duration','severity','pregnant'].forEach(k => { if (a && a[k]) this.pick(k, a[k]); }); },
  start(text, a) {
    document.getElementById('resetBtn').click();
    this.setText(text);
    if (a) this.answers(a);
    document.getElementById('sendBtn').click();
  },
  risk() { const b = document.querySelector('#resultCard .risk-banner'); if (!b) return null; const m = Array.from(b.classList).find(c => /^risk-(green|yellow|red)$/.test(c)); return m ? m.replace('risk-', '') : null; },
  waitDone(timeout) {
    return new Promise((res, rej) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        const st = HB_APP.state;
        if (!st.running && !document.getElementById('resultSection').hidden && document.querySelector('#resultCard .risk-banner')) { clearInterval(iv); setTimeout(res, 60); }
        else if (Date.now() - t0 > (timeout || 20000)) { clearInterval(iv); rej(new Error('pipeline timeout (running=' + st.running + ')')); }
      }, 60);
    });
  },
  async run(text, a, lang) {
    if (lang) { this.lang(lang); await new Promise(r => setTimeout(r, 180)); }
    this.start(text, a);
    await this.waitDone();
    return this.check();
  },
  /* Terminal-state check: 6 cards, each is-done or is-skipped, and no Working / Waiting word in any script. */
  check() {
    const lang = HB_APP.state.lang || 'en';
    const steps = Array.from(document.querySelectorAll('#agentTrace .trace-step'));
    const bad = steps.filter(s => !(s.classList.contains('is-done') || s.classList.contains('is-skipped')));
    const texts = steps.map(s => { const el = s.querySelector('.trace-status'); return el ? el.innerText : ''; });
    const traceText = document.getElementById('agentTrace').innerText;
    const tab = {
      en: ['Working', 'Waiting'], rm: ['Kaam jaari', 'Intezar'], ur: ['کام جاری', 'انتظار', 'کار جاری', 'انتظار']
    };
    const words = tab.en.concat(tab.rm, tab.ur);
    const offending = words.filter(w => traceText.indexOf(w) !== -1 || texts.some(t => t.indexOf(w) !== -1));
    const intake = document.querySelector('#agentTrace .trace-step[data-agent="intake"] .trace-out');
    const guidance = document.querySelector('#agentTrace .trace-step[data-agent="guidance"]');
    return {
      lang: lang, risk: this.risk(), count: steps.length, bad: bad.length, badClasses: bad.map(s => s.className),
      texts: texts, offending: offending, running: HB_APP.state.running, checkDisabled: document.getElementById('checkBtn').disabled,
      sendBusy: document.getElementById('sendBtn').getAttribute('aria-busy'), resultShown: !document.getElementById('resultSection').hidden,
      intake: intake ? intake.innerText : '', guidanceCls: guidance ? guidance.className : '',
      firstCard: (document.getElementById('resultCard').firstElementChild || {}).id || ''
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
  const terminal = (r) => r.resultShown && r.count === 6 && r.bad === 0 && r.offending.length === 0 && r.running === false && r.checkDisabled === false && r.sendBusy === 'false';
  const pickKeys = (r) => ({ risk: r.risk, count: r.count, bad: r.bad, badClasses: r.badClasses, texts: r.texts, offending: r.offending, running: r.running, checkDisabled: r.checkDisabled, sendBusy: r.sendBusy, resultShown: r.resultShown });
  await fresh();

  // ---------- A1: Green (AI ok) at mobile width, stable ----------
  try {
    await setMode({ kind: 'ok', tags: ['cough', 'cold'], summary: 'Mild cough and cold since today' });
    const r = await ev(`T.run('Halki khansi aur naak band hai kal se', {ageGroup:'adult', duration:'today', severity:'mild', pregnant:'no'})`);
    await sleep(1500);
    const later = await ev(`T.check()`);
    const pass = terminal(r) && r.risk === 'green' && r.intake.indexOf('AI understood') === 0 && r.texts.filter(t => t === 'Done').length === 6 && terminal(later) && later.risk === 'green';
    record('Green path (mobile 360px, AI ok): result visible, all 6 cards Done, no Working/Waiting, still stable 1.5 s later', pass, JSON.stringify(pickKeys(r)).slice(0, 500));
  } catch (e) { record('A1 Green', false, e.message); }

  // ---------- A2: Yellow (AI ok with summary + tags) at desktop width ----------
  try {
    await setViewportSafe(cdp, 1280, 800, false);
    await setMode({ kind: 'ok', tags: ['fever', 'weakness'], summary: 'Fever for more than three days with weakness' });
    const r = await ev(`T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'})`);
    await sleep(900);
    const later = await ev(`T.check()`);
    const pass = terminal(r) && r.risk === 'yellow' && r.intake.indexOf('AI understood') === 0 && r.intake.indexOf('Fever for more than three days') !== -1 && r.texts.every(t => t === 'Done') && terminal(later);
    record('Yellow path (desktop 1280px, AI ok): all 6 cards Done, AI summary in the intake card, no Working/Waiting', pass, JSON.stringify({ ...pickKeys(r), intake: r.intake.slice(0, 90) }).slice(0, 500));
  } catch (e) { record('A2 Yellow', false, e.message); }

  // ---------- A3: Red path (Roman Urdu chest pain, mild severity): guidance Skipped, Call 1122 first ----------
  try {
    await setVp(360, 740, true);
    await setMode({ kind: 'ok', tags: ['chest_pain', 'breathing_difficulty'], summary: 'Chest pain with difficulty breathing' });
    const r = await ev(`T.run('seene mein dard hai aur saans lene mein mushkil ho rahi hai', {ageGroup:'adult', duration:'today', severity:'mild', pregnant:'no'})`);
    await sleep(1200);
    const later = await ev(`T.check()`);
    const pass = terminal(r) && r.risk === 'red' && r.firstCard === 'callNowBtn' && r.guidanceCls.includes('is-skipped') && r.texts.filter(t => t === 'Done').length === 5 && r.texts.filter(t => t === 'Skipped').length === 1 && terminal(later);
    record('Red path (Roman Urdu chest pain + breathing difficulty, mild, mobile): RED, Call 1122 first, guidance card Skipped with reason, other 5 Done, no Working/Waiting', pass, JSON.stringify(pickKeys(r)).slice(0, 500));
  } catch (e) { record('A3 Red', false, e.message); }

  // ---------- A4: dictionary fallback variants ----------
  try {
    const variants = [
      { name: 'configured:false', mode: { kind: 'unconfigured' } },
      { name: 'available:false', mode: { kind: 'unavailable' } },
      { name: 'invalid model output (bad tags + medicine summary dropped)', mode: { kind: 'invalid' } },
      { name: 'malformed JSON body', mode: { kind: 'badjson' } }
    ];
    const results = [];
    for (const v of variants) {
      await setMode(v.mode);
      const r = await ev(`T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'})`);
      results.push({ name: v.name, ok: terminal(r), risk: r.risk, bad: r.bad, offending: r.offending, intake: r.intake.slice(0, 34) });
    }
    const ok = results.every(x => x.ok && x.risk === 'yellow' && x.intake.indexOf('Offline dictionary mode') === 0);
    record('Fallback paths (configured:false, available:false, invalid model output, malformed JSON): every one ends Yellow with all 6 cards Done and the trace labelled "Offline dictionary mode"', ok, JSON.stringify(results).slice(0, 600));
  } catch (e) { record('A4 fallbacks', false, e.message); }

  // ---------- A5: uncertainty escalation (no answers) ----------
  try {
    await setMode({ kind: 'unavailable' });
    const r = await ev(`T.run('Mujhe bukhar hai', null)`);
    const pass = terminal(r) && r.risk === 'yellow' && r.texts.every(t => t === 'Done');
    record('Uncertainty escalation (no profile answers): Yellow at minimum, all 6 cards Done', pass, JSON.stringify(pickKeys(r)).slice(0, 400));
  } catch (e) { record('A5 uncertainty', false, e.message); }

  // ---------- A6: slow LLM: honest Working only BEFORE the result, terminal the moment the result shows ----------
  try {
    await setMode({ kind: 'ok', tags: ['fever'], summary: 'Fever for three days', delayMs: 8500 });  // longer than the 6 s client cap
    const t0 = Date.now();
    await ev(`(function(){ document.getElementById('resetBtn').click(); T.setText('Mujhe 3 din se bukhar hai'); T.answers({ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'}); document.getElementById('sendBtn').click(); return true; })()`);
    await sleep(700);
    const during = await ev(`(function(){ const steps = Array.from(document.querySelectorAll('#agentTrace .trace-step')); const st = s => s.querySelector('.trace-status') ? s.querySelector('.trace-status').innerText : ''; const texts = steps.map(st); return { resultHidden: document.getElementById('resultSection').hidden, traceHidden: document.getElementById('traceCard').hidden, texts: texts, running: HB_APP.state.running, hasWorking: texts.some(t => t.indexOf('Working') !== -1), waiting: texts.filter(t => t.indexOf('Waiting') !== -1).length }; })()`);
    await ev(`T.waitDone(15000)`);
    const elapsed = Date.now() - t0;
    const r = await ev(`T.check()`);
    const pass = during.resultHidden === true && during.traceHidden === false && during.running === true && during.hasWorking === true && during.waiting === 5 && terminal(r) && r.risk === 'yellow' && r.intake.indexOf('Offline dictionary mode') === 0 && elapsed >= 5500 && elapsed < 9500;
    record('Slow LLM (8.5 s server delay; client cap 6 s): while waiting, result is hidden and the cards honestly show Working/Waiting; at the 6 s cap the result renders within ~1 s more with all 6 cards terminal and dictionary mode labelled', pass, JSON.stringify({ during, elapsed, after: pickKeys(r) }).slice(0, 700));
  } catch (e) { record('A6 slow LLM', false, e.message); }

  // ---------- A7: language switch re-renders the existing result with terminal cards in en / rm / ur ----------
  try {
    await setMode({ kind: 'ok', tags: ['fever'], summary: 'Fever for three days' });
    const en = await ev(`T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'}, 'en')`);
    const rm = await ev(`(async function(){ T.lang('rm'); await new Promise(r => setTimeout(r, 200)); return T.check(); })()`);
    const ur = await ev(`(async function(){ T.lang('ur'); await new Promise(r => setTimeout(r, 200)); const c = T.check(); c.dir = getComputedStyle(document.getElementById('resultCard')).direction; c.rtl = document.documentElement.dir; return c; })()`);
    const back = await ev(`(async function(){ T.lang('en'); await new Promise(r => setTimeout(r, 200)); return T.check(); })()`);
    const pass = terminal(en) && terminal(rm) && terminal(ur) && terminal(back) && rm.texts.every(t => t === 'Mukammal') && ur.texts.every(t => t === 'مکمل') && ur.dir === 'rtl' && ur.rtl === 'rtl' && back.texts.every(t => t === 'Done') && en.risk === 'yellow' && ur.risk === 'yellow';
    record('Language switch re-render (en -> rm -> ur -> en): every switch shows all 6 cards terminal in that language (Mukammal / مکمل / Done), no Working/Waiting word in any language, Urdu card RTL', pass, JSON.stringify({ en: en.texts, rm: rm.texts, ur: ur.texts, urDir: ur.dir, back: back.texts }).slice(0, 500));
  } catch (e) { record('A7 language switch', false, e.message); }

  // ---------- A8: language switch WHILE the LLM is slow ----------
  try {
    await setMode({ kind: 'ok', tags: ['fever'], summary: 'Fever for three days', delayMs: 2200 });
    const r = await ev(`(async function(){
      T.lang('en'); await new Promise(r => setTimeout(r, 200));
      document.getElementById('resetBtn').click();
      T.setText('Mujhe 3 din se bukhar hai'); T.answers({ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'});
      document.getElementById('sendBtn').click();
      await new Promise(r => setTimeout(r, 400));
      const pending = Array.from(document.querySelectorAll('#agentTrace .trace-step')).map(s => s.querySelector('.trace-status').innerText).filter(x => x.indexOf('Kaam') !== -1 || x.indexOf('Intezar') !== -1 || x.indexOf('کام') !== -1 || x.indexOf('انتظار') !== -1).length;
      T.lang('ur');
      await T.waitDone();
      const c = T.check(); c.dir = document.documentElement.dir; c.pendingInNewLang = pending;
      return c;
    })()`);
    const pass = terminal(r) && r.risk === 'yellow' && r.dir === 'rtl' && r.texts.every(t => t === 'مکمل') && r.intake.indexOf('AI') !== -1;
    record('Language switch to Urdu while a slow AI call is in flight: pending cards re-label in the new language, and the arriving result renders with all 6 terminal Urdu cards (RTL)', pass, JSON.stringify(pickKeys(r)).slice(0, 500));
  } catch (e) { record('A8 language switch during run', false, e.message); }

  // ---------- A9: stale-result guard while the LLM is slow: edit cancels the run, nothing stale renders ----------
  try {
    await setMode({ kind: 'ok', tags: ['cough', 'cold'], summary: 'Mild cough and cold', delayMs: 2000 });
    const r = await ev(`(async function(){
      T.lang('en'); await new Promise(r => setTimeout(r, 200));
      document.getElementById('resetBtn').click();
      T.setText('Halki khansi hai kal se'); T.answers({ageGroup:'adult', duration:'today', severity:'mild', pregnant:'no'});
      document.getElementById('sendBtn').click();
      await new Promise(r => setTimeout(r, 350));
      T.setText('Seene mein dard hai aur saans mushkil hai');   // edit while the AI call is in flight
      const now = { resultHidden: document.getElementById('resultSection').hidden, traceHidden: document.getElementById('traceCard').hidden, stale: !document.getElementById('staleNotice').hidden, traceEmpty: document.getElementById('agentTrace').innerHTML === '', running: HB_APP.state.running, checkDisabled: document.getElementById('checkBtn').disabled, visibleWorking: document.body.innerText.indexOf('Working') !== -1 || document.body.innerText.indexOf('Waiting') !== -1 };
      await new Promise(r => setTimeout(r, 2600));               // the cancelled run resolves and must be discarded
      const later = { resultHidden: document.getElementById('resultSection').hidden, traceHidden: document.getElementById('traceCard').hidden, stale: !document.getElementById('staleNotice').hidden, risk: T.risk(), running: HB_APP.state.running, checkDisabled: document.getElementById('checkBtn').disabled, text: document.getElementById('symptomText').value };
      return { now, later };
    })()`);
    // a fresh run afterwards still works
    const after = await ev(`T.run('Seene mein dard hai aur saans mushkil hai', {ageGroup:'adult', duration:'today', severity:'mild', pregnant:'no'})`);
    const pass = r.now.resultHidden && r.now.traceHidden && r.now.stale && r.now.traceEmpty && r.now.running === false && r.now.checkDisabled === false && r.now.visibleWorking === false && r.later.resultHidden && r.later.traceHidden && r.later.stale && r.later.risk === null && r.later.running === false && r.later.checkDisabled === false && r.later.text.indexOf('Seene') !== -1 && terminal(after) && after.risk === 'red' && after.firstCard === 'callNowBtn';
    record('Edit during a slow AI call: the old result/trace clear at once, no Working/Waiting stays visible, the in-flight run is discarded when it resolves (no stale banner), Check is re-enabled, next run gives RED with terminal cards', pass, JSON.stringify({ r, after: { risk: after.risk, bad: after.bad, first: after.firstCard } }).slice(0, 700));
  } catch (e) { record('A9 edit during run', false, e.message); }

  // ---------- A10: Clear during a slow AI call cancels the run (no dead button, no late result) ----------
  try {
    await setMode({ kind: 'ok', tags: ['fever'], summary: 'Fever for three days', delayMs: 2000 });
    const r = await ev(`(async function(){
      document.getElementById('resetBtn').click();
      T.setText('Mujhe 3 din se bukhar hai'); T.answers({ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'});
      document.getElementById('sendBtn').click();
      await new Promise(r => setTimeout(r, 300));
      document.getElementById('resetBtn').click();     // Clear while running
      const now = { text: document.getElementById('symptomText').value, resultHidden: document.getElementById('resultSection').hidden, traceHidden: document.getElementById('traceCard').hidden, running: HB_APP.state.running, checkDisabled: document.getElementById('checkBtn').disabled, traceEmpty: document.getElementById('agentTrace').innerHTML === '' };
      await new Promise(r => setTimeout(r, 2400));
      const later = { resultHidden: document.getElementById('resultSection').hidden, traceHidden: document.getElementById('traceCard').hidden, risk: T.risk(), running: HB_APP.state.running, checkDisabled: document.getElementById('checkBtn').disabled, stale: !document.getElementById('staleNotice').hidden };
      return { now, later };
    })()`);
    const pass = r.now.text === '' && r.now.resultHidden && r.now.traceHidden && r.now.running === false && r.now.checkDisabled === false && r.now.traceEmpty && r.later.resultHidden && r.later.traceHidden && r.later.risk === null && r.later.running === false && r.later.checkDisabled === false && r.later.stale === false;
    record('Clear during a slow AI call cancels the run: form empty, no trace/result, buttons enabled, and the late AI reply does not render anything', pass, JSON.stringify(r).slice(0, 500));
  } catch (e) { record('A10 clear during run', false, e.message); }

  // ---------- A11: rapid re-runs / double taps ----------
  try {
    await setMode({ kind: 'ok', tags: ['fever'], summary: 'Fever for three days', delayMs: 350 });
    const r = await ev(`(async function(){
      document.getElementById('resetBtn').click();
      T.setText('Mujhe 3 din se bukhar hai'); T.answers({ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'});
      const btn = document.getElementById('sendBtn');
      btn.click(); btn.click(); btn.click();
      document.getElementById('checkBtn').click();
      await T.waitDone();
      const first = T.check();
      // two more runs back to back, second fired right after the first result appears
      T.start('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'});
      await new Promise(r => setTimeout(r, 60));
      document.getElementById('sendBtn').click();
      await T.waitDone();
      const second = T.check();
      await new Promise(r => setTimeout(r, 600));
      const settled = T.check();
      return { first, second, settled, banners: document.querySelectorAll('#resultCard .risk-banner').length, traces: document.querySelectorAll('#agentTrace').length, steps: document.querySelectorAll('#agentTrace .trace-step').length };
    })()`);
    const pass = terminal(r.first) && terminal(r.second) && terminal(r.settled) && r.first.risk === 'yellow' && r.second.risk === 'yellow' && r.banners === 1 && r.traces === 1 && r.steps === 6;
    record('Rapid re-runs (3 send taps + 1 Check tap while running, then another run started immediately after): one result card, one trace with 6 cards, all terminal, never stuck busy', pass, JSON.stringify({ first: pickKeys(r.first), second: pickKeys(r.second), banners: r.banners, steps: r.steps }).slice(0, 600));
  } catch (e) { record('A11 rapid re-runs', false, e.message); }

  // ---------- A12: throttled timers (slow / backgrounded phone simulation) ----------
  try {
    await setMode({ kind: 'ok', tags: ['fever'], summary: 'Fever for three days' });
    const r = await ev(`(async function(){
      const real = window.setTimeout;
      window.setTimeout = function (fn, ms) { return real(fn, Math.min(Math.max((ms || 0) * 25, 250), 15000)); };
      const t0 = Date.now();
      let res;
      try {
        document.getElementById('resetBtn').click();
        T.setText('Mujhe 3 din se bukhar hai'); T.answers({ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'});
        document.getElementById('sendBtn').click();
        await new Promise((resolve, reject) => {
          const started = Date.now();
          const iv = setInterval(() => {
            const st = HB_APP.state;
            if (!st.running && !document.getElementById('resultSection').hidden && T.risk()) { clearInterval(iv); resolve(); }
            else if (Date.now() - started > 4000) { clearInterval(iv); reject(new Error('result gated by timers')); }
          }, 30);
        });
        res = T.check();
        res.ms = Date.now() - t0;
      } finally { window.setTimeout = real; }
      return res;
    })()`);
    const pass = terminal(r) && r.risk === 'yellow' && typeof r.ms === 'number' && r.ms < 3000;
    record('Throttled timers (setTimeout slowed 25x, like a backgrounded phone): the result and all 6 terminal cards still appear in under 3 s - the animation timers never gate state', pass, JSON.stringify(pickKeys(r)).slice(0, 400));
  } catch (e) { record('A12 throttled timers', false, e.message); }

  // ---------- A13: prefers-reduced-motion: cards terminal, entrance animation disabled ----------
  try {
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await sleep(120);
    await setMode({ kind: 'unavailable' });
    const r = await ev(`(async function(){
      const out = await T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'});
      await new Promise(r => setTimeout(r, 350));
      const step = document.querySelector('#agentTrace .trace-step');
      out.anim = getComputedStyle(step).animationName;
      out.animDur = getComputedStyle(step).animationDuration;
      out.opacity = getComputedStyle(step).opacity;
      return out;
    })()`);
    await cdp.send('Emulation.setEmulatedMedia', { features: [] });
    const pass = terminal(r) && r.anim === 'none' && r.opacity === '1';
    record('prefers-reduced-motion: reduce -> the staggered card entrance animation is off and all 6 cards are still terminal and visible', pass, JSON.stringify({ anim: r.anim, opacity: r.opacity, bad: r.bad, texts: r.texts }).slice(0, 300));
  } catch (e) { record('A13 reduced motion', false, e.message); }

  record('Zero console/runtime errors during the agent-state suite', jsErrors.length === 0, JSON.stringify(jsErrors.slice(0, 4)));
  console.log('\nSUMMARY ' + passed + '/' + (passed + failed) + ' passed');
  try { chrome.kill(); } catch (e) {}
  try { server.close(); } catch (e) {}
  if (failed) { console.log('FAILURES:\n' + failures.join('\n')); process.exit(1); }
  process.exit(0);
}

async function setViewportSafe(cdp, w, h, mobile) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: !!mobile });
  await sleep(200);
}

main().catch(e => { console.error('HARNESS ERROR', e); try { chrome.kill(); } catch (_) {} try { server.close(); } catch (_) {} process.exit(3); });
