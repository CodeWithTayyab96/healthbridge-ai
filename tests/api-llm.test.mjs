// HealthBridge AI - unit tests for api/llm.js (the optional LLM intake endpoint).
// No dependencies: Node built-ins only. The upstream model call is mocked with global.fetch.
// Run: node tests/api-llm.test.mjs
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = path.resolve(HERE, '..');
const handler = require(path.join(PROJECT, 'api', 'llm.js'));
const internals = handler._internals;

// Build sensitive-looking strings from parts so no key pattern or upstream host literal lives in this file.
const UPSTREAM_HOST = ['api', 'groq', 'com'].join('.');
const UPSTREAM_PATH = '/openai/v1/chat/completions';
const UPSTREAM_URL = 'https://' + UPSTREAM_HOST + UPSTREAM_PATH;
const EXP_UPSTREAM_HOST = ['api', 'experientiallabs', 'ai'].join('.');
const EXP_UPSTREAM_URL = 'https://' + EXP_UPSTREAM_HOST + '/v1/chat/completions';
const FAKE_KEY = 'unit' + '-test-' + 'not-a-real-key-' + Date.now();
const KEY_PREFIX = 'g' + 'sk_';
const FAKE_EXP_KEY = 'unit' + '-test-' + 'exp-not-a-real-key-' + Date.now();
const EXP_KEY_PREFIX = 'ex' + 'p_';

let passed = 0, failed = 0;
const failures = [];
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('PASS  ' + name);
  } catch (e) {
    failed++;
    failures.push(name + ': ' + e.message);
    console.log('FAIL  ' + name + ' :: ' + e.message);
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || 'not equal') + ': got ' + JSON.stringify(a) + ' want ' + JSON.stringify(b)); }

const HOST = 'healthbridge-ai-kappa.vercel.app';
const SAME_ORIGIN = 'https://' + HOST;

function makeRes() {
  return {
    statusCode: 0, headers: {}, body: '', headersSent: false,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    end(chunk) { this.body = chunk ? String(chunk) : ''; this.headersSent = true; }
  };
}
function makeReq(opts = {}) {
  const method = opts.method || 'POST';
  const headers = Object.assign({}, opts.headers);
  return { method, headers, body: opts.body };
}
async function call(opts) {
  const req = makeReq(opts);
  const res = makeRes();
  await handler(req, res);
  let json = null;
  try { json = JSON.parse(res.body); } catch (e) {}
  return { status: res.statusCode, headers: res.headers, body: res.body, json };
}
function postBody(text, language = 'en', extra = {}) {
  return Object.assign({ text, language }, extra);
}
const sameOriginHeaders = { host: HOST, origin: SAME_ORIGIN, 'content-type': 'application/json' };

// --- mock upstream ---
let upstreamCalls = [];
let upstreamImpl = null;
global.fetch = async (url, init) => {
  upstreamCalls.push({ url, init });
  if (upstreamImpl) return upstreamImpl(url, init);
  throw new Error('no upstream mock set');
};
function modelReply(content, status = 200) {
  return {
    ok: status >= 200 && status < 300, status,
    json: async () => ({ choices: [{ message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }] })
  };
}
function setKey(on, opts = {}) {
  if (on) process.env.GROQ_API_KEY = FAKE_KEY; else delete process.env.GROQ_API_KEY;
  delete process.env.LLM_MODEL;
  if (opts.exp) process.env.EXPLABS_API_KEY = FAKE_EXP_KEY; else delete process.env.EXPLABS_API_KEY;
  delete process.env.EXPLABS_MODEL;
}

// Silence check: nothing in the endpoint should log symptom text or the key.
let logCalls = [];
const origLog = console.log, origErr = console.error, origWarn = console.warn, origInfo = console.info;
function startLogSpy() {
  logCalls = [];
  console.log = (...a) => logCalls.push(a.join(' '));
  console.error = (...a) => logCalls.push(a.join(' '));
  console.warn = (...a) => logCalls.push(a.join(' '));
  console.info = (...a) => logCalls.push(a.join(' '));
}
function stopLogSpy() {
  console.log = origLog; console.error = origErr; console.warn = origWarn; console.info = origInfo;
  return logCalls;
}

const allResponses = [];
async function callTracked(opts) {
  const r = await call(opts);
  allResponses.push(r.body);
  return r;
}

async function main() {
  // ---- data.js tag list drift check ----
  global.window = {};
  require(path.join(PROJECT, 'data.js'));
  const D = global.window.HB_DATA;

  await test('ALLOWED_TAGS equals the exact canonical tag list in data.js', async () => {
    const tags = [];
    D.SYMPTOM_PHRASES.forEach(e => e.tags.forEach(t => { if (!tags.includes(t)) tags.push(t); }));
    eq(internals.ALLOWED_TAGS, tags, 'tag list');
    assert(tags.length === 32, 'expected 32 tags, got ' + tags.length);
  });

  await test('GET without key -> 200 {"configured": false} plus provider booleans only', async () => {
    setKey(false);
    internals.rateBuckets.clear();
    const r = await call({ method: 'GET', headers: { host: HOST } });
    eq(r.status, 200);
    eq(r.json, { configured: false, providers: { groq: false, experiential: false } });
    assert(r.headers['cache-control'] === 'no-store', 'cache-control');
    assert(/application\/json/.test(r.headers['content-type']), 'content-type');
  });

  await test('GET with key -> 200 {"configured": true} + provider availability booleans only, key never echoed', async () => {
    setKey(true);
    const r = await call({ method: 'GET', headers: { host: HOST } });
    eq(r.status, 200);
    eq(r.json, { configured: true, providers: { groq: true, experiential: false } });
    eq(Object.keys(r.json), ['configured', 'providers']);
    assert(!r.body.includes(FAKE_KEY) && !r.body.includes(KEY_PREFIX), 'key leaked in GET');
    setKey(true, { exp: true });
    const both = await call({ method: 'GET', headers: { host: HOST } });
    eq(both.json, { configured: true, providers: { groq: true, experiential: true } });
    assert(!both.body.includes(FAKE_EXP_KEY) && !both.body.includes(EXP_KEY_PREFIX), 'experiential key leaked in GET');
  });

  await test('GET with only Experiential key -> configured true, groq false, experiential true, no key material', async () => {
    setKey(false, { exp: true });
    internals.rateBuckets.clear();
    const r = await call({ method: 'GET', headers: { host: HOST } });
    eq(r.status, 200);
    eq(r.json, { configured: true, providers: { groq: false, experiential: true } });
    assert(!r.body.includes(FAKE_EXP_KEY) && !r.body.includes(EXP_KEY_PREFIX), 'experiential key leaked in GET');
  });

  await test('POST without key (same-origin) -> 200 {"configured": false}, no upstream call', async () => {
    setKey(false);
    internals.rateBuckets.clear();
    upstreamCalls = [];
    const r = await callTracked({ headers: sameOriginHeaders, body: postBody('Mujhe 3 din se bukhar hai') });
    eq(r.status, 200);
    eq(r.json, { configured: false });
    eq(upstreamCalls.length, 0, 'must not call upstream without key');
  });

  await test('POST cross-origin -> 403 (and no upstream call)', async () => {
    setKey(true);
    internals.rateBuckets.clear();
    upstreamCalls = [];
    const r = await callTracked({ headers: { host: HOST, origin: 'https://evil.example' }, body: postBody('fever') });
    eq(r.status, 403);
    eq(r.json, { error: 'forbidden' });
    eq(upstreamCalls.length, 0);
  });

  await test('POST with no Origin/Referer/Sec-Fetch-Site -> 403', async () => {
    setKey(true);
    internals.rateBuckets.clear();
    const r = await callTracked({ headers: { host: HOST, 'content-type': 'application/json' }, body: postBody('fever') });
    eq(r.status, 403);
  });

  await test('POST same-origin accepted via Referer or Sec-Fetch-Site as well', async () => {
    setKey(false);
    internals.rateBuckets.clear();
    const a = await callTracked({ headers: { host: HOST, referer: SAME_ORIGIN + '/index.html' }, body: postBody('fever') });
    eq(a.status, 200); eq(a.json, { configured: false });
    const b = await callTracked({ headers: { host: HOST, 'sec-fetch-site': 'same-origin' }, body: postBody('fever') });
    eq(b.status, 200); eq(b.json, { configured: false });
    const c = await callTracked({ headers: { host: HOST, origin: 'null' }, body: postBody('fever') });
    eq(c.status, 403);
  });

  await test('POST text > 500 chars -> 413; exactly 500 chars allowed', async () => {
    setKey(false);
    internals.rateBuckets.clear();
    const tooLong = await callTracked({ headers: sameOriginHeaders, body: postBody('a'.repeat(501)) });
    eq(tooLong.status, 413);
    eq(tooLong.json, { error: 'text_too_long' });
    const ok500 = await callTracked({ headers: sameOriginHeaders, body: postBody('a'.repeat(500)) });
    eq(ok500.status, 200);
    eq(ok500.json, { configured: false });
  });

  await test('POST rejects extra keys, bad language, empty text, non-object body', async () => {
    setKey(false);
    internals.rateBuckets.clear();
    eq((await callTracked({ headers: sameOriginHeaders, body: postBody('fever', 'en', { key: 'x' }) })).status, 400);
    eq((await callTracked({ headers: sameOriginHeaders, body: postBody('fever', 'fr') })).status, 400);
    eq((await callTracked({ headers: sameOriginHeaders, body: { text: 'fever' } })).status, 400);
    eq((await callTracked({ headers: sameOriginHeaders, body: { language: 'en' } })).status, 400);
    eq((await callTracked({ headers: sameOriginHeaders, body: postBody('   ') })).status, 400);
    eq((await callTracked({ headers: sameOriginHeaders, body: null })).status, 400);
    eq((await callTracked({ headers: sameOriginHeaders, body: 'not-json-string' })).status, 400);
    const bad = await callTracked({ headers: sameOriginHeaders, body: { text: 42, language: 'en' } });
    eq(bad.status, 400);
  });

  await test('PUT / DELETE -> 405 with Allow header', async () => {
    const r = await callTracked({ method: 'PUT', headers: sameOriginHeaders, body: postBody('fever') });
    eq(r.status, 405);
    assert(String(r.headers['allow']).includes('POST') && String(r.headers['allow']).includes('GET'), 'Allow header');
  });

  await test('body accepted as JSON string or stream', async () => {
    setKey(false);
    internals.rateBuckets.clear();
    const asString = await callTracked({ headers: sameOriginHeaders, body: JSON.stringify(postBody('fever')) });
    eq(asString.status, 200); eq(asString.json, { configured: false });
    const { Readable } = await import('node:stream');
    const streamReq = Readable.from([Buffer.from(JSON.stringify(postBody('fever')))]);
    streamReq.method = 'POST'; streamReq.headers = Object.assign({}, sameOriginHeaders);
    const res = makeRes();
    await handler(streamReq, res);
    eq(res.statusCode, 200);
    eq(JSON.parse(res.body), { configured: false });
  });

  await test('successful upstream call: request shape + validated response', async () => {
    setKey(true);
    internals.rateBuckets.clear();
    upstreamCalls = [];
    const input = 'Mujhe 3 din se bukhar hai aur jism dard hai';
    upstreamImpl = async () => modelReply({ tags: ['fever', 'body_ache'], possibleEmergency: false, evidence: '', summary: 'Fever for three days with body ache' });
    const r = await callTracked({ headers: sameOriginHeaders, body: postBody(input, 'en') });
    eq(r.status, 200);
    eq(r.json, { configured: true, available: true, provider: 'groq', tags: ['fever', 'body_ache'], possibleEmergency: false, evidence: '', summary: 'Fever for three days with body ache' });
    eq(upstreamCalls.length, 1);
    const { url, init } = upstreamCalls[0];
    eq(url, UPSTREAM_URL);
    eq(init.method, 'POST');
    eq(init.headers.Authorization, 'Bearer ' + FAKE_KEY);
    const payload = JSON.parse(init.body);
    eq(payload.model, 'openai/gpt-oss-120b');
    eq(payload.temperature, 0);
    eq(payload.max_tokens, 300);
    eq(payload.response_format, { type: 'json_object' });
    eq(payload.messages.length, 2);
    eq(payload.messages[0].role, 'system');
    eq(payload.messages[1].role, 'user');
    assert(payload.messages[1].content.includes(input), 'user text missing');
    assert(internals.ALLOWED_TAGS.every(t => payload.messages[0].content.includes(t)), 'system prompt must embed the whole tag list');
    assert(/ignore/i.test(payload.messages[0].content) && /prompt injection/i.test(payload.messages[0].content), 'system prompt must resist injected instructions');
    assert(/never diagnose/i.test(payload.messages[0].content), 'system prompt must forbid diagnosis');
    assert(!r.body.includes(FAKE_KEY), 'key in response');
    assert(!r.body.includes('messages'), 'prompt echoed in response');
  });

  await test('LLM_MODEL env override is sent upstream', async () => {
    setKey(true);
    process.env.LLM_MODEL = 'custom-model-x';
    internals.rateBuckets.clear();
    upstreamCalls = [];
    upstreamImpl = async () => modelReply({ tags: [], possibleEmergency: false, evidence: '', summary: 'Cough reported' });
    const r = await callTracked({ headers: sameOriginHeaders, body: postBody('cough', 'en') });
    eq(r.status, 200);
    eq(JSON.parse(upstreamCalls[0].init.body).model, 'custom-model-x');
    delete process.env.LLM_MODEL;
  });

  await test('invalid tags dropped, duplicates removed, capped at 8', async () => {
    setKey(true);
    internals.rateBuckets.clear();
    upstreamImpl = async () => modelReply({
      tags: ['FEVER', 'fever', 'cancer', 'lupus', 'heart attack', 'chest_pain', '', null, 5,
        'cough', 'cold', 'headache', 'rash', 'injury', 'bleeding', 'vomiting', 'diarrhoea', 'weakness', 'dizziness'],
      possibleEmergency: false, evidence: '', summary: 'Many symptoms reported'
    });
    const r = await callTracked({ headers: sameOriginHeaders, body: postBody('test text', 'en') });
    eq(r.status, 200);
    assert(r.json.tags.length === 8, 'expected 8 tags, got ' + r.json.tags.length);
    assert(r.json.tags.every(t => internals.ALLOWED_TAGS.includes(t)), 'non-allowed tag leaked: ' + JSON.stringify(r.json.tags));
    eq(r.json.tags.slice(0, 4), ['fever', 'chest_pain', 'cough', 'cold']);
  });

  await test('summary guards: medicine, dosage, diagnosis, downplaying are dropped; good summary kept; max 200 chars', async () => {
    const cases = [
      ['Take paracetamol 500 mg twice daily', false],
      ['Give 2 tablets after food', false],
      ['You have pneumonia', false],
      ['This is a diagnosis of typhoid', false],
      ['You are fine, no emergency', false],
      ['dawai le lo', false],
      ['گولی کھا لیں', false],
      ['Fever for three days with body ache', true],
      ['Bukhar teen din se hai aur jism mein dard hai', true],
      ['A 3 day fever with chills', true],
      ['No clear symptoms were given', false],
      ['Koi wazeh symptom nahi diya gaya', false],
      ['کوئی واضح علامات نہیں بتائی گئیں', false]
    ];
    for (const [summary, shouldKeep] of cases) {
      const v = internals.validateModelOutput(JSON.stringify({ tags: [], possibleEmergency: false, evidence: '', summary }), 'test');
      assert(v, 'null output for ' + summary);
      if (shouldKeep) assert(v.summary === summary, 'good summary dropped: ' + summary);
      else assert(v.summary === '', 'unsafe summary kept: "' + summary + '" -> "' + v.summary + '"');
    }
    const long = 'a'.repeat(350);
    const v = internals.validateModelOutput(JSON.stringify({ tags: [], possibleEmergency: false, evidence: '', summary: long }), 'test');
    assert(v.summary.length === 200, 'summary not capped at 200: ' + v.summary.length);
  });

  await test('possibleEmergency requires evidence that is a real substring of the input', async () => {
    const input = 'Mujhe seene mein dard hai aur saans mushkil hai';
    const ok = internals.validateModelOutput(JSON.stringify({ tags: [], possibleEmergency: true, evidence: 'Seene mein dard', summary: 'Chest pain' }), input);
    eq(ok.possibleEmergency, true, 'case-insensitive substring evidence should pass');
    eq(ok.evidence, 'Seene mein dard');
    const quoted = internals.validateModelOutput(JSON.stringify({ tags: [], possibleEmergency: true, evidence: '"saans mushkil hai"', summary: 'x' }), input);
    eq(quoted.possibleEmergency, true, 'wrapped quotes evidence should pass');
    eq(quoted.evidence, 'saans mushkil hai');
    const notSub = internals.validateModelOutput(JSON.stringify({ tags: [], possibleEmergency: true, evidence: 'chest pain and blue lips', summary: 'x' }), input);
    eq(notSub.possibleEmergency, false, 'evidence not in input must not escalate');
    eq(notSub.evidence, '');
    const empty = internals.validateModelOutput(JSON.stringify({ tags: [], possibleEmergency: true, evidence: '', summary: 'x' }), input);
    eq(empty.possibleEmergency, false);
    const truthyStr = internals.validateModelOutput(JSON.stringify({ tags: [], possibleEmergency: 'true', evidence: 'dard', summary: 'x' }), input);
    eq(truthyStr.possibleEmergency, false, 'only boolean true counts');
  });

  await test('malformed model JSON -> 200 {configured:true, available:false}', async () => {
    setKey(true);
    internals.rateBuckets.clear();
    for (const bad of ['not json at all', '{"tags": [', '[]', 'null', '{"tags":"fever"}', '{}', '"just a string"']) {
      upstreamImpl = async () => modelReply(bad);
      const r = await callTracked({ headers: sameOriginHeaders, body: postBody('fever', 'en') });
      eq(r.status, 200);
      eq(r.json, { configured: true, available: false, reason: 'invalid_output' }, 'for model output: ' + bad);
    }
  });

  await test('upstream HTTP error -> 200 {configured:true, available:false}', async () => {
    setKey(true);
    internals.rateBuckets.clear();
    upstreamImpl = async () => modelReply('ignored', 500);
    const r = await callTracked({ headers: sameOriginHeaders, body: postBody('fever', 'en') });
    eq(r.status, 200);
    eq(r.json, { configured: true, available: false, reason: 'server_error', upstreamStatus: 500 });
  });

  await test('upstream network error -> 200 {configured:true, available:false}', async () => {
    setKey(true);
    internals.rateBuckets.clear();
    upstreamImpl = async () => { throw new Error('network down'); };
    const r = await callTracked({ headers: sameOriginHeaders, body: postBody('fever', 'en') });
    eq(r.status, 200);
    eq(r.json, { configured: true, available: false, reason: 'unreachable' });
  });

  await test('upstream hangs -> 6 second timeout -> 200 {configured:true, available:false}', async () => {
    setKey(true);
    internals.rateBuckets.clear();
    upstreamImpl = () => new Promise(() => {}); // never resolves, ignores abort
    const t0 = Date.now();
    const r = await callTracked({ headers: sameOriginHeaders, body: postBody('fever', 'en') });
    const elapsed = Date.now() - t0;
    eq(r.status, 200);
    eq(r.json, { configured: true, available: false, reason: 'timeout' });
    assert(elapsed >= 4300 && elapsed <= 6500, 'timeout elapsed ' + elapsed + 'ms (expected <= 4.8s with one bounded retry)');
  });

  await test('bounded retry: up to 2 upstream calls for 429 / 5xx / network error, inside the budget', async () => {
    setKey(true);
    internals.rateBuckets.clear();
    // 429 twice -> one retry, then honest reason with the upstream status
    upstreamCalls = [];
    upstreamImpl = async () => Object.assign(modelReply('ignored', 429), { headers: { get: () => '1' } });
    let t0 = Date.now();
    let r = await callTracked({ headers: sameOriginHeaders, body: postBody('fever', 'en') });
    eq(r.json, { configured: true, available: false, reason: 'rate_limited', upstreamStatus: 429 });
    assert(upstreamCalls.length === 2, 'expected exactly one retry for 429, got ' + upstreamCalls.length);
    assert(Date.now() - t0 < 5500, 'retry stayed within the client budget');
    // 500 then success -> retry helps, final answer is the model output
    upstreamCalls = [];
    let n = 0;
    upstreamImpl = async () => (n++ === 0 ? modelReply('ignored', 503) : modelReply({ tags: ['fever'], possibleEmergency: false, evidence: '', summary: 'Fever reported' }));
    r = await callTracked({ headers: sameOriginHeaders, body: postBody('fever', 'en') });
    eq(r.json, { configured: true, available: true, provider: 'groq', tags: ['fever'], possibleEmergency: false, evidence: '', summary: 'Fever reported' });
    assert(upstreamCalls.length === 2, 'expected a second attempt after 503');
    // network error then success -> retry helps
    upstreamCalls = [];
    n = 0;
    upstreamImpl = async () => { if (n++ === 0) throw new Error('temporary network error'); return modelReply({ tags: ['cough'], possibleEmergency: false, evidence: '', summary: 'Cough reported' }); };
    r = await callTracked({ headers: sameOriginHeaders, body: postBody('fever', 'en') });
    eq(r.json, { configured: true, available: true, provider: 'groq', tags: ['cough'], possibleEmergency: false, evidence: '', summary: 'Cough reported' });
    assert(upstreamCalls.length === 2, 'expected a retry after a network error');
  });

  await test('permanent upstream rejection is not retried; reason + status are specific', async () => {
    setKey(true);
    internals.rateBuckets.clear();
    upstreamCalls = [];
    upstreamImpl = async () => modelReply('ignored', 401);
    const r = await callTracked({ headers: sameOriginHeaders, body: postBody('fever', 'en') });
    eq(r.json, { configured: true, available: false, reason: 'upstream_rejected', upstreamStatus: 401 });
    assert(upstreamCalls.length === 1, '401 must not be retried, got ' + upstreamCalls.length);
  });

  await test('all three languages are accepted and produce a model summary (no language-specific validation bug)', async () => {
    setKey(true);
    internals.rateBuckets.clear();
    for (const language of ['en', 'rm', 'ur']) {
      upstreamCalls = [];
      const summary = language === 'en' ? 'Fever for two days' : (language === 'rm' ? 'Do din se bukhar hai' : 'دو دن سے بخار ہے');
      upstreamImpl = async () => modelReply({ tags: ['fever'], possibleEmergency: false, evidence: '', summary });
      const r = await callTracked({ headers: sameOriginHeaders, body: postBody('do din se bukhar hai', language) });
      eq(r.json, { configured: true, available: true, provider: 'groq', tags: ['fever'], possibleEmergency: false, evidence: '', summary }, 'language ' + language);
      assert(upstreamCalls.length === 1, 'one upstream call for ' + language);
      const sent = JSON.parse(upstreamCalls[0].init.body);
      assert(JSON.stringify(sent.messages[0].content).includes(language === 'ur' ? 'Urdu script' : (language === 'rm' ? 'Roman Urdu' : 'English')), 'system prompt asks for the right language: ' + language);
    }
  });

  await test('rate limit: 20 requests per minute per IP, 21st -> 429', async () => {
    setKey(true);
    internals.rateBuckets.clear();
    upstreamImpl = async () => modelReply({ tags: [], possibleEmergency: false, evidence: '', summary: 'Fever' });
    const headers = Object.assign({}, sameOriginHeaders, { 'x-forwarded-for': '203.0.113.7, 10.0.0.1' });
    for (let i = 0; i < 20; i++) {
      const r = await callTracked({ headers, body: postBody('fever', 'en') });
      eq(r.status, 200, 'request ' + (i + 1));
    }
    const r21 = await callTracked({ headers, body: postBody('fever', 'en') });
    eq(r21.status, 429);
    eq(r21.json, { error: 'rate_limited' });
    const otherIp = Object.assign({}, sameOriginHeaders, { 'x-forwarded-for': '203.0.113.8' });
    const rOther = await callTracked({ headers: otherIp, body: postBody('fever', 'en') });
    eq(rOther.status, 200, 'other IP must not be limited');
  });

  await test('no console logging during requests; no response ever contains the key', async () => {
    setKey(true);
    internals.rateBuckets.clear();
    upstreamImpl = async () => modelReply({ tags: ['fever'], possibleEmergency: false, evidence: '', summary: 'Fever reported' });
    startLogSpy();
    let spy;
    try {
      await call({ method: 'GET', headers: { host: HOST } });
      await call({ headers: sameOriginHeaders, body: postBody('Mujhe 3 din se bukhar hai') });
      await call({ headers: { host: HOST, origin: 'https://evil.example' }, body: postBody('secret symptom text') });
    } finally {
      spy = stopLogSpy();
    }
    eq(spy.length, 0, 'endpoint logged: ' + JSON.stringify(spy).slice(0, 200));
    for (const body of allResponses) {
      assert(!String(body).includes(FAKE_KEY), 'key found in a response body');
      assert(!String(body).includes(KEY_PREFIX), 'key prefix found in a response body');
    }
  });

  await test('health check never touches upstream and never includes key material', async () => {
    setKey(true);
    internals.rateBuckets.clear();
    upstreamCalls = [];
    const r = await call({ method: 'HEAD', headers: { host: HOST } });
    eq(r.status, 200);
    eq(r.body, '');
    eq(upstreamCalls.length, 0);
  });

  // ---- second provider: Experiential Labs GPT-6 Luna (OpenAI-compatible), Groq first ----
  function expReply(content, status = 200) {
    return modelReply(content, status);
  }
  function isGroqCall(c) { return c.url === UPSTREAM_URL; }
  function isExpCall(c) { return c.url === EXP_UPSTREAM_URL; }

  await test('provider chain: Groq 429 -> one bounded Groq retry -> Experiential success returns validated tags + summary', async () => {
    setKey(true, { exp: true });
    internals.rateBuckets.clear();
    upstreamCalls = [];
    upstreamImpl = async (url) => {
      if (url === UPSTREAM_URL) return Object.assign(modelReply('ignored', 429), { headers: { get: () => '0' } });
      if (url === EXP_UPSTREAM_URL) return expReply({ tags: ['fever', 'weakness'], possibleEmergency: false, evidence: '', summary: 'Do din se bukhar aur kamzori hai' });
      throw new Error('unexpected url ' + url);
    };
    const t0 = Date.now();
    const r = await callTracked({ headers: sameOriginHeaders, body: postBody('do din se jism garam hai aur thakan bohat hai', 'rm') });
    const elapsed = Date.now() - t0;
    eq(r.status, 200);
    eq(r.json, { configured: true, available: true, provider: 'experiential', tags: ['fever', 'weakness'], possibleEmergency: false, evidence: '', summary: 'Do din se bukhar aur kamzori hai' });
    const groqCalls = upstreamCalls.filter(isGroqCall), expCalls = upstreamCalls.filter(isExpCall);
    assert(groqCalls.length === 2, 'expected exactly one Groq retry on 429, got ' + groqCalls.length);
    assert(expCalls.length === 1, 'expected exactly one Experiential attempt, got ' + expCalls.length);
    const expInit = expCalls[0].init;
    eq(expInit.method, 'POST');
    eq(expInit.headers.Authorization, 'Bearer ' + FAKE_EXP_KEY);
    const payload = JSON.parse(expInit.body);
    eq(payload.model, 'gpt-6-luna');
    eq(payload.temperature, 0);
    eq(payload.max_tokens, 300);
    eq(payload.response_format, { type: 'json_object' });
    eq(payload.messages.length, 2);
    assert(groqCalls[0] && JSON.parse(groqCalls[0].init.body).messages[0].content === payload.messages[0].content, 'same system prompt');
    assert(payload.messages[0].content.includes('Roman Urdu'), 'same language instruction prompt');
    assert(elapsed <= 5000, 'provider chain stayed inside the client budget: ' + elapsed + 'ms');
  });

  await test('provider chain: Groq invalid output is rejected and Experiential is tried once with the same validation', async () => {
    setKey(true, { exp: true });
    internals.rateBuckets.clear();
    upstreamCalls = [];
    upstreamImpl = async (url) => {
      if (url === UPSTREAM_URL) return expReply('not valid json at all');
      if (url === EXP_UPSTREAM_URL) return expReply({ tags: ['cough'], possibleEmergency: false, evidence: '', summary: 'Khansi ka zikr' });
      throw new Error('unexpected url');
    };
    let r = await callTracked({ headers: sameOriginHeaders, body: postBody('khansi hai', 'rm') });
    eq(r.json, { configured: true, available: true, provider: 'experiential', tags: ['cough'], possibleEmergency: false, evidence: '', summary: 'Khansi ka zikr' });
    assert(upstreamCalls.filter(isGroqCall).length === 1, 'invalid output is not retried on Groq');
    assert(upstreamCalls.filter(isExpCall).length === 1, 'Experiential tried once');

    // Invalid Experiential output is rejected (medicine wording + unknown tag only -> unusable), fallback labelled invalid_output
    upstreamCalls = [];
    upstreamImpl = async (url) => {
      if (url === UPSTREAM_URL) return Object.assign(modelReply('ignored', 429), { headers: { get: () => '0' } });
      if (url === EXP_UPSTREAM_URL) return expReply({ tags: ['made_up_tag'], possibleEmergency: false, evidence: '', summary: 'Take paracetamol 500 mg twice daily' });
      throw new Error('unexpected url');
    };
    r = await callTracked({ headers: sameOriginHeaders, body: postBody('fever', 'en') });
    eq(r.json, { configured: true, available: false, reason: 'invalid_output' });
    assert(upstreamCalls.filter(isExpCall).length === 1, 'Experiential attempted once');
  });

  await test('provider chain: both providers failing returns classified fallback (rate_limited / server_error / timeout) with no key leak', async () => {
    setKey(true, { exp: true });
    internals.rateBuckets.clear();
    upstreamCalls = [];
    upstreamImpl = async (url) => {
      if (url === UPSTREAM_URL) return Object.assign(modelReply('ignored', 429), { headers: { get: () => '0' } });
      if (url === EXP_UPSTREAM_URL) return Object.assign(modelReply('ignored', 429), { headers: { get: () => '0' } });
      throw new Error('unexpected url');
    };
    let r = await callTracked({ headers: sameOriginHeaders, body: postBody('fever', 'en') });
    eq(r.json, { configured: true, available: false, reason: 'rate_limited', upstreamStatus: 429 });
    assert(upstreamCalls.filter(isExpCall).length === 1, 'Experiential once');
    assert(!r.body.includes(FAKE_KEY) && !r.body.includes(FAKE_EXP_KEY) && !r.body.includes(KEY_PREFIX) && !r.body.includes(EXP_KEY_PREFIX), 'no key in fallback');

    upstreamCalls = [];
    upstreamImpl = async (url) => {
      if (url === UPSTREAM_URL) return Object.assign(modelReply('ignored', 500), { headers: { get: () => '0' } });
      if (url === EXP_UPSTREAM_URL) return expReply('ignored', 503);
      throw new Error('unexpected url');
    };
    r = await callTracked({ headers: sameOriginHeaders, body: postBody('fever', 'en') });
    eq(r.json, { configured: true, available: false, reason: 'server_error', upstreamStatus: 503 });

    // Both hanging: bounded inside the total budget, Experiential called once, no unbounded retries.
    upstreamCalls = [];
    upstreamImpl = async () => new Promise(() => {});
    const t0 = Date.now();
    r = await callTracked({ headers: sameOriginHeaders, body: postBody('fever', 'en') });
    const elapsed = Date.now() - t0;
    eq(r.status, 200);
    eq(r.json, { configured: true, available: false, reason: 'timeout' });
    assert(elapsed <= 6500, 'two-provider timeout stayed inside budget: ' + elapsed + 'ms');
    assert(upstreamCalls.filter(isExpCall).length === 1, 'Experiential called once');
  });

  await test('provider chain: Experiential-only mode uses EXPLABS_API_KEY and EXPLABS_MODEL default/override', async () => {
    setKey(false, { exp: true });
    internals.rateBuckets.clear();
    upstreamCalls = [];
    upstreamImpl = async (url) => {
      assert(url === EXP_UPSTREAM_URL, 'only Experiential should be called');
      return expReply({ tags: ['fever'], possibleEmergency: false, evidence: '', summary: 'Fever reported' });
    };
    let r = await callTracked({ headers: sameOriginHeaders, body: postBody('fever', 'en') });
    eq(r.json, { configured: true, available: true, provider: 'experiential', tags: ['fever'], possibleEmergency: false, evidence: '', summary: 'Fever reported' });
    eq(JSON.parse(upstreamCalls[0].init.body).model, 'gpt-6-luna');

    process.env.EXPLABS_MODEL = 'gpt-6-luna-custom';
    upstreamCalls = [];
    r = await callTracked({ headers: sameOriginHeaders, body: postBody('fever', 'en') });
    eq(JSON.parse(upstreamCalls[0].init.body).model, 'gpt-6-luna-custom');
    delete process.env.EXPLABS_MODEL;
  });

  await test('provider chain: Groq-only configuration makes no Experiential call (unchanged behaviour)', async () => {
    setKey(true);
    internals.rateBuckets.clear();
    upstreamCalls = [];
    upstreamImpl = async (url) => {
      if (url === UPSTREAM_URL) return Object.assign(modelReply('ignored', 429), { headers: { get: () => '0' } });
      throw new Error('Experiential must not be called without a key');
    };
    const r = await callTracked({ headers: sameOriginHeaders, body: postBody('fever', 'en') });
    eq(r.json, { configured: true, available: false, reason: 'rate_limited', upstreamStatus: 429 });
    assert(upstreamCalls.every(isGroqCall), 'only Groq called');
    assert(!upstreamCalls.some(isExpCall), 'no Experiential call');
  });

  console.log('\nSUMMARY ' + passed + '/' + (passed + failed) + ' passed');
  if (failed) { console.log('FAILURES:\n' + failures.join('\n')); process.exit(1); }
}

main().catch(e => { console.error('TEST HARNESS ERROR', e); process.exit(2); });
