// Gemeinschaft & Kennzahlen (Server): Spielerprofil, Trophäen, Darts-Ausrüstung, Clubs mit Chat, Wochenturnier-
// Anmeldung, Spielzeit/Aktivität, Bug-Meldungen und die Daten für die Chef-Übersicht.
// Alles, was andere sehen oder was zählt (Trophäen!), entscheidet der Server – nie der Browser.
const crypto = require('crypto');

const TROPHY_WIN = 50, TROPHY_LOSS = 40;
const PAIR_LIMIT = 5;           // so viele gewertete Spiele pro Tag gegen denselben Gegner (gegen Absprachen)
const CLUB_MAX = 50;
const CHAT_KEEP = 150;
const LEAGUES = [
  { min: 0, name: 'Holz', icon: '🪵' }, { min: 300, name: 'Bronze', icon: '🥉' }, { min: 800, name: 'Silber', icon: '🥈' },
  { min: 1500, name: 'Gold', icon: '🥇' }, { min: 2500, name: 'Platin', icon: '💠' }, { min: 4000, name: 'Diamant', icon: '💎' },
  { min: 6000, name: 'Champion', icon: '👑' },
];
const league = (t) => { let l = LEAGUES[0]; for (const x of LEAGUES) if (t >= x.min) l = x; return l; };
const MODES = ['local', 'bot', 'quick', 'friends', 'tourn', 'weekly', 'learn'];

// ---------- Zeit: Wochenturnier jeden Samstag 17:00 (Wien) ----------
const TZ = 'Europe/Vienna';
function viennaParts(ms) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short', hour12: false });
  const o = {};
  for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
  return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute, s: +o.second, wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(o.weekday) };
}
// Zeitpunkt (ms) für ein Datum + Uhrzeit in Wien (Sommer-/Winterzeit wird berücksichtigt)
function viennaTime(y, mo, d, h, mi = 0) {
  let guess = Date.UTC(y, mo - 1, d, h, mi);
  for (let i = 0; i < 3; i++) {
    const p = viennaParts(guess);
    const diff = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi) - Date.UTC(y, mo - 1, d, h, mi);
    if (!diff) break;
    guess -= diff;
  }
  return guess;
}
const WEEKLY_HOUR = 17, CHECKIN_MIN = 15;
// nächstes Wochenturnier (noch nicht vorbei: bis 3 h nach Start gilt das laufende)
function weeklySlot(now) {
  const p = viennaParts(now);
  const day = Date.UTC(p.y, p.mo - 1, p.d);
  for (let k = 0; k <= 7; k++) {
    const dd = new Date(day + ((6 - p.wd + 7) % 7 + k) * 86400e3);
    const at = viennaTime(dd.getUTCFullYear(), dd.getUTCMonth() + 1, dd.getUTCDate(), WEEKLY_HOUR);
    if (at + 3 * 3600e3 > now) return { id: `${dd.getUTCFullYear()}-${String(dd.getUTCMonth() + 1).padStart(2, '0')}-${String(dd.getUTCDate()).padStart(2, '0')}`, startsAt: at, checkinAt: at - CHECKIN_MIN * 60e3 };
  }
  return null;
}
const dayId = (ms) => { const p = viennaParts(ms); return `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`; };

// ---------- Eingaben säubern ----------
const clip = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
const num = (v, lo, hi) => { const x = Number(v); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : 0; };
const int = (v, lo, hi) => Math.round(num(v, lo, hi));

function createSocial(opts = {}) {
  const store = opts.store;
  const now = opts.now || (() => Date.now());
  const notifyBug = opts.notifyBug || (async () => {});
  const isBanned = opts.isBanned || (() => false);
  const onProfileReport = opts.onProfileReport || (async () => ({ error: 'Melden ist gerade nicht möglich.' }));
  const sockets = new Map(); // uid -> Set(ws)
  const live = new Map();    // ws -> { uid, guest, screen, mode, playing, since, seen }
  const pairs = new Map();   // "uidA|uidB|tag" -> Anzahl gewerteter Spiele heute

  // alte Tageszahlen (älter als 120 Tage) aufräumen
  setTimeout(() => { try { const cut = dayId(now() - 120 * 86400e3); for (const id of [...store.all('metrics').keys()]) if (id < cut) store.del('metrics', id); } catch (_) {} }, 5000).unref?.();
  const send = (ws, msg) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); };
  const toUid = (uid, msg) => { for (const ws of sockets.get(uid) || []) send(ws, msg); };

  // ================= Spieler =================
  function player(uid, name) {
    let p = store.get('players', uid);
    if (!p) {
      p = store.set('players', uid, {
        name: clip(name, 24) || 'Spieler', trophies: 0, best: 0, won: 0, lost: 0, darts: null, club: null,
        firstSeen: now(), lastSeen: now(), minutes: 0, openMin: 0, sessions: 0, games: {}, stats: null, weeklyWins: 0,
      });
      metric((d) => { d.newPlayers = (d.newPlayers || 0) + 1; });
    }
    return p;
  }
  // Profilbilder: feste Auswahl an Symbolen (keine hochgeladenen Fotos – die müsste man sonst prüfen und löschen)
  const AVATARS = new Set(['🎯', '🏹', '🦅', '🐺', '🦁', '🐯', '🐻', '🦊', '🐼', '🐸', '🦈', '🐉', '🔥', '⚡', '👑', '💎', '🚀', '⭐', '🍀', '🎸', '🤠', '😎', '🥷', '🧙', '🍺', '🎄', '⚽', '🏆']);
  const avOf = (p) => (p && AVATARS.has(p.av) ? p.av : null);
  function publicProfile(uid) {
    const p = store.get('players', uid);
    if (!p) return null;
    const club = p.club && store.get('clubs', p.club);
    const l = league(p.trophies || 0);
    return {
      uid, name: p.name, trophies: p.trophies || 0, best: p.best || 0, league: l.name, leagueIcon: l.icon, won: p.won || 0, lost: p.lost || 0,
      darts: p.darts || null, club: club ? { id: p.club, name: club.name } : null, stats: p.stats || null, weeklyWins: p.weeklyWins || 0,
      minutes: Math.round(p.minutes || 0), since: p.firstSeen || null, av: avOf(p),
    };
  }

  // ================= Kennzahlen (pro Tag) =================
  function metric(fn) {
    const id = dayId(now());
    const d = store.get('metrics', id) || { day: id, users: {}, guests: 0, newPlayers: 0, games: {}, sessions: 0, bugs: 0 };
    fn(d);
    store.set('metrics', id, d, false);
  }

  // Verbindung meldet sich (auch ohne Konto: Gast mit zufälliger Gerätekennung)
  function hello(ws, m) {
    const guest = !ws.user;
    const uid = ws.user ? ws.user.uid : 'g:' + clip(m.device, 24);
    if (guest && uid.length < 6) return;
    const L = live.get(ws);
    if (L && L.uid === uid) return;
    if (L && L.uid !== uid) detach(ws);
    live.set(ws, { uid, guest, screen: clip(m.screen, 16), mode: null, playing: false, since: now(), seen: now() });
    if (!guest) {
      if (!sockets.has(uid)) sockets.set(uid, new Set());
      sockets.get(uid).add(ws);
      const p = player(uid, ws.user.name);
      if (ws.user.name && p.name !== clip(ws.user.name, 24)) p.name = clip(ws.user.name, 24) || p.name;
      p.lastSeen = now(); p.sessions = (p.sessions || 0) + 1;
      p.mail = !!(ws.user.email && String(ws.user.email).includes('@')); // nur Konten mit E-Mail kommen in die Ranglisten
      store.set('players', uid, p, false);
      send(ws, { t: 'me', me: publicProfile(uid) });
    }
    metric((d) => { d.sessions = (d.sessions || 0) + 1; if (guest) d.guests = (d.guests || 0) + 1; });
  }
  function detach(ws) {
    const L = live.get(ws);
    live.delete(ws);
    if (L && !L.guest) { const s = sockets.get(L.uid); if (s) { s.delete(ws); if (!s.size) sockets.delete(L.uid); } }
  }
  // alle 60 s vom Browser: was gerade passiert. Gespielte Minuten zählen nur im Spiel/in der Lektion.
  function activity(ws, m) {
    const L = live.get(ws);
    if (!L) return;
    const t = now();
    const dt = Math.min(2, (t - (L.seen || t)) / 60e3); // höchstens 2 Minuten pro Meldung anrechnen
    L.seen = t; L.screen = clip(m.screen, 16); L.mode = MODES.includes(m.mode) ? m.mode : null; L.playing = !!m.playing;
    if (dt <= 0) return;
    const played = L.playing ? dt : 0;
    if (!L.guest) {
      const p = store.get('players', L.uid);
      if (p) { p.openMin = (p.openMin || 0) + dt; p.minutes = (p.minutes || 0) + played; p.lastSeen = t; store.set('players', L.uid, p, false); }
    }
    metric((d) => {
      const u = d.users[L.uid] || (d.users[L.uid] = [0, 0]);
      u[0] = Math.round((u[0] + dt) * 100) / 100; u[1] = Math.round((u[1] + played) * 100) / 100;
    });
  }
  // fertiges Spiel (Statistik-Zähler; Trophäen kommen NICHT von hier)
  function gameDone(ws, m) {
    const L = live.get(ws);
    const mode = MODES.includes(m.mode) ? m.mode : 'local';
    if (L && !L.guest) {
      const p = store.get('players', L.uid);
      if (p) { p.games = p.games || {}; p.games[mode] = (p.games[mode] || 0) + 1; store.set('players', L.uid, p, false); }
    }
    metric((d) => { d.games[mode] = (d.games[mode] || 0) + 1; });
  }
  // Zusammenfassung der eigenen Statistik (für Club & Profil)
  function statSync(ws, m) {
    if (!ws.user) return;
    const p = player(ws.user.uid, ws.user.name);
    const s = m.stats || {};
    p.stats = { avg: num(s.avg, 0, 180), darts: int(s.darts, 0, 1e9), games: int(s.games, 0, 1e7), wins: int(s.wins, 0, 1e7), t180: int(s.t180, 0, 1e6), bestCheckout: int(s.bestCheckout, 0, 170), dbl: num(s.dbl, 0, 1), f9: num(s.f9, 0, 180) };
    store.set('players', ws.user.uid, p, false);
  }
  function setDarts(ws, m) {
    if (!ws.user) return send(ws, { t: 'needauth' });
    const p = player(ws.user.uid, ws.user.name);
    const d = m.darts || {};
    const darts = { brand: clip(d.brand, 30), model: clip(d.model, 40), weight: num(d.weight, 0, 60), material: clip(d.material, 30), shaft: clip(d.shaft, 30), flight: clip(d.flight, 30), note: clip(d.note, 120) };
    p.darts = darts.brand || darts.model || darts.weight ? darts : null;
    store.set('players', ws.user.uid, p, true);
    send(ws, { t: 'me', me: publicProfile(ws.user.uid) });
    if (p.club) pushClub(p.club);
  }

  // ================= Trophäen (nur Zufallsgegner) =================
  // Der Server ruft das auf, sobald ein Spiel gegen einen Fremden entschieden ist. Gibt die Änderungen zurück.
  function rate(winnerUid, loserUid, tag) {
    if (!winnerUid || !loserUid || winnerUid === loserUid) return null;
    const key = [winnerUid, loserUid].sort().join('|') + '|' + dayId(now());
    const n = pairs.get(key) || 0;
    if (n >= PAIR_LIMIT) return { limited: true };
    pairs.set(key, n + 1);
    if (pairs.size > 5000) pairs.clear();
    const w = player(winnerUid), l = player(loserUid);
    const lossDelta = Math.min(TROPHY_LOSS, l.trophies || 0);
    w.trophies = (w.trophies || 0) + TROPHY_WIN; w.best = Math.max(w.best || 0, w.trophies); w.won = (w.won || 0) + 1;
    l.trophies = (l.trophies || 0) - lossDelta; l.lost = (l.lost || 0) + 1;
    store.set('players', winnerUid, w, true);
    store.set('players', loserUid, l, true);
    topCache = null;
    const res = { [winnerUid]: { delta: TROPHY_WIN, total: w.trophies }, [loserUid]: { delta: -lossDelta, total: l.trophies }, tag };
    toUid(winnerUid, { t: 'trophies', delta: TROPHY_WIN, total: w.trophies, league: league(w.trophies).name, leagueIcon: league(w.trophies).icon });
    toUid(loserUid, { t: 'trophies', delta: -lossDelta, total: l.trophies, league: league(l.trophies).name, leagueIcon: league(l.trophies).icon });
    return res;
  }
  const trophiesOf = (uid) => { const p = store.get('players', uid); return p ? p.trophies || 0 : 0; };
  let topCache = null;
  function trophyTop(n = 50) {
    if (topCache && now() - topCache.at < 15e3 && topCache.n >= n) return topCache.list.slice(0, n);
    const list = [...store.all('players').entries()].filter(([uid, p]) => (p.trophies || 0) > 0 && p.mail === true && !isBanned(uid))
      .sort((a, b) => b[1].trophies - a[1].trophies).slice(0, n)
      .map(([uid, p]) => ({ uid, name: p.name, trophies: p.trophies, icon: league(p.trophies).icon, av: avOf(p) }));
    topCache = { at: now(), n, list };
    return list;
  }

  // ================= Clubs =================
  const CODE = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  function clubCode() {
    let c;
    do c = Array.from({ length: 6 }, () => CODE[crypto.randomInt(CODE.length)]).join('');
    while ([...store.all('clubs').values()].some((k) => k.code === c));
    return c;
  }
  function clubView(id, forUid) {
    const c = store.get('clubs', id);
    if (!c) return null;
    const week = now() - 7 * 86400e3;
    // Spielzeit der letzten 7 Tage aus den Tageszahlen
    const days = [...store.all('metrics').values()].filter((d) => Date.parse(d.day) >= week - 86400e3);
    const members = c.members.map((uid) => {
      const p = store.get('players', uid) || { name: '?' };
      let wk = 0; for (const d of days) if (d.users && d.users[uid]) wk += d.users[uid][1] || 0;
      return { uid, name: p.name, av: avOf(p), trophies: p.trophies || 0, icon: league(p.trophies || 0).icon, darts: p.darts || null, stats: p.stats || null,
        minutes: Math.round(p.minutes || 0), week: Math.round(wk), online: sockets.has(uid), lastSeen: p.lastSeen || null, owner: uid === c.owner,
        games: Object.values(p.games || {}).reduce((a, b) => a + b, 0) };
    });
    const chat = (store.get('clubchat', id) || { msgs: [] }).msgs.slice(-80);
    // Beitrittsanfragen sieht nur der Club-Chef
    const reqs = forUid === c.owner ? (c.reqs || []).map((r) => { const q = store.get('players', r.uid) || {}; return { uid: r.uid, name: q.name || r.name || '?', av: avOf(q), trophies: q.trophies || 0, icon: league(q.trophies || 0).icon, t: r.t }; }) : [];
    return { id, name: c.name, desc: c.desc, code: c.members.includes(forUid) ? c.code : null, owner: c.owner, created: c.created, members, chat, max: CLUB_MAX, reqs };
  }
  function pushClub(id) {
    const c = store.get('clubs', id);
    if (!c) return;
    for (const uid of c.members) for (const ws of sockets.get(uid) || []) send(ws, { t: 'club', club: clubView(id, uid) });
  }
  function clubOf(uid) { const p = store.get('players', uid); return p && p.club && store.get('clubs', p.club) ? p.club : null; }
  function reqInfo(id) { const c = store.get('clubs', id); return c ? { id, name: c.name } : null; }

  // Öffentliche Clubliste: jeder sieht alle Clubs (Name, Beschreibung, Mitglieder, Chef) – beitreten nur mit Code
  // oder per Beitrittsanfrage, die der Club-Chef annimmt.
  function clubList(q, forUid) {
    const needle = clip(q, 30).toLowerCase();
    const me = forUid ? store.get('players', forUid) : null;
    const list = [];
    for (const [id, c] of store.all('clubs')) {
      if (needle && !c.name.toLowerCase().includes(needle)) continue;
      let tr = 0; for (const uid of c.members) tr += (store.get('players', uid) || {}).trophies || 0;
      const owner = store.get('players', c.owner) || {};
      list.push({ id, name: c.name, desc: c.desc || '', members: c.members.length, max: CLUB_MAX, owner: owner.name || '?', trophies: tr,
        online: c.members.filter((u) => sockets.has(u)).length, full: c.members.length >= CLUB_MAX,
        requested: !!(me && me.clubReq === id && (c.reqs || []).some((r) => r.uid === forUid)), mine: !!(forUid && c.members.includes(forUid)) });
    }
    list.sort((a, b) => b.online - a.online || b.members - a.members || b.trophies - a.trophies || a.name.localeCompare(b.name));
    return list.slice(0, 40);
  }
  // Mitglied aufnehmen (Code oder angenommene Anfrage)
  function addMember(id, c, uid) {
    const q = store.get('players', uid);
    if (!q) return false;
    if (!c.members.includes(uid)) c.members.push(uid);
    c.reqs = (c.reqs || []).filter((r) => r.uid !== uid);
    store.set('clubs', id, c);
    // offene Anfrage bei einem anderen Club zurückziehen
    if (q.clubReq && q.clubReq !== id) { const o = store.get('clubs', q.clubReq); if (o) { o.reqs = (o.reqs || []).filter((r) => r.uid !== uid); store.set('clubs', q.clubReq, o); } }
    q.club = id; q.clubReq = null; store.set('players', uid, q);
    sysMsg(id, `${q.name} ist dem Club beigetreten 👋`);
    return true;
  }

  function club(ws, m) {
    if (m.t === 'clublist') return send(ws, { t: 'clublist', clubs: clubList(m.q, ws.user && ws.user.uid) });
    if (!ws.user && m.t === 'clubget') return send(ws, { t: 'club', club: null }); // Gast: einfach kein Club (nicht zur Anmeldung schicken)
    if (!ws.user) return send(ws, { t: 'needauth' });
    const uid = ws.user.uid, p = player(uid, ws.user.name);
    const err = (msg) => send(ws, { t: 'error', msg });
    const mine = clubOf(uid);
    switch (m.t) {
      case 'clubget':
        return send(ws, { t: 'club', club: mine ? clubView(mine, uid) : null, req: !mine && p.clubReq ? reqInfo(p.clubReq) : null });
      case 'clubreq': { // Beitrittsanfrage an den Club-Chef
        if (mine) return err('Du bist schon in einem Club. Verlass ihn zuerst.');
        const id = String(m.id || '');
        const c = store.get('clubs', id);
        if (!c) return err('Diesen Club gibt es nicht mehr.');
        if (c.members.length >= CLUB_MAX) return err('Der Club ist voll.');
        const t = now();
        if (p.clubReqAt && t - p.clubReqAt < 5000) return err('Nicht so schnell – kurz warten.');
        // nur eine offene Anfrage gleichzeitig: alte zurückziehen
        if (p.clubReq && p.clubReq !== id) { const o = store.get('clubs', p.clubReq); if (o) { o.reqs = (o.reqs || []).filter((r) => r.uid !== uid); store.set('clubs', p.clubReq, o); pushClub(p.clubReq); } }
        c.reqs = (c.reqs || []).filter((r) => r.uid !== uid);
        if (c.reqs.length >= 50) c.reqs.shift();
        c.reqs.push({ uid, name: p.name, t });
        store.set('clubs', id, c);
        p.clubReq = id; p.clubReqAt = t; store.set('players', uid, p);
        toUid(c.owner, { t: 'clubreqnew', club: c.name, from: p.name });
        pushClub(id); // Chef sieht die Anfrage sofort
        return send(ws, { t: 'club', club: null, req: reqInfo(id) });
      }
      case 'clubreqcancel': {
        if (p.clubReq) { const o = store.get('clubs', p.clubReq); if (o) { o.reqs = (o.reqs || []).filter((r) => r.uid !== uid); store.set('clubs', p.clubReq, o); pushClub(p.clubReq); } }
        p.clubReq = null; store.set('players', uid, p);
        return send(ws, { t: 'club', club: mine ? clubView(mine, uid) : null, req: null });
      }
      case 'clubanswer': { // Chef nimmt eine Anfrage an oder lehnt sie ab
        const c = mine && store.get('clubs', mine);
        if (!c || c.owner !== uid) return err('Nur der Club-Chef kann Anfragen beantworten.');
        const who = String(m.uid || '');
        if (!(c.reqs || []).some((r) => r.uid === who)) return pushClub(mine);
        const q = store.get('players', who);
        if (m.ok) {
          if (c.members.length >= CLUB_MAX) return err('Der Club ist voll.');
          if (!q || clubOf(who)) { c.reqs = c.reqs.filter((r) => r.uid !== who); store.set('clubs', mine, c); return pushClub(mine); }
          addMember(mine, c, who);
          pushClub(mine);
          toUid(who, { t: 'club', club: clubView(mine, who), joined: true }); // Begrüßung beim Neuen
          return;
        } else {
          c.reqs = c.reqs.filter((r) => r.uid !== who);
          store.set('clubs', mine, c);
          if (q && q.clubReq === mine) { q.clubReq = null; store.set('players', who, q); }
          toUid(who, { t: 'club', club: null, req: null, declined: c.name });
        }
        return pushClub(mine);
      }
      case 'clubcreate': {
        if (mine) return err('Du bist schon in einem Club.');
        const name = clip(m.name, 30);
        if (name.length < 3) return err('Der Clubname braucht mindestens 3 Zeichen.');
        if ([...store.all('clubs').values()].some((c) => c.name.toLowerCase() === name.toLowerCase())) return err('Diesen Clubnamen gibt es schon.');
        const id = crypto.randomBytes(8).toString('hex');
        store.set('clubs', id, { name, desc: clip(m.desc, 200), code: clubCode(), owner: uid, members: [uid], created: now() });
        store.set('clubchat', id, { msgs: [{ id: 's' + now(), uid: '', name: 'DartScan', text: `Club „${name}“ wurde gegründet 🎯`, t: now(), sys: true }] });
        if (p.clubReq) { const o = store.get('clubs', p.clubReq); if (o) { o.reqs = (o.reqs || []).filter((r) => r.uid !== uid); store.set('clubs', p.clubReq, o); } }
        p.club = id; p.clubReq = null; store.set('players', uid, p);
        return pushClub(id);
      }
      case 'clubjoin': {
        if (mine) return err('Du bist schon in einem Club. Verlass ihn zuerst.');
        const code = clip(m.code, 8).toUpperCase();
        const entry = [...store.all('clubs').entries()].find(([, c]) => c.code === code);
        if (!entry) return err('Club nicht gefunden – Code prüfen.');
        const [id, c] = entry;
        if (c.members.length >= CLUB_MAX) return err('Der Club ist voll.');
        addMember(id, c, uid);
        return pushClub(id);
      }
      case 'clubleave': {
        if (!mine) return send(ws, { t: 'club', club: null });
        const c = store.get('clubs', mine);
        c.members = c.members.filter((x) => x !== uid);
        p.club = null; store.set('players', uid, p);
        if (!c.members.length) { store.del('clubs', mine); store.del('clubchat', mine); }
        else {
          if (c.owner === uid) c.owner = c.members[0];
          store.set('clubs', mine, c);
          sysMsg(mine, `${p.name} hat den Club verlassen.`);
          pushClub(mine);
        }
        return send(ws, { t: 'club', club: null });
      }
      case 'clubkick': {
        const c = mine && store.get('clubs', mine);
        if (!c || c.owner !== uid) return err('Nur der Club-Chef kann Mitglieder entfernen.');
        const who = String(m.uid || '');
        if (who === uid || !c.members.includes(who)) return;
        c.members = c.members.filter((x) => x !== who);
        store.set('clubs', mine, c);
        const q = store.get('players', who); if (q) { q.club = null; store.set('players', who, q); }
        toUid(who, { t: 'club', club: null, kicked: true });
        sysMsg(mine, `${q ? q.name : 'Ein Mitglied'} wurde entfernt.`);
        return pushClub(mine);
      }
      case 'clubedit': {
        const c = mine && store.get('clubs', mine);
        if (!c || c.owner !== uid) return err('Nur der Club-Chef kann den Club bearbeiten.');
        if (m.desc != null) c.desc = clip(m.desc, 200);
        if (m.newCode) c.code = clubCode();
        store.set('clubs', mine, c);
        return pushClub(mine);
      }
      case 'clubmsg': {
        if (!mine) return err('Du bist in keinem Club.');
        // Chat darf „<3“ & Co. enthalten – angezeigt wird immer als reiner Text
        const text = String(m.text == null ? '' : m.text).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
        if (!text) return;
        const t = now();
        ws.chatTimes = (ws.chatTimes || []).filter((x) => t - x < 10e3);
        if (ws.chatTimes.length >= 6) return err('Nicht so schnell – kurz warten.');
        ws.chatTimes.push(t);
        const msg = { id: crypto.randomBytes(5).toString('hex'), uid, name: p.name, text, t };
        const chat = store.get('clubchat', mine) || { msgs: [] };
        chat.msgs.push(msg);
        if (chat.msgs.length > CHAT_KEEP) chat.msgs.splice(0, chat.msgs.length - CHAT_KEEP);
        store.set('clubchat', mine, chat);
        const c = store.get('clubs', mine);
        for (const u of c.members) toUid(u, { t: 'clubmsg', msg });
        return;
      }
      case 'clubdelmsg': {
        const c = mine && store.get('clubs', mine);
        const chat = c && store.get('clubchat', mine);
        if (!chat) return;
        const i = chat.msgs.findIndex((x) => x.id === m.id);
        if (i < 0 || (chat.msgs[i].uid !== uid && c.owner !== uid)) return;
        chat.msgs.splice(i, 1);
        store.set('clubchat', mine, chat);
        return pushClub(mine);
      }
    }
  }
  function sysMsg(id, text) {
    const chat = store.get('clubchat', id) || { msgs: [] };
    chat.msgs.push({ id: 's' + crypto.randomBytes(4).toString('hex'), uid: '', name: 'DartScan', text, t: now(), sys: true });
    if (chat.msgs.length > CHAT_KEEP) chat.msgs.splice(0, chat.msgs.length - CHAT_KEEP);
    store.set('clubchat', id, chat);
  }

  // ================= Wochenturnier: Anmeldung =================
  function weeklyDoc() {
    const s = weeklySlot(now());
    let w = store.get('weekly', s.id);
    if (!w) w = store.set('weekly', s.id, { id: s.id, startsAt: s.startsAt, reg: {}, champion: null, players: 0 });
    return w;
  }
  function lastChampion() {
    const done = [...store.all('weekly').values()].filter((w) => w.champion).sort((a, b) => b.startsAt - a.startsAt);
    return done[0] ? { name: done[0].champion.name, day: done[0].id } : null;
  }
  function weeklyView(uid, liveInfo) {
    const w = weeklyDoc();
    return { id: w.id, startsAt: w.startsAt, checkinAt: w.startsAt - CHECKIN_MIN * 60e3, registered: Object.keys(w.reg).length, me: !!(uid && w.reg[uid]),
      champion: w.champion, last: lastChampion(), live: liveInfo || null, now: now() };
  }
  function weekly(ws, m, liveInfo) {
    const uid = ws.user && ws.user.uid;
    if (m.t === 'weeklyreg' || m.t === 'weeklyunreg') {
      if (!uid) return send(ws, { t: 'needauth' });
      const w = weeklyDoc();
      if (now() >= w.startsAt) return send(ws, { t: 'error', msg: 'Das Turnier hat schon begonnen – nächste Woche wieder!' });
      if (m.t === 'weeklyreg') w.reg[uid] = { name: player(uid, ws.user.name).name, t: now() };
      else delete w.reg[uid];
      store.set('weekly', w.id, w);
    }
    send(ws, { t: 'weekly', weekly: weeklyView(uid, liveInfo) });
  }
  const isRegistered = (uid) => { const w = weeklyDoc(); return !!w.reg[uid]; };
  function weeklyChampion(slotId, champ, nPlayers) {
    const w = store.get('weekly', slotId);
    if (!w) return;
    w.champion = champ ? { uid: champ.uid || null, name: champ.name } : null;
    w.players = nPlayers;
    store.set('weekly', slotId, w);
    if (champ && champ.uid) { const p = store.get('players', champ.uid); if (p) { p.weeklyWins = (p.weeklyWins || 0) + 1; store.set('players', champ.uid, p); } }
  }

  // ================= Bug-Meldungen =================
  async function bug(b, img) {
    const id = now().toString(36) + crypto.randomBytes(3).toString('hex');
    const doc = { id, at: now(), uid: b.uid || null, name: clip(b.name, 30), text: clip(b.text, 2000), meta: b.meta || {}, status: 'neu', hasImg: !!img };
    store.set('bugs', id, doc);
    if (img) await store.setRemote('bugimg', id, { img });
    metric((d) => { d.bugs = (d.bugs || 0) + 1; });
    notifyBug(doc, img).catch((e) => console.error('Bug-Benachrichtigung fehlgeschlagen:', e.message));
    return id;
  }

  // ================= Melden & Sperren =================
  async function preport(ws, m) {
    if (!ws.user) return send(ws, { t: 'needauth' });
    const r = await onProfileReport({ uid: ws.user.uid, name: player(ws.user.uid, ws.user.name).name }, { uid: m.uid, reason: m.reason, text: m.text, img: m.img });
    if (r && r.error) return send(ws, { t: 'error', msg: r.error });
    send(ws, { t: 'reported', again: !!(r && r.again), id: r && r.id });
  }
  // nach einer Sperre: aus Wochenturnier und Ranglisten nehmen
  function banned(uid) {
    topCache = null;
    const w = weeklyDoc();
    if (w.reg[uid]) { delete w.reg[uid]; store.set('weekly', w.id, w); }
  }

  // ================= Chef-Übersicht =================
  function overview(extra = {}) {
    const t = now();
    const players = store.all('players');
    const liveList = [...live.values()].filter((L) => t - L.seen < 150e3);
    const byMode = {};
    for (const L of liveList) if (L.playing) byMode[L.mode || 'local'] = (byMode[L.mode || 'local'] || 0) + 1;
    const days = [...store.all('metrics').values()].sort((a, b) => (a.day < b.day ? -1 : 1));
    const last = days.slice(-30).map((d) => {
      const u = Object.entries(d.users || {});
      return { day: d.day, active: u.filter(([k]) => !k.startsWith('g:')).length, guests: u.filter(([k]) => k.startsWith('g:')).length,
        minutes: Math.round(u.reduce((a, [, v]) => a + (v[1] || 0), 0)), openMin: Math.round(u.reduce((a, [, v]) => a + (v[0] || 0), 0)),
        newPlayers: d.newPlayers || 0, games: d.games || {}, sessions: d.sessions || 0, bugs: d.bugs || 0 };
    });
    const allP = [...players.entries()];
    // heute aktiv: auch wer erst kurz da war (noch keine Minuten gemeldet)
    const todayId = dayId(t);
    const todayActive = allP.filter(([, p]) => p.lastSeen && dayId(p.lastSeen) === todayId).length;
    if (last.length && last[last.length - 1].day === todayId) last[last.length - 1].active = Math.max(last[last.length - 1].active, todayActive);
    else last.push({ day: todayId, active: todayActive, guests: 0, minutes: 0, openMin: 0, newPlayers: 0, games: {}, sessions: 0, bugs: 0 });
    const totalMin = allP.reduce((a, [, p]) => a + (p.minutes || 0), 0);
    const weekAgo = t - 7 * 86400e3, dayAgo = t - 86400e3;
    const gamesTotal = {};
    for (const [, p] of allP) for (const k in p.games || {}) gamesTotal[k] = (gamesTotal[k] || 0) + p.games[k];
    return {
      at: t,
      now: { connections: liveList.length, accounts: new Set(liveList.filter((L) => !L.guest).map((L) => L.uid)).size, guests: liveList.filter((L) => L.guest).length,
        playing: liveList.filter((L) => L.playing).length, byMode, screens: liveList.reduce((o, L) => { o[L.screen || '?'] = (o[L.screen || '?'] || 0) + 1; return o; }, {}) },
      players: { known: allP.length, active24h: allP.filter(([, p]) => p.lastSeen > dayAgo).length, active7d: allP.filter(([, p]) => p.lastSeen > weekAgo).length,
        new7d: allP.filter(([, p]) => p.firstSeen > weekAgo).length, totalMinutes: Math.round(totalMin), avgMinutes: allP.length ? Math.round(totalMin / allP.length) : 0 },
      games: gamesTotal,
      days: last,
      topPlayers: allP.sort((a, b) => (b[1].minutes || 0) - (a[1].minutes || 0)).slice(0, 25)
        .map(([uid, p]) => ({ uid, name: p.name, minutes: Math.round(p.minutes || 0), trophies: p.trophies || 0, games: Object.values(p.games || {}).reduce((x, y) => x + y, 0), lastSeen: p.lastSeen, firstSeen: p.firstSeen, avg: p.stats ? p.stats.avg : null })),
      trophies: trophyTop(10),
      clubs: [...store.all('clubs').entries()].map(([id, c]) => ({ id, name: c.name, members: c.members.length, created: c.created })).sort((a, b) => b.members - a.members).slice(0, 25),
      weekly: weeklyView(null, extra.weeklyLive),
      bugs: [...store.all('bugs').values()].sort((a, b) => b.at - a.at).slice(0, 50),
      ...extra,
    };
  }

  const TYPES = new Set(['hello', 'activity', 'gamedone', 'statsync', 'setdarts', 'setav', 'profile', 'trophytop', 'clubget', 'clubcreate', 'clubjoin', 'clubleave', 'clubkick', 'clubedit', 'clubmsg', 'clubdelmsg', 'clublist', 'clubreq', 'clubreqcancel', 'clubanswer', 'weekly', 'weeklyreg', 'weeklyunreg', 'preport']);
  function handle(ws, m, ctx = {}) {
    switch (m.t) {
      case 'hello': return hello(ws, m);
      case 'activity': return activity(ws, m);
      case 'gamedone': return gameDone(ws, m);
      case 'statsync': return statSync(ws, m);
      case 'setdarts': return setDarts(ws, m);
      case 'setav': { // eigenes Profilbild (Symbol) wählen
        if (!ws.user) return send(ws, { t: 'needauth' });
        const av = m.av == null || m.av === '' ? null : String(m.av);
        if (av && !AVATARS.has(av)) return;
        const p = player(ws.user.uid, ws.user.name);
        p.av = av; store.set('players', ws.user.uid, p);
        topCache = null;
        const cid = clubOf(ws.user.uid);
        if (cid) pushClub(cid); // Clubmitglieder sehen das neue Bild gleich
        return send(ws, { t: 'me', me: publicProfile(ws.user.uid) });
      }
      case 'profile': return send(ws, { t: 'profile', profile: publicProfile(String(m.uid || '')) });
      case 'trophytop': return send(ws, { t: 'trophytop', list: trophyTop(50) });
      case 'preport': return preport(ws, m);
      case 'weekly': case 'weeklyreg': case 'weeklyunreg': return weekly(ws, m, ctx.weeklyLive);
      default: if (m.t.startsWith('club')) return club(ws, m);
    }
  }

  return { TYPES, handle, hello, detach, banned, rate, trophiesOf, trophyTop, publicProfile, player, bug, overview, weeklySlot: () => weeklySlot(now()), isRegistered, weeklyChampion, weeklyView, live, league };
}

module.exports = { createSocial, weeklySlot, viennaTime, viennaParts, league, LEAGUES, TROPHY_WIN, TROPHY_LOSS };
