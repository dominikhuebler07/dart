// Fair Play: Spieler melden (mit Kamerabildern, Spielverlauf und Screenshot) und Sperren.
// Meldungen und Sperren speichert der Server dauerhaft (Firestore „reports“, „bans“, Bilder in „repimg“).
// Gesperrte Konten können nicht mehr online spielen, keine Trophäen sammeln, nicht chatten und stehen in keiner Rangliste.
const crypto = require('crypto');

const KEEP_REPORTS = 300;          // ältere Meldungen (samt Bildern) werden automatisch gelöscht
const REPORTS_PER_DAY = 15;        // so viele Meldungen darf ein Spieler pro Tag abschicken
const MAX_SHOT = 240e3;            // eigener Screenshot (Data-URL, Zeichen)
const TZ = 'Europe/Vienna';

const clip = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
const isJpeg = (s) => typeof s === 'string' && s.length <= MAX_SHOT && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(s);
const fmtDate = (ms) => new Date(ms).toLocaleString('de-AT', { timeZone: TZ, day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });

function createModeration(opts = {}) {
  const store = opts.store;
  const now = opts.now || (() => Date.now());
  const notify = opts.notify || (async () => {});         // Telegram usw. (reports.add)
  const onBan = opts.onBan || (() => {});                 // laufende Verbindungen trennen usw.
  const sent = new Map();                                 // "uid|tag" -> Anzahl Meldungen heute
  const today = () => new Date(now()).toISOString().slice(0, 10);
  const newId = () => now().toString(36) + crypto.randomBytes(3).toString('hex');

  // ================= Sperren =================
  function banInfo(uid) {
    if (!uid) return null;
    const b = store.get('bans', uid);
    if (!b) return null;
    if (b.until && b.until <= now()) { store.del('bans', uid); return null; } // abgelaufen
    return b;
  }
  function banMessage(uid) {
    const b = banInfo(uid);
    if (!b) return null;
    return `Dein Konto ist ${b.until ? 'bis ' + fmtDate(b.until) : 'dauerhaft'} für Online-Spiele gesperrt.${b.reason ? ' Grund: ' + b.reason + '.' : ''}`;
  }
  function ban(uid, o = {}) {
    uid = clip(uid, 128);
    if (!uid) throw new Error('Konto-ID fehlt');
    const days = Math.max(0, Math.min(3650, Number(o.days) || 0));
    const p = store.get('players', uid);
    const b = { uid, name: clip(o.name || (p && p.name) || '', 30), reason: clip(o.reason, 120), at: now(), until: days ? now() + days * 86400e3 : 0, by: clip(o.by, 60), report: o.report ? clip(o.report, 40) : null };
    store.set('bans', uid, b);
    // offene Meldungen gegen diesen Spieler sind damit erledigt
    for (const [id, r] of store.all('reports')) if (r.target && r.target.uid === uid && r.status !== 'erledigt') { r.status = 'erledigt'; r.action = 'gesperrt'; store.set('reports', id, r, false); }
    try { onBan(uid, banMessage(uid)); } catch (e) { console.error('Sperre: Verbindung trennen fehlgeschlagen', e.message); }
    return b;
  }
  function unban(uid) {
    if (!store.get('bans', uid)) return false;
    store.del('bans', uid);
    return true;
  }
  // abgelaufene Sperren regelmäßig aufräumen (damit auch der Firestore-Eintrag verschwindet)
  function sweep() { for (const uid of [...store.all('bans').keys()]) banInfo(uid); }
  const timer = setInterval(sweep, 10 * 60e3); timer.unref?.();

  // ================= Meldungen =================
  function allowReporter(uid) {
    const k = uid + '|' + today();
    const n = sent.get(k) || 0;
    if (n >= REPORTS_PER_DAY) return false;
    sent.set(k, n + 1);
    if (sent.size > 5000) sent.clear();
    return true;
  }
  function trim() {
    const list = [...store.all('reports').values()].sort((a, b) => b.at - a.at);
    for (const r of list.slice(KEEP_REPORTS)) remove(r.id);
  }
  async function save(rep, frames, shot) {
    const doc = {
      id: rep.id, at: rep.at, kind: rep.kind, room: rep.room || null, tourn: rep.tourn || null,
      reason: clip(rep.reason, 60), text: clip(rep.text, 600),
      reporter: { uid: rep.reporter.uid, name: clip(rep.reporter.name, 30) }, target: { uid: rep.target.uid || null, name: clip(rep.target.name, 30) },
      targetCam: rep.targetCam == null ? null : !!rep.targetCam, log: rep.log || [],
      nFrames: frames.length, hasShot: !!shot, status: 'neu',
    };
    store.set('reports', doc.id, doc);
    try {
      if (frames.length) await store.setRemote('repimg', doc.id, { frames });
      if (shot) await store.setRemote('repimg', doc.id + '-s', { img: shot });
    } catch (e) { console.error('Meldungs-Bilder nicht gespeichert:', e.message); }
    trim();
    return doc;
  }

  // Meldung aus einem Online-Spiel (rooms.js liefert Kamerabilder + Spielverlauf)
  async function fromGame(rep) {
    if (!allowReporter(rep.reporter.uid)) return { error: 'Du hast heute schon sehr viele Meldungen geschickt.' };
    const shot = isJpeg(rep.shot) ? rep.shot : null;
    const frames = (rep.frames || []).filter((f) => f && typeof f.img === 'string').slice(-6);
    const at = new Date(now()).toISOString();
    const doc = await save({ ...rep, id: rep.id || newId(), at: now() }, frames, shot);
    notify({ ...rep, id: doc.id, at, frames: shot ? [...frames, { img: shot, ts: now(), dart: 'Screenshot' }] : frames }).catch?.((e) => console.error('Meldung: Benachrichtigung fehlgeschlagen', e.message));
    return { id: doc.id };
  }

  // Meldung außerhalb eines Spiels (Spielerprofil, Club, Rangliste): ohne Kamerabilder
  async function fromProfile(reporter, m) {
    const uid = clip(m.uid, 128);
    const p = uid && store.get('players', uid);
    if (!p) return { error: 'Spieler nicht gefunden.' };
    if (uid === reporter.uid) return { error: 'Dich selbst kannst du nicht melden.' };
    const dup = [...store.all('reports').values()].some((r) => r.reporter.uid === reporter.uid && r.target.uid === uid && now() - r.at < 86400e3);
    if (dup) return { again: true };
    if (!allowReporter(reporter.uid)) return { error: 'Du hast heute schon sehr viele Meldungen geschickt.' };
    const shot = isJpeg(m.img) ? m.img : null;
    const rep = { id: newId(), at: now(), kind: 'profil', reason: m.reason, text: m.text, reporter: { uid: reporter.uid, name: reporter.name }, target: { uid, name: p.name }, targetCam: null, log: [] };
    const doc = await save(rep, [], shot);
    notify({ ...rep, at: new Date(rep.at).toISOString(), room: '–', reason: doc.reason, text: doc.text, frames: shot ? [{ img: shot, ts: now(), dart: 'Screenshot' }] : [] })
      .catch?.((e) => console.error('Meldung: Benachrichtigung fehlgeschlagen', e.message));
    return { id: doc.id };
  }

  function setStatus(id, status) {
    return store.update('reports', id, (r) => { r.status = status === 'erledigt' ? 'erledigt' : 'neu'; });
  }
  function remove(id) {
    store.del('reports', id);
    store.delRemote('repimg', id).catch(() => {});
    store.delRemote('repimg', id + '-s').catch(() => {});
  }
  async function images(id) {
    const [a, b] = await Promise.all([store.getRemote('repimg', id).catch(() => null), store.getRemote('repimg', id + '-s').catch(() => null)]);
    return { frames: (a && a.frames) || [], shot: (b && b.img) || null };
  }

  // für die Chef-Übersicht
  function view() {
    const reports = [...store.all('reports').values()].sort((a, b) => b.at - a.at);
    const count = {};
    for (const r of reports) if (r.target && r.target.uid) count[r.target.uid] = (count[r.target.uid] || 0) + 1;
    const bans = [...store.all('bans').keys()].map(banInfo).filter(Boolean).sort((a, b) => b.at - a.at);
    return {
      open: reports.filter((r) => r.status !== 'erledigt').length,
      reports: reports.slice(0, 60).map((r) => ({ ...r, against: count[r.target.uid] || 0, banned: !!banInfo(r.target.uid) })),
      bans,
    };
  }

  return { ban, unban, banInfo, banMessage, isBanned: (uid) => !!banInfo(uid), fromGame, fromProfile, setStatus, remove, images, view, sweep };
}

module.exports = { createModeration };
