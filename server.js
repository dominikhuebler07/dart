// DartScan – Server: liefert die Website aus und verwaltet Online-Spiele, Turniere und gekoppelte Geräte per WebSocket
const express = require('express');
const http = require('http');
const path = require('path');
const { WebSocketServer } = require('ws');
const { createRooms } = require('./rooms.js');
const { createLinks } = require('./links.js');
const { createAuth } = require('./auth.js');
const { createReports } = require('./reports.js');
const { createStore } = require('./store.js');
const { createSocial } = require('./social.js');
const { createGuard } = require('./guard.js');
const { createAdmin } = require('./admin.js');
const { createModeration } = require('./moderation.js');

const fs = require('fs');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // Render steht vor dem Server (echte IP für die Bremse gegen Missbrauch)
const guard = createGuard();
app.use(guard.headers); // Sicherheits-Header (Content-Security-Policy usw.)

// ---------- Immer die neueste Version ausliefern ----------
// Jede Version bekommt eine Kennung (aus dem Inhalt der Dateien). Die Seite lädt ihre Dateien mit ?v=Kennung,
// damit kein Browser (v. a. Safari am iPhone) alte Dateien aus dem Zwischenspeicher nimmt. Unter /version fragt
// die Seite regelmäßig nach – gibt es eine neuere, lädt sie sich selbst neu.
const PUB = path.join(__dirname, 'public');
const VERSION = require('./package.json').version;
const BUILD = (() => {
  const h = crypto.createHash('sha1');
  for (const f of fs.readdirSync(PUB).sort()) { try { h.update(f); h.update(fs.readFileSync(path.join(PUB, f))); } catch (_) {} }
  return h.digest('hex').slice(0, 10);
})();
let indexHtml = null;
function sendIndex(_req, res) {
  if (!indexHtml) {
    indexHtml = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8')
      .replace(/(<script[^>]*\ssrc=")([^"?:]+\.js)(")/g, `$1$2?v=${BUILD}$3`)
      .replace(/(<link rel="stylesheet" href=")([^"?:]+\.css)(")/g, `$1$2?v=${BUILD}$3`)
      .replace('</head>', `  <meta name="ds-build" content="${BUILD}" />\n  <meta name="ds-version" content="${VERSION}" />\n</head>`);
  }
  res.set({ 'Cache-Control': 'no-cache, no-store, must-revalidate', 'Content-Type': 'text/html; charset=utf-8' }).send(indexHtml);
}
app.get(['/', '/index.html', '/index'], sendIndex);
app.get('/version', (_req, res) => res.set('Cache-Control', 'no-store').json({ v: BUILD, version: VERSION }));
app.use(express.static(PUB, {
  extensions: ['html'],
  setHeaders(res, p) { if (/\.(js|css|html|json)$/.test(p)) res.set('Cache-Control', 'no-cache'); },
}));
// kurze Adressen für die Rechtstexte
app.get('/impressum', (_req, res) => res.redirect(301, '/rechtliches#impressum'));
app.get('/datenschutz', (_req, res) => res.redirect(301, '/rechtliches#datenschutz'));
app.get(['/nutzungsbedingungen', '/agb'], (_req, res) => res.redirect(301, '/rechtliches#nutzungsbedingungen'));
app.get('/health', (_req, res) => res.json({ ok: true }));

// ---------- Natürliche Stimme (optional): Google Cloud Text-to-Speech ----------
// Auf Render unter "Environment" GOOGLE_TTS_KEY setzen (API-Schlüssel mit freigeschalteter Text-to-Speech-API).
// Optional TTS_VOICE, z. B. de-DE-Neural2-B (männlich) oder de-DE-Neural2-C (weiblich).
const TTS_KEY = process.env.GOOGLE_TTS_KEY || '';
const TTS_VOICE = process.env.TTS_VOICE || 'de-DE-Neural2-B';
const ttsCache = new Map(); // Text -> MP3 (Buffer); Dart-Ansagen wiederholen sich ständig
app.get('/tts/status', (_req, res) => res.json({ enabled: !!TTS_KEY, voice: TTS_KEY ? TTS_VOICE : '' }));
app.get('/tts', async (req, res) => {
  const text = String(req.query.t || '').trim();
  if (!TTS_KEY) return res.status(404).end();
  // nur kurze Ansagen (schützt den Schlüssel vor Missbrauch)
  if (!text || text.length > 60 || !/^[\p{L}\d !?,.:'’-]+$/u.test(text)) return res.status(400).end();
  if (!ttsCache.has(text) && !guard.allow('tts:' + req.ip, 40, 60e3)) return res.status(429).end(); // schützt das Google-Kontingent
  try {
    let mp3 = ttsCache.get(text);
    if (!mp3) {
      const call = async (voice) => {
        const r = await fetch('https://texttospeech.googleapis.com/v1/text:synthesize?key=' + encodeURIComponent(TTS_KEY), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ input: { text }, voice, audioConfig: { audioEncoding: 'MP3', speakingRate: 1.05 } }),
        });
        if (!r.ok) throw new Error('TTS ' + r.status + ' ' + (await r.text()).slice(0, 200));
        return Buffer.from((await r.json()).audioContent, 'base64');
      };
      try { mp3 = await call({ languageCode: 'de-DE', name: TTS_VOICE }); }
      catch (e) { console.warn(e.message, '– versuche Standardstimme'); mp3 = await call({ languageCode: 'de-DE' }); }
      ttsCache.set(text, mp3);
      if (ttsCache.size > 1500) ttsCache.delete(ttsCache.keys().next().value);
    }
    res.set({ 'Content-Type': 'audio/mpeg', 'Cache-Control': 'public, max-age=604800' }).send(mp3);
  } catch (e) {
    console.error(e.message);
    res.status(502).end();
  }
});

// ---------- Meldungen (Fair Play): Nachricht per Telegram (oder Discord/Brevo) + Übersicht unter /admin/meldungen?key=ADMIN_KEY ----------
const reports = createReports();
app.get('/admin/meldungen', (req, res) => reports.page(req, res));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 256 * 1024 });

// Daten (Trophäen, Clubs, Chat, Spielzeit …): Firestore über Dienstkonto, sonst Datei
const store = createStore({ cols: ['players', 'clubs', 'clubchat', 'weekly', 'metrics', 'bugs', 'config', 'reports', 'bans'] });
const auth = createAuth();
// Fair Play: Meldungen speichern, Sperren. Bei einer Sperre fliegt das Konto sofort aus allen Verbindungen.
const moderation = createModeration({
  store,
  notify: (r) => reports.add(r),
  onBan: (uid, msg) => {
    for (const ws of wss.clients) {
      if (!ws.user || ws.user.uid !== uid) continue;
      try { ws.send(JSON.stringify({ t: 'banned', msg })); } catch (_) {}
      setTimeout(() => { try { ws.close(4003, 'gesperrt'); } catch (_) {} }, 300);
    }
    social.banned(uid);
    store.delRemote('leaderboard', uid).catch(() => {}); // aus der Weltrangliste nehmen
  },
});
auth.setBanCheck((uid) => moderation.banMessage(uid));
const social = createSocial({ store, notifyBug: (b, img) => reports.notifyBug(b, img), isBanned: (uid) => moderation.isBanned(uid), onProfileReport: (u, m) => moderation.fromProfile(u, m) });
const links = createLinks();
const CAM_REQUIRED = process.env.CAM_REQUIRED !== '0'; // online nur mit laufender Kamera (fair für alle)
const { rooms, tourns, handle, detach, sweep, tick, weeklyLive } = createRooms({
  bullOff: process.env.BULL_OFF !== '0', // online: „Gegner gefunden“ → 15 s vorbereiten → ausbullen
  camRequired: CAM_REQUIRED,
  ...(process.env.PREP_MS ? { prepMs: Number(process.env.PREP_MS) } : {}), // nur für Tests
  onReport: (r) => moderation.fromGame(r),
  relayToLinks: (ws, msg) => links.relay(ws, msg),
  onQuickResult: (w, l, tag) => social.rate(w, l, tag),
  trophiesOf: (uid) => social.trophiesOf(uid),
  weekly: { slot: () => social.weeklySlot(), allowed: (uid) => social.isRegistered(uid), onChampion: (id, p, n) => social.weeklyChampion(id, p, n) },
});

// ---------- HTTP-Schnittstelle: Einstellungen, Bug melden, Chef-Übersicht ----------
const config = () => store.get('config', 'main') || {};
app.get('/api/config', (_req, res) => {
  const c = config();
  res.set('Cache-Control', 'no-store').json({ freeUntil: c.freeUntil || process.env.FREE_UNTIL || null, announce: c.announce || '', version: VERSION, camRequired: CAM_REQUIRED });
});
app.post('/api/bug', express.json({ limit: '1.6mb' }), async (req, res) => {
  if (!guard.allow('bug:' + req.ip, 6, 3600e3)) return res.status(429).json({ error: 'Zu viele Meldungen – bitte später noch einmal.' });
  const b = req.body || {};
  const text = String(b.text || '').trim();
  if (text.length < 5) return res.status(400).json({ error: 'Bitte beschreib das Problem kurz.' });
  let img = typeof b.img === 'string' ? b.img : '';
  if (img && (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(img) || img.length > 900e3)) img = '';
  let user = null;
  try { if (b.token) user = await auth.verify(b.token, { ignoreBan: true }); } catch (_) {}
  const meta = {};
  for (const k of ['screen', 'version', 'build', 'ua', 'size', 'mode', 'cam', 'errors', 'url']) if (b.meta && b.meta[k] != null) meta[k] = String(b.meta[k]).slice(0, k === 'errors' ? 3000 : 300);
  const id = await social.bug({ uid: user ? user.uid : null, name: user ? user.name : String(b.name || 'Gast').slice(0, 30), text, meta }, img || null);
  res.json({ ok: true, id });
});
const admin = createAdmin({ app, express, auth, store, social, reports, guard, moderation, extra: () => ({
  weeklyLive: weeklyLive(),
  live: { rooms: rooms.size, games: [...rooms.values()].filter((r) => r.game && !r.game.finished).length, tourns: [...tourns.values()].map((T) => ({ title: T.title, status: T.status, players: T.players.length })) },
  server: { version: VERSION, build: BUILD, uptimeMin: Math.round(process.uptime() / 60), memMB: Math.round(process.memoryUsage().rss / 1048576), store: store.info, sockets: wss.clients.size },
}) });

wss.on('connection', (ws, req) => {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  if (!guard.connOpen(ip)) { ws.close(1008, 'Zu viele Verbindungen'); return; }
  ws.meta = {};
  ws.isAlive = true;
  ws.on('pong', () => (ws.isAlive = true));
  ws.on('message', async (raw) => {
    // Bremse: wer den Server mit Nachrichten flutet, wird getrennt
    if (!guard.msg(ws, raw.length)) { try { ws.close(1008, 'Zu viele Nachrichten'); } catch (_) {} return; }
    let m;
    try { m = JSON.parse(raw); } catch (_) { return; }
    if (!m || typeof m.t !== 'string' || m.t.length > 20) return;
    try {
      if (m.t === 'auth') {
        // Anmeldung prüfen (Firebase-ID-Token). Danach weiß der Server sicher, welches Konto spielt.
        try {
          const u = await auth.verify(m.token);
          ws.user = { uid: u.uid, name: String(m.name || u.name || '').replace(/[<>]/g, '').slice(0, 24), email: u.email || '' };
          ws.send(JSON.stringify({ t: 'authok', uid: u.uid }));
        } catch (e) {
          ws.user = null;
          ws.send(JSON.stringify({ t: 'autherr', msg: e.message, banned: !!e.banned }));
          return;
        }
        // Gast-Zählung auf das Konto umstellen (Fehler hier dürfen die Anmeldung nie kaputt machen)
        try { if (ws.device) social.hello(ws, { device: ws.device, screen: ws.screen }); } catch (e) { console.error('hello nach Anmeldung', e); }
        return;
      }
      if (m.t === 'hello') { ws.device = String(m.device || '').slice(0, 24); ws.screen = String(m.screen || '').slice(0, 16); }
      if (social.TYPES.has(m.t)) return social.handle(ws, m, { weeklyLive: weeklyLive() });
      if (links.TYPES.has(m.t)) return links.handle(ws, m);
      handle(ws, m);
    } catch (e) {
      console.error('Fehler bei Nachricht', m.t, e);
    }
  });
  ws.on('close', () => { detach(ws); links.detach(ws); social.detach(ws); guard.connClose(ip); });
});

// Verbindungen prüfen, Turniere starten, Abwesende werten, alte Räume aufräumen
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
  sweep();
  links.sweep();
}, 30000);
setInterval(tick, 2000);

store.load().then((b) => {
  console.log('Datenspeicher:', b === 'firestore' ? 'Firebase (Dienstkonto)' : b === 'file' ? 'Datei data/store.json (nur zum Testen – auf Render FIREBASE_SERVICE_ACCOUNT setzen!)' : 'Arbeitsspeicher');
  server.listen(PORT, () => console.log(`DartScan läuft auf http://localhost:${PORT}`));
});
// Vor dem Herunterfahren (Render: neue Version, Schlafmodus) alles speichern
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, async () => { try { await store.flush(); } catch (_) {} process.exit(0); });
