// Datenspeicher des Servers (Trophäen, Clubs, Chat, Darts-Profil, Spielzeit, Wochenturnier, Bug-Meldungen, Kennzahlen).
//
// Gespeichert wird in deiner Firebase-Datenbank (Firestore) – der Server meldet sich dort mit einem
// Dienstkonto an (Render-Umgebungsvariable FIREBASE_SERVICE_ACCOUNT = Inhalt der JSON-Schlüsseldatei).
// Ohne Dienstkonto speichert der Server in einer Datei (data/store.json) – gut zum Testen, aber auf Render
// geht die Datei bei jedem Neustart verloren.
//
// Damit nichts laggt und keine Kosten entstehen, hält der Server alle Daten im Arbeitsspeicher und schreibt
// Änderungen gesammelt zurück: Wichtiges (Trophäen, Clubs, Chat) nach wenigen Sekunden, Spielzeit-Zähler
// höchstens alle 5 Minuten pro Spieler. Vor einem Neustart (SIGTERM) wird alles gespeichert.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// ---------- Firestore-REST: Werte umwandeln ----------
function enc(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) && Math.abs(v) < 2 ** 53 ? { integerValue: String(v) } : { doubleValue: Number.isFinite(v) ? v : 0 };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(enc) } };
  if (typeof v === 'object') return { mapValue: { fields: encFields(v) } };
  return { nullValue: null };
}
function encFields(o) {
  const f = {};
  for (const k of Object.keys(o)) if (o[k] !== undefined) f[k] = enc(o[k]);
  return f;
}
function dec(v) {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return Date.parse(v.timestampValue);
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(dec);
  if ('mapValue' in v) return decFields(v.mapValue.fields || {});
  if ('referenceValue' in v) return v.referenceValue;
  if ('geoPointValue' in v) return v.geoPointValue;
  return null;
}
function decFields(f) {
  const o = {};
  for (const k of Object.keys(f || {})) o[k] = dec(f[k]);
  return o;
}

// Dienstkonto lesen (JSON direkt oder base64)
function parseServiceAccount(raw) {
  raw = String(raw || '').trim();
  if (!raw) return null;
  let txt = raw;
  if (!raw.startsWith('{')) { try { txt = Buffer.from(raw, 'base64').toString('utf8'); } catch (_) { return null; } }
  try {
    const sa = JSON.parse(txt);
    if (!sa.client_email || !sa.private_key || !sa.project_id) return null;
    sa.private_key = String(sa.private_key).replace(/\\n/g, '\n');
    return sa;
  } catch (_) { return null; }
}

function createFirestore(sa, fetchFn) {
  const base = `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents`;
  let tok = null; // { value, until }
  const b64u = (b) => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  async function token() {
    if (tok && Date.now() < tok.until) return tok.value;
    const now = Math.floor(Date.now() / 1000);
    const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const body = b64u(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform', aud: sa.token_uri || 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
    const sig = crypto.sign('RSA-SHA256', Buffer.from(head + '.' + body), sa.private_key);
    const r = await fetchFn(sa.token_uri || 'https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + head + '.' + body + '.' + b64u(sig),
    });
    if (!r.ok) throw new Error('Dienstkonto-Anmeldung fehlgeschlagen: ' + r.status + ' ' + (await r.text()).slice(0, 200));
    const j = await r.json();
    tok = { value: j.access_token, until: Date.now() + (Number(j.expires_in || 3600) - 120) * 1000 };
    return tok.value;
  }
  async function call(url, opts = {}) {
    const r = await fetchFn(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: 'Bearer ' + (await token()), 'Content-Type': 'application/json' } });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('Firestore ' + r.status + ' ' + (await r.text()).slice(0, 300));
    return r.json();
  }
  const docName = (col, id) => `projects/${sa.project_id}/databases/(default)/documents/${col}/${encodeURIComponent(id)}`;
  return {
    project: sa.project_id,
    token,
    async list(col) {
      const out = new Map();
      let pageToken = '';
      do {
        const j = await call(`${base}/${col}?pageSize=300${pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''}`);
        if (!j) break;
        for (const d of j.documents || []) out.set(decodeURIComponent(d.name.split('/').pop()), decFields(d.fields));
        pageToken = j.nextPageToken || '';
      } while (pageToken);
      return out;
    },
    async get(col, id) {
      const j = await call(`${base}/${col}/${encodeURIComponent(id)}`);
      return j ? decFields(j.fields) : null;
    },
    async commit(writes) {
      for (let i = 0; i < writes.length; i += 400) {
        const chunk = writes.slice(i, i + 400).map((w) => (w.del ? { delete: docName(w.col, w.id) } : { update: { name: docName(w.col, w.id), fields: encFields(w.doc) } }));
        await call(`${base}:commit`, { method: 'POST', body: JSON.stringify({ writes: chunk }) });
      }
    },
    // Anzahl der Konten in Firebase Authentication (für die Chef-Übersicht)
    async countAccounts() {
      const r = await fetchFn(`https://identitytoolkit.googleapis.com/v1/projects/${sa.project_id}/accounts:query`, {
        method: 'POST', headers: { Authorization: 'Bearer ' + (await token()), 'Content-Type': 'application/json' },
        body: JSON.stringify({ returnUserInfo: false }),
      });
      if (!r.ok) throw new Error('Konten nicht zählbar: ' + r.status);
      const j = await r.json();
      return Number(j.recordsCount || 0);
    },
  };
}

// ---------- Speicher mit Zwischenspeicher ----------
// cols: Sammlungen, die beim Start komplett geladen werden. Andere (z. B. Bug-Bilder) nur einzeln auf Anfrage.
function createStore(opts = {}) {
  const fetchFn = opts.fetch || ((...a) => fetch(...a));
  const sa = opts.serviceAccount !== undefined ? opts.serviceAccount : parseServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT);
  const file = opts.file !== undefined ? opts.file : path.join(__dirname, 'data', 'store.json');
  const cols = opts.cols || [];
  const fsdb = sa ? createFirestore(sa, fetchFn) : null;
  const backend = fsdb ? 'firestore' : file ? 'file' : 'memory';
  const URGENT_MS = opts.urgentMs != null ? opts.urgentMs : 3000;
  const LAZY_MS = opts.lazyMs != null ? opts.lazyMs : 5 * 60e3;
  const data = new Map(cols.map((c) => [c, new Map()]));
  const dirty = new Map(); // "col/id" -> { col, id, due }
  const remote = new Map(); // nicht zwischengespeicherte Sammlung -> Map (nur Datei/Speicher-Betrieb)
  let ready = false, lastError = null, writes = 0, flushing = false, timer = null;

  const map = (col) => { if (!data.has(col)) data.set(col, new Map()); return data.get(col); };

  async function load() {
    try {
      if (fsdb) {
        for (const c of cols) data.set(c, await fsdb.list(c));
      } else if (file && fs.existsSync(file)) {
        const j = JSON.parse(fs.readFileSync(file, 'utf8'));
        for (const c of Object.keys(j.cols || {})) data.set(c, new Map(Object.entries(j.cols[c])));
        for (const c of Object.keys(j.remote || {})) remote.set(c, new Map(Object.entries(j.remote[c])));
      }
      ready = true;
    } catch (e) {
      lastError = e.message;
      console.error('Speicher konnte nicht geladen werden:', e.message);
      ready = true; // trotzdem weiterlaufen (leer), damit die Seite funktioniert
    }
    schedule();
    return backend;
  }

  function mark(col, id, urgent) {
    const k = col + '/' + id, due = Date.now() + (urgent ? URGENT_MS : LAZY_MS);
    const e = dirty.get(k);
    if (!e || due < e.due) dirty.set(k, { col, id, due });
    schedule();
  }
  function schedule() {
    if (timer) return;
    let next = Infinity;
    for (const e of dirty.values()) next = Math.min(next, e.due);
    if (next === Infinity) return;
    timer = setTimeout(() => { timer = null; flush(false).catch(() => {}); }, Math.max(200, next - Date.now()));
    if (timer.unref) timer.unref();
  }

  async function flush(all) {
    if (flushing) return;
    flushing = true;
    try {
      const t = Date.now();
      const due = [...dirty.values()].filter((e) => all || e.due <= t);
      if (!due.length) return;
      for (const e of due) dirty.delete(e.col + '/' + e.id);
      if (fsdb) {
        const w = due.map((e) => { const d = map(e.col).get(e.id); return d ? { col: e.col, id: e.id, doc: d } : { col: e.col, id: e.id, del: true }; });
        try { await fsdb.commit(w); writes += w.length; lastError = null; }
        catch (err) { lastError = err.message; console.error('Speichern fehlgeschlagen:', err.message); for (const e of due) mark(e.col, e.id, true); }
      } else if (file) {
        try {
          fs.mkdirSync(path.dirname(file), { recursive: true });
          const out = { cols: {}, remote: {} };
          for (const [c, m] of data) out.cols[c] = Object.fromEntries(m);
          for (const [c, m] of remote) out.remote[c] = Object.fromEntries(m);
          fs.writeFileSync(file + '.tmp', JSON.stringify(out));
          fs.renameSync(file + '.tmp', file);
          writes += due.length;
        } catch (err) { lastError = err.message; }
      }
    } finally {
      flushing = false;
      schedule();
    }
  }

  return {
    backend, load, flush: () => flush(true),
    get ready() { return ready; },
    get info() { return { backend, ready, lastError, writes, pending: dirty.size, project: fsdb ? fsdb.project : null }; },
    get(col, id) { return map(col).get(String(id)) || null; },
    all(col) { return map(col); },
    // Dokument setzen/ändern. urgent: in wenigen Sekunden speichern (sonst gesammelt nach einigen Minuten)
    set(col, id, doc, urgent = true) { map(col).set(String(id), doc); mark(col, String(id), urgent); return doc; },
    update(col, id, fn, urgent = true) {
      const d = map(col).get(String(id));
      if (!d) return null;
      const r = fn(d) || d;
      map(col).set(String(id), r);
      mark(col, String(id), urgent);
      return r;
    },
    del(col, id) { map(col).delete(String(id)); mark(col, String(id), true); },
    // nicht zwischengespeicherte Dokumente (große Bilder): direkt lesen/schreiben
    async getRemote(col, id) {
      if (fsdb) return fsdb.get(col, id);
      return (remote.get(col) || new Map()).get(String(id)) || null;
    },
    async setRemote(col, id, doc) {
      if (fsdb) { await fsdb.commit([{ col, id, doc }]); writes++; return; }
      if (!remote.has(col)) remote.set(col, new Map());
      remote.get(col).set(String(id), doc);
      mark('_remote', col, true);
    },
    async delRemote(col, id) {
      if (fsdb) { await fsdb.commit([{ col, id, del: true }]); return; }
      if (remote.has(col)) remote.get(col).delete(String(id));
      mark('_remote', col, true);
    },
    // fremde Dokumente nur lesen (z. B. Wartelisten-Zähler, Nutzer-Statistik)
    async readExternal(col, id) { return fsdb ? fsdb.get(col, id) : null; },
    async listExternal(col) { return fsdb ? fsdb.list(col) : (remote.get(col) || new Map()); },
    async countAccounts() { return fsdb ? fsdb.countAccounts() : null; },
  };
}

module.exports = { createStore, parseServiceAccount, enc, dec, encFields, decFields };
