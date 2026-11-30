// Ortak yardımcılar: Upstash Redis (REST), oturum, JSON
const crypto = require('crypto');

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const P = process.env.PDKS_PREFIX || 'pdks:';

async function call(path, body) {
  if (!URL_ || !TOKEN) throw new Error('Veritabanı bağlı değil (Upstash ortam değişkenleri yok).');
  const r = await fetch(URL_ + path, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok || j.error) throw new Error('Veritabanı hatası: ' + (j.error || r.status));
  return j;
}
async function redis(...cmd) { return (await call('', cmd)).result; }
async function pipeline(cmds) {
  const out = [];
  for (let i = 0; i < cmds.length; i += 400) {
    const j = await call('/pipeline', cmds.slice(i, i + 400));
    for (const x of j) { if (x.error) throw new Error('Veritabanı hatası: ' + x.error); out.push(x.result); }
  }
  return out;
}
async function getJson(key, def) {
  const v = await redis('GET', P + key);
  if (v == null) return def;
  try { return JSON.parse(v); } catch { return def; }
}
async function setJson(key, val) { return redis('SET', P + key, JSON.stringify(val)); }

function sha(s) { return crypto.createHash('sha256').update(s).digest('hex'); }
function rnd(n = 24) { return crypto.randomBytes(n).toString('hex'); }

async function auth(req) {
  const a = await getJson('auth', null);
  if (!a) return { ok: false, needSetup: true };
  const t = req.headers['x-pdks-token'] || '';
  if (t && t === sha(a.hash + ':' + a.salt + ':session')) return { ok: true, auth: a };
  return { ok: false };
}
function tokenFor(a) { return sha(a.hash + ':' + a.salt + ':session'); }

function body(req) {
  if (!req.body) return {};
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { return {}; } }
  return req.body;
}
function send(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}
function wrap(fn) {
  return async (req, res) => {
    try { await fn(req, res); }
    catch (e) { send(res, 500, { error: e.message || String(e) }); }
  };
}

// Hareket kayıtları: ay başına bir hash.  alan: "<personelNo>|<yyyy-MM-dd HH:mm:ss>"
const T_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
function monthKey(t) { return P + 'l:' + t.slice(0, 7); }
function months(from, to) {
  const out = [];
  let [y, m] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++; if (m > 12) { m = 1; y++; }
    if (out.length > 240) break;
  }
  return out;
}

module.exports = { redis, pipeline, getJson, setJson, sha, rnd, auth, tokenFor, body, send, wrap, monthKey, months, T_RE, P };
