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
    pendingRerender: false,
    listening: false,
    recognition: null,
    lastFocus: null
  };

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
        COMPILED.phrases.push({ tags: entry.tags, phrase: np, urdu: /[\u0600-\u06FF]/.test(np) });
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
    scored.sort(function (a, b) {
      return (b.score - a.score) || (RISK_RANK[b.g.risk] - RISK_RANK[a.g.risk]);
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

  function llmUnavailable() {
    return { mode: 'dictionary', tags: [], possibleEmergency: false, evidence: '', summary: '' };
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

  var LLM_BAD_SUMMARY = /(paracetamol|panadol|calpol|acetaminophen|ibuprofen|brufen|aspirin|disprin|antibiotic|amoxicillin|azithromycin|augmentin|metronidazole|flagyl|oral rehydration|\bors\b|tablet|capsule|syrup|injection|\bdose\b|dosage|\bmg\b|\bml\b|\bmcg\b|milligram|millilitre|milliliter|\bdawai\b|\bdawa\b|\bgoli\b|گولی|دوائی|دوا|تشخیص|diagnos|tashkhees|you have|you've got|suffering from|prescrib|prescription|typhoid|pneumonia|malaria|dengue|gastroenteritis|influenza|stroke|heart attack|diabetes|hypertension|migraine|anemia|anaemia|epilepsy|sepsis|appendicitis|covid|hepatitis|tuberculosis|no emergency|not an emergency|not emergency|nothing serious|not serious|you are fine|you're fine|all fine|harmless|do not worry|don't worry|\b\d+\s*(mg|ml|mcg|g|tablets?|capsules?|drops?)\b)/i;

  function sanitizeLlmResponse(data, rawText) {
    var fallback = llmUnavailable();
    if (!data || typeof data !== 'object') return fallback;
    if (data.configured !== true || data.available !== true) return fallback;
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
    if (!tags.length && !possibleEmergency && !summary) return fallback;
    return { mode: 'llm', tags: tags, possibleEmergency: possibleEmergency, evidence: evidence, summary: summary };
  }

  /* Calls the same-origin endpoint. Always resolves (never rejects) within the 6 second cap. */
  function callLlm(text, language) {
    var unavailable = llmUnavailable();
    try {
      if (typeof fetch !== 'function' || typeof AbortController !== 'function') return Promise.resolve(unavailable);
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return Promise.resolve(unavailable);
    } catch (e) { return Promise.resolve(unavailable); }
    var rawText = String(text || '');
    var controller = new AbortController();
    var timer = null;
    var timeoutPromise = new Promise(function (resolve) {
      timer = setTimeout(function () {
        try { controller.abort(); } catch (e) {}
        resolve(unavailable);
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
        if (!resp || !resp.ok) return unavailable;
        return resp.json().then(function (data) { return sanitizeLlmResponse(data, rawText); });
      }).catch(function () { return unavailable; });
    } catch (e) {
      requestPromise = Promise.resolve(unavailable);
    }
    return Promise.race([requestPromise, timeoutPromise]).then(function (r) {
      if (timer) clearTimeout(timer);
      return r || unavailable;
    }, function () {
      if (timer) clearTimeout(timer);
      return unavailable;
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

    /* Agent 5: Care Navigation Agent */
    var facilities = [];
    if (finalRisk === 'yellow') {
      facilities = D.FACILITIES.filter(function (f) { return f.type === 'BHU' || f.type === 'RHC'; });
    } else if (finalRisk === 'red') {
      facilities = D.FACILITIES.filter(function (f) { return f.type === 'THQ' || f.type === 'DHQ'; });
    }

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
        evidence: aiCtx.evidence || ''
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

  function setMicStatus(msg, isError) {
    var el = $('micStatus');
    el.textContent = msg || '';
    if (isError) el.classList.add('is-error'); else el.classList.remove('is-error');
  }

  /* ---------- static labels, pills, chips, roadmap ---------- */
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

  function renderRoadmap() {
    $('roadmapTag').textContent = ui('roadmapTag');
    $('roadmapTitle').textContent = ui('roadmapTitle');
    $('roadmapList').innerHTML = ['road1', 'road2', 'road3', 'road4'].map(function (k) {
      return '<li>' + esc(ui(k)) + '</li>';
    }).join('');
  }

  function renderStatic() {
    $('skipLink').textContent = ui('inputTitle');
    $('pitch').textContent = ui('pitch');
    $('langLabel').textContent = ui('language');
    $('emergencyBtnText').textContent = ui('emergencyCall');
    $('emergencyBtn').setAttribute('aria-label', ui('emergencyCall'));
    $('inputTitle').textContent = ui('inputTitle');
    $('symptomLabel').textContent = ui('inputTitle');
    $('symptomText').setAttribute('placeholder', ui('inputPlaceholder'));
    $('examplesLabel').textContent = ui('examplesLabel');
    $('micBtnLabel').textContent = ui('micSay');
    $('micBtn').setAttribute('aria-label', ui('micSay'));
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
    $('printCloseBtn').textContent = ui('printClose');
    renderPills();
    renderChips();
    renderRoadmap();
    if (!state.listening && $('micBtn').hidden) setMicStatus('');
  }

  /* ---------- agent trace rendering ---------- */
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
        '<span class="trace-icon" aria-hidden="true">' + icon + '</span>' +
        '<div><p class="trace-name">' + esc((i + 1) + '. ' + name) +
        '<span class="trace-status">' + esc(statusLabel) + '</span></p>' + out + '</div>' +
        '</li>';
    }).join('');
  }

  /* ---------- result card rendering ---------- */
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

  function buildResultHtml(res) {
    var risk = res.risk;
    var emergency = (risk === 'red');
    var h = [];

    h.push('<div class="risk-banner risk-' + risk + '">');
    h.push('<div class="risk-top"><span class="risk-word"><span class="risk-dot" aria-hidden="true"></span>' + esc(ui('riskWord_' + risk)) + '</span></div>');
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

    if (emergency) {
      h.push('<a class="call-cta" href="tel:1122">' + ICONS.phone + '<span>' + esc(ui('emergencyCall')) + '</span></a>');
    }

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
      h.push('<div class="facility-list">');
      res.facilities.forEach(function (f) {
        h.push('<div class="facility' + (emergency ? ' is-emergency' : '') + '"><span class="fac-type">' + esc(f.type) + '</span>' +
          '<div><p class="facility-name">' + esc(t(f.name)) + '</p><p class="facility-area">' + esc(t(f.area)) + '</p></div></div>');
      });
      h.push('</div>');
      h.push('<p class="demo-tag">' + esc(ui('demoFacility')) + '</p>');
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

    // Footer: print + stamp
    h.push('<div class="result-footer"><button type="button" class="btn-primary" data-action="print">' + ICONS.print + ' <span>' + esc(ui('printBtn')) + '</span></button>' +
      '<span class="stamp">' + esc(formatNow()) + '</span></div>');

    h.push('</div>');
    return h.join('');
  }

  function renderResult(res) {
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
  }

  /* ---------- clean print / save report view ---------- */
  function printList(items) {
    if (!items.length) return '';
    return '<ul>' + items.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>';
  }

  function renderPrint(res) {
    var sheet = $('printSheet');
    var emergency = (res.risk === 'red');
    var h = [];

    h.push('<h1 id="printHeading">' + esc(ui('printTitle')) + '</h1>');
    h.push('<p class="p-meta">' + esc(ui('printDate')) + ': ' + esc(formatNow()) + '</p>');

    h.push('<h2>' + esc(ui('printSymptoms')) + '</h2>');
    h.push('<p>' + esc(res.input.text || ui('printSymptomsEmpty')) + '</p>');

    h.push('<h2>' + esc(ui('printAnswers')) + '</h2>');
    h.push('<ul>');
    h.push('<li>' + esc(ui('labelAge')) + ': ' + esc(res.input.ageGroup ? ui('opt_' + res.input.ageGroup) : ui('out_notSelected')) + '</li>');
    h.push('<li>' + esc(ui('labelDuration')) + ': ' + esc(res.input.duration ? ui('opt_' + res.input.duration) : ui('out_notSelected')) + '</li>');
    h.push('<li>' + esc(ui('labelSeverity')) + ': ' + esc(res.input.severity ? ui('opt_' + res.input.severity) : ui('out_notSelected')) + '</li>');
    var pregTxt = res.input.pregnant ? ui('opt_yes') : (res.input.pregnantRaw === 'no' ? ui('opt_no') : ui('out_notSelected'));
    h.push('<li>' + esc(ui('labelPregnant')) + ': ' + esc(pregTxt) + '</li>');
    h.push('</ul>');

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
      h.push('<ul>' + res.facilities.map(function (f) {
        return '<li>' + esc(t(f.name)) + ' - ' + esc(t(f.area)) + '</li>';
      }).join('') + '</ul>');
      h.push('<p>' + esc(ui('demoFacility')) + '</p>');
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

  /* ---------- voice input (Web Speech API, optional and failure-safe) ---------- */
  var SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition || null;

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
    var btn = $('micBtn');
    if (state.listening && state.recognition) {
      try { state.recognition.stop(); } catch (e) {}
      return;
    }
    if (!SpeechRec) { setMicStatus(ui('micOff')); return; }
    var rec;
    try {
      rec = new SpeechRec();
    } catch (e) {
      btn.hidden = true;
      setMicStatus(ui('micOff'));
      return;
    }
    try {
      rec.lang = (state.lang === 'ur') ? 'ur-PK' : 'en-PK';
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;
    } catch (e) {}
    var baseText = $('symptomText').value.trim();
    rec.onstart = function () {
      state.listening = true;
      btn.classList.add('listening');
      btn.setAttribute('aria-pressed', 'true');
      setMicStatus(ui('micListening'));
    };
    rec.onresult = function (ev) {
      try {
        var txt = '';
        for (var i = 0; i < ev.results.length; i++) {
          txt += ev.results[i][0].transcript;
        }
        txt = txt.replace(/\s+/g, ' ').trim();
        if (txt) $('symptomText').value = (baseText ? baseText + ' ' : '') + txt;
      } catch (e) {}
    };
    rec.onerror = function (ev) {
      var code = (ev && ev.error) ? ev.error : '';
      if (code === 'no-speech') setMicStatus(ui('micNoSpeech'));
      else if (code === 'aborted') setMicStatus('');
      else setMicStatus(ui('micErr'));
    };
    rec.onend = function () {
      state.listening = false;
      state.recognition = null;
      btn.classList.remove('listening');
      btn.setAttribute('aria-pressed', 'false');
    };
    state.recognition = rec;
    try {
      rec.start();
    } catch (e) {
      state.recognition = null;
      state.listening = false;
      btn.classList.remove('listening');
      btn.setAttribute('aria-pressed', 'false');
      setMicStatus(ui('micErr'));
    }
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

  async function runPipeline(animate) {
    var input = state.input;
    var traceCard = $('traceCard');
    var resultSection = $('resultSection');
    traceCard.hidden = false;

    if (!animate) {
      var preRes = analyze(input, state.ai);
      state.result = preRes;
      var preSteps = buildTrace(preRes);
      renderTrace(preSteps, preSteps.map(function (s) { return s.status; }));
      renderResult(preRes);
      return;
    }

    state.running = true;
    $('checkBtn').disabled = true;
    $('checkBtnText').textContent = ui('status_running');

    /* Phase 1: dictionary intake is already computed; ask the optional AI intake now.
     * callLlm always resolves within the 6 second cap and never rejects. */
    var pendingSteps = buildTrace(analyze(input, llmUnavailable()));
    renderTrace(pendingSteps, pendingSteps.map(function (s, i) { return i === 0 ? 'running' : 'pending'; }));
    resultSection.hidden = true;
    try { traceCard.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {}

    var ai = await callLlm(input.text, state.lang);
    state.ai = ai;

    /* Phase 2: the existing pipeline, unchanged, on dictionary tags + validated AI tags */
    var res = analyze(input, state.ai);
    state.result = res;
    var steps = buildTrace(res);
    var statuses = steps.map(function () { return 'pending'; });
    renderTrace(steps, statuses);

    for (var i = 0; i < steps.length; i++) {
      statuses[i] = 'running';
      renderTrace(steps, statuses);
      await sleep(330);
      statuses[i] = steps[i].status;
      renderTrace(steps, statuses);
      await sleep(90);
    }

    state.running = false;
    $('checkBtn').disabled = false;
    $('checkBtnText').textContent = ui('checkNow');

    if (state.pendingRerender) {
      state.pendingRerender = false;
      res = analyze(state.input, state.ai);
      state.result = res;
      steps = buildTrace(res);
      renderTrace(steps, steps.map(function (s) { return s.status; }));
    }

    renderResult(res);
    var card = $('resultCard');
    try { card.focus({ preventScroll: true }); } catch (e) { card.focus(); }
    try { resultSection.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {}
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
    setMicStatus('');
    state.input = input;
    state.ai = null;
    state.followUpAnswer = null;
    state.showFollowQuestion = false;
    runPipeline(true);
  }

  function resetForm() {
    if (state.running) return;
    $('symptomText').value = '';
    state.answers = { ageGroup: null, duration: null, severity: null, pregnant: null };
    state.input = null;
    state.ai = null;
    state.result = null;
    state.followUpAnswer = null;
    state.showFollowQuestion = false;
    renderPills();
    setMicStatus('');
    $('traceCard').hidden = true;
    $('resultSection').hidden = true;
    $('agentTrace').innerHTML = '';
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
    if (state.running) setMicStatus(ui('status_running'));
    else if (!state.listening) setMicStatus('');
    if (state.input) {
      if (state.running) {
        state.pendingRerender = true;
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

  /* ---------- events + init ---------- */
  function bindEvents() {
    $('langSelect').addEventListener('change', function () {
      setLanguage(this.value);
    });
    $('checkBtn').addEventListener('click', onCheck);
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
        return;
      }
      var chip = closestEl(ev.target, '.chip');
      if (chip) {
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
      }
    });

    $('printDoBtn').addEventListener('click', function () {
      try { window.print(); } catch (e) {}
    });
    $('printCloseBtn').addEventListener('click', closePrint);
    $('printView').addEventListener('click', function (ev) {
      if (ev.target === $('printView')) closePrint();
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && !$('printView').hidden) closePrint();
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
    ui: ui,
    t: t
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
