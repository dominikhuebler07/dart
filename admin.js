// Chef-Übersicht: /admin (Seite) und /api/admin/* (Daten). Zugang nur für dich:
//   ADMIN_EMAILS  – deine Google-/E-Mail-Adresse(n), mit Komma getrennt (empfohlen; Anmeldung mit deinem Konto)
//   ADMIN_UIDS    – alternativ Konto-IDs
//   ADMIN_KEY     – zusätzlich ein Passwort (für /admin/meldungen und als Notzugang)
const crypto = require('crypto');
const path = require('path');

function createAdmin({ app, express, auth, store, social, reports, guard, moderation, extra }) {
  const emails = new Set(String(process.env.ADMIN_EMAILS || '').toLowerCase().split(/[\s,;]+/).filter(Boolean));
  const uids = new Set(String(process.env.ADMIN_UIDS || '').split(/[\s,;]+/).filter(Boolean));
  const KEY = process.env.ADMIN_KEY || '';
  const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

  async function check(req) {
    const key = req.get('x-admin-key');
    if (KEY && key && same(key, KEY)) return { via: 'key', name: 'Admin' };
    const h = req.get('authorization') || '';
    if (h.startsWith('Bearer ')) {
      const u = await auth.verify(h.slice(7), { ignoreBan: true });
      if (uids.has(u.uid) || (u.emailVerified && u.email && emails.has(u.email.toLowerCase()))) return { via: 'konto', name: u.name, email: u.email };
    }
    return null;
  }
  const gate = (fn) => async (req, res) => {
    if (!guard.allow('admin:' + req.ip, 120, 60e3)) return res.status(429).json({ error: 'Zu viele Anfragen' });
    let who = null;
    try { who = await check(req); } catch (_) {}
    if (!who) {
      if (!guard.allow('adminbad:' + req.ip, 10, 15 * 60e3)) return res.status(429).json({ error: 'Zu viele Fehlversuche – 15 Minuten warten.' });
      return res.status(403).json({ error: 'Kein Zugriff. Melde dich mit deinem Chef-Konto an (ADMIN_EMAILS auf Render).' });
    }
    res.set('Cache-Control', 'no-store');
    try { await fn(req, res, who); } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
  };

  // teure Zahlen nur alle 10 Minuten holen
  const cache = { accounts: null, waitlist: null, at: 0 };
  async function slowNumbers() {
    if (Date.now() - cache.at < 10 * 60e3) return cache;
    cache.at = Date.now();
    try { cache.accounts = await store.countAccounts(); } catch (e) { cache.accounts = null; cache.accountsErr = e.message; }
    try { const w = await store.readExternal('waitlistMeta', 'stats'); cache.waitlist = w ? w.count : null; } catch (_) { cache.waitlist = null; }
    return cache;
  }

  app.get('/admin', (_req, res) => res.set('Cache-Control', 'no-store').sendFile(path.join(__dirname, 'admin', 'index.html')));
  app.get('/admin/app.js', (_req, res) => res.set('Cache-Control', 'no-store').sendFile(path.join(__dirname, 'admin', 'app.js')));
  app.get('/api/admin/whoami', gate(async (_req, res, who) => res.json({ ok: true, who, setup: { emails: emails.size, key: !!KEY, store: store.info.backend } })));
  app.get('/api/admin/overview', gate(async (_req, res) => {
    const slow = await slowNumbers();
    const ex = extra();
    res.json({ ...social.overview({ weeklyLive: ex.weeklyLive }), ...ex, fair: moderation.view(), accounts: slow.accounts, accountsErr: slow.accountsErr || null, waitlist: slow.waitlist, config: store.get('config', 'main') || {} });
  }));
  app.get('/api/admin/bug/:id/img', gate(async (req, res) => {
    const d = await store.getRemote('bugimg', String(req.params.id).slice(0, 40));
    res.json({ img: d ? d.img : null });
  }));
  app.post('/api/admin/bug/:id', express.json({ limit: '10kb' }), gate(async (req, res) => {
    const id = String(req.params.id).slice(0, 40);
    if (req.body && req.body.del) { store.del('bugs', id); await store.delRemote('bugimg', id).catch(() => {}); return res.json({ ok: true }); }
    const b = store.update('bugs', id, (d) => { d.status = req.body && req.body.status === 'erledigt' ? 'erledigt' : 'neu'; });
    res.json({ ok: !!b });
  }));
  // Warteliste als CSV (zum Importieren in Brevo o. Ä.) – nur bestätigte Einträge, je E-Mail einmal
  app.get('/api/admin/waitlist.csv', gate(async (_req, res) => {
    const all = await store.listExternal('waitlist');
    const rows = [], seen = new Set();
    const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""').replace(/[\r\n]+/g, ' ') + '"';
    const list = [...all.values()].filter((d) => d && d.email).sort((a, b) => (a.position || 0) - (b.position || 0));
    for (const d of list) {
      const mail = String(d.email).trim().toLowerCase();
      if (!mail.includes('@') || seen.has(mail)) continue;
      seen.add(mail);
      const first = String(d.name || '').trim().split(/\s+/)[0] || '';
      rows.push([mail, first, d.position || '', (d.bonus || 0) + (d.invited || 0) * 15, d.invited || 0].map(q).join(','));
    }
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="dartscan-warteliste.csv"' });
    res.send('\ufeff' + ['EMAIL,FIRSTNAME,PLATZ,DARTCOINS,EINGELADEN', ...rows].join('\r\n'));
  }));
  app.get('/api/admin/players', gate(async (req, res) => {
    const q = String(req.query.q || '').toLowerCase().slice(0, 40);
    const list = [...store.all('players').entries()]
      .filter(([uid, p]) => !q || uid.toLowerCase().includes(q) || String(p.name || '').toLowerCase().includes(q))
      .sort((a, b) => (b[1].lastSeen || 0) - (a[1].lastSeen || 0)).slice(0, 100)
      .map(([uid, p]) => ({ uid, banned: moderation.banInfo(uid), name: p.name, trophies: p.trophies || 0, minutes: Math.round(p.minutes || 0), openMin: Math.round(p.openMin || 0), sessions: p.sessions || 0, games: p.games || {}, firstSeen: p.firstSeen, lastSeen: p.lastSeen, club: p.club ? (store.get('clubs', p.club) || {}).name || null : null, avg: p.stats ? p.stats.avg : null, darts: p.darts || null }));
    res.json({ list });
  }));
  // ---------- Fair Play: Meldungen & Sperren ----------
  app.get('/api/admin/report/:id/img', gate(async (req, res) => res.json(await moderation.images(String(req.params.id).slice(0, 40)))));
  app.post('/api/admin/report/:id', express.json({ limit: '10kb' }), gate(async (req, res) => {
    const id = String(req.params.id).slice(0, 40);
    if (req.body && req.body.del) { moderation.remove(id); return res.json({ ok: true }); }
    res.json({ ok: !!moderation.setStatus(id, req.body && req.body.status) });
  }));
  app.post('/api/admin/ban', express.json({ limit: '10kb' }), gate(async (req, res, who) => {
    const b = req.body || {};
    const uid = String(b.uid || '').slice(0, 128);
    if (!uid || /[\/\s]/.test(uid)) return res.status(400).json({ error: 'Konto-ID fehlt oder ist ungültig.' });
    const ban = moderation.ban(uid, { days: b.days, reason: b.reason, name: b.name, by: who.email || who.name, report: b.report });
    res.json({ ok: true, ban });
  }));
  app.post('/api/admin/unban', express.json({ limit: '10kb' }), gate(async (req, res) => {
    res.json({ ok: moderation.unban(String((req.body || {}).uid || '').slice(0, 128)) });
  }));
  app.post('/api/admin/config', express.json({ limit: '10kb' }), gate(async (req, res) => {
    const c = store.get('config', 'main') || {};
    const b = req.body || {};
    if (b.freeUntil !== undefined) c.freeUntil = b.freeUntil && /^\d{4}-\d{2}-\d{2}$/.test(b.freeUntil) ? b.freeUntil : null;
    if (b.announce !== undefined) c.announce = String(b.announce || '').replace(/[<>]/g, '').slice(0, 200);
    store.set('config', 'main', c);
    res.json({ ok: true, config: c });
  }));
  return { check };
}

module.exports = { createAdmin };
