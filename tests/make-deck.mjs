// HealthBridge AI - 6-slide pitch deck: renders HTML slides in headless Chrome and prints to PDF.
// Output: submission/healthbridge-pitch.pdf (+ slide PNGs and overflow checks for review).
// Node built-ins only. Usage: node tests/make-deck.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = path.resolve(HERE, '..');
const OUT_PDF = path.join(PROJECT, 'submission', 'healthbridge-pitch.pdf');
const TMP = path.join(HERE, '_tmp');
const SLIDES_DIR = path.join(TMP, 'slides');
fs.mkdirSync(SLIDES_DIR, { recursive: true });
fs.mkdirSync(path.dirname(OUT_PDF), { recursive: true });
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => fs.existsSync(p));
if (!CHROME) { console.error('No Chrome found'); process.exit(2); }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const DECK_HTML = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>HealthBridge AI - Pitch Deck</title>
<style>
  @page { size: 1280px 720px; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #e9e4d8; }
  body { font-family: "Segoe UI", Tahoma, Arial, sans-serif; color: #1c2822; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .slide { width: 1280px; height: 720px; position: relative; overflow: hidden; background: #f7f3ea; page-break-after: always; break-after: page; padding: 34px 56px 52px; display: flex; flex-direction: column; }
  .sbody { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; justify-content: center; }
  .slide:last-child { page-break-after: auto; break-after: auto; }
  .s-head { display: flex; justify-content: space-between; align-items: center; height: 38px; border-bottom: 2px solid #dcd5c4; padding-bottom: 8px; }
  .s-brand { font-weight: 800; color: #0f5d3a; font-size: 16px; letter-spacing: 0.3px; }
  .s-float { display: inline-flex; align-items: center; gap: 8px; }
  .s-dot { width: 12px; height: 12px; border-radius: 50%; background: #0f5d3a; display: inline-block; }
  .s-num { font-size: 13px; font-weight: 700; color: #56645c; }
  .s-foot { position: absolute; left: 56px; right: 56px; bottom: 16px; display: flex; justify-content: space-between; font-size: 12px; color: #5c6a62; border-top: 1px solid #dcd5c4; padding-top: 7px; }
  h1 { margin: 0; font-size: 76px; line-height: 1.02; letter-spacing: -1.5px; color: #0a4229; font-weight: 800; }
  h2 { margin: 18px 0 0; font-size: 40px; line-height: 1.12; color: #0a4229; font-weight: 800; letter-spacing: -0.6px; }
  .lead { font-size: 20px; line-height: 1.42; color: #2f3f37; margin: 12px 0 0; }
  .tag { display: inline-block; font-size: 12.5px; font-weight: 800; letter-spacing: 0.8px; color: #8a5300; background: #fff3cf; border: 1.5px dashed #d99a00; border-radius: 8px; padding: 5px 10px; }
  .card { background: #fffdf8; border: 1.5px solid #e2dccd; border-radius: 16px; padding: 16px 18px; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-top: 16px; }
  .linkbox { display: flex; flex-direction: column; gap: 6px; margin-top: 20px; }
  .link { font-size: 19px; font-weight: 700; color: #0f5d3a; }
  .link span { color: #56645c; font-weight: 600; font-size: 15px; display: inline-block; width: 88px; }
  .byline { margin-top: 18px; font-size: 17px; color: #2f3f37; font-weight: 600; }
  .byline b { color: #0a4229; }
  /* slide 1 */
  .s1 { display: grid; grid-template-columns: 1.32fr 0.68fr; gap: 36px; margin-top: 26px; align-items: start; }
  .s1-right { margin-top: 14px; background: #0f5d3a; color: #fff; border-radius: 20px; padding: 22px 22px 20px; }
  .s1-right h3 { margin: 0 0 12px; font-size: 14px; letter-spacing: 1px; color: #ffd166; font-weight: 800; }
  .lvl { display: flex; gap: 12px; align-items: center; padding: 10px 0; border-top: 1px solid rgba(255,255,255,0.22); }
  .lvl b { font-size: 16px; letter-spacing: 0.6px; min-width: 74px; }
  .lvl span { font-size: 15.5px; color: #eef5f0; }
  .lvl.g b { color: #b9f0cf; } .lvl.y b { color: #ffd166; } .lvl.r b { color: #ffb4ad; }
  .s1-note { margin-top: 12px; font-size: 13.5px; color: #d6e6dc; line-height: 1.45; }
  /* slide 2 */
  .three { display: grid; grid-template-columns: repeat(3, 1fr); gap: 18px; margin-top: 20px; }
  .qcard { background: #fffdf8; border: 1.5px solid #e2dccd; border-radius: 16px; padding: 18px 18px 16px; border-top: 6px solid #0f5d3a; }
  .qcard h3 { margin: 0 0 8px; font-size: 24px; color: #0a4229; font-weight: 800; }
  .qcard p { margin: 0; font-size: 17px; line-height: 1.45; color: #33423a; }
  .band { margin-top: 20px; background: #e6f1ea; border: 1.5px solid #9cc3aa; border-radius: 16px; padding: 16px 20px; }
  .band p { margin: 0; font-size: 19px; line-height: 1.4; color: #0a4229; font-weight: 700; }
  .band small { display: block; margin-top: 6px; font-size: 14.5px; font-weight: 500; color: #2f3f37; }
  /* slide 3 */
  .s3 { display: grid; grid-template-columns: 1.5fr 0.62fr; gap: 28px; margin-top: 8px; }
  .agents { display: flex; flex-direction: column; gap: 7px; }
  .agent { display: grid; grid-template-columns: 34px 1fr; gap: 11px; align-items: start; background: #fffdf8; border: 1.5px solid #e2dccd; border-radius: 13px; padding: 7px 13px; }
  .agent .n { width: 28px; height: 28px; border-radius: 50%; background: #0f5d3a; color: #fff; font-weight: 800; font-size: 14px; display: flex; align-items: center; justify-content: center; margin-top: 2px; }
  .agent b { font-size: 16px; color: #0a4229; display: block; line-height: 1.22; }
  .agent span { font-size: 13.7px; line-height: 1.34; color: #33423a; display: block; }
  .phone { justify-self: end; width: 272px; }
  .phone-frame { width: 272px; height: 452px; border-radius: 24px; border: 8px solid #14211b; overflow: hidden; background: #fff; box-shadow: 0 10px 24px rgba(20, 33, 27, 0.22); }
  .phone-frame img { width: 100%; height: 100%; object-fit: cover; object-position: 50% 78%; display: block; }
  .phone-cap { margin-top: 9px; font-size: 12.8px; line-height: 1.35; color: #56645c; text-align: center; font-weight: 600; }
  /* slide 4 */
  .grid4 { display: grid; grid-template-columns: 1fr 1fr; gap: 15px; margin-top: 14px; }
  .gcard { background: #fffdf8; border: 1.5px solid #e2dccd; border-radius: 15px; padding: 13px 16px 12px; }
  .gcard h3 { margin: 0 0 6px; font-size: 19px; color: #0a4229; font-weight: 800; }
  .gcard h3 em { font-style: normal; font-size: 12.5px; font-weight: 800; color: #fff; background: #0f5d3a; border-radius: 6px; padding: 2px 7px; margin-left: 6px; vertical-align: 2px; letter-spacing: 0.3px; }
  .gcard p { margin: 0; font-size: 14.6px; line-height: 1.43; color: #2f3f37; }
  .statusline { margin-top: 8px; background: #fff3cf; border: 1.5px dashed #d99a00; border-radius: 10px; padding: 7px 10px; font-size: 13.4px; line-height: 1.4; color: #4d3500; font-weight: 600; }
  .code { font-family: Consolas, "Courier New", monospace; font-size: 0.94em; background: #f0ede2; border-radius: 4px; padding: 0 4px; }
  .arrowline { margin-top: 6px; font-size: 13.8px; color: #33423a; font-weight: 600; background: #e6f1ea; border-radius: 12px; padding: 6px 14px; }
  #slide4 .gcard p { font-size: 13.8px; line-height: 1.36; }
  #slide4 .gcard { padding: 11px 15px 10px; }
  #slide4 .statusline { font-size: 12.2px; line-height: 1.3; padding: 5px 10px; margin-top: 5px; }
  .arrowline b { color: #0a4229; }
  /* slide 5 */
  .s5 { display: grid; grid-template-columns: 1.08fr 0.92fr; gap: 22px; margin-top: 4px; }
  ul.safe { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 8px; }
  ul.safe li { display: flex; gap: 10px; align-items: flex-start; background: #fffdf8; border: 1.5px solid #e2dccd; border-radius: 13px; padding: 8px 13px; font-size: 15px; line-height: 1.38; color: #22312a; }
  ul.safe li .mk { flex: 0 0 auto; width: 22px; height: 22px; border-radius: 50%; background: #0f5d3a; color: #fff; font-size: 13px; font-weight: 800; display: flex; align-items: center; justify-content: center; margin-top: 1px; }
  ul.safe li.red { border-color: #e8aaa4; background: #fdecea; }
  ul.safe li.red .mk { background: #b3261e; }
  .stack { display: flex; flex-direction: column; gap: 8px; }
  .stack .card { padding: 8px 14px; }
  .stack h4 { margin: 0 0 4px; font-size: 15.5px; color: #0a4229; font-weight: 800; }
  .stack p { margin: 0; font-size: 13.2px; line-height: 1.37; color: #2f3f37; }
  .stack .card.road { background: #f3efe4; border-style: dashed; }
  .stack .card.road h4 { color: #8a5300; }
  /* slide 6 */
  .cases { display: flex; flex-direction: column; gap: 13px; margin-top: 16px; }
  .case { display: grid; grid-template-columns: 150px 1fr 1.15fr; gap: 16px; align-items: center; border-radius: 16px; padding: 14px 18px; border: 1.5px solid #e2dccd; background: #fffdf8; }
  .case .badge { font-weight: 900; letter-spacing: 0.7px; font-size: 17px; color: #fff; border-radius: 10px; padding: 9px 10px; text-align: center; }
  .case.g { border-left: 8px solid #0f5d3a; } .case.g .badge { background: #0f5d3a; }
  .case.y { border-left: 8px solid #8a5300; } .case.y .badge { background: #8a5300; }
  .case.r { border-left: 8px solid #b3261e; } .case.r .badge { background: #b3261e; }
  .case .in { font-size: 16px; line-height: 1.38; color: #22312a; }
  .case .in b { display: block; font-size: 12px; letter-spacing: 0.6px; color: #56645c; margin-bottom: 2px; }
  .case .out { font-size: 16px; line-height: 1.38; color: #0a4229; font-weight: 700; }
  .s6-bottom { display: grid; grid-template-columns: 1.15fr 0.85fr; gap: 22px; margin-top: 20px; align-items: center; }
  .cta { background: #0f5d3a; color: #fff; border-radius: 18px; padding: 18px 22px; }
  .cta .k { font-size: 13px; letter-spacing: 1px; color: #ffd166; font-weight: 800; }
  .cta .u { font-size: 26px; font-weight: 800; margin-top: 2px; letter-spacing: -0.3px; }
  .cta .c { font-size: 14.5px; color: #d6e6dc; margin-top: 5px; }
  .thanks { font-size: 20px; font-weight: 800; color: #0a4229; line-height: 1.3; }
  .thanks small { display: block; font-size: 15px; font-weight: 600; color: #33423a; margin-top: 4px; }
</style></head><body>

<!-- 1. TITLE -->
<section class="slide" id="slide1">
  <div class="s-head"><span class="s-brand">HealthBridge AI</span><span class="s-num">1 / 6</span></div>
  <div class="sbody">
  <div class="s1">
    <div>
      <span class="tag">PAK ANGELS (ASPIRE PAKISTAN) MID HACKATHON &middot; DECEMBER 2026</span>
      <h1 style="margin-top:16px">HealthBridge AI</h1>
      <p class="lead" style="font-size:22px;margin-top:10px">HealthBridge AI is not just a chatbot. It is a team of 6 AI agents that helps rural patients make the right decision at the right time: when to stay home, when to visit the BHU, and when to call emergency immediately.</p>
      <div class="linkbox">
        <div class="link"><span>Live demo</span>https://healthbridge-ai-kappa.vercel.app</div>
        <div class="link"><span>Code</span>https://github.com/CodeWithTayyab96/healthbridge-ai</div>
      </div>
      <p class="byline"><b>Muhammad Tayyab Imran</b> &middot; BS Software Engineering &middot; builder</p>
    </div>
    <div class="s1-right">
      <h3>ONE DECISION, THREE SAFE LEVELS</h3>
      <div class="lvl g"><b>GREEN</b><span>Home care, with what to watch for and the source used</span></div>
      <div class="lvl y"><b>YELLOW</b><span>Visit a BHU or RHC today, with what to carry</span></div>
      <div class="lvl r"><b>RED</b><span>Call 1122 now and go to a THQ or DHQ hospital</span></div>
      <p class="s1-note">Installable PWA &middot; works offline &middot; GPS + city / demo-area picker &middot; Urdu, Roman Urdu and English &middot; Never diagnoses, never prescribes &middot; Every result shows its source and a disclaimer</p>
    </div>
  </div>
  </div>
  <div class="s-foot"><span>HealthBridge AI &middot; live: healthbridge-ai-kappa.vercel.app</span><span>Guidance, not medical advice</span></div>
</section>

<!-- 2. PROBLEM -->
<section class="slide" id="slide2">
  <div class="s-head"><span class="s-brand">HealthBridge AI</span><span class="s-num">2 / 6 &middot; Problem</span></div>
  <div class="sbody">
  <h2>The decision rural patients make without help</h2>
  <p class="lead">In rural areas, people often do not know whether symptoms are normal, manageable at home, or a medical emergency. That confusion causes late hospital visits, or unnecessary long-distance travel.</p>
  <div class="three">
    <div class="qcard"><h3>Stay home?</h3><p>Is home care safe, or is this the start of something serious? What should be watched, and when should a visit not wait?</p></div>
    <div class="qcard"><h3>Visit the BHU?</h3><p>Does this need a check-up at a Basic Health Unit or Rural Health Centre today, or can it wait?</p></div>
    <div class="qcard"><h3>Call emergency?</h3><p>Which symptoms mean 1122 and a THQ or DHQ hospital right now, and what should be carried?</p></div>
  </div>
  <div class="band">
    <p>HealthBridge AI answers one question first: what should I do next? Safe triage, guidance and referral &mdash; not a diagnosis.</p>
    <small>Built for low-literacy users on cheap Android phones: installable PWA with large tap targets, six symptom chips, voice input in Chrome, a send button beside the text area, three languages, an optional GPS / city / demo-area picker with local demo BHU, RHC and hospital entries, and a printable formal report &mdash; the full flow works offline after load.</small>
  </div>
  </div>
  <div class="s-foot"><span>HealthBridge AI &middot; live: healthbridge-ai-kappa.vercel.app</span><span>Guidance, not medical advice</span></div>
</section>

<!-- 3. SOLUTION -->
<section class="slide" id="slide3">
  <div class="s-head"><span class="s-brand">HealthBridge AI</span><span class="s-num">3 / 6 &middot; Solution</span></div>
  <div class="sbody">
  <h2 style="font-size:34px;margin-top:8px">One pipeline, six visible agents</h2>
  <div class="s3">
    <div class="agents">
      <div class="agent"><span class="n">1</span><div><b>Symptom Intake Agent</b><span>Understands Urdu, Roman Urdu and English. A 32-symptom dictionary always runs first; the live AI intake layer adds validated tags and an "AI understood" summary.</span></div></div>
      <div class="agent"><span class="n">2</span><div><b>Emergency Override Agent</b><span>Fixed red-flag rules force an emergency referral before anything else. No model can override or soften a red flag.</span></div></div>
      <div class="agent"><span class="n">3</span><div><b>RAG Triage Agent</b><span>Matches 23 local, source-labelled guideline passages and assigns Green, Yellow or Red; no match is Yellow, never invented advice.</span></div></div>
      <div class="agent"><span class="n">4</span><div><b>Health Guidance Agent</b><span>Safe home care and return warnings for Green and Yellow only. For Red it reports "skipped: emergency referral instead".</span></div></div>
      <div class="agent"><span class="n">5</span><div><b>Care Navigation Agent</b><span>Home with follow-up, BHU or RHC today, or 1122 + THQ or DHQ now, with what to carry: CNIC or B-Form, reports, water, charger, one attendant.</span></div></div>
      <div class="agent"><span class="n">6</span><div><b>Follow-Up Agent</b><span>Sets 6-hour and 24-hour checks (simulated demo); answering "worse" re-triages one level higher.</span></div></div>
    </div>
    <div class="phone">
      <div class="phone-frame"><img src="../../submission/04-red.png" alt="Red result screenshot"></div>
      <p class="phone-cap">Live site, Red case in Roman Urdu: emergency override, call 1122 first, guidance skipped.</p>
    </div>
  </div>
  </div>
  <div class="s-foot"><span>HealthBridge AI &middot; live: healthbridge-ai-kappa.vercel.app</span><span>Guidance, not medical advice</span></div>
</section>

<!-- 4. HOW THE AI WORKS -->
<section class="slide" id="slide4">
  <div class="s-head"><span class="s-brand">HealthBridge AI</span><span class="s-num">4 / 6 &middot; How the AI works</span></div>
  <div class="sbody">
  <h2 style="font-size:35px;margin-top:12px">AI for understanding. Fixed rules for safety.</h2>
  <div class="grid4">
    <div class="gcard">
      <h3>LLM intake understanding <em>LIVE</em></h3>
      <p>A serverless endpoint (<span class="code">/api/llm</span>) calls Groq with model <span class="code">openai/gpt-oss-120b</span> (set via <span class="code">LLM_MODEL</span>), then Experiential Labs GPT-6 Luna once if Groq fails when <span class="code">EXPLABS_API_KEY</span> is set; temperature 0, strict JSON output, 4.8-second total budget. Keys are held server-side; the browser only calls the same-origin endpoint. It returns symptom tags from the allowed list and a one-sentence "AI understood" summary for the trace.</p>
      <div class="statusline"><b>Live status, verified 20 Dec 2026:</b> GET <span class="code">/api/llm</span> returns <span class="code">{"configured":true,"providers":{"groq":true,"experiential":false}}</span>. Roman Urdu Yellow tags fever + weakness with Fever care first and returns Yellow; Roman Urdu Red returns RED with Call 1122 first. Groq's free tier returned HTTP 429 during the final paced run (en/rm summaries succeeded earlier with provider groq), so the endpoint makes one bounded retry and returns the classified reason; the card says rate-limited locally and the badge stays Dictionary mode. The second provider (Experiential GPT-6 Luna) is unit-tested and switches on when the owner pastes <span class="code">EXPLABS_API_KEY</span> in Vercel.</div>
    </div>
    <div class="gcard">
      <h3>Deterministic safety rules <em>NO MODEL CAN OVERRIDE</em></h3>
      <p>Red-flag rules run first and force Red. Risk uses age group, duration, severity and pregnancy; missing answers escalate to Yellow. Everything the model returns is validated again: allowed tags only (max 8), emergency evidence must be quoted from the user's text, and summaries with medicine, dosage, diagnosis or "you are fine" wording are dropped. The AI can only raise the level to Red, never lower it.</p>
    </div>
    <div class="gcard">
      <h3>Local, source-labelled retrieval</h3>
      <p>Guidance comes from 23 guideline passages stored in <span class="code">data.js</span> and scored against the normalised symptom tags. Every Green and Yellow result shows the passage and its source label (for example "WHO home care guidance"). No matching passage means a plain "no matching guidance" message and a Yellow BHU referral &mdash; no invented advice, no statistics.</p>
    </div>
    <div class="gcard">
      <h3>Real OSM facilities + Google Maps</h3>
      <p>One same-origin <span class="code">/api/facilities</span> lookup per location (Overpass first, Nominatim fallback, 15 km) lists real nearby facilities with honest types, straight-line km, OSM hours only when present, Google Maps Directions and "verify before travelling" attribution. Google Maps embed is lazy with the OSM tile map as fallback tab; demo entries appear only as labelled fallback.</p>
    </div>
  </div>
  <div class="arrowline"><b>One direction only:</b> dictionary intake + validated AI tags &rarr; emergency override &rarr; local guideline match &rarr; risk rules &rarr; guidance &rarr; navigation &rarr; follow-up. The model never picks the risk level, the guidance, the facility or the follow-up.</div>
  </div>
  <div class="s-foot"><span>Live model: openai/gpt-oss-120b (LLM_MODEL). Fallback: offline dictionary mode.</span><span>Guidance, not medical advice</span></div>
</section>

<!-- 5. SAFETY AND HONESTY -->
<section class="slide" id="slide5">
  <div class="s-head"><span class="s-brand">HealthBridge AI</span><span class="s-num">5 / 6 &middot; Safety and honesty</span></div>
  <div class="sbody">
  <h2 style="font-size:36px;margin-top:12px">Safety and honesty come before features</h2>
  <div class="s5">
    <ul class="safe">
      <li><span class="mk">&check;</span><span><b>No diagnosis, no medicine names, no dosages, no invented statistics</b> &mdash; anywhere in the app or its output. A test suite scans every screen and every language for banned terms.</span></li>
      <li><span class="mk">&check;</span><span><b>Uncertainty escalates.</b> Missing duration or severity, or no matching guideline, is Yellow at minimum; children, elderly and pregnant patients get a lower threshold. Editing symptoms, an answer or the city clears the old result, so a previous Green never sits under new symptoms.</span></li>
      <li class="red"><span class="mk">!</span><span><b>Red means act now:</b> call 1122, go to the nearest THQ or DHQ hospital, do not wait. The huge Call 1122 button is the first thing under the header; home guidance is skipped and the trace says so.</span></li>
      <li><span class="mk">&check;</span><span><b>Disclaimer on every result, in the selected language:</b> "This is guidance, not medical advice. In emergency, call 1122 or visit hospital immediately."</span></li>
    </ul>
    <div class="stack">
      <div class="card"><h4>Real data + labelled demo fallback</h4><p>Live nearby facilities come from OpenStreetMap (Overpass primary, Nominatim fallback when Overpass is overloaded) with "Facility data: OpenStreetMap contributors" and "verify before travelling"; hours only when OSM has them, straight-line km, honest Hospital/Clinic labels unless tags say BHU/RHC/THQ/DHQ. Demo entries ("Demo BHU, Larkana (sample)") appear only as labelled fallback; no fake distance. Follow-up is a simulation of the 6-hour and 24-hour flow &mdash; no real SMS or call is sent.</p></div>
      <div class="card"><h4>Privacy</h4><p>Symptom details stay in memory on the device; no analytics or tracking. GPS is optional: coordinates are never stored or logged by our code and go only to OpenStreetMap (Overpass/Nominatim lookup and map tiles) and Google Maps for the map and nearby facilities requested, as the privacy line says in en/rm/ur. When the AI layer runs, that one request's text goes to the model provider only for tags and a short summary.</p></div>
      <div class="card"><h4>Tested, not assumed</h4><p>12 offline acceptance &middot; 32 endpoint unit &middot; 25 browser AI stub &middot; 18 PWA/UI &middot; 11 voice + send button &middot; 9 installability &middot; 14 agent-card states &middot; 10 area selector &middot; 11 round-2 regression &middot; 15 upgrades &middot; 13 live checks + 10 upgrade live checks (9 pass; AI summary waits on Groq quota or owner key). All 157 local tests pass on 20 Dec 2026.</p></div>
      <div class="card road"><h4>Roadmap &mdash; not built yet</h4><p>Family health profiles &middot; Medicine reminders &middot; Offline guidance cards &middot; SMS follow-up for basic phones</p></div>
    </div>
  </div>
  </div>
  <div class="s-foot"><span>HealthBridge AI &middot; live: healthbridge-ai-kappa.vercel.app</span><span>Guidance, not medical advice</span></div>
</section>

<!-- 6. DEMO CASES AND CLOSE -->
<section class="slide" id="slide6">
  <div class="s-head"><span class="s-brand">HealthBridge AI</span><span class="s-num">6 / 6 &middot; Demo cases</span></div>
  <div class="sbody">
  <h2 style="font-size:36px;margin-top:12px">Three cases, under three seconds each</h2>
  <div class="cases">
    <div class="case g"><span class="badge">GREEN</span><div class="in"><b>TYPED</b>"Halki khansi aur naak band hai kal se" &middot; adult &middot; today &middot; mild</div><div class="out">Home care: rest, fluids, warning signs, and the source passage shown.</div></div>
    <div class="case y"><span class="badge">YELLOW</span><div class="in"><b>TYPED</b>"Mujhe 3 din se bukhar hai" &middot; adult &middot; more than 3 days &middot; moderate</div><div class="out">Visit a BHU or RHC today, with what to carry and the reason for the level.</div></div>
    <div class="case r"><span class="badge">RED</span><div class="in"><b>TYPED</b>"Seene mein dard hai aur saans mushkil hai" &middot; Roman Urdu</div><div class="out">Emergency override: call 1122 first, THQ or DHQ now, guidance skipped.</div></div>
  </div>
  <div class="s6-bottom">
    <div class="cta">
      <div class="k">TRY IT LIVE, ON A PHONE</div>
      <div class="u">healthbridge-ai-kappa.vercel.app</div>
      <div class="c">Installable PWA &middot; GPS / city / demo-area picker &middot; printable formal report &middot; code: github.com/CodeWithTayyab96/healthbridge-ai</div>
    </div>
    <div class="thanks">Thank you.<small>Muhammad Tayyab Imran &middot; Pak Angels (Aspire Pakistan) Mid Hackathon, December 2026<br>Six agents, the right decision at the right time. Installable PWA that works offline.</small></div>
  </div>
  </div>
  <div class="s-foot"><span>HealthBridge AI &middot; live: healthbridge-ai-kappa.vercel.app</span><span>Guidance, not medical advice</span></div>
</section>

</body></html>`;

class CDP {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.id = 0; this.pending = new Map(); }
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
        }
      };
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
}

async function main() {
  const deckPath = path.join(TMP, 'deck.html');
  fs.writeFileSync(deckPath, DECK_HTML, 'utf8');
  const PORT = 9200 + Math.floor(Math.random() * 80);
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + fs.mkdtempSync(path.join(os.tmpdir(), 'hb-deck-')), '--no-first-run', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore' });
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch('http://127.0.0.1:' + PORT + '/json/version')).ok) break; } catch (e) {} await sleep(150); }
    const target = await (await fetch('http://127.0.0.1:' + PORT + '/json/new?about:blank', { method: 'PUT' })).json();
    const cdp = new CDP(target.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
    async function ev(expr) {
      const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text));
      return r.result.value;
    }
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url: pathToFileURL(deckPath).href });
    await sleep(900);
    await ev(`document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true`);

    // overflow / overlap audit per slide
    const audit = await ev(`(function(){
      const out = [];
      document.querySelectorAll('.slide').forEach((s, i) => {
        const sr = s.getBoundingClientRect();
        const issues = [];
        if (s.scrollHeight > s.clientHeight + 1) issues.push('scrollHeight ' + s.scrollHeight + ' > ' + s.clientHeight);
        if (s.scrollWidth > s.clientWidth + 1) issues.push('scrollWidth ' + s.scrollWidth + ' > ' + s.clientWidth);
        s.querySelectorAll('*').forEach(el => {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) return;
          if (r.bottom > sr.bottom - 44 && !el.closest('.s-foot')) issues.push('touches footer: ' + el.tagName + '.' + el.className + ' bottom=' + Math.round(r.bottom - sr.top));
          if (r.top < sr.top - 1) issues.push('above slide: ' + el.tagName + '.' + el.className);
          if (r.left < sr.left - 1 || r.right > sr.right + 1) issues.push('horiz overflow: ' + el.tagName + '.' + el.className + ' [' + Math.round(r.left - sr.left) + ',' + Math.round(r.right - sr.left) + ']');
        });
        const img = s.querySelector('img');
        out.push({ slide: i + 1, issues: issues.slice(0, 6), imgOk: img ? (img.complete && img.naturalWidth > 0) : null });
      });
      return out;
    })()`);
    console.log('AUDIT ' + JSON.stringify(audit));

    // slide screenshots for review
    for (let i = 0; i < 6; i++) {
      await ev(`window.scrollTo(0, ${i * 720})`);
      await sleep(180);
      const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(SLIDES_DIR, 'slide-' + (i + 1) + '.png'), Buffer.from(r.data, 'base64'));
    }

    // print to PDF (6 pages, 1280x720 each)
    const pdf = await cdp.send('Page.printToPDF', {
      printBackground: true, preferCSSPageSize: true, displayHeaderFooter: false,
      marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0, paperWidth: 13.3333, paperHeight: 7.5, scale: 1
    });
    const buf = Buffer.from(pdf.data, 'base64');
    fs.writeFileSync(OUT_PDF, buf);
    const raw = buf.toString('latin1');
    const pageObjs = (raw.match(/\/Type\s*\/Page[^s]/g) || []).length;
    const counts = raw.match(/\/Count\s+(\d+)/g) || [];
    console.log('PDF ' + JSON.stringify({ bytes: buf.length, header: raw.slice(0, 8), pageObjects: pageObjs, counts }));
    try { cdp.ws.close(); } catch (e) {}
  } finally {
    try { chrome.kill(); } catch (e) {}
  }
  process.exit(0);
}
main().catch(e => { console.error('DECK SCRIPT ERROR', e); process.exit(1); });
