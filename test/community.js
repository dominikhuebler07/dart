// Tests: Datenspeicher (Firestore-Umwandlung, Datei), Trophäen, Clubs+Chat, Wochenturnier, Bot, Schutz
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { createStore, enc, dec, encFields, decFields, parseServiceAccount } = require('../store.js');
const { createSocial, weeklySlot, viennaParts } = require('../social.js');
const { createRooms } = require('../rooms.js');
const { createGuard } = require('../guard.js');
const Bot = require('../public/bot.js');
const Game = require('../public/game.js');

let pass = 0;
const ok = (c, m) => { assert(c, m); pass++; };

(async () => {
  // ---------- Firestore-Werte hin und zurück ----------
  const sample = { a: 1, b: 2.5, c: 'x', d: true, e: null, f: [1, 'y', { g: 3 }], h: { i: { j: 'k' } } };
  ok(JSON.stringify(decFields(encFields(sample))) === JSON.stringify(sample), 'Firestore-Umwandlung verlustfrei');
  ok(enc(7).integerValue === '7' && enc(0.5).doubleValue === 0.5 && dec({ timestampValue: '2026-01-01T00:00:00Z' }) === Date.parse('2026-01-01T00:00:00Z'), 'Zahlen/Zeit richtig');
  // Dienstkonto: JSON oder base64
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const saObj = { project_id: 'p1', client_email: 'x@p1.iam.gserviceaccount.com', private_key: pem.replace(/\n/g, '\\n'), token_uri: 'https://oauth2.googleapis.com/token' };
  ok(parseServiceAccount(JSON.stringify(saObj)).private_key.includes('\n') && parseServiceAccount(Buffer.from(JSON.stringify(saObj)).toString('base64')).project_id === 'p1', 'Dienstkonto als JSON oder base64');
  ok(parseServiceAccount('quatsch') === null, 'ungültiges Dienstkonto erkannt');

  // ---------- Firestore-Speicher mit nachgebautem Google ----------
  const calls = [];
  const fakeFetch = async (url, opts = {}) => {
    calls.push({ url, opts });
    const json = (o) => ({ ok: true, status: 200, json: async () => o, text: async () => JSON.stringify(o) });
    if (url.includes('oauth2')) {
      const assertion = decodeURIComponent(/assertion=([^&]+)/.exec(opts.body)[1]);
      const [h, b, sig] = assertion.split('.');
      const okSig = crypto.verify('RSA-SHA256', Buffer.from(h + '.' + b), crypto.createPublicKey(privateKey), Buffer.from(sig.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
      return okSig ? json({ access_token: 'tok', expires_in: 3600 }) : { ok: false, status: 401, text: async () => 'bad' };
    }
    if (url.includes('/documents/players?')) return json({ documents: [{ name: 'projects/p1/databases/(default)/documents/players/u1', fields: encFields({ name: 'Anna', trophies: 120 }) }] });
    if (url.includes('/documents/clubs?')) return json({});
    if (url.endsWith(':commit')) return json({ writeResults: [] });
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
  };
  const fsStore = createStore({ serviceAccount: parseServiceAccount(JSON.stringify(saObj)), fetch: fakeFetch, cols: ['players', 'clubs'], urgentMs: 10, lazyMs: 50 });
  ok((await fsStore.load()) === 'firestore' && fsStore.get('players', 'u1').trophies === 120, 'lädt Daten aus Firestore (signierte Anmeldung)');
  fsStore.set('players', 'u2', { name: 'Ben', trophies: 50 });
  await new Promise((r) => setTimeout(r, 300));
  const commit = calls.find((c) => c.url.endsWith(':commit'));
  ok(commit && JSON.parse(commit.opts.body).writes[0].update.name.endsWith('/players/u2') && commit.opts.headers.Authorization === 'Bearer tok', 'schreibt Änderungen gesammelt zurück');

  // ---------- Datei-Speicher ----------
  const file = path.join(os.tmpdir(), 'ds-store-' + process.pid + '.json');
  const s1 = createStore({ serviceAccount: null, file, cols: ['players'], urgentMs: 5 });
  await s1.load();
  s1.set('players', 'a', { name: 'A' });
  await s1.flush();
  const s2 = createStore({ serviceAccount: null, file, cols: ['players'] });
  await s2.load();
  ok(s2.get('players', 'a').name === 'A', 'Datei-Speicher überlebt Neustart');
  fs.unlinkSync(file);

  // ---------- Gemeinschaft ----------
  let t = Date.UTC(2026, 11, 2, 10, 0); // Mittwoch
  const store = createStore({ serviceAccount: null, file: null, cols: ['players', 'clubs', 'clubchat', 'weekly', 'metrics', 'bugs', 'config'] });
  await store.load();
  const bugs = [];
  const social = createSocial({ store, now: () => t, notifyBug: async (b) => bugs.push(b) });
  let n = 0;
  const sock = (uid, name) => ({ readyState: 1, msgs: [], user: uid ? { uid, name, email: uid + '@x.at' } : null, id: ++n, send(x) { this.msgs.push(JSON.parse(x)); }, last(tp) { return [...this.msgs].reverse().find((m) => m.t === tp); } });
  const A = sock('ua', 'Anna'), B = sock('ub', 'Ben'), C = sock('uc', 'Chris'), G = sock(null);
  for (const s of [A, B, C]) social.handle(s, { t: 'hello', device: 'dev' + s.id + 'xxxxxx' });
  social.handle(G, { t: 'hello', device: 'guestdevice123' });
  ok(A.last('me').me.trophies === 0, 'Profil angelegt');

  // Trophäen
  social.rate('ua', 'ub', 'R1');
  ok(A.last('trophies').delta === 50 && B.last('trophies').delta === 0 && social.trophiesOf('ua') === 50, '+50 für Sieg, nie unter 0');
  social.rate('ub', 'ua', 'R2');
  ok(social.trophiesOf('ua') === 10 && social.trophiesOf('ub') === 50, '−40 bei Niederlage');
  for (let i = 0; i < 6; i++) social.rate('ua', 'ub', 'x');
  ok(social.trophiesOf('ua') === 10 + 3 * 50, 'höchstens 5 gewertete Spiele pro Tag gegen denselben Gegner');
  ok(social.trophyTop()[0].uid === 'ua', 'Trophäen-Rangliste');

  // Darts
  social.handle(A, { t: 'setdarts', darts: { brand: 'Target<script>', model: 'Power 9Five', weight: 999, note: 'x'.repeat(500) } });
  const pd = social.publicProfile('ua').darts;
  ok(pd.brand === 'Targetscript' && pd.weight === 60 && pd.note.length === 120, 'Darts gespeichert und gesäubert');

  // Clubs
  social.handle(A, { t: 'clubcreate', name: 'Triple Trouble', desc: 'Freitags' });
  const club = A.last('club').club;
  ok(club && club.code && club.members.length === 1, 'Club gegründet');
  social.handle(B, { t: 'clubjoin', code: club.code.toLowerCase() });
  ok(B.last('club').club.members.length === 2, 'Beitritt per Code');
  social.handle(C, { t: 'clubjoin', code: 'FALSCH' });
  ok(/nicht gefunden/.test(C.last('error').msg), 'falscher Code');
  social.handle(B, { t: 'clubmsg', text: '<b>Hallo</b> Leute' });
  ok(A.last('clubmsg').msg.text === '<b>Hallo</b> Leute' && A.last('clubmsg').msg.name === 'Ben', 'Chat-Nachricht kommt bei allen an (als Text)');
  for (let i = 0; i < 8; i++) social.handle(B, { t: 'clubmsg', text: 'spam ' + i });
  ok(/Nicht so schnell/.test(B.last('error').msg), 'Chat-Bremse');
  social.handle(B, { t: 'clubkick', uid: 'ua' });
  ok(/Club-Chef/.test(B.last('error').msg), 'nur der Chef entfernt Mitglieder');
  social.handle(A, { t: 'clubkick', uid: 'ub' });
  ok(B.last('club').club === null && A.last('club').club.members.length === 1, 'Chef entfernt Mitglied');
  social.handle(C, { t: 'clubmsg', text: 'hi' });
  ok(/in keinem Club/.test(C.last('error').msg), 'Fremde können nicht schreiben');
  social.handle(G, { t: 'clubcreate', name: 'Gast' });
  ok(G.last('needauth'), 'Club nur mit Konto');

  // Öffentliche Clubliste + Beitrittsanfrage an den Chef
  social.handle(G, { t: 'clublist', q: '' });
  const dir = G.last('clublist').clubs;
  ok(dir.length === 1 && dir[0].name === 'Triple Trouble' && dir[0].members === 1 && !('code' in dir[0]), 'Clubliste für alle sichtbar – ohne Einladungscode');
  social.handle(G, { t: 'clublist', q: 'xyz' });
  ok(G.last('clublist').clubs.length === 0, 'Clubsuche filtert');
  social.handle(C, { t: 'clubreq', id: dir[0].id });
  ok(C.last('club').req && C.last('club').req.name === 'Triple Trouble', 'Anfrage gesendet');
  ok(A.last('clubreqnew').from === 'Chris' && A.last('club').club.reqs.length === 1, 'Chef bekommt die Anfrage');
  social.handle(C, { t: 'clublist', q: '' });
  ok(C.last('clublist').clubs[0].requested === true, 'Liste zeigt „Anfrage gesendet“');
  social.handle(B, { t: 'clubanswer', uid: 'uc', ok: true });
  ok(/Club-Chef/.test(B.last('error').msg), 'nur der Chef beantwortet Anfragen');
  social.handle(A, { t: 'clubanswer', uid: 'uc', ok: false });
  ok(C.last('club').declined === 'Triple Trouble' && A.last('club').club.reqs.length === 0, 'Ablehnen');
  t += 6000;
  social.handle(C, { t: 'clubreq', id: dir[0].id });
  social.handle(A, { t: 'clubanswer', uid: 'uc', ok: true });
  ok(C.last('club').club && C.last('club').club.members.length === 2 && C.last('club').joined, 'Annehmen: Chris ist im Club');
  ok(!store.get('players', 'uc').clubReq, 'offene Anfrage erledigt');
  social.handle(C, { t: 'setav', av: '🐼' });
  ok(A.last('club').club.members.find((x) => x.uid === 'uc').av === '🐼', 'neues Profilbild kommt sofort bei den Clubmitgliedern an');
  social.handle(C, { t: 'clubleave' });

  // Profilbild (nur Symbole aus der Auswahl)
  social.handle(A, { t: 'setav', av: '🦊' });
  ok(A.last('me').me.av === '🦊' && social.publicProfile('ua').av === '🦊', 'Profilbild gespeichert');
  social.handle(A, { t: 'setav', av: '<img src=x>' });
  ok(social.publicProfile('ua').av === '🦊', 'fremde Werte werden ignoriert');
  social.handle(A, { t: 'clubget' });
  ok(A.last('club').club.members.find((x) => x.uid === 'ua').av === '🦊', 'Profilbild in der Mitgliederliste');

  // Spielzeit
  social.handle(A, { t: 'activity', screen: 'game', mode: 'quick', playing: true });
  t += 60e3;
  social.handle(A, { t: 'activity', screen: 'game', mode: 'quick', playing: true });
  t += 60e3;
  social.handle(A, { t: 'activity', screen: 'home', playing: false });
  ok(Math.round(store.get('players', 'ua').minutes) === 1 && Math.round(store.get('players', 'ua').openMin) === 2, 'Spielzeit: nur gespielte Minuten zählen');
  social.handle(A, { t: 'gamedone', mode: 'bot' });
  const ov = social.overview();
  ok(ov.now.connections === 4 && ov.now.guests === 1 && ov.games.bot === 1 && ov.players.known === 3, 'Chef-Übersicht zählt Leute, Gäste, Spiele');

  // Bug
  await social.bug({ uid: 'ua', name: 'Anna', text: 'Kamera hängt', meta: { screen: 'game' } }, 'data:image/jpeg;base64,AAAA');
  ok(bugs.length === 1 && store.all('bugs').size === 1 && (await store.getRemote('bugimg', [...store.all('bugs').keys()][0])).img.startsWith('data:'), 'Bug gespeichert + gemeldet');

  // ---------- Wochenturnier ----------
  const slot = weeklySlot(t);
  const vp = viennaParts(slot.startsAt);
  ok(vp.wd === 6 && vp.h === 17 && vp.mi === 0, 'Wochenturnier: Samstag 17:00 Wiener Zeit');
  const summer = weeklySlot(Date.UTC(2026, 6, 1, 10));
  ok(viennaParts(summer.startsAt).h === 17, 'auch in der Sommerzeit 17:00');
  social.handle(A, { t: 'weeklyreg' });
  social.handle(B, { t: 'weeklyreg' });
  ok(A.last('weekly').weekly.me && A.last('weekly').weekly.registered === 1 && B.last('weekly').weekly.registered === 2, 'Anmeldung');

  const R = createRooms({ now: () => t, later: (fn) => fn(), legPause: 0, startDelay: 0,
    onQuickResult: (w, l, tag) => social.rate(w, l, tag), trophiesOf: (u) => social.trophiesOf(u),
    weekly: { slot: () => social.weeklySlot(), allowed: (u) => social.isRegistered(u), onChampion: (id, p, k) => social.weeklyChampion(id, p, k) } });
  const ws = (uid, name) => ({ readyState: 1, meta: {}, msgs: [], user: { uid, name, email: uid + '@x.at' }, send(x) { this.msgs.push(JSON.parse(x)); }, close() {}, last(tp) { return [...this.msgs].reverse().find((m) => m.t === tp); } });
  const wa = ws('ua', 'Anna'), wb = ws('ub', 'Ben'), wc = ws('uc', 'Chris');
  R.handle(wa, { t: 'tjoin', fmt: 'weekly' });
  ok(/Check-in/.test(wa.last('error').msg), 'Check-in erst 15 min vorher');
  t = slot.checkinAt + 60e3; R.tick();
  R.handle(wa, { t: 'tjoin', fmt: 'weekly' }); R.handle(wb, { t: 'tjoin', fmt: 'weekly' }); R.handle(wc, { t: 'tjoin', fmt: 'weekly' });
  ok(wa.last('tourn').tourn.players.length === 2 && /nicht angemeldet/.test(wc.last('error').msg), 'nur Angemeldete checken ein');
  t = slot.startsAt + 1000; R.tick();
  const T = wa.last('tourn').tourn;
  ok(T.status === 'running' && T.fmt === 'weekly', 'startet pünktlich');
  // Spiel durchspielen: 2 Legs gewinnt Anna
  const winLeg = () => {
    for (let k = 0; k < 40; k++) {
      const room = [...R.rooms.values()][0];
      if (!room) return;
      const g = room.game, cur = g.players[g.current];
      const uid = room.players.find((p) => p.id === cur.id).uid;
      const s = uid === 'ua' ? wa : wb;
      if (uid === 'ua') { const rem = cur.score; const d = rem > 60 ? { seg: 20, mult: 3 } : rem === 50 ? { seg: 25, mult: 2 } : rem % 2 === 0 && rem <= 40 ? { seg: rem / 2, mult: 2 } : { seg: 1, mult: 1 }; R.handle(s, { t: 'dart', dart: d }); }
      else R.handle(s, { t: 'dart', dart: { seg: 0, mult: 0 } });
      const g2 = room.game;
      if (g2.finished) { R.tick(); return; }
      if (Game.turnComplete(g2)) R.handle(s, { t: 'next' });
    }
  };
  winLeg(); winLeg();
  const wk = store.get('weekly', slot.id);
  ok(wk.champion && wk.champion.name === 'Anna' && store.get('players', 'ua').weeklyWins === 1, 'Sieger gespeichert');

  // ---------- Zufallsgegner: Trophäen + nach Ende nichts mehr ändern ----------
  const before = social.trophiesOf('uc');
  const q1 = ws('uc', 'Chris'), q2 = ws('ud', 'Dora');
  R.handle(q1, { t: 'quick', startScore: 301 }); R.handle(q2, { t: 'quick', startScore: 301 });
  const room = [...R.rooms.values()].find((r) => r.kind === 'quick');
  ok(room && room.game, 'Zufallsgegner gefunden');
  // Chris gewinnt durch Aufgabe von Dora
  R.handle(q2, { t: 'leave' });
  ok(social.trophiesOf('uc') === before + 50 && q1.last('room').room.players[0].uid, 'Aufgabe gegen Fremde: Trophäen + Konto-ID für Profile');
  R.handle(q1, { t: 'undo' });
  ok(social.trophiesOf('uc') === before + 50, 'Trophäen nur einmal');

  // ---------- Bot ----------
  const avg = (lvl) => { let d = 0, k = 0; for (let i = 0; i < 120; i++) { const g = Game.create([{ id: 'b', name: 'B' }], { startScore: 501 }); let gg = 0; while (!g.finished && gg++ < 400) { Game.addDart(g, Bot.throwDart(g.turn.darts.reduce((r, x) => r - x.value, g.turn.startScore), 3 - g.turn.darts.length, true, lvl)); if (!g.finished && Game.turnComplete(g)) Game.next(g); } d += Game.stats(g, 0).darts; k++; } return (501 * k / d) * 3; };
  const a1 = avg(1), a2 = avg(2), a3 = avg(3), a5 = avg(5);
  ok(a1 > 12 && a1 < 24 && a2 > a1 && a2 < 33 && a3 > a2 && a3 < 48 && a5 > 78 && a5 < 100, `Bot-Stärken passen (Anfänger Ø ${a1.toFixed(0)}, Hobby Ø ${a2.toFixed(0)}, Verein Ø ${a3.toFixed(0)}, Weltklasse Ø ${a5.toFixed(0)})`);
  ok(Bot.target(40, 3, true).mult === 2 && Bot.target(40, 3, true).seg === 20 && Bot.target(501, 3, true).seg === 20, 'Bot zielt sinnvoll (D20 bei 40, sonst T20)');

  // ---------- Schutz ----------
  const gd = createGuard({ now: () => 0 });
  let allowed = 0; for (let i = 0; i < 10; i++) if (gd.allow('k', 6, 1000)) allowed++;
  ok(allowed === 6, 'Bremse pro Zeitfenster');
  const fake = {}; let okMsgs = 0; for (let i = 0; i < 400; i++) if (gd.msg(fake, 100)) okMsgs++;
  ok(okMsgs < 200, 'Nachrichten-Flut wird gestoppt');
  let conns = 0; for (let i = 0; i < 150; i++) if (gd.connOpen('1.2.3.4')) conns++;
  ok(conns === 120, 'höchstens 120 Verbindungen pro Adresse (Mobilfunk teilt sich Adressen)');

  console.log(`Gemeinschafts-Tests ok (${pass})`);
})().catch((e) => { console.error(e); process.exit(1); });
