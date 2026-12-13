// Geräte koppeln (unabhängig vom Transport, damit testbar):
//  - Bildschirm (Fernseher/Laptop) zeigt Spielstand und Kamerabild des Handys
//  - Zweites Handy als zweite Kamera (links/rechts) für genauere Treffer
// Ablauf: Das Zusatzgerät holt sich einen Code (linknew), das Haupt-Handy gibt ihn ein (linkjoin).
const crypto = require('crypto');

function createLinks(opts = {}) {
  const now = opts.now || (() => Date.now());
  const CODE_TTL = opts.codeTtl || 15 * 60e3;
  const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  /** @type {Map<string, any>} Code -> Kopplung */
  const links = new Map();
  const byToken = new Map();   // Geräte-Token -> Kopplung
  const ctlTokens = new Map(); // Handy-Token -> Set(Kopplungen) – ein Handy kann mehrere Geräte steuern
  // Laptop/Fernseher zeigt EINEN Code, die Handys geben ihn ein (1. Handy = Kamera, 2. Handy = zusätzliche Kamera)
  const hosts = new Map();      // Host-Code -> { code, ctl, ctlToken, created }
  const hostByToken = new Map(); // Steuer-Token -> Host

  const send = (ws, msg) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); };
  function newCode() {
    let c;
    do c = Array.from({ length: 5 }, () => CHARS[crypto.randomInt(CHARS.length)]).join(''); while (links.has(c) || hosts.has(c));
    return c;
  }
  const token = () => crypto.randomBytes(12).toString('hex');

  // alle Geräte, die an diesem Haupt-Handy hängen
  function devicesOf(ctl, role) {
    const out = [];
    for (const L of links.values()) if (L.ctl === ctl && L.device && (!role || L.role === role)) out.push(L);
    return out;
  }
  function info(L) { return { code: L.code, role: L.role, name: L.name, online: !!(L.device && L.device.readyState === 1) }; }
  function tellCtl(ctl) {
    if (!ctl) return;
    send(ctl, { t: 'links', devices: devicesOf(ctl).map(info) });
  }

  function handle(ws, m) {
    switch (m.t) {
      case 'linknew': { // Zusatzgerät: Bildschirm oder 2. Kamera
        const role = m.role === 'cam2' ? 'cam2' : m.role === 'cam' ? 'cam' : 'display';
        drop(ws);
        const L = { code: newCode(), role, device: ws, ctl: null, created: now(), token: token(), ctlToken: null, name: String(m.name || '').slice(0, 24) };
        links.set(L.code, L);
        byToken.set(L.token, L);
        ws.link = L;
        return send(ws, { t: 'linkcode', code: L.code, role, token: L.token });
      }
      case 'linkresume': { // nach Verbindungsabbruch (Gerät oder Haupt-Handy)
        const tk = String(m.token || '');
        const L = byToken.get(tk);
        if (L) {
          L.device = ws; ws.link = L;
          send(ws, { t: L.ctl ? 'linked' : 'linkcode', code: L.code, role: L.role, token: L.token });
          if (L.ctl) { tellCtl(L.ctl); if (L.last) send(ws, L.last); }
          return;
        }
        const set = ctlTokens.get(tk);
        if (!set || !set.size) return send(ws, { t: 'linkgone' });
        ws.ctlToken = tk;
        for (const K of set) {
          K.ctl = ws;
          (ws.ctlLinks || (ws.ctlLinks = new Set())).add(K);
          send(K.device, { t: 'linked', code: K.code, role: K.role, token: K.token });
        }
        send(ws, { t: 'linkok', ctlToken: tk, resumed: true });
        return tellCtl(ws);
      }
      case 'linkhost': { // Laptop/Fernseher: eigenen Kopplungs-Code holen (oder nach Neuladen den alten wieder nehmen)
        const tk = String(m.ctlToken || '');
        let H = tk && hostByToken.get(tk);
        if (!H) {
          const ctlTk = tk && ctlTokens.has(tk) ? tk : (ws.ctlToken || token());
          H = { code: newCode(), ctl: ws, ctlToken: ctlTk, created: now() };
          hosts.set(H.code, H); hostByToken.set(ctlTk, H);
        }
        H.ctl = ws; ws.ctlToken = H.ctlToken; ws.host = H;
        // schon gekoppelte Handys wieder an diesen Laptop hängen
        for (const K of ctlTokens.get(H.ctlToken) || []) {
          K.ctl = ws;
          (ws.ctlLinks || (ws.ctlLinks = new Set())).add(K);
          send(K.device, { t: 'linked', code: K.code, role: K.role, token: K.token });
        }
        send(ws, { t: 'linkhostcode', code: H.code, ctlToken: H.ctlToken });
        return tellCtl(ws);
      }
      case 'linkhostjoin': { // Handy gibt den Code vom Laptop/Fernseher ein
        const H = hosts.get(String(m.code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
        if (!H || !H.ctl || H.ctl.readyState !== 1) return send(ws, { t: 'linkfail', msg: 'Code nicht gefunden. Steht er noch am Laptop bzw. Fernseher?' });
        if (H.ctl === ws) return send(ws, { t: 'linkfail', msg: 'Das ist dieses Gerät selbst.' });
        const mine = devicesOf(H.ctl).filter((L) => L.device !== ws);
        const busy = (r) => mine.some((L) => L.role === r && L.device && L.device.readyState === 1);
        let role = m.role === 'cam' || m.role === 'cam2' ? m.role : !busy('cam') ? 'cam' : !busy('cam2') ? 'cam2' : null;
        if (!role) return send(ws, { t: 'linkfail', msg: 'Es sind schon zwei Handys verbunden.' });
        if (busy(role)) return send(ws, { t: 'linkfail', msg: role === 'cam' ? 'Es ist schon ein 1. Handy verbunden – wähle „2. Handy“.' : 'Es ist schon ein 2. Handy verbunden.' });
        // altes (getrenntes) Handy in dieser Rolle ersetzen
        for (const L of mine) if (L.role === role) { send(L.device, { t: 'unlinked' }); remove(L); }
        if (ws.link) remove(ws.link);
        const L = { code: newCode(), role, device: ws, ctl: H.ctl, created: now(), token: token(), ctlToken: H.ctlToken, name: String(m.name || '').slice(0, 24) };
        links.set(L.code, L); byToken.set(L.token, L); ws.link = L;
        if (!ctlTokens.has(L.ctlToken)) ctlTokens.set(L.ctlToken, new Set());
        ctlTokens.get(L.ctlToken).add(L);
        (H.ctl.ctlLinks || (H.ctl.ctlLinks = new Set())).add(L);
        send(ws, { t: 'linked', code: L.code, role, token: L.token, host: true });
        send(H.ctl, { t: 'linkok', code: L.code, role, ctlToken: L.ctlToken });
        return tellCtl(H.ctl);
      }
      case 'linkjoin': { // Haupt-Handy gibt den Code ein
        const L = links.get(String(m.code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
        if (!L || !L.device) return send(ws, { t: 'error', msg: 'Code nicht gefunden. Steht er noch am anderen Gerät?' });
        if (L.ctl && L.ctl !== ws && L.ctl.readyState === 1) return send(ws, { t: 'error', msg: 'Dieses Gerät ist schon mit einem anderen Handy gekoppelt.' });
        if (L.device === ws) return send(ws, { t: 'error', msg: 'Das ist dieses Gerät selbst.' });
        L.ctl = ws;
        ws.ctlToken = ws.ctlToken || token();
        L.ctlToken = ws.ctlToken;
        if (!ctlTokens.has(L.ctlToken)) ctlTokens.set(L.ctlToken, new Set());
        ctlTokens.get(L.ctlToken).add(L);
        (ws.ctlLinks || (ws.ctlLinks = new Set())).add(L);
        send(ws, { t: 'linkok', code: L.code, role: L.role, ctlToken: L.ctlToken });
        send(L.device, { t: 'linked', code: L.code, role: L.role, token: L.token });
        return tellCtl(ws);
      }
      case 'unlink': {
        if (m.code) { // Haupt-Handy trennt ein Gerät
          const L = links.get(String(m.code));
          if (L && L.ctl === ws) { send(L.device, { t: 'unlinked' }); remove(L); tellCtl(ws); }
          return;
        }
        if (ws.link) { const ctl = ws.link.ctl; remove(ws.link); tellCtl(ctl); }
        return;
      }
      case 'show': { // Haupt-Handy -> Bildschirme: aktueller Spielstand
        const msg = { t: 'show', state: m.state };
        for (const L of devicesOf(ws, 'display')) { L.last = msg; send(L.device, msg); }
        return;
      }
      case 'dispcmd': { // Bildschirm (Laptop) -> Haupt-Handy: Wurf korrigieren/eintragen, weiter, zurück
        const L = ws.link;
        if (!L || L.role !== 'display' || !L.ctl) return;
        const c = m.cmd || {};
        const kind = ['correct', 'add', 'remove', 'next', 'undo', 'miss', 'home', 'stats', 'newgame', 'resume', 'rematch', 'learn', 'learnresume', 'learnagain', 'learnnext'].includes(c.kind) ? c.kind : null;
        if (!kind) return;
        if (!['correct', 'add', 'remove', 'next', 'undo'].includes(kind)) { // Steuerung ohne Pfeil (neues Spiel, Revanche, Statistik …)
          const start = [101, 201, 301, 501, 701, 901].includes(Number(c.start)) ? Number(c.start) : undefined;
          send(L.ctl, { t: 'dispcmd', code: L.code, cmd: { kind, start, doubleOut: typeof c.doubleOut === 'boolean' ? c.doubleOut : undefined } });
          return;
        }
        const seg = Number(c.dart && c.dart.seg), mult = Number(c.dart && c.dart.mult);
        const dart = (seg === 0 && mult === 0) || (seg >= 1 && seg <= 20 && mult >= 1 && mult <= 3) || (seg === 25 && (mult === 1 || mult === 2)) ? { seg, mult } : null;
        if ((kind === 'correct' || kind === 'add') && !dart) return;
        const index = Number.isInteger(c.index) && c.index >= 0 && c.index < 3 ? c.index : null;
        send(L.ctl, { t: 'dispcmd', code: L.code, cmd: { kind, dart, index, which: c.which === 'last' ? 'last' : 'cur' } });
        return;
      }
      case 'cam2ctl': { // Haupt-Handy -> 2. Kamera: Aufnahme beginnt / Pfeile ziehen / Pause
        for (const L of devicesOf(ws, 'cam2')) send(L.device, { t: 'cam2ctl', phase: m.phase, key: m.key, frames: !!m.frames });
        return;
      }
      case 'cam2check': { // Haupt-Handy -> alle Prüf-Kameras: „schau dir den Pfeil an dieser Stelle genau an“
        const x = Number(m.x), y = Number(m.y);
        if (!Number.isInteger(m.id) || !Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 400 || Math.abs(y) > 400) return;
        const bdir = Array.isArray(m.bdir) && m.bdir.length === 2 && m.bdir.every(Number.isFinite) ? m.bdir : null;
        for (const L of devicesOf(ws, 'cam2')) send(L.device, { t: 'cam2check', id: m.id, key: m.key, x, y, bdir });
        return;
      }
      case 'cam2seen': { // 2. Handy -> Laptop/Haupt-Handy: alle Pfeile, die es in dieser Aufnahme selbst gesehen hat
        const L = ws.link;
        if (!(L && L.role === 'cam2' && L.ctl) || !Array.isArray(m.list)) return;
        const list = m.list.slice(0, 8).filter((d) => d && Number.isInteger(d.sid) && Number.isFinite(d.x) && Number.isFinite(d.y) && Math.abs(d.x) < 400 && Math.abs(d.y) < 400)
          .map((d) => ({ sid: d.sid, x: d.x, y: d.y, age: Number.isFinite(d.age) ? Math.max(0, Math.min(60000, d.age)) : 0, unsure: !!d.unsure, bdir: Array.isArray(d.bdir) && d.bdir.length === 2 && d.bdir.every(Number.isFinite) ? d.bdir : null }));
        send(L.ctl, { t: 'cam2seen', code: L.code, key: m.key, list, q: Number.isFinite(m.q) ? m.q : null });
        return;
      }
      case 'cam2dart': { // Prüf-Kamera -> Haupt-Handy: Antwort auf eine Prüfung (Messung oder null)
        const L = ws.link;
        if (!(L && L.role === 'cam2' && L.ctl) || !Number.isInteger(m.id)) return; // ohne Prüf-Nummer: alte Version, ignorieren
        const d = m.dart && Number.isFinite(m.dart.x) && Number.isFinite(m.dart.y) ? { x: m.dart.x, y: m.dart.y, bdir: Array.isArray(m.dart.bdir) ? m.dart.bdir : null, unsure: !!m.dart.unsure } : null;
        send(L.ctl, { t: 'cam2dart', code: L.code, id: m.id, dart: d, key: m.key, q: Number.isFinite(m.q) ? m.q : null, ts: now() });
        return;
      }
      // ---------- Kamera-Handy für Laptop/PC: das Handy filmt und erkennt, der Laptop spielt (alle Funktionen) ----------
      case 'camctl': { // Laptop -> Kamera-Handy: Aufnahme-Nummer, Phase (werfen/ziehen/Pause), Bild gewünscht, Befehle
        const phase = ['throw', 'pull', 'idle'].includes(m.phase) ? m.phase : 'idle';
        const cmd = m.cmd === 'rebase' ? 'rebase' : null;
        const msg = { t: 'camctl', key: String(m.key || '').slice(0, 80), phase, frames: !!m.frames, cmd, who: String(m.who || '').slice(0, 40) };
        for (const L of devicesOf(ws, 'cam')) send(L.device, msg);
        return;
      }
      case 'camdart': { // Kamera-Handy -> Laptop: erkannter Pfeil
        const L = ws.link;
        if (!(L && L.role === 'cam' && L.ctl)) return;
        const d = m.dart || {};
        const seg = Number(d.seg), mult = Number(d.mult);
        const ok = (seg === 0 && mult === 0) || (seg >= 1 && seg <= 20 && mult >= 1 && mult <= 3) || (seg === 25 && (mult === 1 || mult === 2));
        if (!ok) return;
        const num = (v) => (Number.isFinite(v) && Math.abs(v) < 1000 ? v : undefined);
        const bdir = Array.isArray(d.bdir) && d.bdir.length === 2 && d.bdir.every(Number.isFinite) ? d.bdir : undefined;
        send(L.ctl, { t: 'camdart', code: L.code, key: String(m.key || '').slice(0, 80), dart: { seg, mult, value: seg * mult, x: num(d.x), y: num(d.y), bdir, unsure: !!d.unsure, auto: true, cid: Number.isInteger(d.cid) ? d.cid : undefined, q: Number.isFinite(d.q) && d.q > 0 && d.q < 20 ? d.q : undefined } });
        return;
      }
      case 'camfix': { // Laptop -> Kamera-Handy: ein erkannter Pfeil wurde korrigiert (Handy lernt daraus)
        const o = m.old || {}, n = m.neu || {};
        const num = (v) => (Number.isFinite(v) && Math.abs(v) < 1000 ? v : undefined);
        const msg = { t: 'camfix', old: { seg: Number(o.seg), mult: Number(o.mult), x: num(o.x), y: num(o.y), bdir: Array.isArray(o.bdir) && o.bdir.length === 2 && o.bdir.every(Number.isFinite) ? o.bdir : undefined, cid: Number.isInteger(o.cid) ? o.cid : undefined }, neu: { seg: Number(n.seg), mult: Number(n.mult) } };
        for (const L of devicesOf(ws, 'cam')) send(L.device, msg);
        return;
      }
      case 'camrep': { // Kamera-Handy -> Laptop: Eintrag fürs Erkennungsprotokoll (mit Bildausschnitten)
        const L = ws.link;
        if (!(L && L.role === 'cam' && L.ctl) || !m.entry || typeof m.entry !== 'object') return;
        if (JSON.stringify(m.entry).length > 240e3) return;
        send(L.ctl, { t: 'camrep', code: L.code, entry: m.entry });
        return;
      }
      case 'camclear': { // Kamera-Handy -> Laptop: Scheibe ist wieder leer (Pfeile gezogen)
        const L = ws.link;
        if (L && L.role === 'cam' && L.ctl) send(L.ctl, { t: 'camclear', code: L.code, key: String(m.key || '').slice(0, 80) });
        return;
      }
      case 'camstate': { // Kamera-Handy -> Laptop: bereit? Statuszeile
        const L = ws.link;
        if (L && L.role === 'cam' && L.ctl) send(L.ctl, { t: 'camstate', code: L.code, ready: !!m.ready, text: String(m.text || '').slice(0, 120), q: Number.isFinite(m.q) ? m.q : null });
        return;
      }
      case 'camframe': { // Kamera-Handy -> Laptop: Livebild (für den Laptop selbst und für Online-Gegner)
        const L = ws.link;
        if (!(L && (L.role === 'cam' || L.role === 'cam2') && L.ctl)) return;
        if (typeof m.img !== 'string' || m.img.length > 200e3 || !m.img.startsWith('data:image/jpeg;base64,')) return;
        if (L.ctl.bufferedAmount > 600e3) return; // Laptop kommt nicht nach: Bild auslassen statt stauen
        send(L.ctl, { t: 'camframe', code: L.code, role: L.role, img: m.img, label: typeof m.label === 'string' ? m.label.slice(0, 12) : null });
        return;
      }
      case 'cam2state': { // 2. Kamera -> Haupt-Handy: bereit / Scheibe verloren
        const L = ws.link;
        if (L && L.role === 'cam2' && L.ctl) send(L.ctl, { t: 'cam2state', code: L.code, ready: !!m.ready, q: m.q });
        return;
      }
    }
  }
  const TYPES = new Set(['linknew', 'linkresume', 'linkjoin', 'linkhost', 'linkhostjoin', 'unlink', 'show', 'dispcmd', 'cam2ctl', 'cam2check', 'cam2dart', 'cam2seen', 'cam2state', 'camctl', 'camdart', 'camclear', 'camstate', 'camframe', 'camfix', 'camrep']);

  // Kamerabild des Haupt-Handys an seine Bildschirme
  function relay(ws, msg) {
    if (!ws.ctlLinks) return;
    for (const L of ws.ctlLinks) if (L.ctl === ws && L.role === 'display') send(L.device, msg);
  }

  function remove(L) {
    links.delete(L.code);
    byToken.delete(L.token);
    if (L.ctlToken && ctlTokens.has(L.ctlToken)) { ctlTokens.get(L.ctlToken).delete(L); if (!ctlTokens.get(L.ctlToken).size) ctlTokens.delete(L.ctlToken); }
    if (L.ctl && L.ctl.ctlLinks) L.ctl.ctlLinks.delete(L);
    if (L.device && L.device.link === L) L.device.link = null;
  }
  // Gerät bekommt einen neuen Code: alte, noch nicht gekoppelte Codes dieses Geräts verwerfen
  function drop(ws) { if (ws.link && !ws.link.ctl) remove(ws.link); }

  // Verbindung weg: Kopplung bleibt (für Wiederverbinden), Gegenstelle informieren
  function detach(ws) {
    if (ws.link && ws.link.device === ws) tellCtl(ws.link.ctl);
    if (ws.ctlLinks) for (const L of ws.ctlLinks) if (L.ctl === ws) send(L.device, { t: 'ctloffline' });
  }

  function sweep() {
    const t = now();
    for (const H of [...hosts.values()]) {
      const gone = !H.ctl || H.ctl.readyState !== 1;
      if (gone && t - (H.goneSince || (H.goneSince = t)) > 60 * 60e3) { hosts.delete(H.code); hostByToken.delete(H.ctlToken); }
      else if (!gone) H.goneSince = 0;
    }
    for (const L of [...links.values()]) {
      const devGone = !L.device || L.device.readyState !== 1;
      const ctlGone = !L.ctl || L.ctl.readyState !== 1;
      if (!L.ctl && t - L.created > CODE_TTL) remove(L);
      else if (devGone && ctlGone && t - (L.goneSince || (L.goneSince = t)) > 30 * 60e3) remove(L);
      else if (!(devGone && ctlGone)) L.goneSince = 0;
    }
  }

  return { links, hosts, handle, relay, detach, sweep, TYPES };
}

module.exports = { createLinks };
