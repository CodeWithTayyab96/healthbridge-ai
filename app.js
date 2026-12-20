/* HealthBridge AI - app logic
 * Plain JS, no framework, no build step. Dictionary intake, red-flag override, local guideline
 * retrieval, guidance, navigation and follow-up all run on this device and work fully offline.
 * Optional AI intake: the browser may call the same-origin /api/llm endpoint (6 second cap) to
 * add symptom tags and an "AI understood" summary. It can only escalate to Red with validated
 * evidence, never lower the level, never give guidance. Any failure falls back to dictionary mode.
 * Safety: deterministic red-flag override, RAG over local guidelines,
 * uncertainty escalates, never a diagnosis, never a medicine name or dose.
 */
(function () {
  'use strict';

  var D = window.HB_DATA;
  var RISK_RANK = { green: 0, yellow: 1, red: 2 };
  var PILL_GROUPS = [
    { key: 'ageGroup', opts: ['child', 'adult', 'elderly'] },
    { key: 'duration', opts: ['today', 'two3', 'over3'] },
    { key: 'severity', opts: ['mild', 'moderate', 'severe'] },
    { key: 'pregnant', opts: ['no', 'yes'] }
  ];

  var state = {
    lang: 'en',
    answers: { ageGroup: null, duration: null, severity: null, pregnant: null },
    input: null,
    ai: null,
    result: null,
    followUpAnswer: null,
    showFollowQuestion: false,
    running: false,
    runSeq: 0,             /* run token: invalidating / resetting / a new run cancels an in-flight pipeline */
    pendingRerender: false,
    listening: false,
    recognition: null,
    lastFocus: null,
    location: null,        /* { kind:'city'|'gps'|'unknown', lat, lon, cityId, label } - in memory only; coordinates go only to the map and facility lookup the user sees */
    locStatus: { key: 'locEmpty' },
    facilities: { status: 'idle', key: null, list: [], reason: '' }, /* real OSM facilities for this session, memory only */
    facilityReqSeq: 0,
    mapMode: 'google',     /* 'google' | 'osm' (Google embed default, OSM tile map fallback/tab) */
    mapTimer: null,
    installPrompt: null,   /* deferred beforeinstallprompt event, if the browser offers one */
    reportName: '',        /* optional name for the formal report, memory only */
    stale: false
  };
  var LOC_TIMEOUT_MS = 9000;
  var LOC_GEO_OPTS = { enableHighAccuracy: false, timeout: 8000, maximumAge: 0 };

  /* ---------- tiny helpers ---------- */
  function $(id) { return document.getElementById(id); }
  function t(obj) {
    if (obj == null) return '';
    if (typeof obj === 'string') return obj;
    var v = obj[state.lang];
    return (v != null) ? v : (obj.en || '');
  }
  function ui(key) {
    var o = D.UI[key];
    if (!o) return key;
    return t(o);
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function maxRisk(a, b) { return RISK_RANK[a] >= RISK_RANK[b] ? a : b; }
  function sleep(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }

  /* Scroll so the top of an element lands just below the sticky header, never hidden under it. */
  function scrollBelowHeader(el) {
    if (!el) return;
    var hdr = document.querySelector('.topbar');
    var off = (hdr ? hdr.getBoundingClientRect().height : 0) + 10;
    var y = el.getBoundingClientRect().top + window.pageYOffset - off;
    if (!(y > 0)) y = 0;
    try { window.scrollTo({ top: Math.round(y), behavior: 'smooth' }); } catch (e) { window.scrollTo(0, Math.round(y)); }
  }
  function dirAttr() { return state.lang === 'ur' ? ' dir="rtl" lang="ur"' : ''; }

  /* ---------- text normalisation + symptom dictionary matching ---------- */
  function normalizeText(raw) {
    var s = String(raw || '').toLowerCase();
    // strip Urdu diacritics and normalise letter variants
    s = s.replace(/[\u064B-\u0652\u0670\u0672-\u0678]/g, '');
    s = s.replace(/[\u064A\u0649]/g, '\u06CC');      // arabic yaa -> urdu yeh
    s = s.replace(/\u0643/g, '\u06A9');               // arabic kaf -> urdu kaf
    s = s.replace(/[\u0622\u0623\u0625]/g, '\u0627'); // alef forms
    s = s.replace(/\u06C2/g, '\u06C1').replace(/\u06C3/g, '\u06C1');
    s = s.replace(/[\u06C0\u06C1\u06D5]/g, '\u06C1');
    // punctuation -> space (latin + urdu)
    s = s.replace(/[.,;:!?()\[\]{}"'\/\\\-_\u2013\u2014\u060C\u061B\u061F\u06D4\u00AB\u00BB\u2018\u2019\u201C\u201D]/g, ' ');
    s = s.replace(/\s+/g, ' ').trim();
    return s;
  }

  var COMPILED = null;
  function compileDict() {
    if (COMPILED) return COMPILED;
    COMPILED = { phrases: [], pregnancy: [] };
    D.SYMPTOM_PHRASES.forEach(function (entry) {
      entry.phrases.forEach(function (p) {
        var np = normalizeText(p);
        if (!np) return;
        COMPILED.phrases.push({
          tags: entry.tags, phrase: np, urdu: /[\u0600-\u06FF]/.test(np),
          /* Context guard: 'garam hai' must not tag fever for 'garam pani' / 'garam khana' etc. */
          unless: (entry.unless || []).map(function (u) { return normalizeText(u); }).filter(Boolean)
        });
      });
    });
    D.PREGNANCY_PHRASES.forEach(function (p) {
      var np = normalizeText(p);
      if (np) COMPILED.pregnancy.push({ phrase: np, urdu: /[\u0600-\u06FF]/.test(np) });
    });
    return COMPILED;
  }

  function phraseInText(phrase, urdu, norm, padded) {
    if (urdu) return norm.indexOf(phrase) !== -1;
    return padded.indexOf(' ' + phrase + ' ') !== -1;
  }

  function matchSymptoms(rawText) {
    var norm = normalizeText(rawText);
    var padded = ' ' + norm + ' ';
    var dict = compileDict();
    var tags = [];
    var tagSet = {};
    dict.phrases.forEach(function (item) {
      if (item.unless && item.unless.length) {
        for (var u = 0; u < item.unless.length; u++) {
          if (phraseInText(item.unless[u], /[\u0600-\u06FF]/.test(item.unless[u]), norm, padded)) return;
        }
      }
      if (phraseInText(item.phrase, item.urdu, norm, padded)) {
        item.tags.forEach(function (tg) {
          if (!tagSet[tg]) { tagSet[tg] = true; tags.push(tg); }
        });
      }
    });
    // canonical order = order of the dictionary entries for readability in the trace
    var ordered = [];
    D.SYMPTOM_PHRASES.forEach(function (entry) {
      entry.tags.forEach(function (tg) {
        if (tagSet[tg] && ordered.indexOf(tg) === -1) ordered.push(tg);
      });
    });
    var pregnantMention = false;
    dict.pregnancy.forEach(function (item) {
      if (phraseInText(item.phrase, item.urdu, norm, padded)) pregnantMention = true;
    });
    return { tags: ordered, pregnantMention: pregnantMention };
  }

  /* ---------- RAG retrieval over the local guideline passages ---------- */
  function retrieve(tags, ctx) {
    var scored = [];
    D.GUIDELINES.forEach(function (g) {
      if (g.who === 'child' && ctx.ageGroup !== 'child') return;
      if (g.who === 'pregnant' && !ctx.pregnant) return;
      var score = 0;
      g.tags.forEach(function (tg) { if (tags.indexOf(tg) !== -1) score += 1; });
      if (score === 0) return;
      if (g.who === 'child' && ctx.ageGroup === 'child') score += 0.5;
      if (g.who === 'pregnant' && ctx.pregnant) score += 0.5;
      scored.push({ g: g, score: score });
    });
    /* Ties: prefer the passage matching the earlier (more primary) symptom tag, then risk.
     * A patient with fever + weakness gets Fever care first, not the generic weakness passage. */
    function firstTagIndex(g) {
      var best = 999;
      g.tags.forEach(function (tg) { var i = tags.indexOf(tg); if (i !== -1 && i < best) best = i; });
      return best;
    }
    scored.sort(function (a, b) {
      return (b.score - a.score) || (firstTagIndex(a.g) - firstTagIndex(b.g)) || (RISK_RANK[b.g.risk] - RISK_RANK[a.g.risk]);
    });
    if (!scored.length) return [];
    var top = scored[0].score;
    var out = [];
    for (var i = 0; i < scored.length && out.length < 2; i++) {
      if (scored[i].score >= top * 0.6) out.push(scored[i].g);
    }
    return out;
  }

  /* ---------- optional AI intake layer (same-origin /api/llm, 6s cap, never required) ----------
   * What comes back from /api/llm is validated again here: tags must be in the existing allowed
   * tag list (max 8), possibleEmergency needs evidence that is a real substring of the input, and
   * summaries that look like a medicine, dosage, diagnosis or a "you are fine" claim are dropped.
   * The result is only extra intake context. Risk, guidance, facility and follow-up stay exactly
   * as the deterministic pipeline below computes them. */
  var LLM_CLIENT_TIMEOUT_MS = 6000;
  var LLM_MAX_TAGS = 8;
  var LLM_MAX_SUMMARY = 200;

  /* Honest fallback reasons that may come back from /api/llm (or be detected in the browser). */
  var LLM_REASONS = ['rate_limited', 'timeout', 'unreachable', 'server_error', 'upstream_rejected', 'invalid_output', 'not_configured', 'offline'];
  function llmReason(v) {
    return (typeof v === 'string' && LLM_REASONS.indexOf(v) !== -1) ? v : '';
  }

  function llmUnavailable(reason) {
    return { mode: 'dictionary', tags: [], possibleEmergency: false, evidence: '', summary: '', reason: llmReason(reason) };
  }

  function llmNormalize(s) {
    return String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function llmStripWrappingQuotes(s) {
    return String(s == null ? '' : s).trim().replace(/^["'\u00AB\u00BB\u201C\u201D\u2018\u2019\s]+/, '').replace(/["'\u00AB\u00BB\u201C\u201D\u2018\u2019\s]+$/, '');
  }

  function llmEvidenceInText(evidence, text) {
    var ev = llmNormalize(llmStripWrappingQuotes(evidence));
    if (!ev) return false;
    var hay = llmNormalize(text);
    if (hay.indexOf(ev) !== -1) return true;
    var trimmed = ev.replace(/[.,;:!?]+$/g, '').trim();
    return trimmed.length >= 2 && hay.indexOf(trimmed) !== -1;
  }

  var LLM_BAD_SUMMARY = /(paracetamol|panadol|calpol|acetaminophen|ibuprofen|brufen|aspirin|disprin|antibiotic|amoxicillin|azithromycin|augmentin|metronidazole|flagyl|oral rehydration|\bors\b|tablet|capsule|syrup|injection|\bdose\b|dosage|\bmg\b|\bml\b|\bmcg\b|milligram|millilitre|milliliter|\bdawai\b|\bdawa\b|\bgoli\b|گولی|دوائی|دوا|تشخیص|diagnos|tashkhees|you have|you've got|suffering from|prescrib|prescription|typhoid|pneumonia|malaria|dengue|gastroenteritis|influenza|stroke|heart attack|diabetes|hypertension|migraine|anemia|anaemia|epilepsy|sepsis|appendicitis|covid|hepatitis|tuberculosis|no emergency|not an emergency|not emergency|nothing serious|not serious|you are fine|you're fine|all fine|harmless|do not worry|don't worry|no clear symptoms|no symptoms|symptoms were not (given|provided|mentioned)|not specified|none reported|koi wazeh symptom nahi|koi symptom nahi|koi alamaat nahi|کوئی واضح علامات نہیں|کوئی علامات نہیں|کوئی واضح علامت نہیں|\b\d+\s*(mg|ml|mcg|g|tablets?|capsules?|drops?)\b)/i;

  function sanitizeLlmResponse(data, rawText) {
    var fallback = llmUnavailable();
    if (!data || typeof data !== 'object') return fallback;
    if (data.configured !== true) return llmUnavailable('not_configured');
    if (data.available !== true) return llmUnavailable(data.reason || '');
    var tags = [];
    if (Object.prototype.toString.call(data.tags) === '[object Array]') {
      for (var i = 0; i < data.tags.length && tags.length < LLM_MAX_TAGS; i++) {
        var tg = data.tags[i];
        if (typeof tg !== 'string') continue;
        tg = tg.trim().toLowerCase();
        if (D.TAG_LABELS[tg] && tags.indexOf(tg) === -1) tags.push(tg);
      }
    }
    var possibleEmergency = data.possibleEmergency === true;
    var evidence = '';
    if (possibleEmergency) {
      if (typeof data.evidence === 'string' && llmEvidenceInText(data.evidence, rawText)) {
        evidence = llmStripWrappingQuotes(data.evidence).replace(/\s+/g, ' ').trim();
      } else {
        possibleEmergency = false;
      }
    }
    var summary = '';
    if (typeof data.summary === 'string') {
      summary = data.summary.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (summary.length > LLM_MAX_SUMMARY) summary = summary.slice(0, LLM_MAX_SUMMARY).trim();
      if (LLM_BAD_SUMMARY.test(summary)) summary = '';
    }
    if (!tags.length && !possibleEmergency && !summary) return llmUnavailable('invalid_output');
    var provider = (data.provider === 'experiential' || data.provider === 'groq') ? data.provider : '';
    return { mode: 'llm', tags: tags, possibleEmergency: possibleEmergency, evidence: evidence, summary: summary, reason: '', provider: provider };
  }

  /* Calls the same-origin endpoint. Always resolves (never rejects) within the 6 second cap.
   * The returned dictionary-mode result always carries a specific honest reason when there is one
   * (rate_limited / timeout / unreachable / server_error / upstream_rejected / invalid_output /
   * not_configured / offline), so the UI can say why the AI summary is missing. */
  function callLlm(text, language) {
    var fallback = llmUnavailable('unreachable');
    try {
      if (typeof fetch !== 'function' || typeof AbortController !== 'function') return Promise.resolve(llmUnavailable('unreachable'));
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return Promise.resolve(llmUnavailable('offline'));
    } catch (e) { return Promise.resolve(llmUnavailable('unreachable')); }
    var rawText = String(text || '');
    var controller = new AbortController();
    var timer = null;
    var timeoutPromise = new Promise(function (resolve) {
      timer = setTimeout(function () {
        try { controller.abort(); } catch (e) {}
        resolve(llmUnavailable('timeout'));
      }, LLM_CLIENT_TIMEOUT_MS);
    });
    var requestPromise;
    try {
      requestPromise = fetch('/api/llm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: rawText.slice(0, 500), language: language || 'en' }),
        signal: controller.signal
      }).then(function (resp) {
        if (!resp) return llmUnavailable('unreachable');
        if (!resp.ok) return llmUnavailable(resp.status === 429 ? 'rate_limited' : 'unreachable');
        return resp.json().then(function (data) { return sanitizeLlmResponse(data, rawText); }, function () { return llmUnavailable('invalid_output'); });
      }).catch(function () { return llmUnavailable('unreachable'); });
    } catch (e) {
      requestPromise = Promise.resolve(llmUnavailable('unreachable'));
    }
    return Promise.race([requestPromise, timeoutPromise]).then(function (r) {
      if (timer) clearTimeout(timer);
      return r || fallback;
    }, function () {
      if (timer) clearTimeout(timer);
      return fallback;
    });
  }

  /* ---------- the 6-agent pipeline (deterministic, synchronous) ---------- */
  function analyze(input, ai) {
    var aiCtx = ai || llmUnavailable();
    var tagInfo = matchSymptoms(input.text || '');
    var tags = tagInfo.tags;
    /* Union of dictionary tags and validated AI tags (allowed list only) */
    if (aiCtx.tags && aiCtx.tags.length) {
      aiCtx.tags.forEach(function (tg) {
        if (D.TAG_LABELS[tg] && tags.indexOf(tg) === -1) tags.push(tg);
      });
    }
    var pregnant = (input.pregnant === 'yes') || tagInfo.pregnantMention;
    var ctx = { ageGroup: input.ageGroup, duration: input.duration, severity: input.severity, pregnant: pregnant };
    function hasTag(tg) { return tags.indexOf(tg) !== -1; }
    function addReason(list, item) { if (list.indexOf(item) === -1) list.push(item); }

    /* Agent 2: Emergency Override Agent (runs before any other logic) */
    var overrideReasons = [];
    D.RED_RULES.forEach(function (rule) {
      if (rule.pregnantOnly && !pregnant) return;
      var hit = false;
      for (var i = 0; i < rule.tags.length; i++) { if (hasTag(rule.tags[i])) { hit = true; break; } }
      if (hit && overrideReasons.indexOf(rule.reason) === -1) overrideReasons.push(rule.reason);
    });
    var overrideHit = overrideReasons.length > 0;

    /* Agent 3: RAG Triage Agent */
    var sources = retrieve(tags, ctx);
    var noMatch = sources.length === 0;
    var risk = 'green';
    if (noMatch) {
      risk = 'yellow';
    } else {
      sources.forEach(function (g) { risk = maxRisk(risk, g.risk); });
    }

    var reasons = [];
    if (overrideHit) {
      risk = 'red';
    } else {
      if (!ctx.ageGroup) { risk = maxRisk(risk, 'yellow'); addReason(reasons, D.UI.why_missingAge); }
      if (!ctx.duration) { risk = maxRisk(risk, 'yellow'); addReason(reasons, D.UI.why_missingDuration); }
      if (!ctx.severity) { risk = maxRisk(risk, 'yellow'); addReason(reasons, D.UI.why_missingSeverity); }
      if (noMatch) { risk = maxRisk(risk, 'yellow'); addReason(reasons, D.UI.why_noMatch); }
      if (hasTag('fever') && (ctx.duration === 'two3' || ctx.duration === 'over3')) {
        risk = maxRisk(risk, 'yellow'); addReason(reasons, D.UI.why_fever3);
      }
      if (hasTag('high_fever')) { risk = maxRisk(risk, 'yellow'); addReason(reasons, D.UI.why_highFever); }
      var vulnerable = (ctx.ageGroup === 'child' || ctx.ageGroup === 'elderly' || ctx.pregnant);
      if (vulnerable) {
        if (ctx.duration === 'two3' || ctx.duration === 'over3') {
          risk = maxRisk(risk, 'yellow'); addReason(reasons, D.UI.why_vulnerableLong);
        }
        if (ctx.severity === 'moderate' || ctx.severity === 'severe') {
          risk = maxRisk(risk, 'yellow'); addReason(reasons, D.UI.why_vulnerableModerate);
        }
      }
      if (ctx.severity === 'severe') { risk = maxRisk(risk, 'yellow'); addReason(reasons, D.UI.why_severe); }
      // safety net: a red passage can never be shown without the emergency path
      if (risk === 'red') {
        overrideHit = true;
        overrideReasons.push(D.RED_GENERIC_REASON);
      }
    }

    /* AI intake escalation: possible emergency wording the dictionary missed. Escalation only:
     * it never lowers or softens the deterministic result, and needs evidence quoted from the text. */
    var aiFlagged = !!(aiCtx.possibleEmergency && aiCtx.evidence && llmEvidenceInText(aiCtx.evidence, input.text || ''));
    var aiEscalated = false;
    if (aiFlagged && !overrideHit) {
      risk = 'red';
      overrideHit = true;
      aiEscalated = true;
      overrideReasons.push(D.UI.why_aiEmergency);
    }

    /* Agent 6 (state): follow-up "worse" re-runs triage one level higher */
    var baseRisk = risk;
    var finalRisk = risk;
    var escalated = false;
    if (state.followUpAnswer === 'worse') {
      if (baseRisk === 'green') { finalRisk = 'yellow'; escalated = true; }
      else if (baseRisk === 'yellow') { finalRisk = 'red'; escalated = true; }
    }

    /* Agent 4: Health Guidance Agent (Green and Yellow only) */
    var guidance = null;
    if (finalRisk !== 'red') {
      if (noMatch) {
        guidance = { noMatch: true, intro: [], do: [], watch: [], back: [], avoid: D.CONTENT.careAvoid };
      } else {
        var intro = [];
        sources.forEach(function (g) {
          intro.push({ title: g.title, text: g.text });
          if (g.extra) intro.push({ title: null, text: g.extra });
        });
        guidance = {
          noMatch: false,
          intro: intro,
          do: D.CONTENT.careDo,
          watch: D.CONTENT.careWatch,
          back: D.CONTENT.careBack,
          avoid: D.CONTENT.careAvoid
        };
      }
    }

    /* Agent 5: Care Navigation Agent
     * Facility items come from the selected demo area (BHU + RHC for Yellow, its THQ or DHQ for Red),
     * or from the honest generic fallback when no demo area matches. Green needs none. */
    var facilities = facilitiesForRisk(finalRisk);

    return {
      input: {
        text: input.text || '',
        ageGroup: input.ageGroup || null,
        duration: input.duration || null,
        severity: input.severity || null,
        pregnant: pregnant,
        pregnantRaw: input.pregnant || null
      },
      tags: tags,
      ai: {
        mode: aiCtx.mode === 'llm' ? 'llm' : 'dictionary',
        summary: aiCtx.summary || '',
        flagged: aiFlagged,
        escalated: aiEscalated,
        evidence: aiCtx.evidence || '',
        provider: aiCtx.provider || '',
        reason: aiCtx.mode === 'llm' ? '' : (aiCtx.reason || '')
      },
      pregnant: pregnant,
      overrideHit: overrideHit,
      overrideReasons: overrideReasons,
      noMatch: noMatch,
      sources: sources,
      baseRisk: baseRisk,
      risk: finalRisk,
      escalated: escalated,
      followUpAnswer: state.followUpAnswer,
      reasons: reasons,
      guidance: guidance,
      facilities: facilities,
      needsEmergencyLayout: finalRisk === 'red'
    };
  }

  /* ---------- Agent trace (one line of output per agent) ---------- */
  function buildTrace(res) {
    var a = res.input;
    var steps = [];
    function optLabel(prefix, val) { return val ? ui(prefix + val) : ui('out_notSelected'); }

    // 1. Symptom Intake Agent
    var labels = res.tags.map(function (tg) { return t(D.TAG_LABELS[tg] || { en: tg, rm: tg, ur: tg }); });
    var parts = [];
    parts.push(labels.length ? (ui('out_found') + ': ' + labels.join(', ')) : ui('out_noSigns'));
    parts.push(optLabel('opt_', a.ageGroup));
    parts.push(optLabel('opt_', a.duration));
    parts.push(optLabel('opt_', a.severity));
    if (a.pregnant) parts.push(ui('opt_yes'));
    if (!a.ageGroup || !a.duration || !a.severity) parts.push(ui('out_safer'));
    var intakeMode = (res.ai && res.ai.mode === 'llm' && res.ai.summary)
      ? (ui('out_aiUnderstood') + ': ' + res.ai.summary)
      : ui('out_offlineMode');
    steps.push({ key: 'intake', status: 'done', out: intakeMode + ' \u00B7 ' + parts.join(' \u00B7 ') });

    // 2. Emergency Override Agent
    if (res.ai && res.ai.escalated) {
      steps.push({
        key: 'override', status: 'done', tone: 'red',
        out: ui('out_override_aiFlag') + ' ("' + (res.ai.evidence || '') + '")'
      });
    } else if (res.overrideHit) {
      var overrideOut = ui('out_override_hit') + ': ' + res.overrideReasons.map(t).join(' ');
      if (res.ai && res.ai.flagged) overrideOut += ' \u00B7 ' + ui('out_override_aiFlag');
      steps.push({ key: 'override', status: 'done', tone: 'red', out: overrideOut });
    } else {
      steps.push({ key: 'override', status: 'done', out: ui('out_override_none') });
    }

    // 3. RAG Triage Agent
    if (res.noMatch) {
      steps.push({ key: 'rag', status: 'done', out: ui('out_rag_none') });
    } else {
      steps.push({
        key: 'rag', status: 'done',
        out: ui('out_rag_matched') + ': ' + res.sources.map(function (g) {
          return t(g.title) + ' (' + t(g.source) + ')';
        }).join('; ')
      });
    }

    // 4. Health Guidance Agent
    if (res.risk === 'red') {
      steps.push({ key: 'guidance', status: 'skipped', out: ui('out_guidance_skipped') });
    } else if (res.noMatch) {
      steps.push({ key: 'guidance', status: 'done', out: ui('out_guidance_none') });
    } else {
      steps.push({ key: 'guidance', status: 'done', out: ui('out_guidance_ready') });
    }

    // 5. Care Navigation Agent
    steps.push({ key: 'nav', status: 'done', tone: res.risk === 'red' ? 'red' : null, out: ui('out_nav_' + res.risk) });

    // 6. Follow-Up Agent
    steps.push({ key: 'followup', status: 'done', out: ui('out_followup') });

    return steps;
  }


  /* ---------- inline SVG icons ---------- */
  var ICONS = {
    now: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M5 12l4 4L19 6" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    avoid: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M6 6l12 12" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
    go: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 21s7-6.1 7-11a7 7 0 1 0-14 0c0 4.9 7 11 7 11z" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="12" cy="10" r="2.6" fill="currentColor"/></svg>',
    carry: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><rect x="4" y="7" width="16" height="13" rx="2.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" fill="none" stroke="currentColor" stroke-width="2.2"/></svg>',
    book: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20v3H6.5A2.5 2.5 0 0 1 4 20.5z" fill="none" stroke="currentColor" stroke-width="2.2"/></svg>',
    clock: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M12 7v5l3.5 2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
    warn: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 3l10 18H2z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M12 10v4.5M12 17.6v.4" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
    phone: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M5 3h4l2 5-2.5 1.5a12 12 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z" fill="currentColor"/></svg>',
    shield: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M8.5 12l2.5 2.5 4.5-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    print: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M7 8V3h10v5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><rect x="3" y="8" width="18" height="9" rx="2" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M7 14h10v7H7z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/></svg>'
  };

  function closestEl(el, sel) {
    while (el && el !== document) {
      if (el.nodeType === 1 && el.matches && el.matches(sel)) return el;
      el = el.parentNode;
    }
    return null;
  }

  function formatNow() {
    var d = new Date();
    try {
      var loc = state.lang === 'ur' ? 'ur-PK' : 'en-PK';
      return d.toLocaleString(loc, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      return d.toLocaleString();
    }
  }

  /* ---------- inline SVG icons ---------- */
  var ICONS = {
    now: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M5 12l4 4L19 6" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    avoid: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M6 6l12 12" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
    go: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 21s7-6.1 7-11a7 7 0 1 0-14 0c0 4.9 7 11 7 11z" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="12" cy="10" r="2.6" fill="currentColor"/></svg>',
    carry: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><rect x="4" y="7" width="16" height="13" rx="2.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" fill="none" stroke="currentColor" stroke-width="2.2"/></svg>',
    book: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20v3H6.5A2.5 2.5 0 0 1 4 20.5z" fill="none" stroke="currentColor" stroke-width="2.2"/></svg>',
    clock: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M12 7v5l3.5 2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
    warn: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 3l10 18H2z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M12 10v4.5M12 17.6v.4" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
    phone: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M5 3h4l2 5-2.5 1.5a12 12 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z" fill="currentColor"/></svg>',
    shield: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M8.5 12l2.5 2.5 4.5-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    print: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M7 8V3h10v5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><rect x="3" y="8" width="18" height="9" rx="2" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M7 14h10v7H7z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/></svg>',
    share: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="6" cy="12" r="2.6" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="17" cy="6" r="2.6" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="17" cy="18" r="2.6" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M8.4 10.7l6.2-3.4M8.4 13.3l6.2 3.4" stroke="currentColor" stroke-width="2.2" fill="none"/></svg>',
    install: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><rect x="6" y="2.5" width="12" height="19" rx="2.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M12 7v7m0 0l-3-3m3 3l3-3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };

  /* simple icons for the six symptom preset chips */
  var SYM_ICONS = {
    fever: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M10 13.6V5a2 2 0 1 1 4 0v8.6a4.2 4.2 0 1 1-4 0z" fill="none" stroke="currentColor" stroke-width="2.1"/><circle cx="12" cy="17.2" r="2.1" fill="currentColor"/></svg>',
    cough: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="8" cy="7" r="2.6" fill="none" stroke="currentColor" stroke-width="2.1"/><path d="M3.5 20.5c0-4.2 2-6.4 4.5-6.4s4.5 2.2 4.5 6.4" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/><path d="M15 9.5c1.4 1.2 1.4 3.4 0 4.6M18.2 7.2c2.6 2.4 2.6 7.2 0 9.6" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/></svg>',
    chest: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 20.5S4.5 16 4.5 10.4A4 4 0 0 1 12 8a4 4 0 0 1 7.5 2.4C19.5 16 12 20.5 12 20.5z" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round"/><path d="M7.5 12h2.2l1.3-2 1.6 3.4 1.2-1.4h2.7" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    breath: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M3 8.5h10.5a2.7 2.7 0 1 0-2.6-3.4M3 12.5h15a2.7 2.7 0 1 1-2.6 3.4M3 16.5h7.5" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/></svg>',
    stomach: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12.5" r="8" fill="none" stroke="currentColor" stroke-width="2.1"/><path d="M7.6 11.4c2.2-1.8 6.6-1.8 8.8 0M7.6 14.6c2.2 1.8 6.6 1.8 8.8 0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
    weak: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><rect x="2.5" y="8" width="17" height="8.5" rx="2.2" fill="none" stroke="currentColor" stroke-width="2.1"/><path d="M21.5 11v2.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><rect x="5" y="10.5" width="3" height="3.5" rx="0.6" fill="currentColor"/></svg>'
  };

  function closestEl(el, sel) {
    while (el && el !== document) {
      if (el.nodeType === 1 && el.matches && el.matches(sel)) return el;
      el = el.parentNode;
    }
    return null;
  }

  function formatNow() {
    var d = new Date();
    try {
      var loc = state.lang === 'ur' ? 'ur-PK' : 'en-PK';
      return d.toLocaleString(loc, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      return d.toLocaleString();
    }
  }

  function setMicStatus(msg, isError, isOk) {
    var el = $('micStatus');
    if (!el) return;
    el.textContent = msg || '';
    if (el.classList) {
      el.classList.toggle('is-error', !!isError);
      el.classList.toggle('is-ok', !!isOk && !isError);
    }
  }

  /* send button beside the textarea: muted when empty, highlighted after voice input */
  function syncSendState() {
    var ta = $('symptomText');
    var btn = $('sendBtn');
    if (!ta || !btn) return;
    var has = !!ta.value.trim();
    if (btn.classList) btn.classList.toggle('is-muted', !has);
    if (!has && btn.classList) btn.classList.remove('is-ready');
  }

  function clearSendHighlight() {
    var btn = $('sendBtn');
    if (btn && btn.classList) btn.classList.remove('is-ready');
  }

  function highlightSendButton() {
    var btn = $('sendBtn');
    if (!btn) return;
    syncSendState();
    if (btn.classList) btn.classList.add('is-ready');
    try { btn.focus(); } catch (e) {}
  }

  function fillTemplate(template, map) {
    return String(template == null ? '' : template).replace(/\{(\w+)\}/g, function (m, k) {
      return (map && map[k] != null) ? String(map[k]) : '';
    });
  }

  function isOnline() {
    try { return !(typeof navigator !== 'undefined' && navigator.onLine === false); } catch (e) { return true; }
  }

  /* ---------- pills, example chips, symptom presets, roadmap ---------- */
  function renderPills() {
    PILL_GROUPS.forEach(function (group) {
      var host = $('pills-' + group.key);
      if (!host) return;
      host.innerHTML = group.opts.map(function (val) {
        var pressed = state.answers[group.key] === val;
        return '<button type="button" class="pill" data-group="' + group.key + '" data-value="' + val + '" aria-pressed="' + (pressed ? 'true' : 'false') + '">' + esc(ui('opt_' + val)) + '</button>';
      }).join('');
    });
  }

  function renderChips() {
    $('chips').innerHTML = D.EXAMPLES.map(function (ex, i) {
      return '<button type="button" class="chip" data-chip="' + i + '">' + esc(t(ex.text)) + '</button>';
    }).join('');
  }

  function renderSymptomChips() {
    $('symGrid').innerHTML = D.SYMPTOM_PRESETS.map(function (p) {
      return '<button type="button" class="sym-chip" data-sym="' + esc(p.id) + '">' +
        '<span class="sym-ico" aria-hidden="true">' + (SYM_ICONS[p.icon] || '') + '</span>' +
        '<span>' + esc(t(p.label)) + '</span></button>';
    }).join('');
  }

  function renderRoadmap() {
    $('roadmapTag').textContent = ui('roadmapTag');
    $('roadmapTitle').textContent = ui('roadmapTitle');
    $('roadmapList').innerHTML = ['road1', 'road2', 'road3', 'road4'].map(function (k) {
      return '<li>' + esc(ui(k)) + '</li>';
    }).join('');
  }

  /* ---------- location: demo areas, GPS, map, real OSM facilities with demo fallback ---------- */
  var AREA_MAX_KM = 70;   /* GPS farther than this from every demo city = no demo area (honest generic fallback) */
  var facilityCache = {}; /* in-memory only: rounded coordinate key -> { list } so we never repeat a lookup rapidly */
  var FACILITY_RADIUS_KM = 15;

  function cityById(id) {
    for (var i = 0; i < D.CITIES.length; i++) { if (D.CITIES[i].id === id) return D.CITIES[i]; }
    return null;
  }

  function cityNorm(s) {
    return String(s == null ? '' : s).toLowerCase()
      .replace(/[\u064B-\u0652\u0670]/g, '')
      .replace(/[\u064A\u0649]/g, '\u06CC').replace(/\u0643/g, '\u06A9')
      .replace(/[\u0622\u0623\u0625]/g, '\u0627').replace(/[\u06C2\u06C3]/g, '\u06C1')
      .replace(/[.,;:!?()'"\/\\-]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function findCity(raw) {
    var q = cityNorm(raw);
    if (!q) return null;
    for (var i = 0; i < D.CITIES.length; i++) {
      var c = D.CITIES[i];
      var names = [c.name.en, c.name.rm, c.name.ur, c.id].concat(c.aliases || []);
      for (var j = 0; j < names.length; j++) {
        if (cityNorm(names[j]) === q) return c;
      }
    }
    return null;
  }

  function haversineKm(lat1, lon1, lat2, lon2) {
    var R = 6371, toR = Math.PI / 180;
    var dLat = (lat2 - lat1) * toR, dLon = (lon2 - lon1) * toR;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * toR) * Math.cos(lat2 * toR) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  function fmtKm(km) {
    return km < 10 ? (Math.round(km * 10) / 10).toFixed(1) : String(Math.round(km));
  }

  function nearestCity(lat, lon) {
    var best = null, bestD = Infinity;
    D.CITIES.forEach(function (c) {
      var d = haversineKm(lat, lon, c.lat, c.lon);
      if (d < bestD) { bestD = d; best = c; }
    });
    return best;
  }

  /* Demo area record for a demo city (distances are small demo estimates from the city centre). */
  function areaOfCity(cityId) {
    if (!cityId || !D.AREAS) return null;
    return D.AREAS[cityId] || null;
  }

  /* The demo city whose area is currently active, or null (nothing chosen / unknown place / GPS far away). */
  function areaCity(loc) {
    if (!loc || !loc.cityId) return null;
    var c = cityById(loc.cityId);
    return (c && areaOfCity(loc.cityId)) ? c : null;
  }

  /* Per-area demo facilities: a named BHU, RHC and THQ/DHQ. Names, hours and distances are all placeholders (demo). */
  function areaFacilities(cityId) {
    var city = cityById(cityId);
    var ar = areaOfCity(cityId);
    if (!city || !ar) return [];
    var cn = t(city.name);
    function mk(kind, type, nameKey, hoursKey, km) {
      return {
        id: city.id + '-' + kind,
        kind: kind,
        type: type,
        km: km,
        name: fillTemplate(ui(nameKey), { city: cn }),
        area: fillTemplate(ui('areaFacilitySub'), { km: fmtKm(km), city: cn }) + ' \u00B7 ' + ui(hoursKey)
      };
    }
    var hosp = (ar.hospType === 'THQ')
      ? mk('hosp', 'THQ', 'areaNameThq', 'hoursHosp', ar.hospKm)
      : mk('hosp', 'DHQ', 'areaNameDhq', 'hoursHosp', ar.hospKm);
    return [
      mk('bhu', 'BHU', 'areaNameBhu', 'hoursBhu', ar.bhuKm),
      mk('rhc', 'RHC', 'areaNameRhc', 'hoursRhc', ar.rhcKm),
      hosp
    ];
  }

  /* Generic fallback when no demo area matches: no placeholders, no distances, honest wording only. */
  function genericFacilities(risk) {
    var note = ui('genericFacilityNote');
    if (risk === 'yellow') {
      return [
        { id: 'generic-bhu', kind: 'bhu', type: 'BHU', name: ui('genericBhuName'), area: note },
        { id: 'generic-rhc', kind: 'rhc', type: 'RHC', name: ui('genericRhcName'), area: note }
      ];
    }
    if (risk === 'red') {
      return [{ id: 'generic-hosp', kind: 'hosp', type: 'THQ / DHQ', name: ui('genericHospName'), area: note }];
    }
    return [];
  }

  /* ---------- real facilities via OpenStreetMap Overpass (same-origin /api/facilities proxy) ---------- */
  function facilityKey(lat, lon) {
    return Number(lat).toFixed(3) + ',' + Number(lon).toFixed(3);
  }

  /* Map OSM tags to an honest facility kind. BHU / RHC / THQ / DHQ only when the OSM name or
   * healthcare tag actually says so; otherwise the plain label Hospital / Clinic / Doctor's clinic. */
  function classifyFacility(tags) {
    var nm = String((tags && (tags.name || tags['name:en'])) || '').toLowerCase();
    var am = String((tags && tags.amenity) || '').toLowerCase();
    var hc = String((tags && tags.healthcare) || '').toLowerCase();
    if (/\bdhq\b|district headquarter/.test(nm)) return { kind: 'dhq', group: 'hospital' };
    if (/\bthq\b|tehsil headquarter/.test(nm)) return { kind: 'thq', group: 'hospital' };
    if (/\bbhu\b|basic health unit/.test(nm)) return { kind: 'bhu', group: 'primary' };
    if (/\brhc\b|rural health cent(er|re)/.test(nm)) return { kind: 'rhc', group: 'primary' };
    if (am === 'hospital' || hc === 'hospital') return { kind: 'hospital', group: 'hospital' };
    if (am === 'doctors' || hc === 'doctor') return { kind: 'doctor', group: 'primary' };
    if (am === 'clinic' || hc === 'clinic') return { kind: 'clinic', group: 'primary' };
    return { kind: 'clinic', group: 'primary' };
  }

  /* Parse an Overpass-shaped response ({ elements: [...] }, node lat/lon or way/relation center)
   * into facilities sorted nearest first. Only named places within the 15 km radius, straight-line km. */
  function parseOverpassFacilities(data, lat, lon) {
    var out = [];
    if (!data || !Array.isArray(data.elements)) return out;
    var seen = {};
    var baseLat = Number(lat), baseLon = Number(lon);
    if (!isFinite(baseLat) || !isFinite(baseLon)) return out;
    data.elements.forEach(function (el, idx) {
      if (!el || typeof el !== 'object') return;
      var tags = el.tags || {};
      var name = String(tags.name || tags['name:en'] || tags['name:ur'] || '').trim();
      if (!name) return;
      var la = Number(el.lat != null ? el.lat : (el.center && el.center.lat));
      var lo = Number(el.lon != null ? el.lon : (el.center && el.center.lon));
      if (!isFinite(la) || !isFinite(lo)) return;
      var dKey = name.toLowerCase() + '@' + la.toFixed(3) + ',' + lo.toFixed(3);
      if (seen[dKey]) return;
      seen[dKey] = 1;
      var km = haversineKm(baseLat, baseLon, la, lo);
      if (km > FACILITY_RADIUS_KM + 0.05) return;
      var cls = classifyFacility(tags);
      var hours = (typeof tags.opening_hours === 'string' && tags.opening_hours.trim()) ? tags.opening_hours.trim().slice(0, 80) : '';
      out.push({
        id: 'osm-' + (el.type || 'node') + '-' + (el.id != null ? el.id : idx),
        source: 'osm',
        name: name,
        kind: cls.kind,
        group: cls.group,
        lat: la,
        lon: lo,
        km: km,
        openingHours: hours
      });
    });
    out.sort(function (a, b) { return a.km - b.km; });
    return out.slice(0, 6);
  }

  function facilityTypeLabel(kind) {
    return ui('facType_' + kind);
  }

  function googleEmbedSrc(lat, lon) {
    var hl = state.lang === 'ur' ? 'ur' : 'en';
    return 'https://www.google.com/maps?q=' + Number(lat).toFixed(5) + ',' + Number(lon).toFixed(5) + '&z=14&hl=' + hl + '&output=embed';
  }

  /* Google Maps directions: exact coordinates for real facilities, name + place for demo/generic entries. */
  function directionsHref(f, place) {
    var dest = '';
    if (f && typeof f.lat === 'number' && typeof f.lon === 'number' && isFinite(f.lat) && isFinite(f.lon)) {
      dest = f.lat.toFixed(5) + ',' + f.lon.toFixed(5);
    } else {
      var nm = f ? t(f.name) : '';
      dest = (nm + ', ' + (place || '')).replace(/^,\s*/, '').trim();
    }
    return 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(dest);
  }

  function hasCoordsFor(loc) {
    return !!(loc && (loc.kind === 'gps' || loc.kind === 'city') &&
      typeof loc.lat === 'number' && typeof loc.lon === 'number' && isFinite(loc.lat) && isFinite(loc.lon));
  }

  function realFacilityListFor(loc) {
    if (!loc || !hasCoordsFor(loc)) return null;
    if (!isOnline()) return null;
    var f = state.facilities;
    if (!f || f.status !== 'real' || !f.list || !f.list.length) return null;
    if (f.key !== facilityKey(loc.lat, loc.lon)) return null;
    return f.list;
  }

  /* Facilities for the result card and the report: real OSM facilities when they were loaded for
   * this location (nearest appropriate for the risk level, up to 2, nearest first), otherwise the
   * active demo area's demo facilities, otherwise the honest generic fallback. */
  function facilitiesForRisk(risk) {
    if (risk !== 'yellow' && risk !== 'red') return [];
    var loc = state.location;
    var real = realFacilityListFor(loc);
    if (real) {
      var sorted = real.slice().sort(function (a, b) { return a.km - b.km; });
      var pick;
      if (risk === 'yellow') {
        pick = sorted.filter(function (f) { return f.group === 'primary'; });
        if (!pick.length) pick = sorted.filter(function (f) { return f.group === 'hospital'; });
      } else {
        pick = sorted.filter(function (f) { return f.group === 'hospital'; });
        if (!pick.length) pick = sorted;
      }
      pick = pick.slice(0, 2);
      return pick.map(function (f) {
        return {
          id: f.id, source: 'osm', kind: f.kind, type: facilityTypeLabel(f.kind),
          name: f.name, lat: f.lat, lon: f.lon, km: f.km, openingHours: f.openingHours,
          area: fillTemplate(ui('facilityAreaReal'), { km: fmtKm(f.km) }) + (f.openingHours ? ' \u00B7 ' + fillTemplate(ui('osmHours'), { hours: f.openingHours }) : '')
        };
      });
    }
    var city = areaCity(loc);
    if (!city) return genericFacilities(risk);
    var all = areaFacilities(city.id);
    if (risk === 'yellow') return all.filter(function (f) { return f.kind === 'bhu' || f.kind === 'rhc'; });
    return all.filter(function (f) { return f.kind === 'hosp'; });
  }

  function nearBoxHtml(loc) {
    var place = locationPlace();
    var city = areaCity(loc);
    var hasCoords = hasCoordsFor(loc);
    var h = [];
    h.push('<p class="near-place" id="nearPlace">' + esc(fillTemplate(ui('nearFor'), { place: place })) + '</p>');
    var real = realFacilityListFor(loc);
    var facState = state.facilities || {};
    var loading = hasCoords && isOnline() && facState.status === 'loading' && facState.key === facilityKey(loc.lat, loc.lon);
    if (real) {
      h.push('<p class="near-source" id="realFacilitySource">' + esc(ui('facilityDataSourceOsm')) + '</p>');
      h.push('<p class="near-note" id="realFacilityNote">' + esc(ui('realFacilityNote')) + '</p>');
      h.push('<div class="real-list" id="realFacilityList">');
      real.slice(0, 5).forEach(function (f, i) {
        h.push('<div class="real-facility" id="realFac' + i + '">' +
          '<p class="near-line real-fac-name"><span class="fac-type">' + esc(facilityTypeLabel(f.kind)) + '</span> ' + esc(f.name) + '</p>' +
          '<p class="near-hours">' + esc(fillTemplate(ui('facilityAreaReal'), { km: fmtKm(f.km) })) +
          (f.openingHours ? ' \u00B7 ' + esc(fillTemplate(ui('osmHours'), { hours: f.openingHours })) : '') + '</p>' +
          '<p class="near-actions"><a class="map-link dir-link" id="realFacDir' + i + '" target="_blank" rel="noopener noreferrer" href="' + esc(directionsHref(f, place)) + '">' + esc(ui('directions')) + '</a></p>' +
          '</div>');
      });
      h.push('</div>');
    } else if (loading) {
      h.push('<p class="near-line near-loading" id="nearRealLoading">' + esc(ui('nearRealLoading')) + '</p>');
    } else if (city) {
      var all = areaFacilities(city.id);
      var bhu = all[0], rhc = all[1], hosp = all[2];
      h.push('<p class="near-line near-bhu" id="nearBhu">' + esc(fillTemplate(ui('nearBhu'), { name: bhu.name, type: 'BHU', km: fmtKm(bhu.km) })) + '</p>');
      h.push('<p class="near-hours" id="nearBhuHours">' + esc(ui('hoursBhu')) + '</p>');
      h.push('<p class="near-line near-rhc" id="nearRhc">' + esc(fillTemplate(ui('nearBhu'), { name: rhc.name, type: 'RHC', km: fmtKm(rhc.km) })) + '</p>');
      h.push('<p class="near-hours" id="nearRhcHours">' + esc(ui('hoursRhc')) + '</p>');
      h.push('<p class="near-line near-hosp" id="nearHosp">' + esc(fillTemplate(ui('nearHosp'), { name: hosp.name, km: fmtKm(hosp.km) })) + '</p>');
      h.push('<p class="near-hours" id="nearHospHours">' + esc(ui('hoursHosp')) + '</p>');
      h.push('<p class="near-note" id="nearAreaNote">' + esc(ui('nearAreaNote')) + '</p>');
      h.push('<p class="demo-tag" id="nearDemoTag">' + esc(ui('demoFacility')) + '</p>');
    } else {
      h.push('<p class="near-line near-generic" id="nearGeneric">' + esc(ui('nearGeneric')) + '</p>');
    }
    h.push('<div class="map-links">' +
      '<a class="map-link" id="mapBhuLink" target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/search?query=' + encodeURIComponent('BHU RHC ' + place) + '">' + esc(fillTemplate(ui('mapSearchBhu'), { place: place })) + '</a>' +
      '<a class="map-link alt" id="mapHospLink" target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/search?query=' + encodeURIComponent('emergency hospital ' + place) + '">' + esc(fillTemplate(ui('mapSearchHosp'), { place: place })) + '</a>' +
      '</div>');
    return h.join('');
  }

  function refreshFacilitiesUi() {
    var loc = state.location;
    if (!loc) return;
    var box = $('nearBox');
    if (box) box.innerHTML = nearBoxHtml(loc);
    if (state.result) {
      state.result.facilities = facilitiesForRisk(state.result.risk);
      renderResult(state.result);
      if (!$('printView').hidden) renderPrint(state.result);
    }
  }

  /* One Overpass lookup per location selection (via same-origin proxy), cached in memory by rounded
   * coordinates. Results are never stored server-side; offline/timeout/empty fall back to demo data. */
  function loadRealFacilities(loc) {
    if (!loc || !hasCoordsFor(loc)) {
      state.facilityReqSeq++;
      state.facilities = { status: 'idle', key: null, list: [], reason: '' };
      return;
    }
    var key = facilityKey(loc.lat, loc.lon);
    var reqId = ++state.facilityReqSeq;
    if (facilityCache[key]) {
      var cached = facilityCache[key];
      state.facilities = { status: cached.list.length ? 'real' : 'empty', key: key, list: cached.list.slice(), reason: cached.reason || '' };
      return;
    }
    if (!isOnline()) {
      state.facilities = { status: 'offline', key: key, list: [], reason: 'offline' };
      return;
    }
    state.facilities = { status: 'loading', key: key, list: [], reason: '' };
    var controller = (typeof AbortController === 'function') ? new AbortController() : null;
    var timer = setTimeout(function () { if (controller) { try { controller.abort(); } catch (e) {} } }, 12000);
    var fetchOpts = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ lat: Number(loc.lat.toFixed(5)), lon: Number(loc.lon.toFixed(5)) })
    };
    if (controller) fetchOpts.signal = controller.signal;
    var req;
    try {
      if (typeof fetch !== 'function') throw new Error('no fetch');
      req = fetch('/api/facilities', fetchOpts);
    } catch (e) {
      clearTimeout(timer);
      facilityCache[key] = { list: [], reason: 'unavailable' };
      state.facilities = { status: 'empty', key: key, list: [], reason: 'unavailable' };
      refreshFacilitiesUi();
      return;
    }
    req.then(function (resp) {
      if (!resp) throw new Error('bad response');
      if (!resp.ok) throw new Error('http ' + resp.status);
      return resp.json();
    }).then(function (data) {
      clearTimeout(timer);
      if (reqId !== state.facilityReqSeq) return;
      var list = [];
      if (data && data.available !== false && Array.isArray(data.elements)) {
        list = parseOverpassFacilities(data, loc.lat, loc.lon);
      }
      facilityCache[key] = { list: list.slice(), reason: (data && data.available === false && data.reason) || '' };
      state.facilities = { status: list.length ? 'real' : 'empty', key: key, list: list.slice(), reason: (data && data.reason) || '' };
      refreshFacilitiesUi();
    }).catch(function () {
      clearTimeout(timer);
      if (reqId !== state.facilityReqSeq) return;
      facilityCache[key] = { list: [], reason: 'unavailable' };
      state.facilities = { status: 'empty', key: key, list: [], reason: 'unavailable' };
      refreshFacilitiesUi();
    });
  }

  /* Deterministic map: a 3x3 grid of ordinary OpenStreetMap PNG tiles at zoom 14 (~town/street detail),
   * positioned so the exact chosen point sits at the centre with a pin on top. No iframe: OSM's
   * export/embed.html has no viewport meta and lays out at ~980 CSS px inside a mobile iframe, which
   * renders the pin clipped at the top edge and leaves most of the frame blank. This works at any
   * viewport width, uses no library, and degrades to the beige background + text + links offline. */
  var MAP_TILE_ZOOM = 14;
  function lonToTileX(lon, z) { return (Number(lon) + 180) / 360 * Math.pow(2, z); }
  function latToTileY(lat, z) {
    var r = Number(lat) * Math.PI / 180;
    return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * Math.pow(2, z);
  }
  function cssOffset(base, px) {
    var v = Math.round(px);
    return v < 0 ? ('calc(' + base + ' - ' + (-v) + 'px)') : ('calc(' + base + ' + ' + v + 'px)');
  }
  function tileMapHtml(lat, lon, place) {
    var z = MAP_TILE_ZOOM, n = Math.pow(2, z);
    var xf = lonToTileX(lon, z), yf = latToTileY(lat, z);
    var xc = Math.floor(xf), yc = Math.floor(yf);
    var px = (xf - xc) * 256, py = (yf - yc) * 256;
    var tiles = [];
    for (var dy = -1; dy <= 1; dy++) {
      for (var dx = -1; dx <= 1; dx++) {
        var tx = xc + dx, ty = yc + dy;
        if (ty < 0 || ty >= n) continue;
        tx = ((tx % n) + n) % n;
        var left = cssOffset('50%', dx * 256 - px);
        var top = cssOffset('50%', dy * 256 - py);
        tiles.push('<img class="osmtile" src="https://tile.openstreetmap.org/' + z + '/' + tx + '/' + ty + '.png" width="256" height="256" alt="" referrerpolicy="no-referrer" style="left:' + left + ';top:' + top + '">');
      }
    }
    return '<div class="tilemap" id="tileMap" role="img" data-lat="' + esc(lat.toFixed(5)) + '" data-lon="' + esc(lon.toFixed(5)) + '" aria-label="' + esc(fillTemplate(ui('mapTitle'), { place: place })) + '">' +
      tiles.join('') +
      '<span class="tilemap-pin" aria-hidden="true"></span>' +
      '<span class="tilemap-attrib">\u00A9 <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a></span>' +
      '</div>';
  }

  /* Plain OpenStreetMap link (same coordinates, zoom 14) shown beside the map as a reliable fallback
   * when the embed or its tiles fail to load. */
  function mapOpenHref(lat, lon) {
    var la = lat.toFixed(5), lo = lon.toFixed(5);
    return 'https://www.openstreetmap.org/?mlat=' + la + '&mlon=' + lo + '#map=14/' + la + '/' + lo;
  }

  /* Localized place label for the current session location, or '' when nothing is set. */
  function locationPlace() {
    var loc = state.location;
    if (!loc) return '';
    if (loc.kind === 'unknown') return loc.label || '';
    var city = cityById(loc.cityId);
    if (loc.kind === 'city' && city) return t(city.name);
    if (city && areaOfCity(city.id)) return fillTemplate(ui('gpsNear'), { city: t(city.name) });
    return ui('gpsLabel');
  }

  function locStatusText() {
    var st = state.locStatus || { key: 'locEmpty' };
    if (st.key === 'locEmpty' && !state.location) return '';
    if (st.key === 'locEmpty' && state.location) {
      /* after a language switch with a location set, show the status for the current location again */
      var loc = state.location, city = cityById(loc.cityId);
      if (loc.kind === 'unknown') st = { key: 'locUnknownCity', place: loc.label || '' };
      else if (loc.kind === 'city' && city) st = { key: 'locCityOk', city: t(city.name) };
      else if (city && areaOfCity(city.id)) st = { key: 'locGpsOk', city: t(city.name) };
      else st = { key: 'locGpsFar' };
    }
    return fillTemplate(ui(st.key), { city: st.city || '', place: st.place || locationPlace(), list: st.list || '' });
  }

  /* Area dropdown: one option per demo city plus an empty placeholder (no city is pre-selected). */
  function renderAreaSelect() {
    var sel = $('areaSelect');
    if (!sel) return;
    var cur = (state.location && state.location.cityId) ? state.location.cityId : '';
    var html = '<option value="">' + esc(ui('areaPickPlaceholder')) + '</option>';
    D.CITIES.forEach(function (c) {
      html += '<option value="' + esc(c.id) + '">' + esc(t(c.name)) + '</option>';
    });
    sel.innerHTML = html;
    sel.value = cur;
    if (sel.value !== cur) sel.value = '';
    sel.setAttribute('aria-label', ui('areaPickLabel'));
    var lab = $('areaLabel');
    if (lab) lab.textContent = ui('areaPickLabel');
  }

  function syncAreaSelect() {
    var sel = $('areaSelect');
    if (!sel) return;
    var id = (state.location && state.location.cityId) ? state.location.cityId : '';
    sel.value = id;
    if (sel.value !== id) sel.value = '';
  }

  function renderLocation() {
    var host = $('locBody');
    var statusEl = $('locStatus');
    if (!host || !statusEl) return;
    statusEl.textContent = locStatusText();
    statusEl.classList.remove('is-ok', 'is-error');
    var k = (state.locStatus && state.locStatus.key) || 'locEmpty';
    if (k === 'locGpsDenied' || k === 'locGpsTimeout' || k === 'locGpsUnsupported' || k === 'locEmptyCity' || k === 'locUnknownCity') statusEl.classList.add('is-error');
    if (k === 'locGpsOk' || k === 'locCityOk') statusEl.classList.add('is-ok');
    var loc = state.location;
    if (!loc) {
      host.innerHTML = '<p class="loc-empty" id="locEmpty">' + esc(ui('locEmpty')) + '</p>';
      return;
    }
    var place = locationPlace();
    var h = [];
    var hasCoords = hasCoordsFor(loc);
    if (hasCoords) {
      if (isOnline()) {
        var isOsm = state.mapMode === 'osm';
        h.push('<div class="map-tabs" role="tablist">' +
          '<button type="button" class="map-tab' + (isOsm ? '' : ' is-on') + '" id="mapTabGoogle" data-map-mode="google" role="tab" aria-pressed="' + (isOsm ? 'false' : 'true') + '">' + esc(ui('mapTabGoogle')) + '</button>' +
          '<button type="button" class="map-tab' + (isOsm ? ' is-on' : '') + '" id="mapTabOsm" data-map-mode="osm" role="tab" aria-pressed="' + (isOsm ? 'true' : 'false') + '">' + esc(ui('mapTabOsm')) + '</button>' +
          '</div>');
        h.push('<div class="map-wrap" id="mapWrap" data-map-mode="' + esc(isOsm ? 'osm' : 'google') + '">' +
          '<iframe class="map-frame" id="googleMapFrame" title="' + esc(fillTemplate(ui('mapTitle'), { place: place })) + '" loading="lazy" referrerpolicy="no-referrer"' + (isOsm ? ' hidden' : '') + ' src="' + esc(googleEmbedSrc(loc.lat, loc.lon)) + '"></iframe>' +
          '<div class="map-osm-pane" id="mapOsmPane"' + (isOsm ? '' : ' hidden') + '>' + tileMapHtml(loc.lat, loc.lon, place) + '</div>' +
          '</div>');
        h.push('<p class="map-fallback-note" id="mapFallbackNote" hidden>' + esc(ui('mapGoogleFallbackNote')) + '</p>');
      } else {
        h.push('<p class="map-offline" id="mapOffline">' + esc(ui('mapOffline')) + '</p>');
      }
      h.push('<p class="map-open"><a class="map-link" id="mapOpenLink" target="_blank" rel="noopener noreferrer" href="' + esc(mapOpenHref(loc.lat, loc.lon)) + '">' + esc(fillTemplate(ui('mapOpenLink'), { place: place })) + '</a></p>');
    }
    h.push('<div class="near-box" id="nearBox">' + nearBoxHtml(loc) + '</div>');
    host.innerHTML = h.join('');
    bindMapUi();
  }

  /* Map tab switching + automatic OSM fallback when the Google Maps embed errors or does not load. */
  function bindMapUi() {
    if (state.mapTimer) { clearTimeout(state.mapTimer); state.mapTimer = null; }
    var iframe = $('googleMapFrame'), pane = $('mapOsmPane'), wrap = $('mapWrap'), note = $('mapFallbackNote');
    if (!iframe) return;
    var tabG = $('mapTabGoogle'), tabO = $('mapTabOsm');
    function setMode(mode, autoFallback) {
      state.mapMode = mode;
      var osm = mode === 'osm';
      iframe.hidden = osm;
      if (pane) pane.hidden = !osm;
      if (wrap) wrap.setAttribute('data-map-mode', mode);
      if (tabG) { tabG.classList.toggle('is-on', !osm); tabG.setAttribute('aria-pressed', osm ? 'false' : 'true'); }
      if (tabO) { tabO.classList.toggle('is-on', osm); tabO.setAttribute('aria-pressed', osm ? 'true' : 'false'); }
      if (note) note.hidden = !autoFallback;
      if (!autoFallback) if (state.mapTimer) { clearTimeout(state.mapTimer); state.mapTimer = null; }
    }
    iframe.addEventListener('load', function () { iframe.setAttribute('data-loaded', '1'); });
    iframe.addEventListener('error', function () { setMode('osm', true); });
    if (tabG) tabG.addEventListener('click', function () { setMode('google', false); });
    if (tabO) tabO.addEventListener('click', function () { setMode('osm', false); });
    if (state.mapMode === 'osm') {
      setMode('osm', false);
      return;
    }
    setMode('google', false);
    /* If the embed has not fired load within 6 seconds, reveal the deterministic OSM tile map. */
    state.mapTimer = setTimeout(function () {
      if (state.mapMode === 'google' && iframe.getAttribute('data-loaded') !== '1') setMode('osm', true);
    }, 6000);
  }

  function onGpsClick() {
    if (state.running) return;
    if (typeof navigator === 'undefined' || !('geolocation' in navigator) || !navigator.geolocation) {
      state.locStatus = { key: 'locGpsUnsupported' };
      renderLocation();
      return;
    }
    state.locStatus = { key: 'locDetecting' };
    renderLocation();
    var btn = $('gpsBtn');
    if (btn) btn.disabled = true;
    var settled = false;
    var timer = setTimeout(function () {
      if (settled) return;
      settled = true;
      if (btn) btn.disabled = false;
      state.locStatus = { key: 'locGpsTimeout' };
      renderLocation();
    }, LOC_TIMEOUT_MS);
    function finish() { settled = true; clearTimeout(timer); if (btn) btn.disabled = false; }
    try {
      navigator.geolocation.getCurrentPosition(function (pos) {
        if (settled) return;
        finish();
        var lat = Number(pos && pos.coords && pos.coords.latitude);
        var lon = Number(pos && pos.coords && pos.coords.longitude);
        if (!isFinite(lat) || !isFinite(lon)) { state.locStatus = { key: 'locGpsTimeout' }; renderLocation(); return; }
        var near = nearestCity(lat, lon);
        var nearKm = near ? haversineKm(lat, lon, near.lat, near.lon) : Infinity;
        if (near && nearKm <= AREA_MAX_KM && areaOfCity(near.id)) {
          /* GPS near a demo city: coordinates centre the maps and trigger the real facility lookup */
          state.location = { kind: 'gps', lat: lat, lon: lon, cityId: near.id };
          state.locStatus = { key: 'locGpsOk', city: t(near.name) };
        } else {
          /* GPS far from every demo city: real coordinates still get a real facility lookup, else generic fallback */
          state.location = { kind: 'gps', lat: lat, lon: lon, cityId: null };
          state.locStatus = { key: 'locGpsFar' };
        }
        state.mapMode = 'google';
        syncAreaSelect();
        invalidateResult();
        loadRealFacilities(state.location);
        renderLocation();
      }, function (err) {
        if (settled) return;
        finish();
        state.locStatus = { key: (err && err.code === 1) ? 'locGpsDenied' : 'locGpsTimeout' };
        renderLocation();
      }, LOC_GEO_OPTS);
    } catch (e) {
      if (!settled) { finish(); state.locStatus = { key: 'locGpsDenied' }; renderLocation(); }
    }
  }

  /* Shared by typed city entry and the area dropdown. */
  function setCityArea(city) {
    state.location = { kind: 'city', lat: city.lat, lon: city.lon, cityId: city.id };
    state.locStatus = { key: 'locCityOk', city: t(city.name) };
    state.mapMode = 'google';
    syncAreaSelect();
    invalidateResult();
    loadRealFacilities(state.location);
    renderLocation();
  }

  function onCityUpdate() {
    if (state.running) return;
    var raw = String($('cityInput').value || '').trim();
    if (!raw) {
      state.locStatus = { key: 'locEmptyCity' };
      renderLocation();
      return;
    }
    var city = findCity(raw);
    if (!city) {
      /* Unknown place: honest fallback with search links and generic wording, never a fake distance. */
      state.location = { kind: 'unknown', label: raw, lat: null, lon: null, cityId: null };
      state.locStatus = { key: 'locUnknownCity', place: raw };
      state.mapMode = 'google';
      state.facilityReqSeq++;
      state.facilities = { status: 'idle', key: null, list: [], reason: '' };
      syncAreaSelect();
      invalidateResult();
      renderLocation();
      return;
    }
    $('cityInput').value = '';
    setCityArea(city);
  }

  function onAreaSelect() {
    if (state.running) return;
    var sel = $('areaSelect');
    var id = sel ? sel.value : '';
    var city = id ? cityById(id) : null;
    if (!city) {
      /* Placeholder chosen: clear a typed/picked area back to the neutral state (a GPS location stays). */
      if (state.location && state.location.kind !== 'gps') {
        state.location = null;
        state.locStatus = { key: 'locEmpty' };
        state.mapMode = 'google';
        state.facilityReqSeq++;
        state.facilities = { status: 'idle', key: null, list: [], reason: '' };
        invalidateResult();
        renderLocation();
      } else {
        syncAreaSelect();
      }
      return;
    }
    if ($('cityInput')) $('cityInput').value = '';
    setCityArea(city);
  }

  /* ---------- install (PWA) ---------- */
  function renderInstallHelp() {
    var host = $('installHelp');
    if (!host) return;
    host.innerHTML = '<div class="help-sheet" role="document">' +
      '<h2 id="installHelpTitle">' + esc(ui('installHelpTitle')) + '</h2>' +
      '<div class="help-block"><h3>' + ICONS.install + ' ' + esc(ui('installHelpChrome')) + '</h3><ol>' +
      '<li>' + esc(ui('installCh1')) + '</li><li>' + esc(ui('installCh2')) + '</li><li>' + esc(ui('installCh3')) + '</li></ol></div>' +
      '<div class="help-block"><h3>' + ICONS.share + ' ' + esc(ui('installHelpIos')) + '</h3><ol>' +
      '<li>' + esc(ui('installIos1')) + '</li><li>' + esc(ui('installIos2')) + '</li><li>' + esc(ui('installIos3')) + '</li></ol></div>' +
      '<p class="help-note">' + esc(ui('installHelpNote')) + '</p>' +
      '<p class="help-note">' + esc(ui('installHelpNoteNative')) + '</p>' +
      '<div class="help-actions"><button type="button" class="help-close" id="installHelpClose">' + esc(ui('installHelpClose')) + '</button></div>' +
      '</div>';
  }

  function openInstallHelp() {
    state.installHelpOpen = true;
    if (!state.lastFocus) state.lastFocus = document.activeElement;
    renderInstallHelp();
    $('installHelp').hidden = false;
    var b = $('installHelpClose');
    if (b) { try { b.focus(); } catch (e) {} }
  }

  function closeInstallHelp() {
    state.installHelpOpen = false;
    $('installHelp').hidden = true;
    if (state.lastFocus && state.lastFocus.focus) { try { state.lastFocus.focus(); } catch (e) {} }
  }

  function triggerInstall() {
    var p = state.installPrompt;
    if (p && typeof p.prompt === 'function') {
      state.installPrompt = null;   /* a deferred prompt can only be used once */
      try {
        var r = p.prompt();
        /* If Chrome rejects the prompt (expired event, policy, already installed) or reports an outcome
         * other than accepted / dismissed, never dead-end: open the manual Chrome / iPhone instructions.
         * A user dismissal is respected silently. Both the legacy userChoice promise and the prompt()
         * return value are watched because browsers differ in which one they provide. */
        var onChoice = function (choice) {
          if (choice && typeof choice === 'object' && choice.outcome && choice.outcome !== 'accepted' && choice.outcome !== 'dismissed') openInstallHelp();
        };
        var onReject = function () { openInstallHelp(); };
        if (p.userChoice && typeof p.userChoice.then === 'function') p.userChoice.then(onChoice, onReject);
        if (r && typeof r.then === 'function') r.then(onChoice, onReject);
        return;
      } catch (e) { /* fall through to manual instructions */ }
    }
    openInstallHelp();
  }

  /* ---------- static labels ---------- */
  function renderStatic() {
    $('skipLink').textContent = ui('inputTitle');
    $('pitch').textContent = ui('pitch');
    $('langLabel').textContent = ui('language');
    $('emergencyBtnText').textContent = ui('emergencyCall');
    $('emergencyBtn').setAttribute('aria-label', ui('emergencyCall'));
    $('installBtnText').textContent = ui('installPill');
    $('installBtn').setAttribute('aria-label', ui('installPill'));
    $('installCardTitle').textContent = ui('installCardTitle');
    $('installCardText').textContent = ui('installCardText');
    $('installGetBtn').textContent = ui('installGetBtn');
    $('heroBadge').textContent = ui('heroBadge');
    $('heroTitle').textContent = ui('heroTitle');
    $('heroSub').textContent = ui('heroSub');
    $('tileAgentsT').textContent = ui('tileAgentsT');
    $('tileAgentsS').textContent = ui('tileAgentsS');
    $('tileGpsT').textContent = ui('tileGpsT');
    $('tileGpsS').textContent = ui('tileGpsS');
    $('tileDeviceT').textContent = ui('tileDeviceT');
    $('tileDeviceS').textContent = ui('tileDeviceS');
    $('step1Tag').textContent = ui('step1Tag');
    $('locTitle').textContent = ui('locTitle');
    $('locDesc').textContent = ui('locDesc');
    $('gpsBtnText').textContent = ui('gpsBtn');
    $('cityLabel').textContent = ui('cityLabel');
    $('cityInput').setAttribute('placeholder', ui('cityPlaceholder'));
    $('cityInput').setAttribute('aria-label', ui('cityLabel'));
    $('cityUpdateBtn').textContent = ui('cityUpdate');
    $('step2Tag').textContent = ui('step2Tag');
    $('inputTitle').textContent = ui('inputTitle');
    $('symptomLabel').textContent = ui('inputTitle');
    $('symptomText').setAttribute('placeholder', ui('inputPlaceholder'));
    $('symLabel').textContent = ui('symLabel');
    $('examplesLabel').textContent = ui('examplesLabel');
    $('micBtnLabel').textContent = ui('micSay');
    $('micBtn').setAttribute('aria-label', state.listening ? ui('voiceStop') : ui('micSay'));
    $('sendBtnLabel').textContent = ui('sendBtnLabel');
    $('sendBtn').setAttribute('aria-label', ui('sendBtnLabel'));
    $('sendBtn').setAttribute('title', ui('sendBtnLabel'));
    $('voiceStopBtn').textContent = ui('voiceStop');
    syncSendState();
    $('qAge').textContent = ui('qAge');
    $('qDuration').textContent = ui('qDuration');
    $('qSeverity').textContent = ui('qSeverity');
    $('qPregnant').textContent = ui('qPregnant');
    $('checkBtnText').textContent = state.running ? ui('status_running') : ui('checkNow');
    $('resetBtn').textContent = ui('resetForm');
    $('answerHint').textContent = ui('answerHint');
    $('privacyLine').innerHTML = ICONS.shield + '<span>' + esc(ui('privacy')) + '</span>';
    $('footerPrivacy').textContent = 'HealthBridge AI \u00B7 ' + ui('printNote');
    $('traceTitle').textContent = ui('traceTitle');
    $('printDoBtn').textContent = ui('printDoPrint');
    if ($('printHint')) $('printHint').textContent = ui('printHint');
    $('printCloseBtn').textContent = ui('printClose');
    $('staleNotice').textContent = ui('staleNotice');
    renderPills();
    renderChips();
    renderSymptomChips();
    renderRoadmap();
    renderAreaSelect();
    renderLocation();
    if (state.installHelpOpen) renderInstallHelp();
    if (!state.listening && $('micBtn').hidden) setMicStatus('');
  }

  /* ---------- agent trace: 3 x 2 grid ---------- */
  function renderTrace(steps, statuses) {
    var list = $('agentTrace');
    list.innerHTML = steps.map(function (step, i) {
      var st = statuses[i] || 'pending';
      var toneCls = (step.tone === 'red' && (st === 'done' || st === 'skipped')) ? ' is-red' : '';
      var icon = st === 'done' ? '&#10003;' : (st === 'skipped' ? '&#8211;' : String(i + 1));
      var name = ui('agent_' + step.key);
      var statusLabel = ui('status_' + st);
      var out = (st === 'done' || st === 'skipped') ? '<p class="trace-out">' + esc(step.out) + '</p>' : '';
      return '<li class="trace-step is-' + st + toneCls + '" data-agent="' + step.key + '">' +
        '<div class="trace-head"><span class="trace-icon" aria-hidden="true">' + icon + '</span><span class="trace-status">' + esc(statusLabel) + '</span></div>' +
        '<p class="trace-name">' + esc((i + 1) + '. ' + name) + '</p>' + out +
        '</li>';
    }).join('');
  }

  /* ---------- result card rendering (banner-first; big Call 1122 first for Red) ---------- */
  function secOpen(iconKey, titleKey, extraClass) {
    return '<section class="res-section ' + (extraClass || '') + '"><h3><span class="sec-ico" aria-hidden="true">' + ICONS[iconKey] + '</span>' + esc(ui(titleKey)) + '</h3>';
  }
  function secClose() { return '</section>'; }

  function numberedList(list) {
    return '<ol class="check-list numbered">' + list.map(function (it, i) {
      return '<li><span class="num" aria-hidden="true">' + (i + 1) + '</span><span>' + esc(t(it)) + '</span></li>';
    }).join('') + '</ol>';
  }

  function bulletList(list, cls) {
    return '<ul class="check-list ' + (cls || '') + '">' + list.map(function (it) {
      return '<li><span>' + esc(t(it)) + '</span></li>';
    }).join('') + '</ul>';
  }

  function followAnswerText(res) {
    var ans = res.followUpAnswer;
    if (ans === 'better') return ui('afterBetter');
    if (ans === 'same') return ui('afterSame');
    if (res.baseRisk === 'green') return ui('afterWorseGY');
    if (res.baseRisk === 'yellow') return ui('afterWorseYR');
    return ui('afterWorseRR');
  }

  function whyList(res) {
    var why = [];
    if (res.overrideHit && res.baseRisk === 'red') {
      why = res.overrideReasons.map(t);
    } else {
      why = res.reasons.map(t);
    }
    if (res.escalated && res.followUpAnswer === 'worse') {
      why = why.concat([t(res.baseRisk === 'green' ? D.UI.afterWorseGY : D.UI.afterWorseYR)]);
    }
    return why;
  }

  function tagLabels(tags) {
    return (tags || []).map(function (tg) { return t(D.TAG_LABELS[tg] || { en: tg, rm: tg, ur: tg }); });
  }

  function aiCardHtml(res) {
    var llm = !!(res.ai && res.ai.mode === 'llm' && res.ai.summary);
    var h = ['<div class="ai-card" id="aiCard">'];
    h.push('<div class="ai-head"><span class="ai-title">' + esc(ui('aiCardTitle')) + '</span><span class="ai-badge' + (llm ? '' : ' offline') + '">' + esc(llm ? ui('aiBadgeOn') : ui('aiBadgeOff')) + '</span></div>');
    if (llm) {
      h.push('<p class="ai-summary" id="aiSummary">' + esc(ui('out_aiUnderstood') + ': ' + res.ai.summary) + '</p>');
      var tg = (res.ai.tags && res.ai.tags.length) ? res.ai.tags : res.tags;
      if (tg && tg.length) h.push('<p class="ai-tags">' + esc(ui('aiCardTags') + ': ' + tagLabels(tg).join(', ')) + '</p>');
    } else {
      /* Never claim the AI is on when it fell back; say specifically why when we know. */
      var reasonKey = (res.ai && res.ai.reason) ? ('aiCardOff_' + res.ai.reason) : '';
      var offMsg = (reasonKey && D.UI[reasonKey]) ? ui(reasonKey) : ui('aiCardOffline');
      h.push('<p class="ai-summary" id="aiSummary">' + esc(offMsg) + '</p>');
    }
    h.push('<p class="ai-note">' + esc(ui('aiCardNote')) + '</p>');
    h.push('</div>');
    return h.join('');
  }

  function buildResultHtml(res) {
    var risk = res.risk;
    var emergency = (risk === 'red');
    var place = locationPlace();
    var h = [];

    /* Red: nothing above the huge Call 1122 button except the header */
    if (emergency) {
      h.push('<a class="call-cta big-call" id="callNowBtn" href="tel:1122">' +
        '<span class="bc-main">' + ICONS.phone + '<span>' + esc(ui('bigCallText')) + '</span></span>' +
        '<span class="bc-sub">' + esc(ui('bigCallSub')) + '</span></a>');
    }

    h.push('<div class="risk-banner risk-' + risk + '">');
    h.push('<span class="risk-word"><span class="risk-dot" aria-hidden="true"></span>' + esc(ui('riskWord_' + risk)) + '</span>');
    h.push('<p class="risk-title">' + esc(ui('risk_' + risk)) + '</p>');
    h.push('<p class="risk-desc">' + esc(ui('riskDesc_' + risk)) + '</p>');
    h.push('</div>');

    h.push('<div class="result-body">');

    // Why this level
    var why = whyList(res);
    if (why.length) {
      h.push('<div class="why-box"><strong>' + esc(ui('whyLabel')) + '</strong><ul>' +
        why.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul></div>');
    }

    // AI understanding card (labelled offline dictionary mode when the AI layer was not reachable)
    h.push(aiCardHtml(res));

    // What to do now
    h.push(secOpen('now', 'secNow', emergency ? 'is-emergency' : ''));
    if (emergency) {
      h.push(numberedList(D.CONTENT.redDo));
    } else if (res.guidance && res.guidance.noMatch) {
      h.push('<p class="lead-line">' + esc(ui('noMatchText')) + '</p>');
    } else if (res.guidance) {
      res.guidance.intro.forEach(function (it) {
        if (it.title) h.push('<p class="lead-line">' + esc(t(it.title)) + '</p>');
        h.push('<p>' + esc(t(it.text)) + '</p>');
      });
      h.push(numberedList(res.guidance.do));
    }
    h.push(secClose());

    // What to watch for + return warnings (Green / Yellow with a source)
    if (!emergency && res.guidance && !res.guidance.noMatch) {
      h.push(secOpen('warn', 'secWatch', ''));
      h.push(bulletList(res.guidance.watch));
      h.push(secClose());
      h.push(secOpen('go', 'secBack', ''));
      h.push(bulletList(res.guidance.back));
      h.push(secClose());
    }

    // What not to do
    h.push(secOpen('avoid', 'secAvoid', 'is-avoid'));
    h.push(bulletList(emergency ? D.CONTENT.redAvoid : D.CONTENT.careAvoid, 'avoid'));
    h.push(secClose());

    // Where to go
    h.push(secOpen('go', 'secGo', emergency ? 'is-emergency' : ''));
    h.push('<p class="lead-line">' + esc(ui(emergency ? 'goRed' : (risk === 'yellow' ? 'goYellow' : 'goGreen'))) + '</p>');
    if (res.facilities.length) {
      var hasRealFac = res.facilities.some(function (f) { return f.source === 'osm'; });
      if (place) {
        var placeKey = hasRealFac ? 'facilityForReal' : (areaCity(state.location) ? 'facilityForCity' : 'facilityForUnknown');
        h.push('<p class="facility-place" id="facilityPlace">' + esc(fillTemplate(ui(placeKey), { place: place })) + '</p>');
      }
      h.push('<div class="facility-list">');
      res.facilities.forEach(function (f, fi) {
        var areaTxt = (place ? place + ' \u00B7 ' : '') + t(f.area);
        h.push('<div class="facility' + (emergency ? ' is-emergency' : '') + '"><span class="fac-type">' + esc(f.type) + '</span>' +
          '<div><p class="facility-name">' + esc(t(f.name)) + '</p><p class="facility-area">' + esc(areaTxt) + '</p>' +
          '<p class="facility-dir"><a class="map-link dir-link" id="facilityDir' + fi + '" target="_blank" rel="noopener noreferrer" href="' + esc(directionsHref(f, place)) + '">' + esc(ui('directions')) + '</a></p>' +
          '</div></div>');
      });
      h.push('</div>');
      if (hasRealFac) {
        h.push('<p class="facility-source" id="facilitySource">' + esc(ui('facilityDataSourceOsm')) + '</p>');
        h.push('<p class="near-note">' + esc(ui('realFacilityNote')) + '</p>');
      } else {
        h.push('<p class="demo-tag">' + esc(ui('demoFacility')) + '</p>');
      }
    }
    h.push(secClose());

    // What to carry
    h.push(secOpen('carry', 'secCarry', ''));
    h.push('<ul class="carry-list">' + D.CONTENT.carry.map(function (c) {
      return '<li>' + esc(t(c)) + '</li>';
    }).join('') + '</ul>');
    h.push(secClose());

    // Guideline source used
    h.push(secOpen('book', 'secSource', ''));
    if (res.noMatch) {
      h.push('<div class="source-box none"><p>' + esc(ui('noMatchText')) + '</p><p class="source-label">' + esc(ui('out_rag_none')) + '</p></div>');
    } else {
      res.sources.forEach(function (g) {
        h.push('<div class="source-box"><p class="source-title">' + esc(t(g.title)) + '</p><p>' + esc(t(g.text)) + '</p>' +
          '<p class="source-label">' + esc(t(g.source)) + '</p><p class="source-id">passage: ' + esc(g.id) + '</p></div>');
      });
    }
    h.push(secClose());

    // Follow-up
    h.push(secOpen('clock', 'secFollow', ''));
    h.push('<div class="follow-box">');
    h.push('<div class="follow-plan">');
    h.push('<div class="follow-item"><span class="follow-time">6h</span><p>' + esc(ui('follow6')) + '</p></div>');
    h.push('<div class="follow-item"><span class="follow-time">24h</span><p>' + esc(ui('follow24')) + '</p></div>');
    h.push('</div>');
    h.push('<p class="follow-demo-note">' + esc(ui('followDemo')) + '</p>');
    if (!res.followUpAnswer) {
      if (state.showFollowQuestion) {
        h.push('<div class="follow-question"><p>' + esc(ui('followQuestion')) + '</p><div class="follow-choice">' +
          '<button type="button" class="btn-choice" data-action="answer" data-answer="better">' + esc(ui('better')) + '</button>' +
          '<button type="button" class="btn-choice" data-action="answer" data-answer="same">' + esc(ui('same')) + '</button>' +
          '<button type="button" class="btn-choice" data-action="answer" data-answer="worse">' + esc(ui('worse')) + '</button>' +
          '</div></div>');
      } else {
        h.push('<div class="follow-actions"><button type="button" class="btn-secondary" data-action="simulate">' + esc(ui('simulateBtn')) + '</button></div>');
      }
    } else {
      var cls = res.escalated ? (' is-' + res.risk) : '';
      h.push('<p class="follow-result' + cls + '" tabindex="-1" id="followResult">' + esc(followAnswerText(res)) + '</p>');
      h.push('<div class="follow-actions"><button type="button" class="btn-secondary" data-action="simulate-again">' + esc(ui('simulateAgain')) + '</button></div>');
    }
    h.push('</div>');
    h.push(secClose());

    // Disclaimer (always visible inside the result card)
    h.push('<div class="disclaimer-box">' + ICONS.warn + '<span>' + esc(ui('disclaimer')) + '</span></div>');

    // Footer: share + formal report + stamp
    h.push('<div class="result-footer">' +
      '<button type="button" class="btn-secondary" data-action="share">' + ICONS.share + ' <span>' + esc(ui('shareBtn')) + '</span></button>' +
      '<button type="button" class="btn-primary" data-action="print">' + ICONS.print + ' <span>' + esc(ui('printBtn')) + '</span></button>' +
      '<span class="stamp">' + esc(formatNow()) + '</span></div>');

    h.push('</div>');
    return h.join('');
  }

  /* Finalization guarantee: the moment a result is shown, every agent card is re-rendered from that
   * exact result in its terminal state (Done / Skipped). No Working / Waiting state survives here,
   * whatever happened to timers, language switches or an earlier animation. */
  function finalizeTrace(res) {
    if (!res) return;
    var steps = buildTrace(res);
    renderTrace(steps, steps.map(function (s) { return s.status; }));
  }

  function renderResult(res) {
    finalizeTrace(res);
    var card = $('resultCard');
    card.innerHTML = buildResultHtml(res);
    if (state.lang === 'ur') {
      card.setAttribute('dir', 'rtl');
      card.setAttribute('lang', 'ur');
    } else {
      card.setAttribute('dir', 'ltr');
      card.setAttribute('lang', state.lang === 'rm' ? 'ur-Latn' : 'en');
    }
    $('resultSection').hidden = false;
    $('staleNotice').hidden = true;
    $('shareStatus').textContent = '';
    state.stale = false;
  }

  /* ---------- stale-result guard: edits clear the old result ---------- */
  function invalidateResult() {
    state.runSeq++;                 /* cancels any in-flight pipeline for the old input */
    if (state.running) setRunBusy(false);
    if (!state.result && !state.input) return;
    state.result = null;
    state.input = null;
    state.ai = null;
    state.followUpAnswer = null;
    state.showFollowQuestion = false;
    state.stale = true;
    $('resultSection').hidden = true;
    $('resultCard').innerHTML = '';
    $('traceCard').hidden = true;
    $('agentTrace').innerHTML = '';
    $('shareStatus').textContent = '';
    $('staleNotice').textContent = ui('staleNotice');
    $('staleNotice').hidden = false;
    if (!$('printView').hidden) closePrint();
  }

  /* ---------- share ---------- */
  function doShare() {
    var res = state.result;
    if (!res) return;
    var lines = ['HealthBridge AI: ' + ui('risk_' + res.risk)];
    if (res.ai && res.ai.mode === 'llm' && res.ai.summary) lines.push(ui('out_aiUnderstood') + ': ' + res.ai.summary);
    if (locationPlace()) lines.push(locationPlace());
    lines.push(ui(res.risk === 'red' ? 'goRed' : (res.risk === 'yellow' ? 'goYellow' : 'goGreen')));
    lines.push(ui('disclaimer'));
    lines.push('https://healthbridge-ai-kappa.vercel.app');
    var text = lines.join('\n');
    function feedback(msg) { $('shareStatus').textContent = msg || ''; }
    try {
      if (navigator.share) {
        navigator.share({ title: 'HealthBridge AI', text: text }).then(function () { feedback(''); }, function () { feedback(''); });
        return;
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { feedback(ui('shareCopied')); }, function () { feedback(ui('shareFailed')); });
        return;
      }
    } catch (e) {}
    feedback(ui('shareFailed'));
  }

  /* ---------- formal report view (in-page; print stylesheet prints the report only) ---------- */
  function printList(items) {
    if (!items.length) return '';
    return '<ul>' + items.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>';
  }

  function renderPrint(res) {
    var sheet = $('printSheet');
    var emergency = (res.risk === 'red');
    var place = locationPlace();
    var h = [];

    h.push('<h1 id="printHeading">' + esc(ui('printTitle')) + '</h1>');
    h.push('<p class="p-meta">' + esc(ui('printDate')) + ': ' + esc(formatNow()) + '</p>');

    /* optional patient name: stays in memory only, prints locally */
    h.push('<div class="p-name-row"><label for="reportNameInput">' + esc(ui('reportNameLabel')) + '</label>' +
      '<input id="reportNameInput" class="p-name-input" type="text" maxlength="60" autocomplete="off" placeholder="' + esc(ui('reportNamePlaceholder')) + '" value="' + esc(state.reportName || '') + '"></div>');
    h.push('<p class="p-name-line" id="printNameLine"' + (state.reportName ? '' : ' hidden') + '>' + esc(ui('printName')) + ': <span id="printNameValue">' + esc(state.reportName || '') + '</span></p>');

    h.push('<h2>' + esc(ui('printSymptoms')) + '</h2>');
    h.push('<p id="printSymptomsText">' + esc(res.input.text || ui('printSymptomsEmpty')) + '</p>');

    h.push('<h2>' + esc(ui('printAnswers')) + '</h2>');
    h.push('<ul>');
    h.push('<li>' + esc(ui('labelAge')) + ': ' + esc(res.input.ageGroup ? ui('opt_' + res.input.ageGroup) : ui('out_notSelected')) + '</li>');
    h.push('<li>' + esc(ui('labelDuration')) + ': ' + esc(res.input.duration ? ui('opt_' + res.input.duration) : ui('out_notSelected')) + '</li>');
    h.push('<li>' + esc(ui('labelSeverity')) + ': ' + esc(res.input.severity ? ui('opt_' + res.input.severity) : ui('out_notSelected')) + '</li>');
    var pregTxt = res.input.pregnant ? ui('opt_yes') : (res.input.pregnantRaw === 'no' ? ui('opt_no') : ui('out_notSelected'));
    h.push('<li>' + esc(ui('labelPregnant')) + ': ' + esc(pregTxt) + '</li>');
    h.push('</ul>');

    h.push('<h2>' + esc(ui('printPlace')) + '</h2>');
    h.push('<p id="printPlaceText">' + esc(place || ui('printPlaceNone')) + '</p>');

    h.push('<h2>' + esc(ui('printAI')) + '</h2>');
    if (res.ai && res.ai.mode === 'llm' && res.ai.summary) {
      h.push('<p id="printAIText">' + esc(res.ai.summary) + '</p>');
      if (res.ai.tags && res.ai.tags.length) h.push('<p>' + esc(ui('aiCardTags') + ': ' + tagLabels(res.ai.tags).join(', ')) + '</p>');
    } else {
      h.push('<p id="printAIText">' + esc(ui('printAINone')) + '</p>');
    }

    h.push('<h2>' + esc(ui('printRisk')) + '</h2>');
    var shortRisk = (res.risk === 'green') ? ui('nav_home') : (res.risk === 'yellow' ? ui('nav_yellow') : ui('nav_red'));
    h.push('<p><span class="p-risk">' + esc(ui('riskWord_' + res.risk)) + ' - ' + esc(shortRisk) + '</span></p>');
    h.push('<p>' + esc(ui('riskDesc_' + res.risk)) + '</p>');
    var why = whyList(res);
    if (why.length) h.push('<p><strong>' + esc(ui('printWhy')) + ':</strong> ' + esc(why.join(' ')) + '</p>');

    // What to do now
    var nowItems = [];
    if (emergency) {
      nowItems = D.CONTENT.redDo.map(t);
    } else if (res.noMatch) {
      nowItems = [ui('noMatchText')];
    } else if (res.guidance) {
      res.guidance.intro.forEach(function (it) {
        nowItems.push((it.title ? t(it.title) + ': ' : '') + t(it.text));
      });
      nowItems = nowItems.concat(res.guidance.do.map(t));
    }
    h.push('<h2>' + esc(ui('printNow')) + '</h2>' + printList(nowItems));

    if (!emergency && res.guidance && !res.guidance.noMatch) {
      h.push('<h2>' + esc(ui('secWatch')) + '</h2>' + printList(res.guidance.watch.map(t)));
      h.push('<h2>' + esc(ui('secBack')) + '</h2>' + printList(res.guidance.back.map(t)));
    }

    h.push('<h2>' + esc(ui('printAvoid')) + '</h2>' + printList((emergency ? D.CONTENT.redAvoid : D.CONTENT.careAvoid).map(t)));

    h.push('<h2>' + esc(ui('printGo')) + '</h2>');
    h.push('<p>' + esc(ui(emergency ? 'goRed' : (res.risk === 'yellow' ? 'goYellow' : 'goGreen'))) + '</p>');
    if (res.facilities.length) {
      var hasRealPrint = res.facilities.some(function (f) { return f.source === 'osm'; });
      h.push('<ul>' + res.facilities.map(function (f) {
        return '<li>' + esc(t(f.name)) + ' (' + esc(f.type) + ') - ' + esc((place ? place + ' \u00B7 ' : '') + t(f.area)) + '</li>';
      }).join('') + '</ul>');
      if (hasRealPrint) {
        h.push('<p class="p-source" id="printFacilitySource">' + esc(ui('facilityDataSourceOsm')) + '</p>');
        h.push('<p id="printFacilityNote">' + esc(ui('realFacilityNote')) + '</p>');
      } else {
        h.push('<p>' + esc(ui('demoFacility')) + '</p>');
      }
    }

    h.push('<h2>' + esc(ui('printCarry')) + '</h2>' + printList(D.CONTENT.carry.map(t)));

    h.push('<h2>' + esc(ui('printSource')) + '</h2>');
    if (res.noMatch) {
      h.push('<p class="p-source">' + esc(ui('printNoSource')) + '</p>');
    } else {
      res.sources.forEach(function (g) {
        h.push('<div class="p-source"><p><strong>' + esc(t(g.title)) + '</strong></p><p>' + esc(t(g.text)) + '</p>' +
          '<p>' + esc(t(g.source)) + ' (passage: ' + esc(g.id) + ')</p></div>');
      });
    }

    h.push('<h2>' + esc(ui('printFollow')) + '</h2>');
    h.push('<ul><li>' + esc(ui('follow6')) + '</li><li>' + esc(ui('follow24')) + '</li>' +
      (res.followUpAnswer ? '<li><strong>' + esc(followAnswerText(res)) + '</strong></li>' : '') + '</ul>');
    h.push('<p>' + esc(ui('followDemo')) + '</p>');

    h.push('<div class="p-disclaimer">' + esc(ui('disclaimer')) + '<br>' + esc(ui('printNote')) + '</div>');

    sheet.innerHTML = h.join('');
    if (state.lang === 'ur') {
      sheet.setAttribute('dir', 'rtl');
      sheet.setAttribute('lang', 'ur');
    } else {
      sheet.setAttribute('dir', 'ltr');
      sheet.setAttribute('lang', state.lang === 'rm' ? 'ur-Latn' : 'en');
    }
  }

  function openPrint() {
    if (!state.result) return;
    state.lastFocus = document.activeElement;
    renderPrint(state.result);
    $('printView').hidden = false;
    document.body.classList.add('printing');
    try { $('printDoBtn').focus(); } catch (e) {}
  }

  function closePrint() {
    $('printView').hidden = true;
    document.body.classList.remove('printing');
    if (state.lastFocus && state.lastFocus.focus) {
      try { state.lastFocus.focus(); } catch (e) {}
    }
  }

  /* ---------- voice input (Web Speech API, optional and failure-safe) ----------
   * Language mapping: English -> en-US (falls back to en-PK), Roman Urdu and Urdu -> ur-PK.
   * Every error code gets its own honest message. The microphone is prechecked with getUserMedia
   * when available (tracks stopped immediately). Continuous listening with live interim text;
   * auto-stops after ~4 seconds of silence or on a second tap / the Stop button.
   * No audio is stored or sent by this app; the browser's own speech recognition service does it. */
  var SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  var VOICE_SILENCE_MS = 4000;
  var voice = {
    active: false, starting: false, baseText: '', finalText: '', interimText: '',
    hadSpeech: false, retryDone: false, wantRetry: false, errorToShow: null, lastError: '',
    userStopped: false, silenceTimer: null, rec: null, lang: ''
  };

  function isBraveBrowser() {
    try { return !!(navigator.brave && typeof navigator.brave.isBrave === 'function'); } catch (e) { return false; }
  }

  function voiceLangFor(lang) {
    if (lang === 'en') return 'en-US';
    return 'ur-PK'; /* Roman Urdu and Urdu are spoken in Urdu */
  }

  function voiceFallbackLang(lang) {
    return (lang === 'en-US') ? 'en-PK' : 'en-US';
  }

  function voiceErrorKey(code) {
    switch (String(code || '')) {
      case 'not-allowed':
      case 'service-not-allowed': return 'micErrNotAllowed';
      case 'audio-capture': return 'micErrNoMic';
      case 'network': return 'micErrNetwork';
      case 'language-not-supported': return 'micErrLang';
      case 'no-speech': return 'micNoSpeech';
      case 'brave': return 'micErrBrave';
      case 'aborted': return '';
      default: return 'micErr';
    }
  }

  function showVoiceError(code) {
    var key = voiceErrorKey(code);
    if (!key) { setMicStatus(''); return; }
    setMicStatus(ui(key), true);
  }

  function isListeningUi(on) {
    var btn = $('micBtn');
    if (btn) {
      if (btn.classList) btn.classList.toggle('listening', !!on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.setAttribute('aria-label', on ? ui('voiceStop') : ui('micSay'));
    }
    var stop = $('voiceStopBtn');
    if (stop) stop.hidden = !on;
  }

  function clearVoiceSilenceTimer() {
    if (voice.silenceTimer) { clearTimeout(voice.silenceTimer); voice.silenceTimer = null; }
  }

  function armVoiceSilenceTimer() {
    clearVoiceSilenceTimer();
    if (!voice.active) return;
    voice.silenceTimer = setTimeout(function () {
      if (voice.active && voice.rec) { try { voice.rec.stop(); } catch (e) {} }
    }, VOICE_SILENCE_MS);
  }

  function resetVoiceSession() {
    voice.baseText = '';
    voice.finalText = '';
    voice.interimText = '';
    voice.hadSpeech = false;
    voice.retryDone = false;
    voice.wantRetry = false;
    voice.errorToShow = null;
    voice.lastError = '';
    voice.userStopped = false;
    voice.lang = '';
    voice.rec = null;
    clearVoiceSilenceTimer();
  }

  function voicePrecheck(cb) {
    /* Ask for the microphone first when supported, so permission and device problems are reported
     * accurately instead of as "no speech". The audio tracks are stopped immediately. */
    try {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') return cb(null);
      navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
        try {
          if (stream && stream.getTracks) stream.getTracks().forEach(function (tr) { try { tr.stop(); } catch (e) {} });
        } catch (e) {}
        cb(null);
      }, function (err) {
        var name = (err && err.name) ? String(err.name) : '';
        if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return cb('not-allowed');
        if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError' || name === 'NotReadableError' || name === 'TrackStartError') return cb('audio-capture');
        cb(null);
      });
    } catch (e) { cb(null); }
  }

  function finishVoiceAttempt() {
    clearVoiceSilenceTimer();
    voice.active = false;
    voice.starting = false;
    state.listening = false;
    state.recognition = null;
    var errToShow = voice.errorToShow;
    voice.errorToShow = null;
    if (voice.wantRetry && !voice.retryDone) {
      /* language-not-supported: retry once automatically with the fallback language */
      voice.wantRetry = false;
      voice.retryDone = true;
      startVoiceRecognition(voiceFallbackLang(voice.lang || 'en-US'));
      return;
    }
    voice.wantRetry = false;
    isListeningUi(false);
    var heard = (voice.finalText || '').trim();
    var lastErr = voice.lastError;
    voice.rec = null;
    if (errToShow) {
      showVoiceError(errToShow);
    } else if (heard) {
      setMicStatus(ui('micHeard'), false, true);
      highlightSendButton();
    } else if (lastErr === 'aborted' || voice.userStopped) {
      setMicStatus('');
    } else if (!voice.hadSpeech) {
      setMicStatus(ui('micNoSpeech'), true);
    } else {
      setMicStatus('');
    }
    resetVoiceSession();
  }

  function startVoiceRecognition(lang) {
    var rec;
    try { rec = new SpeechRec(); } catch (e) { isListeningUi(false); setMicStatus(ui('micOff'), true); resetVoiceSession(); return; }
    try {
      rec.lang = lang;
      rec.interimResults = true;
      rec.continuous = true;
      rec.maxAlternatives = 1;
    } catch (e) {}
    voice.lang = lang;
    voice.rec = rec;
    var finalSeen = {};
    rec.onstart = function () {
      voice.active = true;
      voice.starting = false;
      state.listening = true;
      state.recognition = rec;
      isListeningUi(true);
      setMicStatus(ui('micListening'));
      armVoiceSilenceTimer();
    };
    rec.onresult = function (ev) {
      try {
        var results = (ev && ev.results) ? ev.results : [];
        var startIdx = (ev && typeof ev.resultIndex === 'number') ? ev.resultIndex : 0;
        var interim = '', finalAdd = '';
        for (var i = startIdx; i < results.length; i++) {
          var res = results[i];
          var txt = (res && res[0] && res[0].transcript) ? String(res[0].transcript) : '';
          if (res && res.isFinal) {
            if (!finalSeen['i' + i]) { finalSeen['i' + i] = true; finalAdd += ' ' + txt; }
          } else {
            interim += ' ' + txt;
          }
        }
        finalAdd = finalAdd.replace(/\s+/g, ' ').trim();
        interim = interim.replace(/\s+/g, ' ').trim();
        if (finalAdd) {
          voice.finalText = ((voice.finalText || '') + ' ' + finalAdd).replace(/\s+/g, ' ').trim();
          voice.hadSpeech = true;
        }
        if (interim) voice.hadSpeech = true;
        voice.interimText = interim;
        var live = ((voice.finalText || '') + ' ' + (interim || '')).replace(/\s+/g, ' ').trim();
        var ta = $('symptomText');
        var base = voice.baseText || '';
        if (ta) {
          ta.value = live ? (base ? base + ' ' + live : live) : base;
          ta.removeAttribute('aria-invalid');
          syncSendState();
        }
        if (live) invalidateResult();
        armVoiceSilenceTimer();
      } catch (e) {}
    };
    rec.onerror = function (ev) {
      var code = (ev && ev.error) ? String(ev.error) : '';
      voice.lastError = code;
      if (code === 'aborted') return;
      if (code === 'language-not-supported' && !voice.retryDone) {
        voice.wantRetry = true;
        return;
      }
      if (code === 'no-speech') {
        /* only report "nothing heard" when nothing was heard in this session */
        if (!voice.hadSpeech) voice.errorToShow = 'no-speech';
        return;
      }
      voice.errorToShow = code;
    };
    rec.onend = function () {
      /* keep what was heard; drop leftover interim text that never became final */
      var ta = $('symptomText');
      if (ta) {
        var base = voice.baseText || '';
        var fin = (voice.finalText || '').trim();
        ta.value = fin ? (base ? base + ' ' + fin : fin) : base;
        syncSendState();
      }
      finishVoiceAttempt();
    };
    voice.active = true;
    voice.starting = true;
    state.listening = true;
    state.recognition = rec;
    isListeningUi(true);
    try { rec.start(); }
    catch (e) {
      voice.active = false; voice.starting = false; state.listening = false; state.recognition = null;
      isListeningUi(false);
      setMicStatus(ui('micErr'), true);
      resetVoiceSession();
    }
  }

  function stopVoiceListening() {
    voice.userStopped = true;
    if (voice.rec) { try { voice.rec.stop(); } catch (e) {} }
  }

  function setupVoice() {
    var btn = $('micBtn');
    if (!SpeechRec) {
      btn.hidden = true;
      return;
    }
    btn.hidden = false;
    btn.addEventListener('click', toggleVoice);
  }

  function toggleVoice() {
    if (state.running) return;
    if (state.listening || voice.starting) { stopVoiceListening(); return; }
    if (!SpeechRec) { setMicStatus(ui('micOff'), true); return; }
    if (isBraveBrowser()) {
      /* Brave exposes the API but blocks the speech service: say so before trying */
      setMicStatus(ui('micErrBrave'), true);
      return;
    }
    resetVoiceSession();
    voice.baseText = $('symptomText').value.trim();
    voice.starting = true;
    setMicStatus(ui('micChecking'));
    voicePrecheck(function (errCode) {
      voice.starting = false;
      if (errCode) { showVoiceError(errCode); return; }
      startVoiceRecognition(voiceLangFor(state.lang));
    });
  }

  /* ---------- pipeline running + live updates ---------- */
  function collectInput() {
    return {
      text: $('symptomText').value.trim(),
      ageGroup: state.answers.ageGroup,
      duration: state.answers.duration,
      severity: state.answers.severity,
      pregnant: state.answers.pregnant
    };
  }

  function refreshFromState(focusSelector) {
    if (!state.input) return;
    var res = analyze(state.input, state.ai);
    state.result = res;
    var steps = buildTrace(res);
    $('traceCard').hidden = false;
    renderTrace(steps, steps.map(function (s) { return s.status; }));
    renderResult(res);
    if (focusSelector) {
      var el = document.querySelector(focusSelector);
      if (el) {
        try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); }
        try { el.scrollIntoView({ block: 'nearest' }); } catch (e) {}
      }
    }
  }

  /* Busy state for the Check now / send controls. Always cleared before a result is shown. */
  function setRunBusy(busy) {
    state.running = !!busy;
    var cb = $('checkBtn'), sb = $('sendBtn');
    if (cb) cb.disabled = !!busy;
    if (sb) sb.setAttribute('aria-busy', busy ? 'true' : 'false');
    if ($('checkBtnText')) $('checkBtnText').textContent = busy ? ui('status_running') : ui('checkNow');
  }

  /* Phase 1 only: while the optional AI intake call is in flight the cards honestly show Working / Waiting
   * (there is no result yet). This state never survives the arrival of a result: renderResult() finalizes. */
  function renderPendingTrace(input) {
    var pendingSteps = buildTrace(analyze(input, llmUnavailable()));
    renderTrace(pendingSteps, pendingSteps.map(function (s, i) { return i === 0 ? 'running' : 'pending'; }));
  }

  async function runPipeline(animate) {
    var input = state.input;
    if (!input) return;
    var runId = ++state.runSeq;
    var traceCard = $('traceCard');
    var resultSection = $('resultSection');
    traceCard.hidden = false;
    $('staleNotice').hidden = true;

    if (!animate) {
      var preRes = analyze(input, state.ai);
      state.result = preRes;
      renderResult(preRes);          /* finalizes every agent card to Done / Skipped */
      return;
    }

    setRunBusy(true);
    renderPendingTrace(input);
    resultSection.hidden = true;
    scrollBelowHeader(traceCard);

    /* The optional AI intake call resolves within its 6 second cap and never rejects; catch anyway. */
    var ai = llmUnavailable();
    try { ai = await callLlm(input.text, state.lang); } catch (e) { ai = llmUnavailable(); }

    /* The input was edited, the form reset or a newer run started while waiting: discard this run quietly. */
    if (runId !== state.runSeq || state.input !== input) {
      if (runId === state.runSeq) setRunBusy(false);
      return;
    }

    state.ai = ai;
    state.pendingRerender = false;
    try {
      var res = analyze(input, state.ai);
      state.result = res;
      setRunBusy(false);
      /* No timer-driven step animation: the result and the terminal agent cards render together,
       * so no card can ever sit on Working / Waiting once the result banner is visible. */
      renderResult(res);
      var card = $('resultCard');
      try { card.focus({ preventScroll: true }); } catch (e) { card.focus(); }
      /* Land at the top of the result, just below the sticky header (Red still lands on the big Call 1122 button). */
      scrollBelowHeader(resultSection);
    } catch (e) {
      /* Last-resort guarantee: never leave the cards in a working state or the buttons disabled. */
      setRunBusy(false);
      try {
        var fb = analyze(input, llmUnavailable());
        state.result = fb;
        renderResult(fb);
      } catch (e2) {}
    }
  }

  function onCheck() {
    if (state.running) return;
    var input = collectInput();
    if (!input.text) {
      setMicStatus(ui('errNoText'), true);
      $('symptomText').setAttribute('aria-invalid', 'true');
      $('symptomText').focus();
      return;
    }
    $('symptomText').removeAttribute('aria-invalid');
    if (state.listening || voice.starting) stopVoiceListening();
    setMicStatus('');
    clearSendHighlight();
    state.input = input;
    state.ai = null;
    state.followUpAnswer = null;
    state.showFollowQuestion = false;
    runPipeline(true);
  }

  function resetForm() {
    state.runSeq++;                 /* cancels any in-flight pipeline */
    if (state.running) setRunBusy(false);
    if (state.listening || voice.starting) stopVoiceListening();
    $('symptomText').value = '';
    clearSendHighlight();
    syncSendState();
    state.answers = { ageGroup: null, duration: null, severity: null, pregnant: null };
    state.input = null;
    state.ai = null;
    state.result = null;
    state.followUpAnswer = null;
    state.showFollowQuestion = false;
    state.reportName = '';
    state.stale = false;
    renderPills();
    setMicStatus('');
    $('traceCard').hidden = true;
    $('resultSection').hidden = true;
    $('agentTrace').innerHTML = '';
    $('resultCard').innerHTML = '';
    $('shareStatus').textContent = '';
    $('staleNotice').hidden = true;
    if (!$('printView').hidden) closePrint();
    $('symptomText').focus();
  }

  /* ---------- language switching ---------- */
  function setLanguage(lang) {
    if (lang !== 'en' && lang !== 'rm' && lang !== 'ur') lang = 'en';
    state.lang = lang;
    document.documentElement.lang = (lang === 'ur') ? 'ur' : (lang === 'rm' ? 'ur-Latn' : 'en');
    document.documentElement.dir = (lang === 'ur') ? 'rtl' : 'ltr';
    $('langSelect').value = lang;
    if (state.listening && state.recognition) {
      try { state.recognition.stop(); } catch (e) {}
    }
    renderStatic();
    if (state.listening) setMicStatus(ui('micListening'));
    else if (state.running) setMicStatus(ui('status_running'));
    else setMicStatus('');
    if (state.input) {
      if (state.running) {
        state.pendingRerender = true;
        renderPendingTrace(state.input);
      } else {
        var res = analyze(state.input, state.ai);
        state.result = res;
        var steps = buildTrace(res);
        renderTrace(steps, steps.map(function (s) { return s.status; }));
        renderResult(res);
        if (!$('printView').hidden) renderPrint(res);
      }
    }
  }

  /* ---------- service worker (installable PWA; HTTPS only, localhost allowed for tests) ---------- */
  function setupServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    var secure = false;
    try {
      secure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    } catch (e) { secure = false; }
    if (!secure) return;
    var register = function () {
      try {
        navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(function () {});
      } catch (e) {}
    };
    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register);
  }

  /* ---------- events + init ---------- */
  function bindEvents() {
    $('langSelect').addEventListener('change', function () {
      setLanguage(this.value);
    });
    $('checkBtn').addEventListener('click', onCheck);
    $('sendBtn').addEventListener('click', onCheck);
    $('voiceStopBtn').addEventListener('click', stopVoiceListening);
    $('resetBtn').addEventListener('click', resetForm);
    $('symptomText').addEventListener('keydown', function (ev) {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
        ev.preventDefault();
        onCheck();
      }
    });
    $('symptomText').addEventListener('input', function () {
      if (this.value.trim()) {
        this.removeAttribute('aria-invalid');
        if ($('micStatus').classList.contains('is-error')) setMicStatus('');
      }
      clearSendHighlight();
      syncSendState();
      invalidateResult();
    });

    $('inputCard').addEventListener('click', function (ev) {
      var pill = closestEl(ev.target, '.pill');
      if (pill) {
        var key = pill.getAttribute('data-group');
        var val = pill.getAttribute('data-value');
        state.answers[key] = val;
        var host = $('pills-' + key);
        if (host) {
          Array.prototype.forEach.call(host.querySelectorAll('.pill'), function (b) {
            b.setAttribute('aria-pressed', b.getAttribute('data-value') === val ? 'true' : 'false');
          });
        }
        invalidateResult();
        return;
      }
      var chip = closestEl(ev.target, '.chip');
      if (chip && chip.hasAttribute('data-chip')) {
        var idx = Number(chip.getAttribute('data-chip'));
        var ex = D.EXAMPLES[idx];
        if (!ex) return;
        $('symptomText').value = t(ex.text);
        state.answers.ageGroup = ex.ageGroup;
        state.answers.duration = ex.duration;
        state.answers.severity = ex.severity;
        state.answers.pregnant = ex.pregnant;
        $('symptomText').removeAttribute('aria-invalid');
        setMicStatus('');
        renderPills();
        invalidateResult();
        return;
      }
      var symBtn = closestEl(ev.target, '.sym-chip');
      if (symBtn) {
        var symId = symBtn.getAttribute('data-sym');
        var preset = null;
        for (var i = 0; i < D.SYMPTOM_PRESETS.length; i++) { if (D.SYMPTOM_PRESETS[i].id === symId) { preset = D.SYMPTOM_PRESETS[i]; break; } }
        if (!preset) return;
        var ta = $('symptomText');
        var cur = ta.value.trim();
        var addTxt = t(preset.text);
        ta.value = cur ? (cur + ' ' + addTxt) : addTxt;
        ta.removeAttribute('aria-invalid');
        setMicStatus('');
        invalidateResult();
      }
    });

    $('resultCard').addEventListener('click', function (ev) {
      var btn = closestEl(ev.target, 'button[data-action]');
      if (!btn || !state.result) return;
      var action = btn.getAttribute('data-action');
      if (action === 'simulate') {
        state.showFollowQuestion = true;
        renderResult(state.result);
        var first = document.querySelector('#resultCard .btn-choice');
        if (first) { try { first.focus({ preventScroll: true }); } catch (e) { first.focus(); } }
      } else if (action === 'simulate-again') {
        state.followUpAnswer = null;
        state.showFollowQuestion = true;
        refreshFromState('#resultCard .btn-choice');
      } else if (action === 'answer') {
        state.followUpAnswer = btn.getAttribute('data-answer');
        state.showFollowQuestion = false;
        refreshFromState('#followResult');
      } else if (action === 'print') {
        openPrint();
      } else if (action === 'share') {
        doShare();
      }
    });

    $('printDoBtn').addEventListener('click', function () {
      /* window.print() opens the browser's own print dialog. It is deferred out of the click handler so
       * the report has finished painting first; the in-page report stays open and usable when the
       * dialog is dismissed or when a browser ignores window.print(). No beforeprint / afterprint
       * handler is registered, so nothing can wedge the page. */
      setTimeout(function () { try { window.print(); } catch (e) {} }, 60);
    });
    $('printCloseBtn').addEventListener('click', closePrint);
    $('printView').addEventListener('click', function (ev) {
      if (ev.target === $('printView')) closePrint();
    });
    $('printSheet').addEventListener('input', function (ev) {
      var tgt = ev.target;
      if (!tgt || tgt.id !== 'reportNameInput') return;
      state.reportName = String(tgt.value || '').replace(/[\r\n]+/g, ' ').slice(0, 60);
      var line = $('printNameLine');
      var val = $('printNameValue');
      if (line && val) {
        val.textContent = state.reportName;
        line.hidden = !state.reportName;
      }
    });

    $('gpsBtn').addEventListener('click', onGpsClick);
    $('cityUpdateBtn').addEventListener('click', onCityUpdate);
    $('areaSelect').addEventListener('change', onAreaSelect);
    $('cityInput').addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); onCityUpdate(); }
    });

    $('installBtn').addEventListener('click', triggerInstall);
    $('installGetBtn').addEventListener('click', triggerInstall);
    $('installHelp').addEventListener('click', function (ev) {
      if (ev.target === $('installHelp') || closestEl(ev.target, '#installHelpClose')) closeInstallHelp();
    });
    window.addEventListener('beforeinstallprompt', function (e) {
      try { e.preventDefault(); } catch (err) {}
      state.installPrompt = e;
    });
    window.addEventListener('appinstalled', function () {
      state.installPrompt = null;
      if (state.installHelpOpen) closeInstallHelp();
    });
    window.addEventListener('online', function () {
      if (state.location && hasCoordsFor(state.location)) loadRealFacilities(state.location);
      renderLocation();
    });
    window.addEventListener('offline', function () { renderLocation(); });

    document.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape') return;
      if (!$('installHelp').hidden) { closeInstallHelp(); return; }
      if (!$('printView').hidden) closePrint();
    });
  }

  function init() {
    var sel = $('langSelect');
    sel.innerHTML = D.LANGS.map(function (l) {
      return '<option value="' + l.code + '">' + esc(l.label) + '</option>';
    }).join('');
    sel.value = state.lang;
    bindEvents();
    setupVoice();
    renderStatic();
    setupServiceWorker();
  }

  window.HB_APP = {
    state: state,
    analyze: analyze,
    matchSymptoms: matchSymptoms,
    retrieve: retrieve,
    buildTrace: buildTrace,
    setLanguage: setLanguage,
    runPipeline: runPipeline,
    callLlm: callLlm,
    sanitizeLlmResponse: sanitizeLlmResponse,
    llmUnavailable: llmUnavailable,
    invalidateResult: invalidateResult,
    findCity: findCity,
    nearestCity: nearestCity,
    areaFacilities: areaFacilities,
    facilitiesForRisk: facilitiesForRisk,
    parseOverpassFacilities: parseOverpassFacilities,
    classifyFacility: classifyFacility,
    googleEmbedSrc: googleEmbedSrc,
    directionsHref: directionsHref,
    facilityKey: facilityKey,
    loadRealFacilities: loadRealFacilities,
    locationPlace: locationPlace,
    ui: ui,
    t: t
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
