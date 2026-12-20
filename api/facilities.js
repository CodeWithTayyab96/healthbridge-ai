'use strict';

/* HealthBridge AI - real nearby facility lookup via OpenStreetMap (Vercel serverless function).
 *
 * Node built-ins + global fetch only. No dependencies, no API key.
 *
 * Primary source: the public OpenStreetMap Overpass API (FOSSGIS), one 15 km query per selection with
 * a policy-compliant User-Agent and POST body. Public Overpass is often overloaded, so if it fails or
 * times out inside its slice of the budget this function falls back to OpenStreetMap Nominatim bounded
 * search (also free, no key, max 1 request/second, attribution OpenStreetMap contributors). Both are
 * OpenStreetMap data; the app labels it "Facility data: OpenStreetMap contributors".
 *
 * Why a proxy: CORS and rate-limit control. The browser sends only the chosen coordinates over a
 * same-origin POST; nothing is stored, cached or logged on the server: no coordinates, no symptom
 * text, no IP-linked records beyond the short in-memory rate-limit counter.
 *
 * The app itself does the distance sort, type labels and demo fallback. Real data is always labelled
 * "verify before travelling, data may be incomplete".
 */

var OVERPASS_ENDPOINTS = [
  { url: 'https://overpass-api.de/api/interpreter', method: 'POST' }
];
var NOMINATIM_SEARCH = 'https://nominatim.openstreetmap.org/search';
var NOMINATIM_TERMS = ['hospital', 'clinic'];
var NOMINATIM_GAP_MS = 1100;      /* Nominatim usage policy: at most 1 request per second */
var OVERPASS_USER_AGENT = 'HealthBridgeAI/1.0 (+https://healthbridge-ai-kappa.vercel.app)';
var RADIUS_M = 15000;
var MAX_ELEMENTS = 30;
var TOTAL_BUDGET_MS = 9000;       /* stays under the browser's 12 second cap and Vercel's function limit */
var OVERPASS_ATTEMPT_TIMEOUT_MS = 2600;
var NOMINATIM_ATTEMPT_TIMEOUT_MS = 3000;
var MAX_BODY_BYTES = 512;
var RATE_LIMIT = 30;
var RATE_WINDOW_MS = 60 * 1000;

var rateBuckets = new Map();

function rateLimited(ip) {
  var now = Date.now();
  if (rateBuckets.size > 5000) {
    rateBuckets.forEach(function (v, k) { if (now - v.start > RATE_WINDOW_MS) rateBuckets.delete(k); });
    if (rateBuckets.size > 5000) rateBuckets.clear();
  }
  var b = rateBuckets.get(ip);
  if (!b || (now - b.start) > RATE_WINDOW_MS) {
    rateBuckets.set(ip, { start: now, count: 1 });
    return false;
  }
  b.count += 1;
  return b.count > RATE_LIMIT;
}

function clientIp(req) {
  var h = (req && req.headers) || {};
  var fwd = h['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  var real = h['x-real-ip'];
  if (typeof real === 'string' && real.trim()) return real.trim();
  return 'unknown';
}

function requestHost(req) {
  var h = (req && req.headers) || {};
  var host = h['x-forwarded-host'] || h.host || '';
  return String(host).split(',')[0].trim().toLowerCase();
}

function isSameOrigin(req) {
  var host = requestHost(req);
  if (!host) return false;
  var h = req.headers || {};
  var origin = h.origin;
  if (typeof origin === 'string' && origin) {
    if (origin === 'null') return false;
    try { return new URL(origin).host.toLowerCase() === host; } catch (e) { return false; }
  }
  var referer = h.referer;
  if (typeof referer === 'string' && referer) {
    try { return new URL(referer).host.toLowerCase() === host; } catch (e) { return false; }
  }
  var site = h['sec-fetch-site'];
  return typeof site === 'string' && site.toLowerCase() === 'same-origin';
}

function readBody(req) {
  return new Promise(function (resolve) {
    if (!req) return resolve({ ok: false });
    if (req.body !== undefined && req.body !== null) {
      if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return resolve({ ok: true, value: req.body });
      var str = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body);
      if (str.length > MAX_BODY_BYTES) return resolve({ ok: false, tooLarge: true });
      try { return resolve({ ok: true, value: JSON.parse(str) }); } catch (e) { return resolve({ ok: false }); }
    }
    if (typeof req.on !== 'function') return resolve({ ok: false });
    var chunks = [];
    var size = 0;
    var done = false;
    function finish(result) { if (!done) { done = true; resolve(result); } }
    req.on('data', function (c) {
      if (done) return;
      var buf = Buffer.isBuffer(c) ? c : Buffer.from(String(c));
      size += buf.length;
      if (size > MAX_BODY_BYTES) { finish({ ok: false, tooLarge: true }); return; }
      chunks.push(buf);
    });
    req.on('end', function () {
      try { finish({ ok: true, value: JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') }); }
      catch (e) { finish({ ok: false }); }
    });
    req.on('error', function () { finish({ ok: false }); });
  });
}

function sendJson(res, status, obj) {
  if (res.headersSent) { try { res.end(); } catch (e) {} return; }
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(obj));
}

function buildQuery(lat, lon) {
  var la = Number(lat).toFixed(5), lo = Number(lon).toFixed(5);
  var kinds = ['hospital', 'clinic', 'doctors', 'healthcare'];
  var parts = kinds.map(function (k) {
    return 'nwr["amenity"="' + k + '"](around:' + RADIUS_M + ',' + la + ',' + lo + ');';
  }).join('');
  return '[out:json][timeout:8];(' + parts + ');out center tags ' + MAX_ELEMENTS + ';';
}

function pickTags(tags) {
  if (!tags || typeof tags !== 'object') return {};
  var out = {};
  var keys = ['name', 'name:en', 'name:ur', 'amenity', 'healthcare', 'opening_hours'];
  for (var i = 0; i < keys.length; i++) {
    var v = tags[keys[i]];
    if (typeof v === 'string' && v.trim()) out[keys[i]] = v.trim().slice(0, 120);
  }
  return out;
}

/* Trim the Overpass payload to the fields the app uses. Named places only, at most MAX_ELEMENTS. */
function cleanElements(elements) {
  var out = [];
  if (!Array.isArray(elements)) return out;
  for (var i = 0; i < elements.length && out.length < MAX_ELEMENTS; i++) {
    var e = elements[i];
    if (!e || typeof e !== 'object') continue;
    var tags = pickTags(e.tags);
    if (!tags.name && !tags['name:en'] && !tags['name:ur']) continue;
    var lat = Number(e.lat != null ? e.lat : (e.center && e.center.lat));
    var lon = Number(e.lon != null ? e.lon : (e.center && e.center.lon));
    if (!isFinite(lat) || !isFinite(lon)) continue;
    out.push({
      type: typeof e.type === 'string' ? e.type : '',
      id: e.id,
      lat: lat,
      lon: lon,
      tags: tags
    });
  }
  return out;
}

async function queryEndpoint(ep, q, timeoutMs) {
  var controller = new AbortController();
  var timer = setTimeout(function () { try { controller.abort(); } catch (e) {} }, timeoutMs);
  try {
    var isPost = ep.method === 'POST';
    var headers = { 'Accept': 'application/json', 'User-Agent': OVERPASS_USER_AGENT };
    var opts = { method: ep.method, headers: headers, signal: controller.signal };
    if (isPost) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      opts.body = 'data=' + encodeURIComponent(q);
    }
    var url = isPost ? ep.url : (ep.url + '?data=' + encodeURIComponent(q));
    var resp = await fetch(url, opts);
    if (!resp) return { ok: false, reason: 'unavailable' };
    if (!resp.ok) return { ok: false, reason: resp.status === 429 ? 'rate_limited' : (resp.status === 408 ? 'timeout' : 'unavailable'), status: resp.status };
    var data = await resp.json();
    if (!data || !Array.isArray(data.elements)) return { ok: false, reason: 'invalid_output' };
    var elements = cleanElements(data.elements);
    if (!elements.length && data.elements.length > 0) return { ok: true, elements: [] };
    return { ok: true, elements: elements };
  } catch (e) {
    var aborted = e && (e.name === 'AbortError' || e.code === 'ABORT_ERR');
    return { ok: false, reason: aborted ? 'timeout' : 'unavailable' };
  } finally {
    clearTimeout(timer);
  }
}

function nominatimViewbox(lat, lon) {
  var dLat = (RADIUS_M / 1000) / 111.0;
  var cos = Math.max(0.2, Math.cos(lat * Math.PI / 180));
  var dLon = (RADIUS_M / 1000) / (111.0 * cos);
  return [lon - dLon, lat + dLat, lon + dLon, lat - dLat].map(function (v) { return v.toFixed(5); }).join(',');
}

function radialKm(lat1, lon1, lat2, lon2) {
  var R = 6371, toR = Math.PI / 180;
  var dLat = (lat2 - lat1) * toR, dLon = (lon2 - lon1) * toR;
  var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * toR) * Math.cos(lat2 * toR) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/* Parse Nominatim jsonv2 results into the same trimmed element shape as Overpass. Only real health
 * places (amenity hospital/clinic/doctors or healthcare) are kept; pharmacies etc. are dropped.
 * The bounded viewbox is a square whose corners reach ~21 km, so results are also filtered to the
 * 15 km straight-line radius around the selected point. */
function nominatimElements(arr, baseLat, baseLon) {
  var out = [];
  if (!Array.isArray(arr)) return out;
  var hasBase = typeof baseLat === 'number' && typeof baseLon === 'number' && isFinite(baseLat) && isFinite(baseLon);
  var accepted = ['hospital', 'clinic', 'doctors', 'healthcare', 'health_centre', 'doctor'];
  for (var i = 0; i < arr.length && out.length < MAX_ELEMENTS; i++) {
    var r = arr[i];
    if (!r || typeof r !== 'object') continue;
    var cat = String(r.category || '').toLowerCase();
    var typ = String(r.type || '').toLowerCase();
    var extra = r.extratags || {};
    var hc = typeof extra.healthcare === 'string' ? extra.healthcare.toLowerCase() : '';
    var isHealth = (cat === 'amenity' && accepted.indexOf(typ) !== -1 && typ !== 'healthcare') ||
      cat === 'healthcare' || accepted.indexOf(hc) !== -1;
    if (!isHealth) continue;
    var lat = Number(r.lat), lon = Number(r.lon);
    if (!isFinite(lat) || !isFinite(lon)) continue;
    if (hasBase && radialKm(baseLat, baseLon, lat, lon) > (RADIUS_M / 1000) + 0.05) continue;
    var name = String(r.name || '').trim();
    if (!name && typeof r.display_name === 'string') name = r.display_name.split(',')[0].trim();
    if (!name) continue;
    var tags = { name: name.slice(0, 120) };
    var amenity = cat === 'amenity' ? typ : (typeof extra.amenity === 'string' ? extra.amenity : '');
    if (amenity) tags.amenity = amenity.slice(0, 40);
    if (hc) tags.healthcare = hc.slice(0, 40);
    if (typeof extra.opening_hours === 'string' && extra.opening_hours.trim()) tags.opening_hours = extra.opening_hours.trim().slice(0, 120);
    out.push({ type: String(r.osm_type || ''), id: r.osm_id, lat: lat, lon: lon, tags: tags });
  }
  return out;
}

async function nominatimLookup(lat, lon, deadline) {
  var viewbox = nominatimViewbox(lat, lon);
  var elements = [];
  var anyOk = false;
  var last = { ok: false, reason: 'unavailable' };
  for (var i = 0; i < NOMINATIM_TERMS.length; i++) {
    if (i > 0) {
      var wait = Math.min(NOMINATIM_GAP_MS, Math.max(0, deadline - Date.now() - 400));
      if (wait > 0) await new Promise(function (r) { setTimeout(r, wait); });
    }
    var remaining = deadline - Date.now();
    if (remaining < 500) break;
    var controller = new AbortController();
    var timer = setTimeout(function () { try { controller.abort(); } catch (e) {} }, Math.min(NOMINATIM_ATTEMPT_TIMEOUT_MS, remaining));
    var params = new URLSearchParams({
      format: 'jsonv2', q: NOMINATIM_TERMS[i], viewbox: viewbox, bounded: '1',
      limit: '25', addressdetails: '0', extratags: '1', 'accept-language': 'en'
    });
    try {
      var resp = await fetch(NOMINATIM_SEARCH + '?' + params.toString(), {
        method: 'GET',
        headers: { 'Accept': 'application/json', 'User-Agent': OVERPASS_USER_AGENT },
        signal: controller.signal
      });
      if (resp && resp.ok) {
        var data = await resp.json();
        anyOk = true;
        elements = elements.concat(nominatimElements(data, lat, lon));
      } else {
        var status = resp ? resp.status : 0;
        last = { ok: false, reason: status === 429 ? 'rate_limited' : (status === 408 ? 'timeout' : 'unavailable'), status: status };
        if (status === 403 || status === 400) break;
      }
    } catch (e) {
      var aborted = e && (e.name === 'AbortError' || e.code === 'ABORT_ERR');
      last = { ok: false, reason: aborted ? 'timeout' : 'unavailable' };
    } finally {
      clearTimeout(timer);
    }
  }
  if (anyOk) return { ok: true, elements: elements.slice(0, MAX_ELEMENTS) };
  return last;
}

async function lookupFacilities(lat, lon) {
  var start = Date.now();
  var deadline = start + TOTAL_BUDGET_MS;
  var q = buildQuery(lat, lon);
  var last = { ok: false, reason: 'unavailable' };
  for (var i = 0; i < OVERPASS_ENDPOINTS.length; i++) {
    var remaining = deadline - Date.now();
    if (remaining < 500) break;
    var timeout = Math.max(500, Math.min(OVERPASS_ATTEMPT_TIMEOUT_MS, remaining));
    var r = await queryEndpoint(OVERPASS_ENDPOINTS[i], q, timeout);
    if (r.ok) return r;
    last = r;
  }
  /* Overpass failed/timed out: real OpenStreetMap facilities via Nominatim bounded search. */
  var nom = await nominatimLookup(lat, lon, deadline);
  if (nom.ok) return nom;
  return nom.reason ? nom : last;
}

async function handler(req, res) {
  try {
    var method = String((req && req.method) || 'GET').toUpperCase();
    if (method === 'GET' || method === 'HEAD') {
      if (method === 'HEAD') {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end();
        return;
      }
      return sendJson(res, 200, { configured: true, source: 'openstreetmap' });
    }
    if (method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return sendJson(res, 405, { error: 'method_not_allowed' });
    }
    if (!isSameOrigin(req)) return sendJson(res, 403, { error: 'forbidden' });
    if (rateLimited(clientIp(req))) return sendJson(res, 200, { available: false, reason: 'rate_limited' });

    var read = await readBody(req);
    if (!read.ok) return sendJson(res, read.tooLarge ? 413 : 400, { error: read.tooLarge ? 'body_too_large' : 'invalid_json' });
    var body = read.value;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return sendJson(res, 400, { error: 'invalid_request' });
    var keys = Object.keys(body);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i] !== 'lat' && keys[i] !== 'lon') return sendJson(res, 400, { error: 'invalid_request' });
    }
    var lat = Number(body.lat), lon = Number(body.lon);
    if (!isFinite(lat) || !isFinite(lon) || typeof body.lat === 'boolean' || typeof body.lon === 'boolean' ||
        lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      return sendJson(res, 400, { error: 'invalid_coordinates' });
    }

    var result = await lookupFacilities(lat, lon);
    if (!result || !result.ok) {
      var out = { available: false, reason: (result && result.reason) || 'unavailable' };
      return sendJson(res, 200, out);
    }
    return sendJson(res, 200, {
      available: true,
      source: 'openstreetmap',
      attribution: 'OpenStreetMap contributors',
      elements: result.elements
    });
  } catch (e) {
    /* Never log coordinates or upstream details. Clean fallback signal only. */
    return sendJson(res, 200, { available: false, reason: 'unavailable' });
  }
}

module.exports = handler;
module.exports._internals = {
  buildQuery: buildQuery,
  cleanElements: cleanElements,
  nominatimElements: nominatimElements,
  nominatimViewbox: nominatimViewbox,
  radialKm: radialKm,
  lookupFacilities: lookupFacilities,
  rateBuckets: rateBuckets,
  DEFAULT_ENDPOINT: OVERPASS_ENDPOINTS[0].url
};
