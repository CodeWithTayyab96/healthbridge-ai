# HealthBridge AI

A team of 6 AI agents that helps rural patients in Pakistan decide when to stay home, when to visit the BHU, and when to call emergency immediately.

**Live demo:** https://healthbridge-ai-kappa.vercel.app

In rural areas, people often do not know whether symptoms are normal, manageable at home, or a medical emergency. That confusion causes late hospital visits, or unnecessary long-distance travel. HealthBridge AI listens to symptoms in Urdu, Roman Urdu, or English, by text or voice, then triages safely and navigates the patient to the right level of care. It is an installable PWA that opens offline after the first load, shows an optional GPS or city map of nearby care, and produces a printable formal report.

## The six agents

1. **Symptom Intake Agent** understands symptoms across Urdu, Roman Urdu, and English, by text or voice. The offline dictionary maps words to 32 symptom tags. The AI intake layer adds tags from the same allowed list and a one-sentence "AI understood" summary in the trace; anything it returns is validated, and any failure falls back to offline dictionary mode.
2. **Emergency Override Agent** detects red-flag symptoms with fixed safety rules and forces an emergency referral. It runs before everything else and cannot be overridden. The AI layer can only add a possible-emergency flag with evidence quoted from the user's text, which escalates to Red; it can never lower or remove a red flag.
3. **RAG Triage Agent** retrieves from source-labelled health guideline passages and classifies risk as Green, Yellow, or Red, showing the source behind its guidance.
4. **Health Guidance Agent** gives safe home care guidance for Green and Yellow cases.
5. **Care Navigation Agent** directs the patient to the right facility level: BHU or RHC for Yellow, 1122 and THQ or DHQ for Red, with what to carry.
6. **Follow-Up Agent** checks the patient again after 6 and 24 hours and re-triages if symptoms worsen.

## Architecture: hybrid, with a deterministic core

HealthBridge AI is a hybrid of a local, deterministic triage engine and an AI intake layer. The deterministic engine does all of the medical-safety work; the AI layer only helps understand wording, and the app runs fully without it (offline dictionary mode).

- **Deterministic core (always runs, fully offline):** the 32-symptom dictionary in Urdu, Roman Urdu, and English; fixed red-flag rules in the Emergency Override Agent; local retrieval over 23 source-labelled guideline passages; risk rules over age group, duration, and severity; safe home guidance; facility navigation; and the follow-up flow. Risk, guidance, facility choice, and follow-up are computed only here.
- **AI intake layer (`api/llm.js`, a Vercel serverless function, live on the deployment):** the browser calls the same-origin `/api/llm` endpoint (never an external API directly). The function calls Groq's OpenAI-compatible chat completions API with the key held server-side in the `GROQ_API_KEY` environment variable (model from `LLM_MODEL`, default `openai/gpt-oss-120b`, which is also the model used on the live deployment; temperature 0, strict JSON output, 6 second timeout). It has exactly two jobs: return symptom tags from the existing allowed tag list, and a one-sentence "AI understood" summary in the selected language for the agent trace. It can also set `possibleEmergency` with `evidence` quoted from the user's text, which can only escalate a result to Red. The model never decides or changes the risk level, never overrides a red flag, never diagnoses, never names medicines or dosages, and never writes guidance or advice.
- **Validation before anything is used:** tags must be in the allowed list (at most 8); `evidence` must be a real substring of the input or the emergency flag is dropped; summaries are capped at 200 characters and dropped if they contain a medicine name, a dosage pattern, diagnosis wording, or a claim that nothing is wrong. The endpoint is same-origin only, rejects text over 500 characters, rate limits 20 requests per minute per IP, and never logs symptom text. The browser validates the response again before merging it.
- **Fallback:** with no key, a timeout (6 second cap), a network error, or any invalid model output, the app runs in **Offline dictionary mode** and the full flow still works. The browser never sees the key, and no external host is called from frontend code.
- **Live status (19 December 2026, evening):** the live deployment at https://healthbridge-ai-kappa.vercel.app runs the AI intake layer with Groq model `openai/gpt-oss-120b` (`GROQ_API_KEY` and `LLM_MODEL` are set for Production in Vercel; no key is stored in this repository). `GET /api/llm` returns `{"configured":true}`. Example from the live site: the Roman Urdu text "do din se jism garam hai aur thakan bohat hai" (adult, 2 to 3 days, moderate) shows "AI ne samjha: Do din se jism garam hai aur bohat thakan hai" in the trace, tags kamzori and bukhar, and returns Yellow (BHU or RHC today). The deterministic rules still decide the risk level, guidance and referral; the model can only add validated tags, a summary, and an escalation to Red with quoted evidence.
- **Live status (20 December 2026, after the Stitch UI + PWA upgrade):** the deployment at https://healthbridge-ai-kappa.vercel.app still runs the same live AI layer (Groq `openai/gpt-oss-120b`, `GET /api/llm` returns `{"configured":true}`). The safety matrix was re-verified on the live site: Roman Urdu Red text returns Red with the big Call 1122 button first and the AI summary in both English and Roman Urdu UIs at mild and moderate severity; Urdu-script red flags return Red; the free-form Roman Urdu yellow case shows AI tags kamzori and bukhar; uncertainty and child fever escalate to Yellow. Under heavy free-tier rate limits the model can be briefly unavailable and the app automatically falls back to offline dictionary mode, labelled in the trace and on the result card.
- **Live status (20 December 2026, voice + send button fix, commit `b9810a8`):** the live site now has the two round buttons beside the text area (amber mic, teal send), the sticky Check now row on mobile, honest per-code voice messages, Roman Urdu / Urdu voice listening as `ur-PK`, a single-language-fallback retry, ~4s silence auto-stop and Brave detection. Re-verified live: Roman Urdu Yellow via the send button with the AI summary, Roman Urdu Red via the send button with the big Call 1122 button first and AI summary, `GET /api/llm` still `{"configured":true}`, offline reload works with cache `hb-shell-v2`, zero console errors.
- **Deploying your own copy with the AI layer (owner step):** Vercel dashboard, project `healthbridge-ai`, Settings, Environment Variables, add `GROQ_API_KEY` with a Groq key for Production (optionally `LLM_MODEL`), save, then redeploy the latest deployment. No key is stored in this repository.

## Safety

HealthBridge AI does not diagnose diseases and does not prescribe medicines. It provides safe triage, guidance, and timely referral only. When information is missing, the system escalates instead of guessing. The AI intake layer can only raise the risk level, never lower it. Every result carries the disclaimer: this is guidance, not medical advice; in emergency, call 1122 or visit hospital immediately. Symptom details are not stored by the app; when the AI layer is enabled, the symptom text of that request is sent to the model provider only to extract tags and a short summary.

## Installable PWA and offline use

- `manifest.json` declares HealthBridge AI as a standalone, portrait app with a teal theme colour and locally generated icons (`icon-192.png`, `icon-512.png`, `icon-maskable-512.png`). No external assets.
- `sw.js` is a service worker that precaches the app shell (`index.html`, `styles.css`, `data.js`, `app.js`, `manifest.json`, icons) so the installed app opens offline after the first load. It is network-first (a new deploy shows on the next online load), uses a versioned cache name and deletes old caches on activate, and **never caches `/api/llm` or anything that could contain symptom data**. It is registered only on HTTPS (and on localhost for local testing).
- The header **Install** pill and the home **Get App** card use the browser's `beforeinstallprompt` when it is offered. When no prompt is available (already installed, unsupported browser, iOS), tapping shows clear manual instructions in the selected language: Chrome menu -> "Install app" / "Add to Home screen", or iPhone Safari Share -> "Add to Home Screen". The buttons are never dead.

## Location, map and facility notes

- Step 1 (optional) has **Detect GPS** (browser geolocation with an 8 second timeout and localized detecting / success / denied / timeout messages) and a manual **city** field with an Update button (20 demo cities; no city is pre-selected and nothing is defaulted to a map pin before input).
- When a location is set, an OpenStreetMap embed is centred on it, with search links for BHU/RHC and emergency hospitals nearby. Beside the map the app always states the nearest demo facility name, its type and an approximate straight-line distance (haversine from demo coordinates), the "Demo facility data" label, and a note when the demo facilities are far away (the demo list only covers the Jaranwala / Faisalabad area).
- Offline, the map embed is hidden and the facility text and search links remain.
- GPS coordinates live only in memory for the current session. They are never stored, logged or sent anywhere except the map embed the user sees. The chosen city or "near <city>" label is shown on the triage result facility card.

## Formal report and stale-result guard

- **Save / Print Formal Report** opens a clean in-page report with date and time, an optional patient name (memory only, printed locally), the typed symptoms, the profile answers, city/area, the AI summary (or "Offline dictionary mode"), risk level and reason, guidance with the guideline source, facility, follow-up plan and the disclaimer. The print stylesheet prints the report only, not the rest of the page.
- Editing the symptoms, an age/duration/severity/pregnancy answer, or the city after a result clears the old result and shows a "Check now for a fresh result" notice, so a previous Green can never sit under new symptoms. Switching language re-renders the same result in the new language.

## Voice input and the send button (20 December 2026)

- **Voice is an optional extra; typing always works.** The mic button is shown only when the browser exposes `SpeechRecognition` / `webkitSpeechRecognition`. Nothing in the triage path depends on it, and no audio is recorded, stored or sent by this app.
- **Listening language:** English listens as `en-US` (retried once as `en-PK` if needed); Roman Urdu and Urdu both listen as `ur-PK` (previously Roman Urdu wrongly listened as `en-PK`). If the browser reports `language-not-supported`, the app retries once with the fallback language and then says so honestly.
- **Honest, separate error messages** (English, Roman Urdu, Urdu): permission blocked (with how to allow it from the address bar), no microphone found (`audio-capture`, or the optional `getUserMedia` precheck whose tracks are stopped immediately), speech service unreachable (`network`, suggesting Chrome), language not supported, nothing was heard (only `no-speech` says this), and a silent stop for `aborted`. **Brave** blocks its speech recognition service; it is detected via `navigator.brave`, so tapping the mic there shows the Chrome suggestion immediately instead of a false "could not hear you".
- **Listening state:** pulsing red mic with a stop icon, a "Listening... tap again to stop" status and a visible Stop button. Recognition runs continuously with interim words shown live in the text area; only final results are committed when listening ends (duplicates are guarded and leftover interim text is removed). Listening stops after about 4 seconds of silence, on a second tap, or on Stop. When words land, the status confirms "Voice added" and the send button is focused and highlighted.
- **Privacy line:** states that the details stay on the device and that voice uses the browser's speech recognition, which may use the browser vendor's service.
- **Send button beside the text area:** a round teal send button (paper-plane) next to the mic, with a localized label (Check / Check karein / چیک کریں) and title. Muted while the text area is empty, but tapping it still explains that symptoms are needed. It runs the same triage as the large **Check now** button. `Ctrl+Enter` / `Cmd+Enter` in the text area also run triage (plain Enter still adds a new line). On screens under 720px the **Check now** action row sticks to the bottom of the viewport while typing, and is constrained to the input card so it never covers the result or the disclaimer.
- **Service worker:** the cache name was bumped to `hb-shell-v2` so the updated shell replaces the previous deploy on the next online load.
- **Verified:** all 11 mocked-`SpeechRecognition` browser tests pass, and on the live site the mic + send buttons sit beside the text area at 360px and desktop, the empty-send message shows, triage runs from the send button and `Ctrl+Enter`, and clicking the mic in headless Chrome (no microphone) reports the honest permission message rather than "could not hear you". Real-microphone dictation has not been verified by us (headless Chrome has no microphone) — check it once on a real phone in Chrome; in Brave, voice is blocked by the browser itself.

## Run locally

Open `index.html` in Chrome or Edge, or serve the folder statically, for example `python -m http.server`. No build step, no dependencies, no API key. The full flow works offline after load. On a static host the `/api/llm` endpoint does not exist, so the app simply runs in offline dictionary mode; the AI intake layer is only available where `api/llm.js` runs (Vercel) and `GROQ_API_KEY` is set.

Tests: `node tests/run-tests.mjs` (12 offline acceptance tests), `node tests/api-llm.test.mjs` (23 endpoint unit tests with a mocked model), `node tests/llm-browser.test.mjs` (25 browser tests with a stubbed `/api/llm`), `node tests/pwa-ui.test.mjs` (18 browser tests for the manifest, service worker, offline reload, install fallback, GPS/city map, stale guard and formal report), `node tests/voice-send.test.mjs` (11 browser tests with a mocked `SpeechRecognition` for voice language mapping, per-code error messages, language fallback, transcript handling, silence auto-stop, Brave detection, the send button, Ctrl+Enter and the sticky actions row), `node tests/live-check.mjs` (live site check). The service worker registers on `https` or `localhost`/`127.0.0.1`; opening `index.html` from the file system skips it and runs as a plain offline page.

## Demo cases

- Green: mild cough and blocked nose since today, adult, mild. Home guidance with source shown.
- Yellow: fever for more than 3 days, adult, moderate. BHU or RHC today, with what to carry.
- Red: chest pain with difficulty breathing, in Roman Urdu. Emergency override, call 1122 first, no home guidance.

## Honest limits and roadmap

Facility entries and their coordinates are demo data for the Jaranwala and Faisalabad area, labelled as such in the app, so distances from other cities are far and shown as approximate. Follow-up is demonstrated as a simulation, not real SMS yet. The map is an OpenStreetMap embed and needs internet (hidden offline). The LLM layer needs internet and can fall back to dictionary mode under free-tier rate limits. Roadmap: family health profiles, medicine reminders, offline guidance cards, real facility data, and SMS follow-up for basic phones.

Built for the Pak Angels (Aspire Pakistan) Mid Hackathon, December 2026, by Muhammad Tayyab Imran.
