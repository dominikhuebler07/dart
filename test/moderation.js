// Tests: Spieler melden (im Spiel und aus dem Profil), Sperren, Anmeldung nach „hello“
const assert = require('assert');
const { createStore } = require('../store.js');
const { createSocial } = require('../social.js');
const { createRooms } = require('../rooms.js');
const { createModeration } = require('../moderation.js');
const { createAuth } = require('../auth.js');

let pass = 0;
const ok = (c, m) => { assert(c, m); pass++; };
const tick = () => new Promise((r) => setTimeout(r, 5));

(async () => {
  let t = Date.UTC(2026, 11, 6, 10, 0);
  const store = createStore({ serviceAccount: null, file: null, cols: ['players', 'clubs', 'clubchat', 'weekly', 'metrics', 'bugs', 'config', 'reports', 'bans'] });
  await store.load();
  const notified = [], kicked = [];
  const mod = createModeration({ store, now: () => t, notify: async (r) => notified.push(r), onBan: (uid, msg) => kicked.push([uid, msg]) });
  const social = createSocial({ store, now: () => t, isBanned: (u) => mod.isBanned(u), onProfileReport: (u, m) => mod.fromProfile(u, m) });
  const auth = createAuth({ dev: true, banned: '' });
  auth.setBanCheck((uid) => mod.banMessage(uid));

  // Anmeldung nach „hello“ (das war der Fehler „social.hello is not a function“)
  ok(typeof social.hello === 'function', 'hello ist erreichbar');
  const sock = (uid, name) => ({ readyState: 1, meta: {}, msgs: [], user: uid ? { uid, name, email: uid + '@x.at' } : null, send(x) { this.msgs.push(JSON.parse(x)); }, close() {}, last(tp) { return [...this.msgs].reverse().find((m) => m.t === tp); } });
  const G = sock(null);
  social.handle(G, { t: 'hello', device: 'geraet-123456' });
  G.user = { uid: 'ua', name: 'Anna', email: 'ua@x.at' };
  social.hello(G, { device: 'geraet-123456' });
  ok(G.last('me') && G.last('me').me.name === 'Anna', 'Gast → Konto nach Anmeldung');

  const A = G, B = sock('ub', 'Ben');
  social.handle(B, { t: 'hello', device: 'geraet-bbbbbb' });

  // ---------- Melden aus dem Profil ----------
  const shot = 'data:image/jpeg;base64,' + Buffer.from('bild').toString('base64');
  social.handle(A, { t: 'preport', uid: 'ub', reason: 'Beleidigung im Chat', text: 'schreibt <b>Mist</b>', img: shot });
  await tick();
  ok(A.last('reported') && !A.last('reported').again, 'Profil-Meldung angenommen');
  const v1 = mod.view();
  ok(v1.open === 1 && v1.reports[0].target.uid === 'ub' && v1.reports[0].hasShot && !/[<>]/.test(v1.reports[0].text), 'Meldung gespeichert (Screenshot, Text gesäubert)');
  ok(notified.length === 1 && notified[0].frames.length === 1, 'Benachrichtigung mit Screenshot');
  social.handle(A, { t: 'preport', uid: 'ub', reason: 'x', text: 'nochmal' });
  await tick();
  ok(A.last('reported').again && mod.view().reports.length === 1, 'doppelte Meldung am selben Tag wird nicht gezählt');
  social.handle(A, { t: 'preport', uid: 'ua', reason: 'x', text: 'ich' });
  await tick();
  ok(/selbst/.test(A.last('error').msg), 'sich selbst melden geht nicht');
  social.handle(sock(null), { t: 'preport', uid: 'ub', reason: 'x' });
  const imgs = await mod.images(v1.reports[0].id);
  ok(imgs.shot === shot, 'Screenshot abrufbar');

  // ---------- Melden im Online-Spiel (mit Kamerabildern) ----------
  const R = createRooms({ now: () => t, later: (fn) => fn(), legPause: 0, startDelay: 0, onReport: (r) => mod.fromGame(r) });
  const wa = sock('ua', 'Anna'), wc = sock('uc', 'Chris');
  R.handle(wa, { t: 'create', name: 'Anna' });
  const code = wa.last('joined').code;
  R.handle(wc, { t: 'join', code, name: 'Chris' });
  R.handle(wa, { t: 'start', startScore: 301 });
  const frame = 'data:image/jpeg;base64,' + Buffer.from('kamerabild').toString('base64');
  R.handle(wc, { t: 'frame', img: frame, dart: 'T20' });
  const cId = wc.last('joined').id;
  R.handle(wa, { t: 'report', target: cId, reason: 'Würfe falsch gezählt', text: 'zählt falsch', img: shot });
  await tick(); await tick();
  ok(wa.last('reported') && wa.last('reported').id, 'Meldung im Spiel angenommen');
  const gr = mod.view().reports.find((r) => r.target.uid === 'uc');
  ok(gr && gr.kind === 'friends' && gr.nFrames === 1 && gr.hasShot && gr.targetCam === true, 'Kamerabild + Screenshot gespeichert');
  ok((await mod.images(gr.id)).frames[0].img === frame, 'Kamerabilder abrufbar');

  // ---------- Sperren ----------
  Object.assign(social.player('uc', 'Chris'), { trophies: 500, mail: true });
  ok(social.trophyTop(10).some((p) => p.uid === 'uc'), 'vor der Sperre in der Trophäen-Rangliste');
  mod.ban('uc', { days: 7, reason: 'Schummeln', by: 'chef' });
  social.banned('uc');
  ok(kicked.length === 1 && kicked[0][0] === 'uc' && /bis .* gesperrt.*Schummeln/.test(kicked[0][1]), 'Gesperrter fliegt raus (mit Grund und Dauer)');
  ok(mod.view().reports.find((r) => r.id === gr.id).status === 'erledigt', 'offene Meldungen gegen ihn erledigt');
  ok(!social.trophyTop(10).some((p) => p.uid === 'uc'), 'nicht mehr in der Trophäen-Rangliste');
  let err = null;
  try { await auth.verify('dev:uc:Chris'); } catch (e) { err = e; }
  ok(err && err.banned && /gesperrt/.test(err.message), 'Anmeldung für Online-Spiele abgelehnt');
  ok((await auth.verify('dev:uc:Chris', { ignoreBan: true })).uid === 'uc', 'Problem melden geht trotzdem');
  ok(mod.view().bans.length === 1, 'Sperrliste');
  t += 8 * 86400e3;
  ok(!mod.isBanned('uc') && (await auth.verify('dev:uc:Chris')).uid === 'uc', 'Sperre läuft nach 7 Tagen ab');
  mod.ban('uc', { days: 0, reason: 'dauerhaft' });
  ok(/dauerhaft/.test(mod.banMessage('uc')), 'dauerhafte Sperre');
  ok(mod.unban('uc') && !mod.isBanned('uc'), 'entsperren');

  // Aufräumen: Meldung löschen
  mod.remove(gr.id);
  ok(!mod.view().reports.some((r) => r.id === gr.id), 'Meldung gelöscht');

  console.log(`Melde-/Sperr-Tests ok (${pass})`);
})().catch((e) => { console.error(e); process.exit(1); });
