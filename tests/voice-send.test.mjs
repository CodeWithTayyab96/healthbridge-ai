// HealthBridge AI - voice input + send button tests in real headless Chrome with a MOCKED SpeechRecognition.
// Node built-ins only. Run: node tests/voice-send.test.mjs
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
let passed = 0, failed = 0;
const failures = [];
function record(name, pass, detail) {
  if (pass) { passed++; console.log('PASS  ' + name); }
  else { failed++; failures.push(name + ' :: ' + detail); console.log('FAIL  ' + name + ' :: ' + detail); }
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname === '/api/llm') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ configured: false }));
    return;
  }
  const rel = decodeURIComponent(u.pathname);
  const file = path.join(PROJECT, rel === '/' ? 'index.html' : rel.replace(/^\/+/, ''));
  if (!file.startsWith(PROJECT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; res.setHeader('Content-Type', 'text/plain'); res.end('not found'); return; }
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const ORIGIN = 'http://127.0.0.1:' + server.address().port;
const APP_URL = ORIGIN + '/index.html';

const PORT = 9450 + Math.floor(Math.random() * 200);
const USER_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-voice-'));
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
        if (m.id && this.pending.has(m.id)) {
          const p = this.pending.get(m.id); this.pending.delete(m.id);
          if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
        } else if (m.method) { (this.handlers.get(m.method) || []).forEach(cb => { try { cb(m.params); } catch (err) {} }); }
      };
    });
  }
  on(method, cb) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(cb); }
  send(method, params = {}) { const id = ++this.id; this.ws.send(JSON.stringify({ id, method, params })); return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject })); }
}

// Injected before app scripts: a controllable fake SpeechRecognition + getUserMedia stub.
const MOCK_JS = `
(function () {
  window.__recs = [];
  window.__stops = 0;
  window.__tracksStopped = 0;
  window.__gumMode = 'ok';
  function FakeRec() {
    var self = this;
    this.lang = '';
    this.continuous = false;
    this.interimResults = false;
    this.maxAlternatives = 1;
    this.started = false;
    this.stopCalled = false;
    this.abortCalled = false;
    this.start = function () {
      self.started = true;
      window.__recs.push(self);
      setTimeout(function () { if (!self.stopCalled && !self.abortCalled && self.onstart) self.onstart(); }, 10);
    };
    this.stop = function () {
      if (self.stopCalled) return;
      self.stopCalled = true;
      window.__stops++;
      setTimeout(function () { if (self.onend) self.onend(); }, 10);
    };
    this.abort = function () {
      self.abortCalled = true;
      setTimeout(function () { if (self.onend) self.onend(); }, 10);
    };
    this.__emit = function (text, isFinal, index) {
      index = index || 0;
      var list = [];
      for (var i = 0; i <= index; i++) { list[i] = [{ transcript: '', confidence: 0.9 }]; list[i].isFinal = true; }
      list[index] = [{ transcript: text, confidence: 0.9 }];
      list[index].isFinal = !!isFinal;
      if (self.onresult) self.onresult({ resultIndex: index, results: list });
    };
    this.__error = function (code) { if (self.onerror) self.onerror({ error: code }); };
    this.__end = function () { if (self.onend) self.onend(); };
  }
  window.SpeechRecognition = FakeRec;
  window.webkitSpeechRecognition = FakeRec;
  var gum = function () {
    var mode = window.__gumMode || 'ok';
    if (mode === 'denied') { var e = new Error('Permission denied'); e.name = 'NotAllowedError'; return Promise.reject(e); }
    if (mode === 'nom') { var e2 = new Error('No device'); e2.name = 'NotFoundError'; return Promise.reject(e2); }
    return Promise.resolve({ getTracks: function () { return [{ stop: function () { window.__tracksStopped++; } }]; } });
  };
  try { navigator.mediaDevices.getUserMedia = gum; } catch (e) {}
  try { if (!navigator.mediaDevices || navigator.mediaDevices.getUserMedia !== gum) Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: gum }, configurable: true }); } catch (e) {}
})();
`;

const HELPERS = `
window.T = {
  q(sel) { return document.querySelector(sel); },
  qa(sel) { return Array.from(document.querySelectorAll(sel)); },
  lang(l) { const s = document.getElementById('langSelect'); s.value = l; s.dispatchEvent(new Event('change', { bubbles: true })); },
  setText(v) { const ta = document.getElementById('symptomText'); ta.value = v; ta.dispatchEvent(new Event('input', { bubbles: true })); },
  pick(g, v) { document.querySelector('#pills-' + g + ' .pill[data-value="' + v + '"]').click(); },
  mic() { document.getElementById('micBtn').click(); },
  send() { document.getElementById('sendBtn').click(); },
  status() { const el = document.getElementById('micStatus'); return { text: el.innerText, cls: el.className }; },
  micState() { const b = document.getElementById('micBtn'); return { cls: b.className, pressed: b.getAttribute('aria-pressed'), label: b.getAttribute('aria-label'), stopHidden: document.getElementById('voiceStopBtn').hidden }; },
  rec(i) { return window.__recs[i]; },
  waitRecs(n, timeout) {
    return new Promise((res, rej) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        if ((window.__recs || []).length >= n) { clearInterval(iv); setTimeout(res, 60); }
        else if (Date.now() - t0 > (timeout || 5000)) { clearInterval(iv); rej(new Error('no recognition started (recs=' + (window.__recs || []).length + ')')); }
      }, 20);
    });
  },
  waitStatus(pred, timeout) {
    return new Promise((res, rej) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        const s = document.getElementById('micStatus').innerText;
        if (pred(s)) { clearInterval(iv); res(s); }
        else if (Date.now() - t0 > (timeout || 5000)) { clearInterval(iv); rej(new Error('status timeout: "' + s + '"')); }
      }, 20);
    });
  },
  waitDone() {
    return new Promise((res, rej) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        const st = HB_APP.state;
        if (!st.running && !document.getElementById('resultSection').hidden && document.querySelector('#resultCard .risk-banner')) { clearInterval(iv); setTimeout(res, 120); }
        else if (Date.now() - t0 > 25000) { clearInterval(iv); rej(new Error('pipeline timeout')); }
      }, 80);
    });
  },
  risk() { const b = document.querySelector('#resultCard .risk-banner'); if (!b) return null; const m = Array.from(b.classList).find(c => /^risk-(green|yellow|red)$/.test(c)); return m ? m.replace('risk-', '') : null; }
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
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: MOCK_JS });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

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
    await cdp.send('Page.navigate', { url: APP_URL });
    await waitFor(`document.readyState === 'complete' && !!window.HB_APP`);
    await ev(HELPERS);
    await sleep(150);
  }
  await fresh();

  // ============ V1: language mapping + listening UI ============
  try {
    const out = {};
    for (const [lang, expect, listeningWord] of [['en', 'en-US', 'Listening'], ['rm', 'ur-PK', 'Sun rahe hain'], ['ur', 'ur-PK', 'سن رہے ہیں']]) {
      await ev(`document.getElementById('resetBtn').click(); T.lang(${JSON.stringify(lang)}); true;`);
      await sleep(150);
      const before = await ev(`window.__recs.length`);
      await ev(`T.mic(); true;`);
      await ev(`T.waitRecs(${before + 1})`);
      const rec = await ev(`(function(){ const r = window.__recs[${before}]; return { lang: r.lang, continuous: r.continuous, interim: r.interimResults, started: r.started }; })()`);
      const st = await ev(`T.waitStatus(s => s.indexOf(${JSON.stringify(listeningWord)}) !== -1)`);
      const ms = await ev(`T.micState()`);
      out[lang] = { rec, status: st, mic: ms };
    }
    const tracks = await ev(`window.__tracksStopped`);
    const pass = out.en.rec.lang === 'en-US' && out.rm.rec.lang === 'ur-PK' && out.ur.rec.lang === 'ur-PK' && out.en.rec.continuous === true && out.en.rec.interim === true && out.rm.rec.continuous === true && out.en.mic.cls.includes('listening') && out.en.mic.pressed === 'true' && out.en.mic.stopHidden === false && out.en.mic.label === 'Stop' && out.ur.mic.label === 'روکیں' && tracks >= 3;
    record('Voice language mapping (en->en-US, rm->ur-PK, ur->ur-PK), continuous+interim, precheck stops tracks, listening UI (pulse class, Stop button, localized status/label)', pass, JSON.stringify({ out, tracks }).slice(0, 700));
  } catch (e) { record('V1 language mapping', false, e.message); }

  // ============ V2: interim -> final transcript, dedupe, base text, highlight send ============
  try {
    await fresh();
    await ev(`T.setText('Mujhe bukhar hai'); true;`);
    const before = await ev(`window.__recs.length`);
    await ev(`T.mic(); true;`);
    await ev(`T.waitRecs(${before + 1})`);
    // interim result shows live in the textarea
    const live1 = await ev(`(function(){ window.__recs[${before}].__emit('seene', false, 0); return document.getElementById('symptomText').value; })()`);
    // final result replaces interim; emitted twice with the same index to test dedupe
    const fin1 = await ev(`(function(){ window.__recs[${before}].__emit('mein dard hai', true, 0); window.__recs[${before}].__emit('mein dard hai', true, 0); return document.getElementById('symptomText').value; })()`);
    // second final segment
    const fin2 = await ev(`(function(){ window.__recs[${before}].__emit('aur saans mushkil', true, 1); return document.getElementById('symptomText').value; })()`);
    // interim leftover that never finalizes is reverted on end
    const live2 = await ev(`(function(){ window.__recs[${before}].__emit('adhoora', false, 2); return document.getElementById('symptomText').value; })()`);
    await ev(`window.__recs[${before}].__end(); true;`);
    await sleep(120);
    const after = await ev(`(function(){ return { value: document.getElementById('symptomText').value, status: T.status(), mic: T.micState(), sendCls: document.getElementById('sendBtn').className, focused: document.activeElement && document.activeElement.id, sendLabel: document.getElementById('sendBtn').getAttribute('aria-label') }; })()`);
    const pass = live1 === 'Mujhe bukhar hai seene' && fin1 === 'Mujhe bukhar hai mein dard hai' && fin2 === 'Mujhe bukhar hai mein dard hai aur saans mushkil' && live2 === 'Mujhe bukhar hai mein dard hai aur saans mushkil adhoora' && after.value === 'Mujhe bukhar hai mein dard hai aur saans mushkil' && after.status.text.includes('Voice added') && after.status.cls.includes('is-ok') && !after.mic.cls.includes('listening') && after.mic.stopHidden === true && after.sendCls.includes('is-ready') && after.focused === 'sendBtn' && after.sendLabel === 'Check symptoms';
    record('Voice transcript: interim live, final lands once (duplicate final ignored), base text kept, leftover interim reverted; send button focused + highlighted; status "Voice added"', pass, JSON.stringify({ live1, fin1, fin2, live2, after }).slice(0, 800));
  } catch (e) { record('V2 transcript', false, e.message); }

  // ============ V3: distinct localized error messages ============
  try {
    await fresh();
    const codes = ['not-allowed', 'service-not-allowed', 'audio-capture', 'network', 'no-speech', 'bad-grammar'];
    const msgs = {};
    for (const code of codes) {
      await ev(`document.getElementById('resetBtn').click(); T.lang('en'); true;`); await sleep(120);
      const n = await ev(`window.__recs.length`);
      await ev(`T.mic(); true;`);
      await ev(`T.waitRecs(${n + 1})`);
      await ev(`(function(){ const r = window.__recs[${n}]; r.__error(${JSON.stringify(code)}); r.__end(); return true; })()`);
      await sleep(140);
      msgs[code] = await ev(`T.status()`);
    }
    // aborted is silent
    await ev(`document.getElementById('resetBtn').click(); T.lang('en'); true;`); await sleep(120);
    const na = await ev(`window.__recs.length`);
    await ev(`T.mic(); true;`);
    await ev(`T.waitRecs(${na + 1})`);
    await ev(`(function(){ const r = window.__recs[${na}]; r.__error('aborted'); r.__end(); return true; })()`);
    await sleep(140);
    const aborted = await ev(`T.status()`);
    // roman urdu + urdu localized messages for not-allowed
    await ev(`document.getElementById('resetBtn').click(); T.lang('rm'); true;`); await sleep(120);
    const nm = await ev(`window.__recs.length`);
    await ev(`T.mic(); true;`);
    await ev(`T.waitRecs(${nm + 1})`);
    await ev(`(function(){ const r = window.__recs[${nm}]; r.__error('not-allowed'); r.__end(); return true; })()`);
    await sleep(140);
    const rmDenied = await ev(`T.status()`);
    await ev(`document.getElementById('resetBtn').click(); T.lang('ur'); true;`); await sleep(120);
    const nu = await ev(`window.__recs.length`);
    await ev(`T.mic(); true;`);
    await ev(`T.waitRecs(${nu + 1})`);
    await ev(`(function(){ const r = window.__recs[${nu}]; r.__error('not-allowed'); r.__end(); return true; })()`);
    await sleep(140);
    const urDenied = await ev(`T.status()`);
    const uniq = new Set(Object.values(msgs).map(m => m.text));
    const pass = msgs['not-allowed'].text.includes('permission is blocked') && msgs['not-allowed'].text.includes('Typing still works') && msgs['not-allowed'].cls.includes('is-error')
      && msgs['service-not-allowed'].text === msgs['not-allowed'].text
      && msgs['audio-capture'].text.includes('No microphone was found')
      && msgs['network'].text.includes('could not reach the speech service') && msgs['network'].text.includes('Chrome')
      && msgs['no-speech'].text.includes('Nothing was heard') && !msgs['no-speech'].text.toLowerCase().includes('could not hear')
      && msgs['bad-grammar'].text.includes('Voice could not start')
      && aborted.text === '' && !aborted.cls.includes('is-error')
      && rmDenied.text.includes('ijazat band hai') && urDenied.text.includes('مائیکروفون کی اجازت بند ہے')
      && uniq.size === 5;
    record('Voice errors: distinct honest messages for permission (not-allowed/service-not-allowed), audio-capture, network (Chrome hint), no-speech (only this says nothing heard), aborted silent, unknown; localized in rm + ur', pass, JSON.stringify({ msgs, aborted, rmDenied: rmDenied.text.slice(0, 60), urDenied: urDenied.text.slice(0, 40), uniq: uniq.size }).slice(0, 800));
  } catch (e) { record('V3 error codes', false, e.message); }

  // ============ V4: language-not-supported retries once with fallback ============
  try {
    await fresh();
    // rm -> ur-PK -> language-not-supported -> retry en-US once
    await ev(`T.lang('rm'); true;`); await sleep(120);
    const n0 = await ev(`window.__recs.length`);
    await ev(`T.mic(); true;`);
    await ev(`T.waitRecs(${n0 + 1})`);
    const firstLang = await ev(`window.__recs[${n0}].lang`);
    await ev(`(function(){ const r = window.__recs[${n0}]; r.__error('language-not-supported'); r.__end(); return true; })()`);
    await ev(`T.waitRecs(${n0 + 2})`);
    const retryLang = await ev(`window.__recs[${n0 + 1}].lang`);
    const retryCount = await ev(`window.__recs.length - ${n0}`);
    // retry succeeds with a final transcript
    await ev(`window.__recs[${n0 + 1}].__emit('mujhe bukhar hai', true, 0); window.__recs[${n0 + 1}].__end(); true;`);
    await sleep(140);
    const okState = await ev(`({value: document.getElementById('symptomText').value, status: T.status().text})`);
    // second language-not-supported (on the retry) reports honestly, no third attempt
    await ev(`document.getElementById('resetBtn').click(); T.lang('en'); true;`); await sleep(120);
    const n1 = await ev(`window.__recs.length`);
    await ev(`T.mic(); true;`);
    await ev(`T.waitRecs(${n1 + 1})`);
    const enFirst = await ev(`window.__recs[${n1}].lang`);
    await ev(`(function(){ const r = window.__recs[${n1}]; r.__error('language-not-supported'); r.__end(); return true; })()`);
    await ev(`T.waitRecs(${n1 + 2})`);
    const enRetry = await ev(`window.__recs[${n1 + 1}].lang`);
    await ev(`(function(){ const r = window.__recs[${n1 + 1}]; r.__error('language-not-supported'); r.__end(); return true; })()`);
    await sleep(160);
    const finalCount = await ev(`window.__recs.length - ${n1}`);
    const langErr = await ev(`T.status()`);
    const pass = firstLang === 'ur-PK' && retryLang === 'en-US' && retryCount === 2 && okState.value === 'mujhe bukhar hai' && okState.status.includes('Voice add ho gayi') && enFirst === 'en-US' && enRetry === 'en-PK' && finalCount === 2 && langErr.text.includes('does not support this language') && langErr.cls.includes('is-error');
    record('language-not-supported: retried once automatically (ur-PK -> en-US; en-US -> en-PK), retry transcript accepted, a second failure reports honestly with no third attempt', pass, JSON.stringify({ firstLang, retryLang, retryCount, okState, enFirst, enRetry, finalCount, langErr: langErr.text.slice(0, 80) }).slice(0, 600));
  } catch (e) { record('V4 language fallback', false, e.message); }

  // ============ V6: second tap + Stop button stop listening silently ============
  try {
    await fresh();
    let n = await ev(`window.__recs.length`);
    await ev(`T.mic(); true;`);
    await ev(`T.waitRecs(${n + 1})`);
    await ev(`T.mic(); true;`); // second tap stops
    await sleep(160);
    const s1 = await ev(`(function(){ return { stops: window.__recs[${n}].stopCalled, status: T.status(), mic: T.micState() }; })()`);
    n = await ev(`window.__recs.length`);
    await ev(`T.mic(); true;`);
    await ev(`T.waitRecs(${n + 1})`);
    await ev(`document.getElementById('voiceStopBtn').click(); true;`);
    await sleep(160);
    const s2 = await ev(`(function(){ return { stops: window.__recs[${n}].stopCalled, status: T.status(), mic: T.micState() }; })()`);
    const pass = s1.stops === true && s1.status.text === '' && !s1.status.cls.includes('is-error') && !s1.mic.cls.includes('listening') && s1.mic.stopHidden === true && s2.stops === true && s2.status.text === '' && !s2.mic.cls.includes('listening');
    record('Second mic tap and the visible Stop button both stop listening silently without an error message', pass, JSON.stringify({ s1, s2 }).slice(0, 500));
  } catch (e) { record('V6 stop paths', false, e.message); }

  // ============ V5: ~4s silence auto-stop (and timer reset on results) ============
  try {
    await fresh();
    let n = await ev(`window.__recs.length`);
    await ev(`T.mic(); true;`);
    await ev(`T.waitRecs(${n + 1})`);
    await sleep(3000);
    const at3 = await ev(`window.__recs[${n}].stopCalled`);
    await sleep(1700);
    const at47 = await ev(`window.__recs[${n}].stopCalled`);
    await sleep(150);
    const afterSilence = await ev(`T.status()`);
    // with one result in the middle the timer restarts
    n = await ev(`window.__recs.length`);
    await ev(`T.mic(); true;`);
    await ev(`T.waitRecs(${n + 1})`);
    await sleep(2200);
    await ev(`window.__recs[${n}].__emit('bukhar', false, 0); true;`); // resets the 4s timer
    await sleep(2600); // total 4.8s since start, but only 2.6s since the result
    const mid = await ev(`window.__recs[${n}].stopCalled`);
    await sleep(2100); // 4.7s since the result
    const later = await ev(`window.__recs[${n}].stopCalled`);
    await sleep(150);
    const pass = at3 === false && at47 === true && afterSilence.text.includes('Nothing was heard') && afterSilence.cls.includes('is-error') && mid === false && later === true;
    record('Silence auto-stop: still listening at 3s, auto-stopped after ~4s of silence (shows the honest nothing-heard message), and the timer restarts when a result arrives', pass, JSON.stringify({ at3, at47, afterSilence: afterSilence.text.slice(0, 50), mid, later }).slice(0, 400));
  } catch (e) { record('V5 silence auto-stop', false, e.message); }

  // ============ V7: Brave detection ============
  try {
    await fresh();
    await ev(`Object.defineProperty(navigator, 'brave', { value: { isBrave: function () { return Promise.resolve(true); } }, configurable: true }); true;`);
    const before = await ev(`window.__recs.length`);
    await ev(`T.mic(); true;`);
    await sleep(180);
    const brave = await ev(`({status: T.status(), recs: window.__recs.length - ${before}, mic: T.micState()})`);
    // without navigator.brave the mic works normally again
    await ev(`Object.defineProperty(navigator, 'brave', { value: undefined, configurable: true }); true;`);
    await ev(`T.mic(); true;`);
    await ev(`T.waitRecs(${before + 1})`);
    const normal = await ev(`({recs: window.__recs.length - ${before}, lang: window.__recs[${before}].lang})`);
    const pass = brave.recs === 0 && brave.status.text.includes('Brave blocks') && brave.status.text.includes('Chrome') && brave.status.text.includes('Typing still works') && brave.status.cls.includes('is-error') && !brave.mic.cls.includes('listening') && normal.recs === 1 && normal.lang === 'en-US';
    record('Brave (navigator.brave) shows the proactive Chrome suggestion when the mic is tapped, without starting recognition; other browsers start normally', pass, JSON.stringify({ brave, normal }).slice(0, 500));
  } catch (e) { record('V7 Brave', false, e.message); }

  // ============ V8: getUserMedia precheck (denied / no device) ============
  try {
    await fresh();
    let n = await ev(`window.__recs.length`);
    await ev(`window.__gumMode = 'denied'; T.mic(); true;`);
    await sleep(220);
    const denied = await ev(`({status: T.status(), recs: window.__recs.length - ${n}, mic: T.micState()})`);
    n = await ev(`window.__recs.length`);
    await ev(`window.__gumMode = 'nom'; T.mic(); true;`);
    await sleep(220);
    const nom = await ev(`({status: T.status(), recs: window.__recs.length - ${n}})`);
    await ev(`window.__gumMode = 'ok'; T.mic(); true;`);
    await ev(`T.waitRecs(${n + 1})`);
    const ok = await ev(`({recs: window.__recs.length - ${n}, tracks: window.__tracksStopped})`);
    const pass = denied.recs === 0 && denied.status.text.includes('permission is blocked') && denied.status.cls.includes('is-error') && !denied.mic.cls.includes('listening') && nom.recs === 0 && nom.status.text.includes('No microphone was found') && ok.recs === 1 && ok.tracks >= 1;
    record('getUserMedia precheck: permission denied and no-device are reported accurately without starting recognition; on success the tracks are stopped immediately', pass, JSON.stringify({ denied, nom, ok }).slice(0, 500));
  } catch (e) { record('V8 precheck', false, e.message); }

  // ============ V9: send button (mobile + desktop), empty tap, Ctrl/Cmd+Enter, plain Enter ============
  try {
    await fresh();
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 2, mobile: true });
    await sleep(200);
    // bring the textarea into view like a user tapping the input card; no extra scrolling inside the card
    const mobile = await ev(`(function(){
      document.getElementById('inputCard').scrollIntoView({ block: 'start', behavior: 'instant' });
      const ta = document.getElementById('symptomText').getBoundingClientRect();
      const sb = document.getElementById('sendBtn').getBoundingClientRect();
      const mb = document.getElementById('micBtn').getBoundingClientRect();
      return { vw: window.innerWidth, vh: window.innerHeight, ta: { t: Math.round(ta.top), b: Math.round(ta.bottom), r: Math.round(ta.right) }, sb: { t: Math.round(sb.top), b: Math.round(sb.bottom), l: Math.round(sb.left), w: Math.round(sb.width), h: Math.round(sb.height) }, mb: { t: Math.round(mb.top), w: Math.round(mb.width), r: Math.round(mb.right) }, sendLabel: document.getElementById('sendBtn').getAttribute('aria-label'), title: document.getElementById('sendBtn').getAttribute('title'), muted: document.getElementById('sendBtn').className.includes('is-muted'), actionsPos: getComputedStyle(document.querySelector('.actions')).position };
    })()`);
    const mobileOk = mobile.sb.t >= 0 && mobile.sb.b <= mobile.vh && mobile.sb.h >= 52 && mobile.sb.w >= 52 && mobile.sb.l >= mobile.ta.r - 4 && mobile.sb.t < mobile.ta.b && mobile.mb.t < mobile.ta.b && mobile.sendLabel === 'Check symptoms' && mobile.title === 'Check symptoms' && mobile.muted === true && mobile.actionsPos === 'sticky';
    // tapping the empty send button explains that symptoms are needed (never a dead button)
    await ev(`T.send(); true;`);
    await sleep(120);
    const emptyTap = await ev(`({status: T.status(), inv: document.getElementById('symptomText').getAttribute('aria-invalid'), focused: document.activeElement && document.activeElement.id, resHidden: document.getElementById('resultSection').hidden})`);
    // tapping send with text runs triage
    await ev(`T.setText('Mujhe 3 din se bukhar hai'); T.pick('ageGroup','adult'); T.pick('duration','over3'); T.pick('severity','moderate'); T.pick('pregnant','no'); true;`);
    const sendReady = await ev(`({muted: document.getElementById('sendBtn').className.includes('is-muted')})`);
    await ev(`T.send(); true;`);
    await ev(`T.waitDone()`);
    const sent = await ev(`({risk: T.risk(), shown: !document.getElementById('resultSection').hidden})`);
    // Ctrl+Enter runs triage (on a fresh result), plain Enter does not
    await ev(`document.getElementById('resetBtn').click(); T.lang('en'); true;`); await sleep(150);
    await ev(`T.setText('Mujhe 3 din se bukhar hai'); true;`);
    const plainEnter = await ev(`(function(){ const ta = document.getElementById('symptomText'); const notPrevented = ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); return { notPrevented: notPrevented, running: HB_APP.state.running, resHidden: document.getElementById('resultSection').hidden }; })()`);
    await sleep(200);
    const plainAfter = await ev(`({running: HB_APP.state.running, resHidden: document.getElementById('resultSection').hidden})`);
    await ev(`(function(){ const ta = document.getElementById('symptomText'); ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true })); return true; })()`);
    await ev(`T.waitDone()`);
    const ctrl1 = await ev(`({risk: T.risk(), shown: !document.getElementById('resultSection').hidden})`);
    await ev(`document.getElementById('resetBtn').click(); T.setText('Halki khansi hai kal se'); true;`);
    await ev(`(function(){ const ta = document.getElementById('symptomText'); ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true })); return true; })()`);
    await ev(`T.waitDone()`);
    const meta1 = await ev(`({risk: T.risk(), shown: !document.getElementById('resultSection').hidden})`);
    // desktop width: send button visible beside textarea once the input card is in view
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await sleep(250);
    const desktop = await ev(`(function(){
      document.getElementById('inputCard').scrollIntoView({ block: 'center', behavior: 'instant' });
      const ta = document.getElementById('symptomText').getBoundingClientRect();
      const sb = document.getElementById('sendBtn').getBoundingClientRect();
      return { vh: window.innerHeight, taT: Math.round(ta.top), taB: Math.round(ta.bottom), taR: Math.round(ta.right), sbT: Math.round(sb.top), sbB: Math.round(sb.bottom), sbL: Math.round(sb.left), h: Math.round(sb.height), w: Math.round(sb.width) };
    })()`);
    const desktopOk = desktop.sbT >= 0 && desktop.sbB <= desktop.vh && desktop.sbL >= desktop.taR - 4 && desktop.sbT < desktop.taB && desktop.h >= 52 && desktop.w >= 52;
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const pass = mobileOk && emptyTap.status.text.includes('Please type or say your symptoms first') && emptyTap.status.cls.includes('is-error') && emptyTap.inv === 'true' && emptyTap.focused === 'symptomText' && emptyTap.resHidden === true && sendReady.muted === false && sent.risk === 'yellow' && sent.shown && plainEnter.notPrevented === true && !plainAfter.running && plainAfter.resHidden === true && ctrl1.risk === 'yellow' && meta1.shown && meta1.risk === 'yellow' && desktopOk;
    record('Send button: beside the textarea at 360px and desktop (52px, localized aria-label), muted when empty but explains the need for symptoms, runs triage with text, Ctrl+Enter and Cmd+Enter run triage, plain Enter does not; actions row is sticky on mobile', pass, JSON.stringify({ mobile, mobileOk, emptyTap, sendReady, sent, plainEnter, plainAfter, ctrl1, meta1, desktop, desktopOk }).slice(0, 1100));
  } catch (e) { record('V9 send button', false, e.message); }

  // ============ V10: sticky actions are reachable while typing and never cover the result disclaimer ============
  try {
    await fresh();
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 2, mobile: true });
    await sleep(200);
    // scroll so the textarea + selectors start at the top of the viewport: the sticky actions row must be visible at the bottom
    const typing = await ev(`(function(){
      const ta = document.getElementById('symptomText');
      window.scrollTo({ top: ta.getBoundingClientRect().top + window.scrollY - 130, behavior: 'instant' });
      const a = document.querySelector('.actions').getBoundingClientRect();
      const pr = document.getElementById('privacyLine').getBoundingClientRect();
      return { vh: window.innerHeight, actionsTop: Math.round(a.top), actionsBottom: Math.round(a.bottom), taTop: Math.round(ta.getBoundingClientRect().top), privacyBottom: Math.round(pr.bottom), sendTop: Math.round(document.getElementById('sendBtn').getBoundingClientRect().top), sendBottom: Math.round(document.getElementById('sendBtn').getBoundingClientRect().bottom) };
    })()`);
    const stickyVisible = typing.actionsBottom <= typing.vh + 1 && typing.actionsTop >= 0 && typing.sendTop >= 0 && typing.sendBottom <= typing.vh;
    // run a Yellow result and bring the disclaimer into view; the sticky actions must not overlap it
    await ev(`T.setText('Mujhe 3 din se bukhar hai'); T.send(); true;`);
    await ev(`T.waitDone()`);
    const cover = await ev(`(function(){
      const d = document.querySelector('#resultCard .disclaimer-box');
      d.scrollIntoView({ block: 'center', behavior: 'instant' });
      const dr = d.getBoundingClientRect();
      const ar = document.querySelector('.actions').getBoundingClientRect();
      const overlap = !(ar.right <= dr.left || ar.left >= dr.right || ar.bottom <= dr.top || ar.top >= dr.bottom);
      const hit = document.elementFromPoint(dr.left + 12, dr.top + Math.min(20, dr.height / 2));
      const inDisclaimer = !!(hit && (hit === d || d.contains(hit)));
      return { overlap: overlap, inDisclaimer: inDisclaimer, actionsBottom: Math.round(ar.bottom), discTop: Math.round(dr.top), discBottom: Math.round(dr.bottom), discVisible: dr.top >= 0 && dr.bottom <= window.innerHeight };
    })()`);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const pass = stickyVisible && !cover.overlap && cover.inDisclaimer && cover.discVisible;
    record('Sticky actions: the Check now row stays visible at the bottom while typing on mobile, and does not cover the result disclaimer when scrolled to it', pass, JSON.stringify({ typing, stickyVisible, cover }).slice(0, 600));
  } catch (e) { record('V10 sticky actions', false, e.message); }

  // ============ console errors ============
  record('Zero console/runtime errors during the voice + send button suite', jsErrors.length === 0, JSON.stringify(jsErrors.slice(0, 4)));
  console.log('\nSUMMARY ' + passed + '/' + (passed + failed) + ' passed');
  try { chrome.kill(); } catch (e) {}
  try { server.close(); } catch (e) {}
  if (failed) { console.log('FAILURES:\n' + failures.join('\n')); process.exit(1); }
  process.exit(0);
}
main().catch(e => { console.error('HARNESS ERROR', e); try { chrome.kill(); } catch (_) {} try { server.close(); } catch (_) {} process.exit(3); });
