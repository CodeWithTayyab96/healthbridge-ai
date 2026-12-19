# HealthBridge AI

A team of 6 AI agents that helps rural patients in Pakistan decide when to stay home, when to visit the BHU, and when to call emergency immediately.

**Live demo:** https://healthbridge-ai-kappa.vercel.app

In rural areas, people often do not know whether symptoms are normal, manageable at home, or a medical emergency. That confusion causes late hospital visits, or unnecessary long-distance travel. HealthBridge AI listens to symptoms in Urdu, Roman Urdu, or English, by text or voice, then triages safely and navigates the patient to the right level of care.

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
- **Deploying your own copy with the AI layer (owner step):** Vercel dashboard, project `healthbridge-ai`, Settings, Environment Variables, add `GROQ_API_KEY` with a Groq key for Production (optionally `LLM_MODEL`), save, then redeploy the latest deployment. No key is stored in this repository.

## Safety

HealthBridge AI does not diagnose diseases and does not prescribe medicines. It provides safe triage, guidance, and timely referral only. When information is missing, the system escalates instead of guessing. The AI intake layer can only raise the risk level, never lower it. Every result carries the disclaimer: this is guidance, not medical advice; in emergency, call 1122 or visit hospital immediately. Symptom details are not stored by the app; when the AI layer is enabled, the symptom text of that request is sent to the model provider only to extract tags and a short summary.

## Run locally

Open `index.html` in Chrome or Edge, or serve the folder statically, for example `python -m http.server`. No build step, no dependencies, no API key. The full flow works offline after load. On a static host the `/api/llm` endpoint does not exist, so the app simply runs in offline dictionary mode; the AI intake layer is only available where `api/llm.js` runs (Vercel) and `GROQ_API_KEY` is set.

Tests: `node tests/run-tests.mjs` (12 offline acceptance tests), `node tests/api-llm.test.mjs` (endpoint unit tests with a mocked model), `node tests/llm-browser.test.mjs` (browser tests with a stubbed `/api/llm`), `node tests/live-check.mjs` (live site check).

## Demo cases

- Green: mild cough and blocked nose since today, adult, mild. Home guidance with source shown.
- Yellow: fever for more than 3 days, adult, moderate. BHU or RHC today, with what to carry.
- Red: chest pain with difficulty breathing, in Roman Urdu. Emergency override, call 1122 first, no home guidance.

## Honest limits and roadmap

Facility entries are demo data for the Jaranwala and Faisalabad area, labelled as such in the app. Follow-up is demonstrated as a simulation, not real SMS yet. Roadmap: family health profiles, medicine reminders, real facility data with distances, and SMS follow-up for basic phones.

Built for the Pak Angels (Aspire Pakistan) Mid Hackathon, December 2026, by Muhammad Tayyab Imran.
