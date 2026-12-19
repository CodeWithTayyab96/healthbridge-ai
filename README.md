# HealthBridge AI

A team of 6 AI agents that helps rural patients in Pakistan decide when to stay home, when to visit the BHU, and when to call emergency immediately.

**Live demo:** https://healthbridge-ai-kappa.vercel.app

In rural areas, people often do not know whether symptoms are normal, manageable at home, or a medical emergency. That confusion causes late hospital visits, or unnecessary long-distance travel. HealthBridge AI listens to symptoms in Urdu, Roman Urdu, or English, by text or voice, then triages safely and navigates the patient to the right level of care.

## The six agents

1. **Symptom Intake Agent** understands symptoms across Urdu, Roman Urdu, and English, by text or voice.
2. **Emergency Override Agent** detects red-flag symptoms with fixed safety rules and forces an emergency referral. It runs before everything else and cannot be overridden.
3. **RAG Triage Agent** retrieves from source-labelled health guideline passages and classifies risk as Green, Yellow, or Red, showing the source behind its guidance.
4. **Health Guidance Agent** gives safe home care guidance for Green and Yellow cases.
5. **Care Navigation Agent** directs the patient to the right facility level: BHU or RHC for Yellow, 1122 and THQ or DHQ for Red, with what to carry.
6. **Follow-Up Agent** checks the patient again after 6 and 24 hours and re-triages if symptoms worsen.

## Safety

HealthBridge AI does not diagnose diseases and does not prescribe medicines. It provides safe triage, guidance, and timely referral only. When information is missing, the system escalates instead of guessing. Every result carries the disclaimer: this is guidance, not medical advice; in emergency, call 1122 or visit hospital immediately. Health data stays on the device.

## Run locally

Open `index.html` in Chrome or Edge, or serve the folder statically, for example `python -m http.server`. No build step, no dependencies, no API key. The full flow works offline after load.

## Demo cases

- Green: mild cough and blocked nose since today, adult, mild. Home guidance with source shown.
- Yellow: fever for more than 3 days, adult, moderate. BHU or RHC today, with what to carry.
- Red: chest pain with difficulty breathing, in Roman Urdu. Emergency override, call 1122 first, no home guidance.

## Honest limits and roadmap

Facility entries are demo data for the Jaranwala and Faisalabad area, labelled as such in the app. Follow-up is demonstrated as a simulation, not real SMS yet. Roadmap: family health profiles, medicine reminders, real facility data with distances, and SMS follow-up for basic phones.

Built for the Pak Angels (Aspire Pakistan) Mid Hackathon, December 2026, by Muhammad Tayyab Imran.
