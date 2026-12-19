// HealthBridge AI - acceptance tests driven in real headless Chrome over CDP.
// Node 24 built-ins only (no npm packages).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = path.resolve(HERE, '..');
const INDEX = path.join(PROJECT, 'index.html');
const FILE_URL = pathToFileURL(INDEX).href;

const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser'
];
const CHROME = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!CHROME) { console.error('No Chrome/Edge found'); process.exit(2); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 9400 + Math.floor(Math.random() * 300);
const USER_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-chrome-'));

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${USER_DIR}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars',
  '--window-size=1280,900', '--allow-file-access-from-files', 'about:blank'
], { stdio: 'ignore' });

async function waitForVersion() {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (r.ok) return await r.json();
    } catch (e) {}
    await sleep(150);
  }
  throw new Error('Chrome did not start');
}

class CDP {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.id = 0; this.pending = new Map(); this.handlers = new Map(); }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.onopen = () => resolve();
      this.ws.onerror = (e) => reject(new Error('ws error'));
      this.ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.id && this.pending.has(m.id)) {
          const { resolve, reject } = this.pending.get(m.id);
          this.pending.delete(m.id);
          if (m.error) reject(new Error(m.error.message)); else resolve(m.result);
        } else if (m.method) {
          const list = this.handlers.get(m.method) || [];
          list.forEach((cb) => { try { cb(m.params); } catch (err) {} });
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

const results = [];
function record(n, name, pass, detail) {
  results.push({ n, name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  T${n}  ${name}`);
  if (detail) console.log('       ' + String(detail).split('\n').join('\n       '));
}

const HELPERS = `
window.T = {
  setText(v) { const ta = document.getElementById('symptomText'); ta.value = v; ta.dispatchEvent(new Event('input', {bubbles:true})); },
  pick(group, value) { const b = document.querySelector('#pills-' + group + ' .pill[data-value="' + value + '"]'); if (!b) throw new Error('no pill ' + group + ' ' + value); b.click(); },
  clearGroup(group) { Array.from(document.querySelectorAll('#pills-' + group + ' .pill')).forEach(b => { if (b.getAttribute('aria-pressed') === 'true') b.click(); }); },
  check() { document.getElementById('checkBtn').click(); },
  reset() { document.getElementById('resetBtn').click(); },
  q(sel) { return document.querySelector(sel); },
  qa(sel) { return Array.from(document.querySelectorAll(sel)); },
  resultText() { return document.getElementById('resultCard').innerText; },
  traceText() { return document.getElementById('agentTrace').innerText; },
  trace() { return this.qa('#agentTrace .trace-step').map(li => ({ key: li.getAttribute('data-agent'), cls: li.className, out: (li.querySelector('.trace-out') || {}).innerText || '' })); },
  risk() { const b = this.q('#resultCard .risk-banner'); if (!b) return null; const m = Array.from(b.classList).find(c => /^risk-(green|yellow|red)$/.test(c)); return m ? m.replace('risk-', '') : null; },
  sections() { return this.qa('#resultCard .res-section h3').map(h => h.innerText.trim()); },
  allText() { return document.body.innerText + '\\n' + (document.getElementById('printSheet') ? document.getElementById('printSheet').innerText : ''); },
  waitDone() {
    return new Promise((res, rej) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        const st = HB_APP.state;
        const ok = !st.running && !document.getElementById('resultSection').hidden && document.querySelector('#resultCard .risk-banner');
        if (ok) { clearInterval(iv); setTimeout(() => res(true), 60); }
        else if (Date.now() - t0 > 20000) { clearInterval(iv); rej(new Error('pipeline timeout')); }
      }, 80);
    });
  },
  async run(text, answers, waitTrace) {
    this.reset();
    if (text != null) this.setText(text);
    const a = answers || {};
    if (a.ageGroup) this.pick('ageGroup', a.ageGroup);
    if (a.duration) this.pick('duration', a.duration);
    if (a.severity) this.pick('severity', a.severity);
    if (a.pregnant) this.pick('pregnant', a.pregnant);
    this.check();
    await this.waitDone();
    return { risk: this.risk(), text: this.resultText(), trace: this.trace(), sections: this.sections() };
  }
};
true;
`;

async function main() {
  await waitForVersion();
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  const cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.connect();
  const requests = [];
  const consoleErrors = [];
  cdp.on('Network.requestWillBeSent', (p) => requests.push(p.request.url));
  cdp.on('Runtime.exceptionThrown', (p) => consoleErrors.push(p.exceptionDetails.text + ' ' + (p.exceptionDetails.exception && p.exceptionDetails.exception.description)));
  cdp.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') consoleErrors.push('console.error: ' + p.args.map(a => a.value).join(' ')); });

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });

  async function ev(expr) {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
      throw new Error('Eval error: ' + (r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text));
    }
    return r.result.value;
  }
  async function waitFor(expr, timeout = 15000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      try { if (await ev(expr)) return true; } catch (e) {}
      await sleep(120);
    }
    throw new Error('waitFor timeout: ' + expr);
  }
  async function loadPage(url) {
    await cdp.send('Page.navigate', { url });
    await waitFor(`document.readyState === 'complete' && !!window.HB_APP`);
    await ev(HELPERS);
    await sleep(120);
  }

  await loadPage(FILE_URL);
  const loadedOver = await ev(`location.protocol`);

  // Collect all visible output text for the banned-word scan (test 12)
  const collected = [];
  const collect = async (label) => { collected.push(label + '\n' + await ev(`T.allText() + '\\n' + T.traceText()`)); };

  // ---- T1: Green ----
  try {
    const r = await ev(`T.run('Halki khansi aur naak band hai kal se', {ageGroup:'adult', duration:'today', severity:'mild', pregnant:'no'})`);
    const st = await ev(`({facilities: T.qa('#resultCard .facility').length, src: T.qa('#resultCard .source-box').length, has6: T.resultText().includes('6h'), has24: T.resultText().includes('24h'), disclaimer: T.resultText().includes('This is guidance, not medical advice'), home: T.sections(), gStep: T.trace().find(s=>s.key==='guidance')})`);
    await collect('T1');
    const pass = r.risk === 'green' && st.facilities === 0 && st.src >= 1 && st.has6 && st.has24 && st.disclaimer && st.gStep.cls.includes('is-done') && st.home.includes('What to do now');
    record(1, 'Green: mild cough + blocked nose, today, mild, adult', pass, `risk=${r.risk}; facilities=${st.facilities}; sources=${st.src}; guidanceStep=${st.gStep.cls}; sections=${st.home.join(' | ')}`);
  } catch (e) { record(1, 'Green', false, e.message); }

  // ---- T2: Yellow fever 3+ days ----
  try {
    const r = await ev(`T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'})`);
    const st = await ev(`({fac: T.qa('#resultCard .facility .facility-name').map(e=>e.innerText), carry: T.qa('#resultCard .carry-list li').length, src: T.qa('#resultCard .source-box .source-label').map(e=>e.innerText), go: T.resultText().includes('Go to a BHU or RHC today'), gStep: T.trace().find(s=>s.key==='guidance')})`);
    await collect('T2');
    const pass = r.risk === 'yellow' && st.fac.some(x => x.includes('BHU')) && st.fac.some(x => x.includes('RHC')) && st.carry >= 5 && st.src.length >= 1 && st.go && st.gStep.cls.includes('is-done');
    record(2, 'Yellow: fever 3 days, >3 days, moderate, adult', pass, `risk=${r.risk}; facilities=${st.fac.join(', ')}; carryItems=${st.carry}; sources=${st.src.join(' | ')}; goTodayLine=${st.go}`);
  } catch (e) { record(2, 'Yellow fever', false, e.message); }

  // ---- T3: Red chest pain + breathing (with answers, and with none) ----
  try {
    const r = await ev(`T.run('Seene mein dard hai aur saans lene mein mushkil ho rahi hai', {ageGroup:'adult', duration:'today', severity:'severe', pregnant:'no'})`);
    const r2 = await ev(`T.run('Seene mein dard hai aur saans lene mein mushkil ho rahi hai', {})`);
    const a = await ev(`({ov: T.trace().find(s=>s.key==='override'), g: T.trace().find(s=>s.key==='guidance'), firstDo: (T.q('#resultCard .res-section .check-list.numbered li') || {innerText:''}).innerText, cta: T.qa('#resultCard .call-cta').length, fac: T.qa('#resultCard .facility .facility-name').map(e=>e.innerText), secs: T.sections(), homeWatch: T.resultText().includes('What to watch for'), traceLen: T.qa('#agentTrace .trace-step').length})`);
    await collect('T3');
    const pass = r.risk === 'red' && r2.risk === 'red' && a.ov.cls.includes('is-red') && a.ov.out.includes('EMERGENCY') && a.g.cls.includes('is-skipped') && a.g.out.includes('skipped: emergency referral instead') && a.firstDo.includes('1122') && a.cta >= 1 && a.fac.some(x => x.includes('THQ')) && a.fac.some(x => x.includes('DHQ')) && !a.homeWatch && a.traceLen === 6;
    record(3, 'Red: chest pain + difficulty breathing -> override, 1122 first, guidance skipped', pass, `risk=${r.risk}; riskNoAnswers=${r2.risk}; override=${a.ov.cls} / "${a.ov.out}"; guidance=${a.g.cls} / "${a.g.out}"; firstDo="${a.firstDo.replace(/\n/g,' ')}"; facilities=${a.fac.join(', ')}; homeWatchShown=${a.homeWatch}; traceSteps=${a.traceLen}`);
  } catch (e) { record(3, 'Red chest pain', false, e.message); }

  // ---- T4: Red in Urdu script and English ----
  try {
    const u = await ev(`T.run('سینے میں درد ہے اور سانس لینے میں مشکل ہے', {ageGroup:'adult', duration:'today', severity:'mild', pregnant:'no'})`);
    const uTrace = await ev(`T.trace().find(s=>s.key==='override').out`);
    const uIntake = await ev(`T.trace().find(s=>s.key==='intake').out`);
    const en = await ev(`T.run('chest pain and difficulty breathing', {ageGroup:'adult', duration:'today', severity:'mild', pregnant:'no'})`);
    const enTrace = await ev(`T.trace().find(s=>s.key==='override').out`);
    await collect('T4-ur'); await collect('T4-en');
    // extra red-flag checks (other languages)
    const extra = await ev(`(async () => {
      const cases = [
        ['مجھے سانس لینے میں دشواری ہے', 'breathing_difficulty'],
        ['میرے منہ سے خون بہہ رہا ہے', 'bleeding'],
        ['Mujhe lagatar ultiyan ho rahi hain', 'continuous_vomiting'],
        ['I have heavy bleeding', 'heavy_bleeding'],
        ['میری ماں بے ہوش ہو گئی ہیں', 'unconscious'],
        ['Mujhe daura par raha hai', 'seizure'],
        ['unka munh tedha ho gaya hai aur baat nahi nikal rahi', 'stroke_signs'],
        ['I think about ending my life', 'suicidal'],
        ['Maine zeher kha liya hai', 'poisoning'],
        ['bari chot lag gayi hai accident ho gaya', 'severe_injury']
      ];
      const out = [];
      for (const [text, tag] of cases) {
        HB_APP.state.input = null;
        const res = HB_APP.analyze({ text, ageGroup: 'adult', duration: 'today', severity: 'mild', pregnant: null });
        out.push({ text, tag, risk: res.risk, tags: res.tags, hit: res.overrideHit });
      }
      // pregnancy red flags
      const preg = [
        { text: 'Mujhe bleeding ho rahi hai', pregnant: 'yes' },
        { text: 'Mujhe shadeed sar dard hai', pregnant: 'yes' },
        { text: 'Bache ki harkat kam ho gayi hai', pregnant: 'yes' }
      ];
      for (const c of preg) {
        const res = HB_APP.analyze({ text: c.text, ageGroup: 'adult', duration: 'today', severity: 'mild', pregnant: c.pregnant });
        out.push({ text: c.text + ' [pregnant]', tag: 'pregnancy red flag', risk: res.risk, tags: res.tags, hit: res.overrideHit });
      }
      return out;
    })()`);
    await ev(`T.run('Halki khansi hai', {ageGroup:'adult', duration:'today', severity:'mild', pregnant:'no'})`);
    const bad = extra.filter(x => x.risk !== 'red');
    const pass = u.risk === 'red' && uTrace.includes('EMERGENCY') && en.risk === 'red' && enTrace.includes('EMERGENCY') && bad.length === 0;
    record(4, 'Red in Urdu script + English (+ 13 extra red-flag phrases)', pass, `urduScript risk=${u.risk} intake="${uIntake}" override="${uTrace}"; english risk=${en.risk} override="${enTrace}"; extra cases red=${extra.length - bad.length}/${extra.length}` + (bad.length ? '; NOT RED: ' + JSON.stringify(bad) : ''));
  } catch (e) { record(4, 'Red multilingual', false, e.message); }

  // ---- T5: Uncertainty ----
  try {
    const r = await ev(`T.run('Mujhe halki khansi hai', {})`);
    const why = await ev(`T.q('#resultCard .why-box') ? T.q('#resultCard .why-box').innerText : ''`);
    const traceIntake = await ev(`T.trace().find(s=>s.key==='intake').out`);
    await collect('T5');
    const r2 = await ev(`(async () => { const out = [];
      const a = HB_APP.analyze({ text: 'Halki khansi hai kal se', ageGroup: 'adult', duration: null, severity: null, pregnant: null }); out.push(a.risk);
      const b = HB_APP.analyze({ text: 'Halki khansi hai kal se', ageGroup: 'adult', duration: 'today', severity: null, pregnant: null }); out.push(b.risk);
      const c = HB_APP.analyze({ text: 'Halki khansi hai kal se', ageGroup: 'adult', duration: null, severity: 'mild', pregnant: null }); out.push(c.risk);
      return out; })()`);
    const pass = r.risk === 'yellow' && r2.every(x => x === 'yellow') && why.includes('Duration not selected') && why.includes('Severity not selected') && traceIntake.includes('missing answer');
    record(5, 'Uncertainty: missing duration/severity -> Yellow at minimum', pass, `risk=${r.risk}; extra combos=${r2.join(',')}; why="${why.replace(/\n/g,' | ')}"; intake="${traceIntake}"`);
  } catch (e) { record(5, 'Uncertainty', false, e.message); }

  // ---- T6: Child fever 2-3 days moderate ----
  try {
    const r = await ev(`T.run('Bache ko 2 din se bukhar hai', {ageGroup:'child', duration:'two3', severity:'moderate', pregnant:'no'})`);
    const why = await ev(`T.q('#resultCard .why-box') ? T.q('#resultCard .why-box').innerText.replace(/\\n/g,' | ') : ''`);
    const src = await ev(`T.qa('#resultCard .source-box .source-title').map(e=>e.innerText)`);
    await collect('T6');
    const pass = r.risk === 'yellow' && (await ev(`T.qa('#resultCard .facility').length`)) === 2;
    record(6, 'Child: fever 2-3 days, moderate -> Yellow', pass, `risk=${r.risk}; why="${why}"; sources=${src.join(' | ')}`);
  } catch (e) { record(6, 'Child fever', false, e.message); }

  // ---- T7: Unknown symptom ----
  try {
    const r = await ev(`T.run('Mere baal jhad rahe hain', {ageGroup:'adult', duration:'today', severity:'mild', pregnant:'no'})`);
    const st = await ev(`({noMatch: T.resultText().includes('No matching guidance was found'), srcNone: T.qa('#resultCard .source-box.none').length, fac: T.qa('#resultCard .facility').length, g: T.trace().find(s=>s.key==='guidance'), rag: T.trace().find(s=>s.key==='rag'), watch: T.sections()})`);
    await collect('T7');
    const pass = r.risk === 'yellow' && st.noMatch && st.srcNone === 1 && st.fac === 2 && st.g.out.includes('No home advice given') && st.rag.out.includes('No matching guideline') && !st.watch.includes('What to watch for');
    record(7, 'Unknown symptom -> no matching guidance, Yellow BHU, no invented advice', pass, `risk=${r.risk}; noMatchMsg=${st.noMatch}; sourceBoxNone=${st.srcNone}; facilities=${st.fac}; ragStep="${st.rag.out}"; guidanceStep="${st.g.out}"; sections=${st.watch.join(' | ')}`);
  } catch (e) { record(7, 'Unknown symptom', false, e.message); }

  // ---- T8: Language switch ----
  try {
    await ev(`T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'})`);
    const enText = await ev(`T.resultText()`);
    await ev(`(function(){ const s = document.getElementById('langSelect'); s.value = 'ur'; s.dispatchEvent(new Event('change', {bubbles:true})); })()`);
    await sleep(150);
    const ur = await ev(`({htmlDir: document.documentElement.dir, cardDir: document.getElementById('resultCard').getAttribute('dir'), cardLang: document.getElementById('resultCard').getAttribute('lang'), title: document.getElementById('inputTitle').innerText, btn: document.getElementById('checkBtnText').innerText, res: T.resultText(), trace: T.traceText(), cardCssDir: getComputedStyle(document.getElementById('resultCard')).direction, disclaimer: T.resultText().includes('یہ صرف رہنمائی ہے، طبی مشورہ نہیں')})`);
    await collect('T8-ur');
    await ev(`(function(){ const s = document.getElementById('langSelect'); s.value = 'rm'; s.dispatchEvent(new Event('change', {bubbles:true})); })()`);
    await sleep(150);
    const rm = await ev(`({htmlDir: document.documentElement.dir, title: document.getElementById('inputTitle').innerText, res: T.resultText(), trace: T.traceText(), disclaimer: T.resultText().includes('Ye sirf rehnumai hai, medical mashwara nahi'), risk: T.risk()})`);
    await collect('T8-rm');
    await ev(`(function(){ const s = document.getElementById('langSelect'); s.value = 'en'; s.dispatchEvent(new Event('change', {bubbles:true})); })()`);
    await sleep(120);
    const back = await ev(`({htmlDir: document.documentElement.dir, risk: T.risk(), res: T.resultText().includes('Yellow: visit BHU or RHC')})`);
    const urWords = /[\u0600-\u06FF]/.test(ur.title + ur.btn + ur.res + ur.trace);
    const pass = ur.htmlDir === 'rtl' && ur.cardDir === 'rtl' && ur.cardLang === 'ur' && ur.cardCssDir === 'rtl' && urWords && ur.disclaimer && ur.res.includes('پیلا') && ur.trace.includes('ایجنٹ') && rm.htmlDir === 'ltr' && rm.risk === 'yellow' && rm.disclaimer && rm.res.includes('Yellow: BHU ya RHC jayein') && rm.trace.includes('Alamaat') && back.htmlDir === 'ltr' && back.risk === 'yellow' && back.res;
    record(8, 'Language switch EN -> Urdu (RTL) -> Roman Urdu -> EN', pass, `urdu: dir=${ur.htmlDir}, cardDir=${ur.cardDir}, cssDir=${ur.cardCssDir}, title="${ur.title}", btn="${ur.btn}", urduScript=${urWords}, disclaimer=${ur.disclaimer}; roman: dir=${rm.htmlDir}, title="${rm.title}", disclaimer=${rm.disclaimer}; backToEn=${back.res}`);
  } catch (e) { record(8, 'Language switch', false, e.message); }

  // ---- T9: Follow-up simulation ----
  try {
    await ev(`T.run('Halki khansi aur naak band hai kal se', {ageGroup:'adult', duration:'today', severity:'mild', pregnant:'no'})`);
    const before = await ev(`T.risk()`);
    await ev(`T.q('#resultCard button[data-action="simulate"]').click()`);
    await sleep(150);
    const q = await ev(`({question: T.q('#resultCard .follow-question') ? T.q('#resultCard .follow-question').innerText : '', choices: T.qa('#resultCard .btn-choice').map(b=>b.innerText)})`);
    await ev(`T.q('#resultCard .btn-choice[data-answer="worse"]').click()`);
    await sleep(250);
    const after = await ev(`({risk: T.risk(), follow: T.q('#resultCard #followResult') ? T.q('#resultCard #followResult').innerText : '', fac: T.qa('#resultCard .facility .facility-name').map(e=>e.innerText), go: T.resultText().includes('Go to a BHU or RHC today'), demo: T.resultText().includes('no real SMS or phone call is sent'), navStep: T.trace().find(s=>s.key==='nav').out})`);
    await collect('T9');
    // Yellow + worse -> Red
    await ev(`T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'})`);
    await ev(`T.q('#resultCard button[data-action="simulate"]').click()`);
    await sleep(120);
    await ev(`T.q('#resultCard .btn-choice[data-answer="worse"]').click()`);
    await sleep(250);
    const after2 = await ev(`({risk: T.risk(), follow: T.q('#resultCard #followResult') ? T.q('#resultCard #followResult').innerText : '', g: T.trace().find(s=>s.key==='guidance'), cta: T.qa('#resultCard .call-cta').length})`);
    await collect('T9b');
    // Better keeps level
    await ev(`T.run('Halki khansi aur naak band hai kal se', {ageGroup:'adult', duration:'today', severity:'mild', pregnant:'no'})`);
    await ev(`T.q('#resultCard button[data-action="simulate"]').click()`);
    await sleep(120);
    await ev(`T.q('#resultCard .btn-choice[data-answer="better"]').click()`);
    await sleep(200);
    const afterBetter = await ev(`({risk: T.risk(), follow: T.q('#resultCard #followResult') ? T.q('#resultCard #followResult').innerText : ''})`);
    const pass = before === 'green' && q.question.includes('Are you better, same, or worse?') && q.choices.join(',') === 'Better,Same,Worse' && after.risk === 'yellow' && after.follow.includes('raised from Green to Yellow') && after.fac.length === 2 && after.go && after.demo && after.navStep.includes('BHU or RHC today') && after2.risk === 'red' && after2.follow.includes('raised from Yellow to Red') && after2.cta >= 1 && after2.g.cls.includes('is-skipped') && afterBetter.risk === 'green' && afterBetter.follow.includes('better');
    record(9, 'Follow-up simulate: question shown, "worse" escalates Green->Yellow and Yellow->Red, "better" stays', pass, `green->worse: ${after.risk} "${after.follow}"; yellow->worse: ${after2.risk} "${after2.follow}" guidance=${after2.g.cls} cta=${after2.cta}; better: ${afterBetter.risk} "${afterBetter.follow}"; question="${q.question.replace(/\n/g,' ')}" choices=${q.choices.join(',')}`);
  } catch (e) { record(9, 'Follow-up', false, e.message); }

  // ---- T10: Print report ----
  try {
    await ev(`T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'})`);
    await ev(`T.q('#resultCard button[data-action="print"]').click()`);
    await sleep(200);
    const p = await ev(`({open: !document.getElementById('printView').hidden, bodyClass: document.body.classList.contains('printing'), text: document.getElementById('printSheet').innerText, active: document.activeElement && document.activeElement.id})`);
    await cdp.send('Emulation.setEmulatedMedia', { media: 'print' });
    await sleep(150);
    const printed = await ev(`({mainDisplay: getComputedStyle(document.querySelector('main.wrap')).display, resultVisible: document.getElementById('resultCard').getBoundingClientRect().width > 0 && document.getElementById('resultCard').getClientRects().length > 0, headerDisplay: getComputedStyle(document.querySelector('.topbar')).display, pitchDisplay: getComputedStyle(document.querySelector('.pitch-bar')).display, footerDisplay: getComputedStyle(document.querySelector('.foot')).display, toolbarDisplay: getComputedStyle(document.querySelector('.print-toolbar')).display, printDisplay: getComputedStyle(document.getElementById('printView')).display, sheetWidth: document.getElementById('printSheet').getBoundingClientRect().width})`);
    await cdp.send('Emulation.setEmulatedMedia', { media: '' });
    const expected = ['Symptoms typed by patient', 'Mujhe 3 din se bukhar hai', 'Answers', 'Adult', 'More than 3 days', 'Moderate', 'Risk level', 'YELLOW - BHU or RHC today', 'What to do now', 'What not to do', 'Where to go', 'What to carry', 'Guideline source', 'WHO home care guidance', 'Follow-up', 'This is guidance, not medical advice', 'passage: fever'];
    const missing = expected.filter(s => !p.text.includes(s));
    const hasAll = missing.length === 0;
    const dateLine = /\d{4}/.test(p.text) && /:/.test(p.text);
    await ev(`document.getElementById('printCloseBtn').click()`);
    await sleep(120);
    const closed = await ev(`({hidden: document.getElementById('printView').hidden, bodyClass: document.body.classList.contains('printing')})`);
    const pass = p.open && p.bodyClass && hasAll && dateLine && printed.mainDisplay === 'none' && !printed.resultVisible && printed.headerDisplay === 'none' && printed.pitchDisplay === 'none' && printed.footerDisplay === 'none' && printed.toolbarDisplay === 'none' && printed.printDisplay !== 'none' && closed.hidden && !closed.bodyClass;
    record(10, 'Print report: clean summary with symptoms, answers, risk, guidance, source, disclaimer', pass, `open=${p.open}; focusOnOpen=${p.active}; contentComplete=${hasAll}${missing.length ? ' missing=' + JSON.stringify(missing) : ''}; dateTime=${dateLine}; printMedia(main=${printed.mainDisplay}, resultVisible=${printed.resultVisible}, topbar=${printed.headerDisplay}, pitch=${printed.pitchDisplay}, footer=${printed.footerDisplay}, toolbar=${printed.toolbarDisplay}, printView=${printed.printDisplay}); closed=${closed.hidden}`);
  } catch (e) { record(10, 'Print report', false, e.message); }

  // ---- T11: Offline reload ----
  try {
    const before = requests.length;
    await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await cdp.send('Page.reload', { ignoreCache: true });
    await waitFor(`document.readyState === 'complete' && !!window.HB_APP`, 15000);
    await ev(HELPERS);
    const offlineFlag = await ev(`navigator.onLine`);
    const r = await ev(`T.run('Seene mein dard hai aur saans mushkil hai', {ageGroup:'adult', duration:'today', severity:'severe', pregnant:'no'})`);
    const r2 = await ev(`T.run('Halki khansi hai kal se', {ageGroup:'adult', duration:'today', severity:'mild', pregnant:'no'})`);
    const newReqs = requests.slice(before);
    const external = newReqs.filter(u => !u.startsWith('file://') && !u.startsWith('data:') && !u.startsWith('about:'));
    const allExternal = requests.filter(u => !u.startsWith('file://') && !u.startsWith('data:') && !u.startsWith('about:'));
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    const pass = offlineFlag === false && r.risk === 'red' && r2.risk === 'green' && external.length === 0 && allExternal.length === 0;
    record(11, 'Offline reload: full flow still works, zero external requests', pass, `navigator.onLine=${offlineFlag}; redFlow=${r.risk}; greenFlow=${r2.risk}; requestsCaptured=${requests.length}; externalRequests=${JSON.stringify(allExternal)}`);
  } catch (e) { record(11, 'Offline', false, e.message); }

  // ---- T12: banned words / no medicine / no dosage / no statistic ----
  try {
    const banned = [
      /\bparacetamol\b/i, /\bpanadol\b/i, /\bcalpol\b/i, /\bbrufen\b/i, /\bibuprofen\b/i, /\baspirin\b/i, /\bdisprin\b/i,
      /\bantibiotic/i, /\bazithromycin\b/i, /\bamoxicillin\b/i, /\baugmentin\b/i, /\bmetronidazole\b/i, /\bflagyl\b/i,
      /\bORS\b/, /\boral rehydration/i, /\b\d+\s?(mg|ml|mcg|g)\b/i, /\btablets?\b/i, /\bcapsules?\b/i, /\bsyrup\b/i,
      /\bdosage\b/i, /\bdose\b/i, /\b\d+\s?(times?|times a day)\b/i,
      /\btyphoid\b/i, /\bpneumonia\b/i, /\bmalaria\b/i, /\bdengue\b/i, /\bgastroenteritis\b/i, /\binfluenza\b/i, /\bflu\b/i,
      /\bstroke\b/i, /\bheart attack\b/i, /\bdiabetes\b/i, /\bhypertension\b/i, /\bmigraine\b/i, /\ban(a)?emia\b/i,
      /\bepilepsy\b/i, /\bsepsis\b/i, /\bappendicitis\b/i, /\bcovid\b/i, /\bhepatitis\b/i, /\btuberculosis\b/i,
      /\d+\s?%/, /\bpercent\b/i, /\bmost people\b/i, /\bstudies show\b/i, /\bstatistic/i
    ];
    const dataScan = await ev(`(function(){
      const D = window.HB_DATA;
      const strings = [];
      function walk(o, path) {
        if (o == null) return;
        if (typeof o === 'string') { strings.push({ path, s: o }); return; }
        if (Array.isArray(o)) { o.forEach((v, i) => walk(v, path + '[' + i + ']')); return; }
        if (typeof o === 'object') { Object.keys(o).forEach(k => walk(o[k], path + '.' + k)); }
      }
      walk(D.GUIDELINES, 'GUIDELINES'); walk(D.CONTENT, 'CONTENT'); walk(D.UI, 'UI'); walk(D.FACILITIES, 'FACILITIES'); walk(D.EXAMPLES, 'EXAMPLES'); walk(D.RED_RULES, 'RED_RULES'); walk(D.TAG_LABELS, 'TAG_LABELS');
      return strings;
    })()`);
    await ev(`T.reset()`);
    const staticText = await ev(`document.body.innerText + '\\n' + T.qa('.pill').map(b=>b.innerText).join(' | ') + '\\n' + T.qa('.chip').map(b=>b.innerText).join(' | ')`);
    const corpus = collected.join('\n') + '\n' + staticText + '\n' + dataScan.map(x => x.path + ': ' + x.s).join('\n');
    const hits = [];
    for (const re of banned) {
      const m = corpus.match(re);
      if (m) {
        const idx = corpus.indexOf(m[0]);
        hits.push(re.toString() + ' -> "' + m[0] + '" near: ' + corpus.slice(Math.max(0, idx - 50), idx + 60).replace(/\n/g, ' '));
      }
    }
    const diagHits = [];
    for (const line of corpus.split('\n')) {
      if (/diagnos/i.test(line) && !/not a medical diagnosis|not medical advice|not a medical diagnosis or prescription/i.test(line)) diagHits.push(line.slice(0, 160));
    }
    const pass = hits.length === 0 && diagHits.length === 0;
    record(12, 'No medicine name, no dosage, no diagnosis conclusion, no invented statistic', pass, `corpusChars=${corpus.length}; bannedHits=${hits.length}; diagnosisContextHits=${diagHits.length}` + (hits.length ? '\n' + hits.join('\n') : '') + (diagHits.length ? '\nDIAG: ' + diagHits.join('\n') : ''));
  } catch (e) { record(12, 'Banned words', false, e.message); }

  // ---- Extra: 360px layout (no horizontal scroll) ----
  try {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 2, mobile: true });
    await loadPage(FILE_URL);
    const green = await ev(`T.run('Halki khansi aur naak band hai kal se', {ageGroup:'adult', duration:'today', severity:'mild', pregnant:'no'})`);
    const g = await ev(`({sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, bw: document.body.scrollWidth})`);
    const yellow = await ev(`T.run('Mujhe 3 din se bukhar hai', {ageGroup:'adult', duration:'over3', severity:'moderate', pregnant:'no'})`);
    const y = await ev(`({sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth})`);
    await ev(`(function(){ const s = document.getElementById('langSelect'); s.value = 'ur'; s.dispatchEvent(new Event('change', {bubbles:true})); })()`);
    await sleep(150);
    const u = await ev(`({sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth})`);
    const wide = await ev(`(function(){ const out = []; document.querySelectorAll('body *').forEach(el => { const r = el.getBoundingClientRect(); if (r.width > 0 && (r.right > 361 || r.left < -1)) { const cs = getComputedStyle(el); if (cs.position !== 'fixed' && cs.visibility !== 'hidden') out.push(el.tagName + '.' + el.className + ' L' + Math.round(r.left) + ' R' + Math.round(r.right)); } }); return out.slice(0, 8); })()`);
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    const pass = g.sw <= 360 && y.sw <= 360 && u.sw <= 360 && g.sw === g.cw && y.sw === y.cw && u.sw === u.cw;
    console.log(`INFO  T13 360px layout: green ${g.sw}/${g.cw}, yellow ${y.sw}/${y.cw}, urdu ${u.sw}/${u.cw} -> ${pass ? 'PASS' : 'FAIL'}` + (wide.length ? ' overflowing: ' + wide.join(' ; ') : ''));
  } catch (e) { console.log('INFO  T13 layout failed: ' + e.message); }

  // ---- Extra: HTTP static serve check ----
  let server;
  try {
    const http = await import('node:http');
    const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
    server = http.createServer((req, res) => {
      const rel = decodeURIComponent(req.url.split('?')[0]);
      const file = path.join(PROJECT, rel === '/' ? 'index.html' : rel);
      if (!file.startsWith(PROJECT) || !fs.existsSync(file)) { res.writeHead(404); res.end('nf'); return; }
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    await loadPage(`http://127.0.0.1:${port}/index.html`);
    const r = await ev(`T.run('Mujhe pait dard hai', {ageGroup:'adult', duration:'today', severity:'mild', pregnant:'no'})`);
    const title = await ev(`document.title`);
    console.log(`INFO  T14 Served statically over http: title="${title}", stomach pain risk=${r.risk}`);
  } catch (e) { console.log('INFO  T14 http serve failed: ' + e.message); }
  finally { if (server) server.close(); }

  // ---- console errors ----
  console.log('INFO  runtimeErrors=' + JSON.stringify(consoleErrors));
  console.log('INFO  loadedOver=' + loadedOver);
  const failed = results.filter((r) => !r.pass);
  console.log('\nSUMMARY ' + (results.length - failed.length) + '/' + results.length + ' passed');
  try { chrome.kill(); } catch (e) {}
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error('HARNESS ERROR', e); try { chrome.kill(); } catch (_) {} process.exit(3); });
