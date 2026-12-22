// Geräte koppeln:
//  - Haupt-Handy (Kamera): Code eines Bildschirms oder einer 2. Kamera eingeben
//  - Bildschirm (Fernseher/Laptop): zeigt Spielstand, Ansagen und Kamerabild groß
//  - 2. Kamera (zweites Handy): erkennt Pfeile aus einem anderen Winkel, das Haupt-Handy verrechnet beide
(() => {
  'use strict';
  const DS = window.DS, B = window.Board, Game = window.DartGame;
  const $ = (s) => document.querySelector(s);
  const esc = DS.esc, LS = DS.LS, toast = DS.toast, net = DS.net;

  // ======================= Haupt-Handy =======================
  let devices = [];          // gekoppelte Geräte (vom Server)
  let ctlToken = sessionStorage.getItem('ds.ctlToken') || null;
  const cam2State = new Map(); // Code -> { ready, q, ts }

  function linkCountUpdate() {
    const displays = devices.filter((d) => d.role === 'display' && d.online).length;
    DS.linkCount = displays;
    const n = devices.filter((d) => d.online).length;
    $('#b-link-n').textContent = n ? n : '';
    $('#b-link').classList.toggle('on', n > 0);
    const phones = devices.filter((d) => d.role === 'cam' || d.role === 'cam2').length;
    $('#devices-tile-status').textContent = devices.length
      ? [phones ? (phones === 1 ? '1 Handy' : phones + ' Handys') : '', displays ? displays + ' Bildschirm' + (displays > 1 ? 'e' : '') : ''].filter(Boolean).join(' · ') + ' verbunden'
      : 'Laptop oder Fernseher + Handy als Kamera';
    remoteCamUI();
    if (devices.length) net.keep.add('link'); else net.keep.delete('link');
    renderDeviceLists();
  }
  // Laptop/Fernseher: immer beide Handy-Plätze zeigen
  function renderDeviceLists() {
    const slot = (r, name) => {
      const d = devices.find((x) => x.role === r);
      const st = !d ? null : r === 'cam2' ? cam2State.get(d.code) : rcam;
      const sub = !d ? (r === 'cam' ? 'noch nicht verbunden' : 'noch nicht verbunden (freiwillig)')
        : !d.online ? 'getrennt – verbindet sich wieder …'
          : st && st.ready ? 'verbunden ✓ Scheibe erkannt' : 'verbunden ✓ sucht die Scheibe …';
      return `<li class="${d && d.online ? 'ok' : ''}"><span><b>${name}</b> <span class="muted small">${esc(sub)}</span></span>${d ? `<button type="button" class="btn ghost small-btn" data-unlink="${d.code}">Trennen</button>` : ''}</li>`;
    };
    let html = slot('cam', '1. Handy') + slot('cam2', '2. Handy');
    html += devices.filter((d) => d.role === 'display').map((d) => `<li><span><b>Bildschirm</b> <span class="muted small">${d.online ? 'verbunden ✓' : 'getrennt'}</span></span><button type="button" class="btn ghost small-btn" data-unlink="${d.code}">Trennen</button></li>`).join('');
    for (const sel of ['#dv-slots', '#lk-list']) { const el = $(sel); if (el) el.innerHTML = html; }
  }
  // ---------- Laptop/Fernseher: Code für die Handys ----------
  const host = { kind: LS.get('ds.hostKind', null), code: null };
  document.body.classList.toggle('tv', host.kind === 'tv');
  function hostQr(code) { try { return window.QR.svg(location.origin + location.pathname + '?handy=' + code); } catch (_) { return ''; } }
  function renderHost() {
    $('#dv-hcode').textContent = host.code || '-----';
    $('#dv-hqr').innerHTML = host.code ? hostQr(host.code) : '';
    const lk = $('#lk-host');
    if (lk) lk.innerHTML = host.code
      ? `<p class="muted small">Am Handy dart-scan.com öffnen → Geräte koppeln → „1. Handy als Kamera“ bzw. „2. Handy als Kamera“ → Code eingeben (oder QR-Code scannen):</p><div class="lobby-code">${esc(host.code)}</div><div class="dv-qr">${hostQr(host.code)}</div>`
      : '<p class="muted small">Code wird geholt …</p>';
  }
  async function startHost(kind) {
    if (kind) { host.kind = kind; LS.set('ds.hostKind', kind); }
    document.body.classList.toggle('tv', host.kind === 'tv');
    net.keep.add('link');
    try { await net.connect(); } catch (e) { return toast(e.message); }
    net.send({ t: 'linkhost', ctlToken: ctlToken || '' });
  }
  net.on('linkhostcode', (m) => {
    host.code = m.code;
    if (m.ctlToken) { ctlToken = m.ctlToken; sessionStorage.setItem('ds.ctlToken', ctlToken); }
    renderHost();
  });
  function pickTile(id, panel) {
    document.querySelectorAll('#screen-devices .dv-four .tile').forEach((t) => t.classList.toggle('sel', t.id === id));
    setTimeout(() => { const el = $(panel); if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 60);
  }
  function showHost(kind) {
    pickTile((kind || host.kind) === 'tv' ? 'dv-tv' : 'dv-laptop', '#dv-host');
    $('#dv-host').classList.remove('hidden'); $('#dv-phone').classList.add('hidden');
    renderHost(); renderDeviceLists();
    startHost(kind);
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-unlink]');
    if (!b) return;
    net.send({ t: 'unlink', code: b.dataset.unlink });
    devices = devices.filter((d) => d.code !== b.dataset.unlink);
    linkCountUpdate();
  });

  async function join(code) { // (alt) Handy steuert einen Bildschirm, der einen Code zeigt
    code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 5) return toast('Der Code hat 5 Zeichen');
    try { await net.connect(); } catch (e) { return toast(e.message); }
    net.keep.add('link');
    net.send({ t: 'linkjoin', code });
  }
  net.on('linkok', (m) => {
    if (m.ctlToken) { ctlToken = m.ctlToken; sessionStorage.setItem('ds.ctlToken', ctlToken); }
    if (!m.resumed) { toast(m.role === 'cam2' ? '2. Handy verbunden ✓' : m.role === 'cam' ? '1. Handy verbunden ✓ – es zählt jetzt die Pfeile' : 'Bildschirm gekoppelt ✓ – Spielstand erscheint dort'); window.Sound && window.Sound.ok(); }
    if (m.role === 'cam') setTimeout(() => rcamSync(true), 300);
    if (m.role === 'cam2') { ctlKey = null; }
    pushState(true);
  });
  net.on('links', (m) => { devices = m.devices || []; linkCountUpdate(); });
  net.on('dispcmd', (m) => { if (role === 'main' && m.cmd && DS.displayCmd) DS.displayCmd(m.cmd); });
  net.on('linkgone', () => {
    if (role === 'main') { ctlToken = null; sessionStorage.removeItem('ds.ctlToken'); devices = []; linkCountUpdate(); }
  });
  net.on('reconnected', () => { resume(); });
  function resume() {
    if (role === 'main' && host.kind && (host.code || ctlToken)) net.send({ t: 'linkhost', ctlToken: ctlToken || '' });
    else if (role === 'main' && ctlToken) net.send({ t: 'linkresume', token: ctlToken });
    if ((role === 'display' || role === 'cam2' || role === 'cam') && devToken) net.send({ t: 'linkresume', token: devToken });
  }
  $('#b-link').onclick = () => { renderHost(); renderDeviceLists(); if (!host.code) startHost(host.kind || 'laptop'); $('#dlg-link').showModal(); };
  $('#go-devices').onclick = () => {
    renderDeviceLists();
    // schon als Laptop/Fernseher eingerichtet? Dann gleich den Code zeigen
    if (host.kind && (host.code || devices.length)) showHost(); else { $('#dv-host').classList.add('hidden'); $('#dv-phone').classList.add('hidden'); }
    DS.show('devices');
  };

  // ---------- Spielstand an die Bildschirme ----------
  let sayQueue = [], sayId = 0;
  DS.hooks.speak.push((parts) => { if (DS.linkCount) { sayQueue.push({ id: ++sayId, parts: Array.isArray(parts) ? parts : [parts] }); pushState(true); } });
  const dmap = (d) => ({ l: B.label(d), x: Number.isFinite(d.x) ? Math.round(d.x * 10) / 10 : null, y: Number.isFinite(d.y) ? Math.round(d.y * 10) / 10 : null, m: d.mult, v: !!d.void });
  // letzte Aufnahmen aller Spieler, neueste zuerst (Spieler wechseln sich reihum ab)
  function visits(g, meI) {
    const n = g.players.length, out = [];
    for (let k = 1; k <= 6; k++) {
      const pi = (((g.current - k) % n) + n) % n;
      const H = g.players[pi].history, h = H[H.length - 1 - Math.floor((k - 1) / n)];
      if (!h) break;
      out.push({ p: g.players[pi].name, darts: h.darts.map(dmap), scored: h.scored, bust: !!h.bust, mine: DS.mode === 'local' || pi === meI });
    }
    return out;
  }
  function gameState() {
    const g = DS.game;
    if (!g) return null;
    const meI = DS.meIndex();
    const players = g.players.map((p, i) => {
      const st = Game.stats(g, i);
      return { name: p.name, score: p.score, legs: p.legs || 0, avg: Math.round(st.avg * 10) / 10, darts: st.darts, me: i === meI };
    });
    const t = g.turn, cur = g.players[g.current];
    const total = t.darts.filter((d) => !d.void).reduce((s, d) => s + d.value, 0);
    const co = !g.finished && !t.bust && !Game.turnComplete(g) ? Game.checkout(cur.score, 3 - t.darts.length, g.doubleOut) : null;
    const winner = g.finished ? g.players.find((p) => p.id === g.winner) : null;
    return {
      kind: 'game', mode: DS.mode, startScore: g.startScore, doubleOut: g.doubleOut, current: g.current, players,
      turn: { darts: t.darts.map(dmap), total, bust: !!t.bust, won: !!t.won, done: Game.turnComplete(g) },
      hist: visits(g, meI), edit: !!(DS.canEdit && DS.canEdit()),
      checkout: co, winner: winner ? winner.name : null, room: DS.room ? DS.room.code : null,
      canRematch: !!(DS.canRematch && DS.canRematch()), tourn: !!(DS.room && DS.room.tourn),
      winSub: winner ? (() => { const st = Game.stats(g, g.players.indexOf(winner)); return `${st.darts} Pfeile · Ø ${st.avg.toFixed(1).replace('.', ',')}`; })() : '',
    };
  }
  let learnSnap = null;
  DS.hooks.learn.push(() => {
    learnSnap = {
      kind: 'learn', title: $('#lp-title').textContent, stage: $('#lp-stage').textContent,
      label: $('#lp-tlabel').textContent, target: $('#lp-tval').textContent, sub: $('#lp-tsub').textContent,
      metric: $('#lp-metric').textContent, need: $('#lp-need').textContent, progress: parseFloat($('#lp-bar').style.width) || 0,
      darts: [...document.querySelectorAll('#lp-darts .chip')].map((c) => (c.classList.contains('filled') ? c.firstChild.textContent : '')),
      info: DS.learnInfo ? DS.learnInfo() : null,
    };
    pushState(false);
  });
  DS.hooks.update.push(() => pushState(false));
  DS.hooks.show.push(() => pushState(false));
  let lastPush = 0, pushT = null;
  function pushState(now) {
    if (!DS.linkCount) { sayQueue = []; return; }
    clearTimeout(pushT);
    const go = () => {
      lastPush = Date.now();
      const screenName = document.querySelector('.screen:not(.hidden)');
      const scr = screenName ? screenName.id.replace('screen-', '') : '';
      let state = scr === 'learnplay' && learnSnap ? learnSnap : (scr === 'game' ? gameState() : null);
      if (state && state.kind === 'learn' && DS.learnInfo) state.info = DS.learnInfo();
      if (!state && scr === 'stats' && DS.statsHtml) state = { kind: 'stats', html: DS.statsHtml() };
      if (!state) state = { kind: 'idle', screen: scr };
      if (state.kind === 'idle' && DS.homeInfo) try { state.home = DS.homeInfo(); } catch (_) {}
      state.say = sayQueue.slice(-4);
      try { if (DS.diag) state.diag = DS.diag(); } catch (_) {}
      net.send({ t: 'show', state });
    };
    if (now || Date.now() - lastPush > 250) go(); else pushT = setTimeout(go, 250);
  }
  // regelmäßig auffrischen (falls der Bildschirm neu lädt)
  setInterval(() => { if (DS.linkCount) { sayQueue = sayQueue.filter((s) => s.id > sayId - 4); pushState(false); } }, 2000);

  // ---------- Kamera-Handy (Laptop/PC spielt, Handy filmt und erkennt) ----------
  // Der Laptop ist das Haupt-Gerät mit ALLEN Funktionen (online, Bot, Turniere, Club, Lernen …). Das Handy steht an
  // der Scheibe, erkennt die Pfeile und schickt sie hierher; der Laptop sagt dem Handy, wann geworfen wird.
  const rcam = { ready: false, text: '', frame: null, frameAt: 0, ctl: { key: null, phase: 'idle' }, sentAt: 0, sent: '' };
  const rcamOnline = () => role === 'main' && devices.some((d) => d.role === 'cam' && d.online);
  function rcamWantFrames() {
    const scr = (document.querySelector('.screen:not(.hidden)') || {}).id || '';
    return /game|learnplay|cam$/.test(scr) || (DS.mode === 'online' && !!DS.room);
  }
  function rcamSync(force) {
    if (!rcamOnline()) return;
    // immer den aktuellen Stand des Laptops nehmen (auch wenn irgendwo nur „Pause“ gesetzt wurde)
    const ph = DS.detector.phase;
    rcam.ctl = { key: DS.turnKey() || '', phase: ph === 'throw' || ph === 'pull' ? ph : 'idle' };
    const msg = { t: 'camctl', key: String(rcam.ctl.key || ''), phase: rcam.ctl.phase, frames: rcamWantFrames() };
    const sig = JSON.stringify(msg);
    if (!force && sig === rcam.sent && Date.now() - rcam.sentAt < 3000) return;
    rcam.sent = sig; rcam.sentAt = Date.now();
    net.send(msg);
  }
  DS.remoteCam = {
    active: rcamOnline,
    get ready() { return rcam.ready; },
    get text() { return rcam.text; },
    get frame() { return rcam.frame; },
    get frameSmall() { return rcam.frameSmall || (rcam.frame && rcam.frame.length <= 110e3 ? rcam.frame : null); },
    frameFresh: () => !!rcam.frame && Date.now() - rcam.frameAt < 3000,
    sync() { rcamSync(false); },
    // Korrektur am Laptop: das Handy lernt daraus und schickt den Protokoll-Eintrag (mit Bildern) zurück
    fix(old, d) {
      const msg = { t: 'camfix', old: { seg: old.seg, mult: old.mult, x: old.x, y: old.y, bdir: old.bdir, cid: old.cid }, neu: { seg: d.seg, mult: d.mult } };
      if (rcamOnline()) net.send(msg);
      else DS.saveReportEntry && DS.saveReportEntry({ t: new Date().toISOString(), detected: window.Board.label(old), corrected: window.Board.label(d), x: old.x, y: old.y, bdir: old.bdir, setup: { note: 'Kamera-Handy nicht verbunden – ohne Bilder' } });
    },
    rebaseline() { if (rcamOnline()) net.send({ t: 'camctl', key: String(rcam.ctl.key || ''), phase: rcam.ctl.phase, frames: rcamWantFrames(), cmd: 'rebase' }); },
  };
  setInterval(() => rcamSync(false), 500);
  net.on('camdart', (m) => {
    if (role !== 'main' || !m.dart) return;
    if (String(m.key) !== String(DS.turnKey() || '')) return; // gehört zu einer schon beendeten Aufnahme
    const d = { ...m.dart, rcam: true };
    // 2. Handy da? Dann schaut es sich den Pfeil auch an, beide Messungen werden verrechnet
    if (DS.fuse && DS.fuse.active()) DS.fuse.main(d, null); else DS.acceptDart(d, null);
  });
  net.on('camrep', (m) => { if (role === 'main' && m.entry && DS.saveReportEntry) DS.saveReportEntry({ ...m.entry, via: 'Kamera-Handy' }); });
  net.on('camclear', (m) => { if (role === 'main' && String(m.key) === String(DS.turnKey() || '') && DS.boardCleared) DS.boardCleared(); });
  net.on('camstate', (m) => {
    if (role !== 'main') return;
    const was = rcam.ready;
    rcam.ready = !!m.ready; rcam.text = m.text || '';
    if (was !== rcam.ready) renderDeviceLists();
    remoteCamUI();
  });
  net.on('camframe', (m) => {
    if (role !== 'main') return;
    if (m.role === 'cam2') { rcam.frame2 = m.img; rcam.frame2At = Date.now(); const im2 = $('#rcam-view2'); if (im2) { im2.src = m.img; im2.classList.remove('hidden'); } return; }
    rcam.frame = m.img; rcam.frameAt = Date.now();
    // für Online-Gegner (Fair Play) ein kleineres Bild bereithalten – der Server nimmt nur kleine Bilder an
    if (m.img.length <= 110e3) rcam.frameSmall = m.img;
    else shrinkFrame(m.img).then((sm) => { if (sm) rcam.frameSmall = sm; });
    const im = $('#rcam-view');
    if (im && rcamOnline()) im.src = m.img;
  });
  const shrinkCv = document.createElement('canvas');
  function shrinkFrame(src) {
    return new Promise((res) => {
      const im = new Image();
      im.onload = () => {
        const w = 400, h = Math.max(1, Math.round((w * im.naturalHeight) / (im.naturalWidth || w)));
        shrinkCv.width = w; shrinkCv.height = h;
        shrinkCv.getContext('2d').drawImage(im, 0, 0, w, h);
        try { res(shrinkCv.toDataURL('image/jpeg', 0.6)); } catch (_) { res(null); }
      };
      im.onerror = () => res(null);
      im.src = src;
    });
  }
  // Laptop-Ansicht: statt der eigenen Kamera das Bild vom Kamera-Handy zeigen
  function remoteCamUI() {
    const on = rcamOnline() && !(DS.isStreaming && DS.isStreaming());
    const panel = $('#cam-panel');
    if (panel) panel.classList.toggle('remote', on);
    const box = $('#rcam-views'), im = $('#rcam-view'), im2 = $('#rcam-view2');
    if (box) box.classList.toggle('hidden', !on);
    if (im && on && rcam.frame && im.src !== rcam.frame) im.src = rcam.frame;
    // Bild vom 2. Handy nur zeigen, solange es verbunden ist und Bilder schickt
    const two = on && devices.some((d) => d.role === 'cam2' && d.online) && !!rcam.frame2 && Date.now() - (rcam.frame2At || 0) < 5000;
    if (im2) im2.classList.toggle('hidden', !two);
    if (on && DS.setCamStatus) DS.setCamStatus();
  }
  setInterval(remoteCamUI, 2000);

  // ---------- Prüf-Kameras (2., 3. … Handy) ----------
  // Nur das Haupt-Handy zählt Pfeile. Zu jedem erkannten Pfeil schickt es die Stelle an die Prüf-Kameras; die
  // schauen in voller Auflösung genau dort hin und antworten. Ihre Messungen werden mit der eigenen verrechnet –
  // passt eine Antwort nicht (zu weit weg), wird sie verworfen. So wird nie doppelt gezählt.
  const fuseStats = { checks: 0, answered: 0, used: 0, rejected: 0, fixed: 0 };
  const refs = new Map(), infos = new Map(), fromPhone = new Set();
  const verifier = window.Fuse.createVerifier({
    emit: (d, id, r) => {
      const info = infos.get(id); infos.delete(id);
      if (fromPhone.delete(id)) d = { ...d, rcam: true };
      if (String(DS.turnKey() || '') !== String(r.key)) return; // Aufnahme ist schon vorbei
      refs.set(id, { key: r.key, i: DS.dartCount ? DS.dartCount() : 0, seg: d.seg, mult: d.mult });
      if (refs.size > 60) refs.delete(refs.keys().next().value);
      if (r.used) fuseStats.used++;
      fuseStats.rejected += r.rejected;
      DS.acceptDart(d, info || null);
    },
    update: (d, id, r) => {
      const ref = refs.get(id);
      if (!ref || !DS.fixDart) return;
      if (DS.fixDart(ref, d)) { ref.seg = d.seg; ref.mult = d.mult; fuseStats.fixed++; }
      if (r.used) fuseStats.used++;
    },
  });
  setInterval(() => verifier.tick(), 100);
  const readyCams = () => devices.filter((d) => d.role === 'cam2' && d.online && (cam2State.get(d.code) || {}).ready);
  DS.fuse = {
    active: () => role === 'main' && readyCams().length > 0,
    main: (d, info) => {
      if (soloDuplicate(d)) return;
      const q = d.rcam ? d.q : DS.detector.qualityInfo ? (DS.detector.qualityInfo() || {}).mmPerPx : null;
      const key = String(DS.turnKey() || '');
      const id = verifier.main({ ...d, q }, readyCams().length, key);
      infos.set(id, info);
      if (d.rcam) { fromPhone.add(id); if (fromPhone.size > 60) fromPhone.delete(fromPhone.values().next().value); }
      fuseStats.checks++;
      net.send({ t: 'cam2check', id, key, x: d.x, y: d.y, bdir: d.bdir || null });
    },
    get stats() { return { ...fuseStats }; },
  };
  // ---------- Pfeile, die nur das 2. Handy gesehen hat ----------
  // Das 2. Handy meldet alle Pfeile, die es selbst erkannt hat. Der Laptop ordnet sie den gezählten Pfeilen zu
  // (nächster Treffer innerhalb 30 mm). Bleibt einer übrig und hat die Hauptkamera ihn auch nach 1,8 s nicht
  // gemeldet, wird er gezählt. Jeder Pfeil vom 2. Handy wird höchstens einmal verwendet – auch nach „Zurück“.
  const c2lists = new Map(), c2done = new Set(), c2added = [];
  const SOLO_AGE = 1800, PAIR_MM = 30;
  net.on('cam2seen', (m) => {
    if (role !== 'main' || !Array.isArray(m.list)) return;
    c2lists.set(m.code, { key: String(m.key), list: m.list, q: m.q, at: Date.now() });
    reconcileC2();
  });
  function reconcileC2() {
    if (role !== 'main' || !DS.turnDarts || verifier.pending) return; // erst fertig prüfen
    const key = String(DS.turnKey() || '');
    const turn = DS.turnDarts();
    if (!turn) return;
    const t = Date.now();
    for (const [code, e] of c2lists) {
      if (e.key !== key || t - e.at > 15000) continue;
      const cands = e.list.filter((s) => !c2done.has(key + ':' + code + ':' + s.sid));
      if (!cands.length) continue;
      const mains = turn.map((d, i) => ({ i, x: d.x, y: d.y, pos: Number.isFinite(d.x) && Number.isFinite(d.y), taken: false }));
      // 1) nächstgelegene Paare bilden
      const pairs = [];
      for (const c of cands) for (const m of mains) if (m.pos) { const dd = Math.hypot(c.x - m.x, c.y - m.y); if (dd <= PAIR_MM) pairs.push([dd, c, m]); }
      pairs.sort((a, b) => a[0] - b[0]);
      const matched = new Set();
      for (const [, c, m] of pairs) if (!matched.has(c) && !m.taken) { matched.add(c); m.taken = true; }
      // 2) von Hand eingegebene Pfeile (ohne Position) nehmen die ältesten übrigen
      const rest = cands.filter((c) => !matched.has(c)).sort((a, b) => b.age - a.age);
      for (const m of mains) if (!m.pos && !m.taken && rest.length) { matched.add(rest.shift()); m.taken = true; }
      for (const c of matched) c2done.add(key + ':' + code + ':' + c.sid);
      // 3) übrig + alt genug = von der Hauptkamera verpasst → zählen
      for (const c of rest) {
        if (c.age + (t - e.at) < SOLO_AGE) continue;
        if ((DS.turnDarts() || []).length >= 3) break;
        c2done.add(key + ':' + code + ':' + c.sid);
        const d = window.Board.score(c.x, c.y);
        Object.assign(d, { x: c.x, y: c.y, auto: true, c2: true, bdir: c.bdir || undefined });
        if (c.unsure) d.unsure = true;
        c2added.push({ key, x: c.x, y: c.y, t });
        if (c2added.length > 20) c2added.shift();
        fuseStats.solo = (fuseStats.solo || 0) + 1;
        DS.acceptDart(d, null);
      }
    }
    if (c2done.size > 300) for (const k of [...c2done].slice(0, 150)) c2done.delete(k);
  }
  setInterval(reconcileC2, 300);
  // Meldet die Hauptkamera einen Pfeil, den das 2. Handy schon allein beigesteuert hat → nicht doppelt zählen
  function soloDuplicate(d) {
    const key = String(DS.turnKey() || ''), t = Date.now();
    const i = c2added.findIndex((a) => a.key === key && t - a.t < 8000 && Math.hypot(a.x - d.x, a.y - d.y) < 12);
    if (i < 0) return false;
    c2added.splice(i, 1);
    return true;
  }
  net.on('cam2state', (m) => { cam2State.set(m.code, { ready: m.ready, q: m.q, ts: Date.now() }); renderDeviceLists(); });
  net.on('cam2dart', (m) => {
    if (role !== 'main' || !Number.isInteger(m.id)) return;
    if (m.dart) fuseStats.answered++;
    verifier.answer(m.id, m.dart ? { ...m.dart, q: m.q } : null, m.code);
  });
  // Aufnahme-Phase an die Prüf-Kameras melden
  let ctlKey = null, ctlPhase = null, ctlFrames = false;
  setInterval(() => {
    if (role !== 'main' || !devices.some((d) => d.role === 'cam2')) return;
    const key = String(DS.turnKey() || ''), phase = DS.detector.phase;
    const frames = rcamOnline() && rcamWantFrames();
    if (key !== ctlKey || phase !== ctlPhase || frames !== ctlFrames) { ctlKey = key; ctlPhase = phase; ctlFrames = frames; net.send({ t: 'cam2ctl', phase, key, frames }); }
  }, 200);
  setInterval(() => { if (role === 'main' && devices.some((d) => d.role === 'cam2')) net.send({ t: 'cam2ctl', phase: ctlPhase, key: ctlKey, frames: ctlFrames }); }, 5000);

  // ======================= Zusatzgeräte (Bildschirm / 2. Kamera) =======================
  let role = 'main', devToken = null;

  async function startDevice(r) {
    role = r;
    devToken = LS.get('ds.devToken.' + r, null);
    net.keep.add('device');
    try { await net.connect(); } catch (e) { toast(e.message + ' – versuche es weiter …'); }
    if (devToken) net.send({ t: 'linkresume', token: devToken }); else net.send({ t: 'linknew', role: r });
  }
  net.on('open', () => { if (role !== 'main') { /* nach Neustart der Verbindung */ } });
  net.on('linkcode', (m) => {
    devToken = m.token; LS.set('ds.devToken.' + role, devToken);
    if (role === 'display') renderDisplayCode(m.code);
    if (role === 'cam2') { $('#c2-code').textContent = m.code; $('#c2-codebox').classList.remove('hidden'); cam2Status('Warte auf das Haupt-Handy …'); }
    if (role === 'cam') { $('#c2-code').textContent = m.code; $('#c2-codebox').classList.remove('hidden'); cam2Status('Warte auf den Laptop …'); }
  });
  net.on('linked', (m) => {
    if (phone.pending || phone.on) return phoneLinked(m);
    devToken = m.token; LS.set('ds.devToken.' + role, devToken);
    if (role === 'display') { disp.linked = true; renderDisplay(); }
    if (role === 'cam2') { $('#c2-codebox').classList.add('hidden'); cam2Status('Gekoppelt ✓ – zählt mit, sobald geworfen wird'); window.Sound && window.Sound.ok(); }
    if (role === 'cam') { $('#c2-codebox').classList.add('hidden'); cam2Status('Mit dem Laptop gekoppelt ✓ – gespielt wird am Laptop, dieses Handy zählt die Pfeile'); window.Sound && window.Sound.ok(); }
  });
  net.on('unlinked', () => {
    if (phone.on) return phoneLost('Der Laptop bzw. Fernseher hat die Verbindung getrennt.');
    LS.del('ds.devToken.' + role); devToken = null;
    if (role !== 'main') { toast(role === 'cam' ? 'Der Laptop hat die Verbindung getrennt.' : 'Das Haupt-Handy hat die Verbindung getrennt.'); net.send({ t: 'linknew', role }); disp.linked = false; disp.state = null; renderDisplay(); }
  });
  net.on('linkgone', () => { if (phone.on || phone.pending) return phoneLost('Verbindung ist abgelaufen – bitte den Code neu eingeben.'); if (role !== 'main') { LS.del('ds.devToken.' + role); devToken = null; net.send({ t: 'linknew', role }); } });
  net.on('ctloffline', () => { if (role === 'cam2') { cam2Status(phone.on ? 'Laptop/Fernseher gerade nicht verbunden …' : 'Haupt-Handy gerade nicht verbunden …'); DS.detector.phase = 'idle'; } if (role === 'cam') { cam2Status('Laptop gerade nicht verbunden …'); DS.detector.phase = 'idle'; } if (role === 'display') { disp.offline = true; renderDisplay(); } });

  // ---------- Bildschirm ----------
  const disp = { el: null, linked: false, state: null, img: null, lastSay: 0, sound: false, offline: false, sel: { start: null, doubleOut: null } };
  // Statistik-HTML vom Handy: nur Darstellung übernehmen (keine Skripte/Ereignisse)
  function clean(html) {
    const t = document.createElement('template');
    t.innerHTML = String(html || '');
    t.content.querySelectorAll('script,iframe,object,embed,link,meta,style,form,input,button').forEach((n) => n.remove());
    t.content.querySelectorAll('*').forEach((n) => { for (const a of [...n.attributes]) if (/^on/i.test(a.name) || /^\s*javascript:/i.test(a.value)) n.removeAttribute(a.name); });
    return t.innerHTML;
  }
  function openDisplay() {
    if (!disp.el) {
      disp.el = document.createElement('div');
      disp.el.id = 'display';
      disp.el.className = 'display';
      document.body.appendChild(disp.el);
      disp.el.addEventListener('click', (e) => {
        const pk = e.target.closest('[data-pick]');
        if (pk) { onPick(pk.dataset.pick); return; }
        const dt = e.target.closest('[data-edit]');
        if (dt) { openPicker(dt.dataset.edit); return; }
        const ds = e.target.closest('[data-dstart]');
        if (ds) { disp.sel.start = Number(ds.dataset.dstart); renderDisplay(); return; }
        const dout = e.target.closest('[data-dout]');
        if (dout) { disp.sel.doubleOut = dout.dataset.dout === '1'; renderDisplay(); return; }
        const ac = e.target.closest('[data-act]');
        if (ac) {
          const cmd = { kind: ac.dataset.act };
          if (cmd.kind === 'newgame') {
            const h = disp.state && disp.state.home;
            cmd.start = disp.sel.start || (h && h.startScore) || 501;
            cmd.doubleOut = disp.sel.doubleOut == null ? (h ? h.doubleOut : true) : disp.sel.doubleOut;
            disp.sel = { start: null, doubleOut: null };
          }
          net.send({ t: 'dispcmd', cmd }); window.Sound && window.Sound.tap();
          ac.classList.add('sent'); setTimeout(() => ac.classList.remove('sent'), 600);
          return;
        }
        if (e.target.closest('#dp-sound')) {
          if (window.Speech.enabled && window.Speech.consumeAuto()) disp.sound = true; // gerade automatisch eingeschaltet
          else { disp.sound = !disp.sound; if (disp.sound) window.Speech.enable(); else window.Speech.disable(); }
          renderDisplay();
        } else if (e.target.closest('#dp-full')) {
          const d = document.documentElement;
          if (!document.fullscreenElement && d.requestFullscreen) d.requestFullscreen().catch(() => {});
          else if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
        } else if (e.target.closest('#dp-exit')) {
          if (!confirm('Bildschirm-Modus beenden?')) return;
          net.send({ t: 'unlink' }); LS.del('ds.devToken.display');
          location.href = location.pathname;
        }
      });
    }
    document.body.classList.add('display-mode');
    disp.sound = !!(window.Speech && window.Speech.enabled);
    window.addEventListener('speechchange', () => { const on = !!window.Speech.enabled; if (on !== disp.sound) { disp.sound = on; renderDisplay(); } });
    startDevice('display');
    renderDisplay();
    requestWake();
  }
  // ---------- Korrigieren am Bildschirm ----------
  // edit: 'cur:0' (Pfeil 1 der aktuellen Aufnahme), 'last:2' (Pfeil 3 der letzten Aufnahme), 'add' (Pfeil eintragen)
  let picker = null;
  function openPicker(edit) {
    const s = disp.state;
    if (!s || (s.kind !== 'game' && !(s.kind === 'learn' && (edit === 'add' || edit.startsWith('cur:'))))) return;
    const [which, i] = edit.split(':');
    let title = 'Pfeil eintragen', cur = null;
    if (which === 'cur') { cur = s.kind === 'learn' ? (s.darts[+i] ? { l: s.darts[+i] } : null) : s.turn.darts[+i]; title = `Pfeil ${+i + 1} korrigieren`; }
    else if (which === 'last') { cur = s.hist[0] && s.hist[0].darts[+i]; title = `${s.hist[0] ? s.hist[0].p + ': ' : ''}Pfeil ${+i + 1} korrigieren`; }
    picker = { which, index: i == null ? null : +i, mult: 1 };
    const div = document.createElement('div');
    div.className = 'dp-picker';
    div.id = 'dp-picker';
    div.innerHTML = `<div class="dp-pk-box"><h2>${esc(title)}${cur ? ` <span class="muted">(jetzt ${esc(cur.l)})</span>` : ''}</h2>
      <div class="dp-pk-mult">${[[1, 'Single'], [2, 'Double'], [3, 'Triple']].map(([m, n]) => `<button data-pick="m${m}" class="${m === 1 ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div class="dp-pk-grid">${Array.from({ length: 20 }, (_, k) => `<button data-pick="n${k + 1}">${k + 1}</button>`).join('')}</div>
      <div class="dp-pk-row"><button data-pick="s25">25</button><button data-pick="sbull">Bull</button><button data-pick="smiss">Miss</button>
        ${which === 'cur' ? '<button data-pick="del" class="warn">Löschen</button>' : ''}<button data-pick="x" class="ghost">Abbrechen</button></div></div>`;
    closePicker();
    disp.el.appendChild(div);
  }
  function closePicker() { const p = document.getElementById('dp-picker'); if (p) p.remove(); }
  function onPick(v) {
    if (!picker) return closePicker();
    if (v === 'x') { picker = null; return closePicker(); }
    if (v[0] === 'm') {
      picker.mult = +v.slice(1);
      document.querySelectorAll('#dp-picker .dp-pk-mult button').forEach((b) => b.classList.toggle('on', b.dataset.pick === v));
      return;
    }
    let cmd;
    if (v === 'del') cmd = { kind: 'remove', index: picker.index };
    else {
      const dart = v === 's25' ? { seg: 25, mult: 1 } : v === 'sbull' ? { seg: 25, mult: 2 } : v === 'smiss' ? { seg: 0, mult: 0 } : { seg: +v.slice(1), mult: picker.mult };
      cmd = picker.which === 'add' ? { kind: 'add', dart } : { kind: 'correct', which: picker.which, index: picker.index, dart };
    }
    net.send({ t: 'dispcmd', cmd });
    window.Sound && window.Sound.tap();
    picker = null; closePicker();
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && picker) { picker = null; closePicker(); } });

  async function requestWake() { try { if ('wakeLock' in navigator) await navigator.wakeLock.request('screen'); } catch (_) {} }
  document.addEventListener('visibilitychange', () => { if (role === 'display' && document.visibilityState === 'visible') requestWake(); });
  function renderDisplayCode(code) {
    disp.code = code; disp.linked = false;
    renderDisplay();
  }
  // Diagnose (?bildschirm&diagnose): Messwerte des Handys anzeigen – zur Fehlersuche am echten Aufbau
  function renderDiag(d) {
    if (!disp.diagOn) return;
    let el = document.getElementById('dp-diag');
    if (!el) { el = document.createElement('pre'); el.id = 'dp-diag'; el.className = 'dp-diag'; document.body.appendChild(el); }
    if (!d) { el.textContent = 'Diagnose: noch keine Daten vom Handy (Handy koppeln, Spiel starten, Kamera an)'; return; }
    el.textContent = Object.entries(d).map(([k, v]) => k.padEnd(10) + ' ' + (typeof v === 'object' ? JSON.stringify(v) : v)).join('\n');
  }
  net.on('show', (m) => {
    renderDiag(m.state && m.state.diag);
    if (role !== 'display') return;
    disp.linked = true; disp.offline = false;
    const prev = disp.state;
    disp.state = m.state;
    // Ansagen (falls am Bildschirm Ton an ist)
    for (const s of (m.state.say || [])) if (s.id > disp.lastSay) { disp.lastSay = s.id; if (disp.sound && prev) window.Speech.say(s.parts); }
    if (!prev && m.state.say && m.state.say.length) disp.lastSay = m.state.say[m.state.say.length - 1].id;
    renderDisplay();
  });
  net.on('frame', (m) => {
    if (role !== 'display' || m.from !== 'me') return;
    disp.img = m.img;
    const im = document.getElementById('dp-img');
    if (im) im.src = m.img;
  });
  const QR_URL = (code) => location.origin + location.pathname + '?koppeln=' + code;
  function boardSvg(darts) {
    const hits = (darts || []).filter((d) => d.x != null).map((d, i) => `<g transform="translate(${d.x} ${d.y})"><circle r="11" fill="#ece0bf" stroke="#131518" stroke-width="3"/><text y="1" font-size="14" font-weight="800" text-anchor="middle" dominant-baseline="central" fill="#131518">${i + 1}</text></g>`).join('');
    return B.svg(hits);
  }
  // Letzte Aufnahmen: neueste oben; die allerletzte ist korrigierbar, solange die neue Aufnahme noch leer ist
  function histHtml(s) {
    if (!s.hist || !s.hist.length) return '';
    const canLast = s.turn.darts.length === 0 && s.hist[0].mine && !s.winner;
    return `<div class="dp-hist"><div class="dp-hist-t">Letzte Aufnahmen${canLast ? ' <span class="muted">– Pfeil antippen zum Korrigieren</span>' : ''}</div>
      ${s.hist.slice(0, 5).map((h, k) => `<div class="dp-h ${k === 0 ? 'new' : ''}"><span class="dp-hn">${esc(h.p)}</span>
        <span class="dp-hd">${[0, 1, 2].map((i) => { const d = h.darts[i]; const ed = d && k === 0 && canLast ? ` data-edit="last:${i}"` : ''; return `<span class="dp-hc ${d && d.m === 3 ? 't' : d && d.m === 2 ? 'd' : ''} ${ed ? 'ed' : ''}"${ed}>${d ? esc(d.l) : '–'}</span>`; }).join('')}</span>
        <span class="dp-hs ${h.scored === 180 ? 'max' : ''}">${h.bust ? 'Bust' : h.scored}</span></div>`).join('')}</div>`;
  }
  function renderDisplay() {
    if (!disp.el) return;
    const top = `<div class="dp-bar"><span class="dp-brand"><img src="logo.svg" alt="" width="34" height="34"/>DartScan</span>
      <span class="dp-tools">${disp.linked && !disp.offline ? `<button data-act="home" class="dp-btn dp-nav">⌂ Startseite</button><button data-act="stats" class="dp-btn dp-nav">Statistik</button>` : ''}<button id="dp-sound" class="dp-btn ${disp.sound ? 'on' : ''}">${disp.sound ? 'Ton an' : 'Ton aus'}</button><button id="dp-full" class="dp-btn">Vollbild</button><button id="dp-exit" class="dp-btn">Beenden</button></span></div>`;
    if (!disp.linked) {
      const code = disp.code || '·····';
      let qr = '';
      try { if (disp.code) qr = window.QR.svg(QR_URL(disp.code)); } catch (_) {}
      disp.el.innerHTML = top + `<div class="dp-pair">
        <div class="dp-pair-text"><h1>Bildschirm koppeln</h1>
          <ol><li>Am Handy DartScan öffnen</li><li><b>Geräte koppeln</b> antippen (oder im Spiel das Bildschirm-Symbol)</li><li>Diesen Code eingeben – oder den QR-Code mit der Handykamera scannen</li></ol>
          <div class="dp-code">${esc(code)}</div></div>
        <div class="dp-qr">${qr}</div></div>`;
      return;
    }
    const s = disp.state;
    let body = '';
    if (!s || s.kind === 'idle') {
      const h = s && s.home;
      if (h && !disp.offline) {
        const st = disp.sel.start || h.startScore, dout = disp.sel.doubleOut == null ? h.doubleOut : disp.sel.doubleOut;
        body = `<div class="dp-grid"><div class="dp-main"><div class="dp-home">
          <div class="dp-home-t"><h1>Neues Spiel</h1><span class="muted">Gekoppelt ✓ – alles lässt sich hier am Bildschirm steuern</span></div>
          ${h.online ? '<p class="dp-note">Am Handy läuft gerade ein Online-Spiel.</p>' : ''}
          <div class="dp-seg">${[301, 501, 701].map((v) => `<button data-dstart="${v}" class="${v === st ? 'on' : ''}">${v}</button>`).join('')}</div>
          <div class="dp-seg">${[[1, 'Double-Out'], [0, 'Single-Out']].map(([v, l]) => `<button data-dout="${v}" class="${!!v === dout ? 'on' : ''}">${l}</button>`).join('')}</div>
          <div class="dp-plist">${h.players.map((n) => `<span>${esc(n)}</span>`).join('')}</div>
          <button data-act="newgame" class="dp-btn big on">Spiel starten</button>
          <div class="dp-more">
            ${h.resume ? `<button data-act="resume" class="dp-btn wide"><b>Weiterspielen</b> <span>${h.resume.map((p) => `${esc(p.name)} ${p.score}`).join(' · ')}</span></button>` : ''}
            ${h.learnResume && h.learnOk ? `<button data-act="learnresume" class="dp-btn wide"><b>Lektion fortsetzen</b> <span>${esc(h.learnResume)}</span></button>` : ''}
            ${h.lesson && h.learnOk ? `<button data-act="learn" class="dp-btn wide"><b>Lernpfad</b> <span>${esc(h.lesson.stage)}: ${esc(h.lesson.title)}</span></button>` : ''}
            <button data-act="stats" class="dp-btn wide"><b>Statistik</b> <span>Average, Doppelquote, Heatmap</span></button>
          </div></div></div>
          <div class="dp-side"><img id="dp-img" class="dp-cam" alt="Kamerabild"/></div></div>`;
      } else body = `<div class="dp-idle"><h1>Gekoppelt ✓</h1><p>${disp.offline ? 'Das Handy ist gerade nicht verbunden …' : 'Starte am Handy ein Spiel – der Spielstand erscheint hier.'}</p>${disp.img ? '<img id="dp-img" class="dp-idle-img" alt="Kamerabild"/>' : ''}</div>`;
    } else if (s.kind === 'stats') {
      body = `<div class="dp-stats"><div class="dp-stats-head"><h1>Statistik</h1><button data-act="home" class="dp-btn on">Zur Startseite</button></div><div class="dp-stats-body">${clean(s.html)}</div></div>`;
    } else if (s.kind === 'learn') {
      body = `<div class="dp-grid"><div class="dp-main"><div class="dp-learn">
        <small>${esc(s.stage)}</small><h1>${esc(s.title)}</h1>
        <div class="dp-tlabel">${esc(s.label)}</div><div class="dp-target">${esc(s.target)}</div><div class="dp-tsub">${esc(s.sub)}</div>
        <div class="dp-prog"><i style="width:${s.progress}%"></i></div><div class="dp-metric">${esc(s.metric)} · ${esc(s.need)}</div>
        <div class="dp-darts">${[0, 1, 2].map((i) => { const ed = s.darts[i] && s.info && !s.info.finished ? ` data-edit="cur:${i}" title="Antippen zum Korrigieren"` : ''; return `<div class="dp-dart ${s.darts[i] ? 'f' : ''} ${ed ? 'ed' : ''}"${ed}>${esc(s.darts[i] || '–')}</div>`; }).join('')}</div>
        ${learnActs(s.info)}</div></div>
        <div class="dp-side"><img id="dp-img" class="dp-cam" alt="Kamerabild"/></div></div>`;
    } else {
      const cur = s.players[s.current];
      body = `<div class="dp-grid"><div class="dp-main">
        <div class="dp-players n${Math.min(4, s.players.length)}">${s.players.map((p, i) => `<div class="dp-p ${i === s.current && !s.winner ? 'on' : ''}">
          <div class="dp-pn">${esc(p.name)}${p.legs ? ` <span class="dp-legs">${p.legs} Leg${p.legs > 1 ? 's' : ''}</span>` : ''}</div>
          <div class="dp-ps">${p.score}</div><div class="dp-pm">Ø ${String(p.avg).replace('.', ',')} · ${p.darts} Pfeile</div></div>`).join('')}</div>
        <div class="dp-turn"><div class="dp-tn">${s.winner ? esc(s.winner) + ' gewinnt!' : esc(cur.name) + ' wirft'}</div>
          <div class="dp-darts">${[0, 1, 2].map((i) => { const d = s.turn.darts[i]; const ed = d && s.edit ? ` data-edit="cur:${i}" title="Antippen zum Korrigieren"` : ''; return `<div class="dp-dart ${d ? 'f' : ''} ${d && d.m === 3 ? 't' : d && d.m === 2 ? 'd' : ''} ${ed ? 'ed' : ''}"${ed}>${d ? esc(d.l) : '–'}</div>`; }).join('')}
            <div class="dp-total ${s.turn.total === 180 ? 'max' : ''}">${s.turn.bust ? 'Bust' : s.turn.total || ''}</div></div>
          <div class="dp-co">${s.checkout ? 'Finish: ' + s.checkout.map((c) => `<b>${esc(c)}</b>`).join(' ') : s.turn.done && !s.winner ? 'Pfeile ziehen …' : ''}</div>
          ${s.edit && !s.winner ? `<div class="dp-acts">${s.turn.darts.length < 3 && !s.turn.done ? '<button data-edit="add" class="dp-btn">+ Pfeil eintragen</button><button data-act="miss" class="dp-btn">Miss</button>' : ''}<button data-act="undo" class="dp-btn">↶ Zurück</button><button data-act="next" class="dp-btn on">Weiter →</button></div>` : ''}
          ${s.winner ? `<div class="dp-win"><div class="dp-win-sub">${esc(s.winSub || '')}</div><div class="dp-acts">${s.canRematch ? '<button data-act="rematch" class="dp-btn big on">Revanche</button>' : ''}${s.tourn ? '' : '<button data-act="home" class="dp-btn big">Neues Spiel</button>'}<button data-act="stats" class="dp-btn">Statistik</button>${s.edit && !s.tourn ? '<button data-act="undo" class="dp-btn">↶ Letzten Pfeil zurück</button>' : ''}</div></div>` : ''}</div>
        ${histHtml(s)}
      </div>
      <div class="dp-side"><img id="dp-img" class="dp-cam" alt="Kamerabild"/><div class="dp-board ${s.turn.darts.length ? '' : 'old'}">${boardSvg(s.turn.darts.length ? s.turn.darts : (s.hist && s.hist[0] ? s.hist[0].darts : []))}</div>
        <div class="dp-mode">${s.startScore} · ${s.doubleOut ? 'Double-Out' : 'Single-Out'}${s.room ? ' · Online ' + esc(s.room) : ''}</div></div></div>`;
    }
    const pk = document.getElementById('dp-picker');
    disp.el.innerHTML = top + body;
    if (pk && picker) disp.el.appendChild(pk); // Auswahl bleibt offen, auch wenn ein neuer Spielstand kommt
    const im = document.getElementById('dp-img');
    if (im) { if (disp.img) im.src = disp.img; else im.classList.add('empty'); }
  }

  function learnActs(info) {
    if (!info) return '';
    if (info.finished) {
      return `<div class="dp-win"><div class="dp-win-t">${info.passed ? (info.stars === 3 ? 'Perfekt!' : 'Bestanden!') : 'Noch nicht geschafft'} ${'★'.repeat(info.stars)}${'☆'.repeat(3 - info.stars)}</div>
        <div class="dp-win-sub">${esc(info.result)}</div>
        <div class="dp-acts">${info.nextTitle ? `<button data-act="learnnext" class="dp-btn big on">Nächste Lektion: ${esc(info.nextTitle)}</button>` : ''}<button data-act="learnagain" class="dp-btn big ${info.nextTitle ? '' : 'on'}">Nochmal</button><button data-act="home" class="dp-btn">Startseite</button></div></div>`;
    }
    return `<div class="dp-acts">${info.curDone ? '' : '<button data-edit="add" class="dp-btn">+ Pfeil eintragen</button><button data-act="miss" class="dp-btn">Miss</button>'}${info.canUndo ? '<button data-act="undo" class="dp-btn">↶ Zurück</button>' : ''}${info.cur ? '<button data-act="next" class="dp-btn on">Weiter →</button>' : ''}</div>`;
  }

  // ---------- 2. Kamera (zweites Handy) ----------
  function cam2Status(t) { $('#c2-state').innerHTML = `<div class="tl-info">${esc(t)}</div>`; }
  async function openCam2() {
    DS.setMode('cam2');
    camScreenTexts(false);
    DS.detector.procW = 1920; // Prüf-Kamera: volle Auflösung (wird bei langsamen Handys automatisch gesenkt)
    DS.show('cam2');
    startDevice('cam2');
    await DS.camOn();
    DS.detector.phase = 'idle';
    if (DS.openWizard && !(DS.calibReady && DS.calibReady())) DS.openWizard({ device: true });
  }
  let c2key = null;
  net.on('cam2ctl', (m) => {
    if (role !== 'cam2') return;
    rframes = !!m.frames;
    const det = DS.detector;
    if (m.key !== c2key) { c2key = m.key; c2seen = []; c2claimed = []; if (det.H) det.startTurn(); }
    det.phase = m.phase === 'throw' ? 'throw' : m.phase === 'pull' ? 'pull' : 'idle';
  });
  // Eigene Erkennungen werden nur gemerkt (nicht gezählt!) und dienen als Antwort, wenn das Haupt-Handy fragt
  let c2seen = [], c2checked = 0, c2claimed = [], c2sid = 0, c2sentAt = 0, c2sentN = -1;
  DS.cam2Dart = (d) => {
    if (role !== 'cam2') return;
    // schon per gezieltem Nachsehen beantwortet? Dann ist es derselbe Pfeil – nicht nochmal als Antwort verwenden
    const used = c2claimed.some((c) => Date.now() - c.t < 8000 && Math.hypot(c.x - d.x, c.y - d.y) < 6);
    c2seen.push({ sid: ++c2sid, x: d.x, y: d.y, bdir: d.bdir, unsure: !!d.unsure, t: Date.now(), used });
    if (c2seen.length > 12) c2seen.shift();
    sendSeen(true);
  };
  // Alle selbst gesehenen Pfeile dieser Aufnahme an den Laptop melden. Hat die Hauptkamera einen davon verpasst,
  // zählt der Laptop ihn trotzdem (ohne doppelt zu zählen).
  function sendSeen(force) {
    if (role !== 'cam2' || c2key == null) return;
    const t = Date.now();
    const list = c2seen.filter((s) => t - s.t < 20000).slice(-6);
    if (!force && (!list.length || (list.length === c2sentN && t - c2sentAt < 700) || list.every((s) => t - s.t > 8000))) return;
    c2sentAt = t; c2sentN = list.length;
    const q = (DS.detector.qualityInfo() || {}).mmPerPx || null;
    net.send({ t: 'cam2seen', key: c2key, q, list: list.map((s) => ({ sid: s.sid, x: s.x, y: s.y, bdir: s.bdir || null, unsure: s.unsure, age: t - s.t })) });
  }
  setInterval(() => sendSeen(false), 350);
  net.on('cam2check', (m) => {
    if (role !== 'cam2') return;
    const det = DS.detector;
    const q = (det.qualityInfo() || {}).mmPerPx;
    let tries = 0;
    const look = () => {
      // 1) schon selbst gesehen? 2) sonst gezielt an der Stelle nachsehen (volle Auflösung)
      let best = null, bd = 25;
      for (const s of c2seen) { if (s.used || Date.now() - s.t > 8000) continue; const dd = Math.hypot(s.x - m.x, s.y - m.y); if (dd < bd) { bd = dd; best = s; } }
      let a = null;
      if (best) { best.used = true; a = { x: best.x, y: best.y, bdir: best.bdir, unsure: best.unsure }; }
      else { const r = det.checkAt && det.checkAt(m.x, m.y, 25); if (r) { a = { x: r.x, y: r.y, bdir: r.bdir, unsure: r.unsure }; c2claimed.push({ x: r.x, y: r.y, t: Date.now() }); if (c2claimed.length > 12) c2claimed.shift(); } }
      if (!a && ++tries <= 6) { setTimeout(look, 60); return; } // Bild noch unruhig oder eigene Auswertung läuft gleich – kurz nochmal
      if (a) c2checked++;
      net.send({ t: 'cam2dart', id: m.id, key: m.key, dart: a, q });
      cam2Status(`Gekoppelt ✓ – prüft jeden Pfeil (${c2checked} geprüft)`);
    };
    look();
  });
  setInterval(() => {
    if (role !== 'cam2') return;
    const det = DS.detector;
    const ready = DS.calibReady ? DS.calibReady() : !!(det.H && !det.lost && DS.isStreaming());
    net.send({ t: 'cam2state', ready, q: ready ? (det.qualityInfo() || {}).mmPerPx : null });
  }, 2500);
  $('#c2-stop').onclick = () => {
    net.send({ t: 'unlink' }); LS.del('ds.devToken.cam2'); LS.del('ds.devToken.cam'); sessionStorage.removeItem('ds.phone');
    location.href = location.pathname;
  };

  // ---------- Dieses Handy ist die Kamera für einen Laptop/PC ----------
  // ---------- Neu: Handy gibt den Code vom Laptop/Fernseher ein, Kamera startet erst nach erfolgreicher Kopplung ----------
  const phone = { on: false, pending: null, want: 'cam' };
  function phoneScreen(r) {
    phone.want = r;
    $('#dv-ptitle').textContent = r === 'cam2' ? '2. Handy als Kamera' : '1. Handy als Kamera';
    pickTile(r === 'cam2' ? 'dv-phone2' : 'dv-phone1', '#dv-phone');
    $('#dv-phone').classList.remove('hidden'); $('#dv-host').classList.add('hidden');
    setTimeout(() => $('#dv-pcode').focus(), 50);
  }
  async function phoneJoin(code, r) {
    code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 5) return toast('Der Code hat 5 Zeichen');
    phone.pending = { code, r: r || phone.want };
    net.keep.add('device');
    try { await net.connect(); } catch (e) { phone.pending = null; return toast(e.message); }
    net.send({ t: 'linkhostjoin', code, role: phone.pending.r, name: (DS.me && DS.me.name) || '' });
  }
  net.on('linkfail', (m) => { phone.pending = null; toast(m.msg || 'Koppeln hat nicht geklappt'); });
  async function phoneLinked(m) {
    phone.pending = null;
    const r = m.role === 'cam2' ? 'cam2' : 'cam';
    const first = !phone.on;
    phone.on = true; role = r; devToken = m.token;
    sessionStorage.setItem('ds.phone', JSON.stringify({ role: r, token: m.token }));
    if (!first) return cam2Status(phoneText());
    DS.setMode(r === 'cam' ? 'rcam' : 'cam2');
    if (r === 'cam2') DS.detector.procW = 1920;
    $('#c2-title').textContent = r === 'cam' ? '1. Handy – Kamera' : '2. Handy – Kamera';
    $('#c2-codebox').classList.add('hidden');
    $('#c2-about').classList.add('hidden'); $('#c2-about-r').classList.remove('hidden');
    DS.show('cam2');
    cam2Status('Verbunden ✓ – Kamera startet …');
    window.Sound && window.Sound.ok();
    await DS.camOn(); // Kamera erst JETZT einschalten
    DS.detector.phase = 'idle';
    cam2Status(phoneText());
    if (DS.openWizard && !(DS.calibReady && DS.calibReady())) DS.openWizard({ device: true });
  }
  const phoneText = () => role === 'cam' ? 'Verbunden ✓ – gespielt wird am Laptop/Fernseher, dieses Handy zählt die Pfeile' : 'Verbunden ✓ – dieses Handy hilft beim Erkennen (von der anderen Seite)';
  function phoneLost(msg) {
    const was = phone.on;
    phone.on = false; phone.pending = null; devToken = null; role = 'main';
    sessionStorage.removeItem('ds.phone');
    toast(msg);
    if (was) { try { DS.camOff && DS.camOff(); } catch (_) {} DS.setMode && DS.setMode('local'); }
    DS.show('devices'); phoneScreen(phone.want);
  }
  $('#dv-laptop').onclick = () => showHost('laptop');
  $('#dv-tv').onclick = () => showHost('tv');
  $('#dv-phone1').onclick = () => phoneScreen('cam');
  $('#dv-phone2').onclick = () => phoneScreen('cam2');
  $('#dv-pjoin').onclick = () => phoneJoin($('#dv-pcode').value);
  $('#dv-pcode').addEventListener('keydown', (e) => { if (e.key === 'Enter') phoneJoin($('#dv-pcode').value); });
  $('#dv-done').onclick = () => DS.show('home');

  function camScreenTexts(isR) {
    $('#c2-title').textContent = isR ? 'Kamera für den Laptop' : 'Prüf-Kamera';
    $('#c2-hint').textContent = isR ? 'Am Laptop: dart-scan.com öffnen → Geräte koppeln → diesen Code eingeben' : 'Haupt-Handy: Start → Geräte koppeln → Code eingeben';
    $('#c2-about').classList.toggle('hidden', isR);
    $('#c2-about-r').classList.toggle('hidden', !isR);
  }
  async function openRcam() {
    DS.setMode('rcam');
    camScreenTexts(true);
    DS.show('cam2');
    startDevice('cam');
    await DS.camOn();
    DS.detector.phase = 'idle';
    if (DS.openWizard && !(DS.calibReady && DS.calibReady())) DS.openWizard({ device: true });
  }
  let rkey = null, rframes = false, rframeAt = 0;
  net.on('camctl', (m) => {
    if (role !== 'cam') return;
    const det = DS.detector;
    if (m.key !== rkey) { rkey = m.key; if (det.H) det.startTurn(); }
    det.phase = m.phase === 'throw' ? 'throw' : m.phase === 'pull' ? 'pull' : 'idle';
    if (m.cmd === 'rebase' && det.H) det.rebaseline();
    rframes = !!m.frames;
  });
  DS.rcamDart = (d) => {
    if (role !== 'cam') return;
    const q = (DS.detector.qualityInfo && DS.detector.qualityInfo() || {}).mmPerPx || null;
    net.send({ t: 'camdart', key: rkey, dart: { seg: d.seg, mult: d.mult, x: d.x, y: d.y, bdir: d.bdir || null, unsure: !!d.unsure, cid: d.cid, q } });
    rframeAt = 0; // gleich ein Bild mit Treffer-Markierung schicken
  };
  // Der Laptop hat einen Pfeil korrigiert: hier lernen (Kalibrierung/Bilder sind am Handy) und Protokoll-Eintrag zurückschicken
  net.on('camfix', async (m) => {
    if (role !== 'cam' || !m.old || !m.neu) return;
    const old = { ...m.old, auto: true };
    try { DS.detector.learnFromCorrection(old, m.neu); } catch (_) {}
    const e = DS.buildReport ? DS.buildReport(old, m.neu) : null;
    if (!e) return;
    // Foto (Blob) mitschicken, wenn es klein genug ist
    if (e.shot && typeof Blob !== 'undefined' && e.shot instanceof Blob) {
      e.shot = e.shot.size < 110e3 ? await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => res(null); r.readAsDataURL(e.shot); }) : null;
    }
    let msg = { t: 'camrep', entry: e };
    if (JSON.stringify(msg).length > 230e3) { e.shot = null; msg = { t: 'camrep', entry: e }; }
    net.send(msg);
  });
  DS.rcamCleared = () => { if (role === 'cam') net.send({ t: 'camclear', key: rkey }); };
  setInterval(() => {
    if (role !== 'cam') return;
    const det = DS.detector;
    const ready = DS.calibReady ? DS.calibReady() : !!(det.H && !det.lost && DS.isStreaming());
    const text = !DS.isStreaming() ? 'Kamera am Handy ist aus' : !ready && !det.lost ? 'Kamera wird am Handy eingerichtet …' : det.lost ? 'Handy bewegt – richtet sich neu ein' : det.phase === 'throw' ? 'bereit – wirf!' : det.phase === 'pull' ? 'Pfeile ziehen' : 'bereit ✓';
    net.send({ t: 'camstate', ready, text, q: ready ? (det.qualityInfo() || {}).mmPerPx : null });
  }, 1500);
  // Livebild für den Laptop (und über den Laptop für Online-Gegner): ca. 2 Bilder pro Sekunde, nur wenn gewünscht
  setInterval(() => {
    if ((role !== 'cam' && role !== 'cam2') || !rframes || Date.now() - rframeAt < (role === 'cam2' ? 900 : 450) || !DS.snapshot) return;
    if (net.queued && net.queued() > 128e3) return; // Verbindung kommt nicht nach: Bild auslassen
    // nur die Scheibe, groß und scharf (vorher: ganzes Bild klein) – bei schwachem Internet kleiner
    const weak = net.slow && net.slow();
    let img = DS.snapshot(weak ? 480 : 720, weak ? 0.6 : 0.72, true);
    if (img && img.length > 190e3) img = DS.snapshot(560, 0.6, true);
    if (!img || img.length > 190e3) return;
    rframeAt = Date.now();
    net.send({ t: 'camframe', img });
  }, 150);


  // ---------- Start über Link ----------
  const p = new URLSearchParams(location.search);
  if (p.has('bildschirm') || p.has('tv')) {
    disp.diagOn = p.has('diagnose');
    history.replaceState(null, '', location.pathname + '?bildschirm' + (disp.diagOn ? '&diagnose' : ''));
    openDisplay();
  }
  else if (p.get('handy')) { // QR-Code vom Laptop/Fernseher gescannt
    const code = p.get('handy');
    history.replaceState(null, '', location.pathname);
    DS.show('devices'); phoneScreen('cam'); $('#dv-pcode').value = code.toUpperCase().slice(0, 5);
    phoneJoin(code, 'auto');
  }
  else if (sessionStorage.getItem('ds.phone')) { // Seite am Kamera-Handy neu geladen: wieder verbinden
    try {
      const ph = JSON.parse(sessionStorage.getItem('ds.phone'));
      phone.want = ph.role; phone.pending = { r: ph.role };
      net.keep.add('device');
      net.connect().then(() => net.send({ t: 'linkresume', token: ph.token })).catch(() => { phone.pending = null; });
    } catch (_) { sessionStorage.removeItem('ds.phone'); }
  }
  else if (p.has('kamera2')) { history.replaceState(null, '', location.pathname); openCam2(); }
  else if (p.has('kamera')) { history.replaceState(null, '', location.pathname); openRcam(); }
  else if (p.get('koppeln')) {
    const code = p.get('koppeln');
    history.replaceState(null, '', location.pathname);
    DS.show('devices');
    join(code);
  } else if (host.kind && ctlToken) {
    startHost(); // Laptop/Fernseher neu geladen: gleicher Code, Handys hängen sich wieder an
  } else if (ctlToken) {
    // Seite neu geladen: Kopplung wiederherstellen
    net.keep.add('link');
    net.connect().then(() => net.send({ t: 'linkresume', token: ctlToken })).catch(() => {});
  }
})();
