(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => document.querySelectorAll(s);
  const Game = window.DartGame;
  const B = window.Board;
  const D = window.Detector;

  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} },
    del(k) { try { localStorage.removeItem(k); } catch (_) {} },
  };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const settings = Object.assign(
    { threshold: 28, tipMode: 'auto', autoNext: true, startScore: 501, doubleOut: true, name: '' },
    LS.get('ds.settings', {})
  );
  const saveSettings = () => LS.set('ds.settings', settings);

  // ---------- Zustand ----------
  let mode = null;        // 'local' | 'online' | 'test'
  let game = null;
  let myId = null, room = null, ws = null, pingTimer = null;
  let tourn = null, tId = null;           // Turnier
  let screen = 'home';
  let lastTurnKey = null;
  let testHits = [];

  // ---------- Hilfen ----------
  let toastTimer;
  function toast(msg, ms = 2600) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }

  // Sprachausgabe (speech.js): mehrere kurze Ansagen nacheinander, natürlichste verfügbare Stimme
  // Die Ansage startet immer AUS und wird mit dem Lautsprecher-Knopf eingeschaltet (der Tipp gibt den Ton im Browser frei).
  function speak(parts, opts) {
    hooks.speak.forEach((fn) => { try { fn(parts); } catch (_) {} }); // auch am gekoppelten Bildschirm ansagen
    if (!window.Speech || !window.Speech.enabled) return;
    window.Speech.say(parts, opts);
  }
  function renderVoiceBtns() {
    const on = !!(window.Speech && window.Speech.enabled);
    $$('[data-voice]').forEach((b) => { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    $$('[data-voice-label]').forEach((l) => (l.textContent = on ? 'Ansage an' : 'Ansage aus'));
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-voice]');
    if (!b || !window.Speech) return;
    // Dieser Tipp hat die gemerkte Ansage gerade erst automatisch eingeschaltet -> nicht gleich wieder aus
    if (window.Speech.enabled && window.Speech.consumeAuto()) { window.Speech.say('Ansage an', { interrupt: true }); renderVoiceBtns(); return; }
    if (window.Speech.enabled) { window.Speech.disable(); toast('Ansage aus'); }
    else window.Speech.enable(); // spricht sofort „Ansage an“ – direkt im Tipp, sonst blockiert der Browser
    renderVoiceBtns();
  });
  const say = (d) => (window.VoiceCmd ? window.VoiceCmd.label(d) : B.speech(d));

  function show(name) {
    const prevScreen = screen;
    screen = name;
    if (name !== 'game') { const ov = document.getElementById('pre-ov'); if (ov) ov.classList.add('hidden'); }
    $$('.screen').forEach((s) => s.classList.toggle('hidden', s.id !== 'screen-' + name));
    const slot = camSlotFor(name);
    placeCamPanel();
    $('#room-badge').classList.toggle('hidden', !((mode === 'online' && room) || tourn));
    if (tourn) $('#room-badge').textContent = 'T·' + tourn.code;
    else if (room) $('#room-badge').textContent = room.code;
    document.body.classList.toggle('has-badge', !$('#room-badge').classList.contains('hidden'));
    $('#b-tree').classList.toggle('hidden', !(room && room.tourn));
    $('#b-calib').textContent = name === 'cam' ? 'Kalibrieren' : 'Scheibe neu suchen';
    if (calib && (!slot || name !== prevScreen)) stopCalibration(); // anderer Bildschirm: Kalibrieren abbrechen
    // Tab-Leiste: im Spiel ausgeblendet (volle Konzentration), sonst passenden Tab markieren
    const tab = { home: 'home', local: 'home', online: 'home', queue: 'home', lobby: 'home', cam: 'home', learn: 'home', learnplay: 'home', tourn: 'home', tlobby: 'home', devices: 'home', cam2: 'home', stats: 'stats', rank: 'rank', profile: 'profile' }[name];
    document.body.classList.toggle('in-game', name === 'game' || name === 'learnplay');
    $('#btn-homec').classList.toggle('hidden', name === 'home');
    // Sprachbefehle gibt es im Spiel und in der Lektion: Knopf und Untertitel wandern mit
    if (name === 'learnplay') { $('#screen-learnplay .lp-head').insertBefore($('#b-mic'), $('#screen-learnplay .lp-head [data-voice]')); $('#screen-learnplay .lp-head').after($('#mic-caption')); }
    else if (name === 'game') { $('#screen-game .head-btns').appendChild($('#b-mic')); $('#screen-game .game-head').after($('#mic-caption')); }
    $$('#tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    window.scrollTo(0, 0);
    updateZoomRow();
    hooks.show.forEach((fn) => fn(name));
  }

  // Wo steht das Kamerabild gerade? Kamera-Check (Dialog) > Ausbull-Fenster > Platz des Bildschirms
  function camSlotFor(name) {
    return name === 'game' ? $('#cam-slot') : name === 'cam' ? $('#cam-slot-test') : name === 'learnplay' ? $('#cam-slot-learn') : name === 'cam2' ? $('#cam-slot-cam2') : null;
  }
  function placeCamPanel() {
    const panel = $('#cam-panel');
    const cc = $('#dlg-camcheck');
    const preCam = screen === 'game' && inPre() && room.pre && (room.pre.phase === 'prep' || room.pre.phase === 'bull');
    const slot = cc && cc.open ? $('#cc-slot') : preCam ? $('#pre-camslot') : camSlotFor(screen);
    if (slot) {
      if (panel.parentElement !== slot) { slot.appendChild(panel); if (typeof invalidateLayout === 'function') invalidateLayout(); }
      panel.classList.remove('hidden');
    } else panel.classList.add('hidden');
    $('#pre-camslot').classList.toggle('hidden', !(slot && slot.id === 'pre-camslot'));
  }

  // Schnittstelle für ui.js (Statistik, Rangliste, Profil)
  const hooks = { update: [], show: [], home: [], learn: [], speak: [] };
  window.DS = {
    hooks, settings, saveSettings, toast, esc, LS, show: (n) => show(n),
    get game() { return game; }, get mode() { return mode; }, get myId() { return myId; }, get room() { return room; },
    get screen() { return screen; }, get tourn() { return tourn; },
    meIndex() {
      if (!game) return -1;
      if (mode === 'online') return game.players.findIndex((p) => p.id === myId);
      if (mode === 'local' && game.bots) return game.players.findIndex((p) => !game.bots[p.id]);
      if (mode === 'local') { const i = settings.mePlayer ?? 0; return i >= 0 && i < game.players.length ? i : -1; }
      return -1;
    },
    goHome: (f) => goHome(f),
    renderHome: () => renderHome(),
    openSettings: () => $('#b-settings').click(),
  };

  // ---------- Spiel-Einstellungen (Modus / Finish) ----------
  function renderGameSettings(el, editable, o = {}) {
    const seg = (k, opts) =>
      `<div class="seg" data-k="${k}">${opts
        .map(([v, l]) => `<button type="button" data-v="${v}" class="${String(settings[k]) === String(v) ? 'on' : ''}" ${editable ? '' : 'disabled'}>${l}</button>`)
        .join('')}</div>`;
    el.innerHTML =
      `<h3>Modus</h3>` + seg('startScore', [[301, '301'], [501, '501'], [701, '701']]) +
      `<h3>Finish</h3>` + seg('doubleOut', [[true, 'Double-Out'], [false, 'Single-Out']]) +
      (o.bull ? `<h3>Wer fängt an?</h3>` + seg('bullOff', [[true, 'Ausbullen'], [false, 'Reihenfolge']]) + `<p class="muted small">${settings.bullOff !== false ? 'Jeder wirft einen Pfeil aufs Bull – wer näher an der Mitte ist, fängt an.' : 'Der Erste in der Spielerliste fängt an.'}</p>` : '') +
      (editable ? '' : `<p class="muted small">Der Host wählt den Modus.</p>`);
    el.onclick = (e) => {
      const b = e.target.closest('button[data-v]');
      if (!b || !editable) return;
      const k = b.parentElement.dataset.k;
      settings[k] = k === 'doubleOut' || k === 'bullOff' ? b.dataset.v === 'true' : Number(b.dataset.v);
      saveSettings();
      renderGameSettings(el, editable, o);
    };
  }

  // ---------- Lokal ----------
  let localNames = LS.get('ds.localPlayers', ['Spieler 1', 'Spieler 2']);
  function renderLocalPlayers() {
    const me = settings.mePlayer ?? 0;
    $('#local-players').innerHTML = localNames
      .map((n, i) => `<div class="player-row">
        <button type="button" class="me-toggle ${i === me ? 'on' : ''}" data-me="${i}" aria-pressed="${i === me}" title="${i === me ? 'Das bist du' : 'Als mich markieren'}">${i === me ? 'Ich' : ''}</button>
        <input data-i="${i}" value="${esc(n)}" maxlength="16" aria-label="Name Spieler ${i + 1}" />
        ${localNames.length > 1 ? `<button type="button" class="btn icon ghost" data-del="${i}" aria-label="Spieler entfernen">✕</button>` : ''}</div>`)
      .join('');
  }
  $('#local-players').addEventListener('input', (e) => {
    if (e.target.dataset.i != null) { localNames[e.target.dataset.i] = e.target.value; LS.set('ds.localPlayers', localNames); }
  });
  $('#local-players').addEventListener('click', (e) => {
    const m = e.target.closest('[data-me]');
    if (m) { const i = Number(m.dataset.me); settings.mePlayer = settings.mePlayer === i ? -1 : i; saveSettings(); renderLocalPlayers(); return; }
    const del = e.target.closest('[data-del]');
    const d = del && del.dataset.del;
    if (d != null) {
      localNames.splice(Number(d), 1); LS.set('ds.localPlayers', localNames);
      if ((settings.mePlayer ?? 0) >= localNames.length) { settings.mePlayer = 0; saveSettings(); }
      renderLocalPlayers();
    }
  });
  $('#add-player').onclick = () => {
    if (localNames.length >= 8) return toast('Maximal 8 Spieler');
    localNames.push('Spieler ' + (localNames.length + 1));
    LS.set('ds.localPlayers', localNames);
    renderLocalPlayers();
  };
  // ---------- Dartcoins (1 Runde = 1 Coin; in der Testphase unbegrenzt) ----------
  const Coins = window.Coins;
  function renderCoins() {
    $('#coin-ic').innerHTML = Coins.ICON;
    $('#coin-val').textContent = Coins.label();
  }
  Coins.onChange(renderCoins);
  renderCoins();
  $('#coin-chip').onclick = () => {
    $('#coin-big').innerHTML = Coins.ICON;
    $('#coin-bal').textContent = Coins.label();
    $('#coin-bal-sub').textContent = Coins.unlimited ? 'Testphase – unbegrenzt' : 'Coins auf deinem Konto';
    $('#coin-played').textContent = Coins.played ? `Du hast schon ${Coins.played} ${Coins.played === 1 ? 'Runde' : 'Runden'} gespielt.` : '';
    $('#dlg-coins').showModal();
  };
  // true = darf spielen. Ohne Coins: Hinweis (später: Video ansehen → +1 Coin)
  function payRound(reason) {
    if (Coins.spend(1, reason)) return true;
    toast('Keine Dartcoins mehr – schau ein kurzes Video unserer Partner, um weiterzuspielen.', 4500);
    $('#coin-chip').click();
    return false;
  }
  let paidGameId = null;
  window.DS.payRound = payRound;

  $('#start-local').onclick = () => {
    const tour = !!(window.Tour && window.Tour.active); // Übungsspiel im Erklärmodus: gratis, zählt nicht
    if (!tour && !payRound('lokal')) return;
    const players = localNames.map((n, i) => ({ id: 'p' + i, name: n.trim() || 'Spieler ' + (i + 1) }));
    const acc = window.Account && window.Account.user;
    const me = settings.mePlayer ?? 0;
    if (acc && players[me] && /^Spieler \d+$/.test(players[me].name)) players[me].name = acc.name.slice(0, 16);
    game = Game.create(players, { startScore: settings.startScore, doubleOut: settings.doubleOut });
    if (tour) game.tour = true;
    startGameView('local');
  };
  // ---------- Gegen den Bot ----------
  let botLevel = LS.get('ds.botLevel', 3), botStart = LS.get('ds.botStart', 'me');
  function renderBotDialog() {
    $('#bot-levels').innerHTML = Bot.LEVELS.map((l) => `<button type="button" data-l="${l.id}" class="${l.id === botLevel ? 'on' : ''}"><b>${esc(l.name)}</b><small>Ø ca. ${l.avg}</small></button>`).join('');
    $$('#bot-mode button').forEach((b) => b.classList.toggle('on', Number(b.dataset.v) === settings.startScore));
    $$('#bot-out button').forEach((b) => b.classList.toggle('on', (b.dataset.v === '1') === (settings.doubleOut !== false)));
    $$('#bot-start button').forEach((b) => b.classList.toggle('on', b.dataset.v === botStart));
  }
  $('#go-bot').onclick = () => { renderBotDialog(); $('#dlg-bot').showModal(); };
  $('#dlg-bot').addEventListener('click', (e) => {
    const l = e.target.closest('#bot-levels button'); if (l) { botLevel = Number(l.dataset.l); LS.set('ds.botLevel', botLevel); }
    const m = e.target.closest('#bot-mode button'); if (m) { settings.startScore = Number(m.dataset.v); saveSettings(); }
    const o = e.target.closest('#bot-out button'); if (o) { settings.doubleOut = o.dataset.v === '1'; saveSettings(); }
    const st = e.target.closest('#bot-start button'); if (st) { botStart = st.dataset.v; LS.set('ds.botStart', botStart); }
    if (l || m || o || st) renderBotDialog();
  });
  $('#bot-go').onclick = () => {
    if (!payRound('bot')) return;
    $('#dlg-bot').close();
    const L = Bot.level(botLevel);
    const acc = window.Account && window.Account.user;
    const me = { id: 'p0', name: (settings.name || (acc && acc.name.split(' ')[0]) || 'Du').slice(0, 16) };
    const bot = { id: 'bot', name: `Bot · ${L.name}` };
    const starter = botStart === 'bot' ? 1 : botStart === 'random' ? Math.floor(Math.random() * 2) : 0;
    game = Game.create([me, bot], { startScore: settings.startScore, doubleOut: settings.doubleOut, starter });
    game.bots = { bot: L.id };
    startGameView('local');
  };
  // Der Bot wirft: Pfeil für Pfeil mit kurzer Pause, dann weiter
  let botTimer = null, botFor = null;
  function botDrive() {
    if (!botTurn() || mode !== 'local') { clearTimeout(botTimer); botTimer = null; botFor = null; return; }
    const key = game.id + ':' + game.turnId + ':' + game.turn.darts.length;
    if (botFor === key) return;
    botFor = key;
    clearTimeout(botTimer);
    const lvl = game.bots[game.players[game.current].id];
    // Tempo wie ein echter Spieler (ca. 2 s pro Pfeil) – und nie, während noch angesagt wird
    const wait = game.turn.darts.length === 0 ? 2200 : Game.turnComplete(game) ? 2400 : 1900;
    const t0 = Date.now();
    const go = () => {
      if (!botTurn() || botFor !== key || screen !== 'game') { botFor = null; return; }
      const sp = window.Speech;
      if (sp && sp.enabled !== false && (sp.talking || sp.speaking) && Date.now() - t0 < wait + 8000) { botTimer = setTimeout(go, 250); return; }
      if (Game.turnComplete(game)) { act.next(); return; }
      const rem = game.turn.darts.reduce((r, d) => r - d.value, game.turn.startScore);
      act.dart(Bot.throwDart(rem, 3 - game.turn.darts.length, game.doubleOut, lvl));
    };
    botTimer = setTimeout(go, wait);
  }
  hooks.update.push(() => botDrive());
  // Sicherheitsnetz für „Automatisch weiter“: Wird das Ziehen der Pfeile nicht erkannt (Licht, jemand steht
  // lange davor, Kamera verrutscht …), geht es 12 s nach dem 3. Pfeil trotzdem weiter.
  let autoNextKey = null, autoNextTimer = null;
  function autoNextFallback() {
    const cam = stream || (window.DS.remoteCam && window.DS.remoteCam.active());
    const ok = !!(settings.autoNext && game && !game.finished && cam && myTurn() && Game.turnComplete(game) && !inPre() && !botTurn());
    const key = ok ? game.id + ':' + game.turnId : null;
    if (key === autoNextKey) return;
    autoNextKey = key;
    clearTimeout(autoNextTimer);
    if (!key) return;
    autoNextTimer = setTimeout(() => {
      if (!game || autoNextKey !== game.id + ':' + game.turnId || game.finished || !myTurn() || !Game.turnComplete(game)) return;
      autoNextKey = null;
      toast('Automatisch weiter ✓', 1800);
      act.next();
    }, 12000);
  }
  hooks.update.push(autoNextFallback);
  hooks.show.push((n) => { if (n === 'game') { botFor = null; botDrive(); } });

  window.DS.dropTourGame = () => {
    if (game && game.tour) { game = null; if (mode === 'local') mode = null; detector.phase = 'idle'; if (screen === 'game') { renderHome(); show('home'); } }
  };

  function startGameView(m) {
    mode = m;
    lastTurnKey = null;
    winShownFor = null;
    resetAnnounce();
    if (m === 'local') LS.set('ds.localGame', game);
    show('game');
    update();
    if (!stream) toast('Tipp: Kamera starten und kalibrieren – oder manuell eingeben.');
  }

  // ---------- Aktionen (lokal direkt, online über den Server) ----------
  const act = {
    dart(d) { if (mode === 'online') return send({ t: 'dart', dart: d }); if (Game.addDart(game, d)) localChanged(); },
    set(i, d) { if (mode === 'online') return send({ t: 'set', index: i, dart: d }); if (Game.setDart(game, i, d)) localChanged(); },
    remove(i) { if (mode === 'online') return send({ t: 'remove', index: i }); if (Game.removeDart(game, i)) localChanged(); },
    undo() { if (mode === 'online') return send({ t: 'undo' }); if (Game.undo(game)) localChanged(); },
    next() { if (mode === 'online') return send({ t: 'next' }); if (Game.next(game)) localChanged(); },
    rematch() {
      if (mode === 'online') return send({ t: 'rematch' });
      if (!payRound('lokal')) return;
      const bots = game.bots;
      game = Game.rematch(game);
      if (bots) game.bots = bots;
      winShownFor = null;
      localChanged();
    },
  };
  function localChanged() { LS.set('ds.localGame', game); update(); }

  // Pfeil korrigieren (Antippen oder Sprachbefehl). index null = letzter Pfeil; ist die aktuelle Aufnahme leer,
  // wird die vorherige korrigiert. Die Erkennung lernt daraus, und das Bild landet im Erkennungsprotokoll.
  function correctDart(index, d, spoken) {
    if (!game) return false;
    let old = null;
    if (game.turn.darts.length) old = game.turn.darts[index == null ? game.turn.darts.length - 1 : index];
    else {
      const pi = (game.current - 1 + game.players.length) % game.players.length;
      const h = game.players[pi].history[game.players[pi].history.length - 1];
      if (h) old = h.darts[index == null ? h.darts.length - 1 : index];
    }
    if (!old) { if (spoken) speak('Kein Pfeil zum Korrigieren', { force: true }); return false; }
    const changed = old.seg !== d.seg || old.mult !== d.mult;
    if (old.auto && (old.seg !== d.seg || old.mult !== d.mult)) learnCorrection(old, d);
    if (mode === 'online') send({ t: 'correct', index, dart: d });
    else if (Game.correct(game, index, d)) localChanged();
    if (spoken) speak('Korrigiert auf ' + say(d), { force: true, interrupt: true });
    return changed;
  }
  window.DS_correct = correctDart;

  // ---------- Erkennungsprotokoll (zum Verbessern der Erkennung mit echten Bildern) ----------
  // Jeder korrigierte Pfeil wird mit dem ganzen Kamerabild des Wurfs gespeichert (im Browser, übersteht Neuladen).
  // Unter Kamera einrichten → Einstellungen herunterladen und an den Entwickler schicken.
  const RepDB = (() => {
    let dbp = null;
    const open = () => dbp || (dbp = new Promise((res, rej) => {
      const r = indexedDB.open('dartscan', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('reports', { keyPath: 'id', autoIncrement: true });
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    }));
    const run = async (mode, fn) => {
      const db = await open();
      return new Promise((res, rej) => {
        const t = db.transaction('reports', mode), req = fn(t.objectStore('reports'));
        t.oncomplete = () => res(req && 'result' in req ? req.result : undefined); t.onerror = () => rej(t.error);
      });
    };
    return {
      add: (o) => run('readwrite', (st) => st.add(o)),
      all: () => run('readonly', (st) => st.getAll()),
      count: () => run('readonly', (st) => st.count()),
      clear: () => run('readwrite', (st) => st.clear()),
      del: (id) => run('readwrite', (st) => st.delete(id)),
    };
  })();
  const reportsMem = []; // Ersatz, falls der Browser keine Datenbank erlaubt
  function updateReportCount() {
    RepDB.count().then((n) => { $('#s-report-n').textContent = n; }).catch(() => { $('#s-report-n').textContent = reportsMem.length; });
  }
  function toPng(arr, size) {
    const c = document.createElement('canvas'); c.width = size; c.height = size;
    const x = c.getContext('2d'); const im = x.createImageData(size, size); im.data.set(arr); x.putImageData(im, 0, 0);
    return c.toDataURL('image/png');
  }
  // Korrektur eines automatisch erkannten Pfeils: daraus lernen + ins Erkennungsprotokoll.
  // Kam der Pfeil vom Kamera-Handy, lernt das Handy (dort sind Kalibrierung und Bilder) und schickt den Eintrag mit Bildern zurück.
  function learnCorrection(old, d) {
    if (old.c2) return; // hat nur das 2. Handy gesehen – daraus kann die Hauptkamera nichts lernen
    if (old.rcam && window.DS.remoteCam && window.DS.remoteCam.active()) { window.DS.remoteCam.fix(old, d); return; }
    detector.learnFromCorrection(old, d);
    addReport(old, d);
  }
  window.DS.learnCorrection = learnCorrection;
  function saveReportEntry(entry) {
    RepDB.add(entry).then(async () => {
      const all = await RepDB.all();
      for (const r of all.slice(0, Math.max(0, all.length - 30))) await RepDB.del(r.id); // die neuesten 30 behalten
      updateReportCount();
    }).catch(() => { reportsMem.push(entry); if (reportsMem.length > 30) reportsMem.shift(); updateReportCount(); });
  }
  window.DS.saveReportEntry = saveReportEntry;
  function addReport(old, d, keep) {
    const entry = buildReport(old, d);
    if (keep) return entry;
    saveReportEntry(entry);
  }
  window.DS.buildReport = (old, d) => buildReport(old, d);
  function buildReport(old, d) {
    const cap = detector.captures && detector.captures.find((c) => c.id === old.cid);
    const entry = {
      t: new Date().toISOString(), detected: B.label(old), corrected: B.label(d), x: old.x, y: old.y, bdir: old.bdir, bias: detector.tipBias || 0,
      by: cap ? cap.by : null, tip: cap ? cap.tip : null, frame: cap ? cap.frame : null,
      crop: cap ? { before: toPng(cap.before, cap.size), after: toPng(cap.after, cap.size) } : null,
      shot: cap && cap.shot ? cap.shot : null,
      setup: { calib: detector.calib, view: detector.view, hz: detector.hz, w: detector.w, h: detector.h, field: detector.exportField(), rot: detector.rotFix || 0, version: APP_VERSION + ' ' + BUILD },
    };
    return entry;
  }
  const blobUrl = (b) => new Promise((res) => { if (!b) return res(null); const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => res(null); r.readAsDataURL(b); });
  async function downloadReport() {
    let list = [];
    try { list = await RepDB.all(); } catch (_) { list = reportsMem.slice(); }
    if (!list.length) return toast('Noch keine korrigierten Würfe – korrigiere falsch erkannte Pfeile, dann landen sie hier.');
    const entries = [];
    for (const r of list) entries.push({ ...r, shot: await blobUrl(r.shot) });
    const out = { app: 'DartScan', created: new Date().toISOString(), ua: navigator.userAgent, quality: detector.qualityInfo(), entries };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: 'application/json' }));
    a.download = 'dartscan-protokoll-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.json';
    document.body.appendChild(a); a.click(); a.remove();
  }

  const botTurn = () => !!(game && game.bots && !game.finished && game.bots[game.players[game.current].id]);
  const inPre = () => mode === 'online' && !!room && !!room.pre; // vor dem Spiel (Gegner gefunden / vorbereiten / ausbullen)
  const myTurn = () => !!game && !inPre() && ((mode === 'local' && !botTurn()) || game.players[game.current].id === myId);
  const canEdit = () => myTurn() || (mode === 'online' && room && room.hostId === myId);
  window.DS.canEdit = () => canEdit();

  // ---------- Neue Version? Dann neu laden ----------
  // Safari am iPhone behält offene Tabs oft tagelang mit der alten Version. Die Seite fragt deshalb regelmäßig nach.
  const BUILD = (document.querySelector('meta[name="ds-build"]') || {}).content || '';
  const APP_VERSION = (document.querySelector('meta[name="ds-version"]') || {}).content || '';
  window.DS.build = BUILD; window.DS.version = APP_VERSION;
  let updateShown = false;
  async function checkUpdate() {
    if (!BUILD || updateShown) return;
    try {
      const j = await fetch('/version', { cache: 'no-store' }).then((r) => r.json());
      if (!j.v || j.v === BUILD) return;
      const busy = (screen === 'game' && game && !game.finished && mode !== 'test') || screen === 'learnplay' || screen === 'cam2';
      if (!busy) { location.reload(); return; }
      updateShown = true;
      const bar = document.createElement('div');
      bar.className = 'update-bar';
      bar.innerHTML = '<span>Neue DartScan-Version ist da</span><button class="btn cta">Jetzt laden</button>';
      bar.querySelector('button').onclick = () => location.reload();
      document.body.appendChild(bar);
    } catch (_) {}
  }
  setTimeout(checkUpdate, 3000);
  setInterval(checkUpdate, 5 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
  // Befehle vom gekoppelten Bildschirm (Laptop): Wurf korrigieren/eintragen, weiter, zurück
  // Nach dem Spiel und überall sonst geht am Bildschirm alles: Revanche, neues Spiel mit Modus, Weiterspielen,
  // Startseite, Statistik, Lektionen. Das Handy führt es aus, der Bildschirm zeigt dann den neuen Stand.
  const closeDialogs = () => document.querySelectorAll('dialog[open]').forEach((x) => { if (x.id !== 'dlg-settings') x.close(); });
  function displayMeta(c) {
    switch (c.kind) {
      case 'home': closeDialogs(); homeButton(); return true;
      case 'stats': closeDialogs(); show('stats'); window.DS.renderStats && window.DS.renderStats(); return true;
      case 'newgame': {
        if (mode === 'online' && room && game && !game.finished) { toast('Erst das Online-Spiel beenden'); return true; }
        if (room && room.tourn) { toast('Im Turnier geht das nicht'); return true; }
        closeDialogs();
        if (c.start) settings.startScore = c.start;
        if (typeof c.doubleOut === 'boolean') settings.doubleOut = c.doubleOut;
        saveSettings();
        goHome(true);
        $('#start-local').click();
        toast(`Neues Spiel vom Bildschirm: ${settings.startScore}${settings.doubleOut === false ? ', Single-Out' : ''}`);
        return true;
      }
      case 'resume': {
        const saved = LS.get('ds.localGame', null);
        if (!saved || saved.finished) return true;
        if (mode === 'online' && room && game && !game.finished) return true;
        closeDialogs(); goHome(true);
        game = LS.get('ds.localGame', null); if (game) startGameView('local');
        return true;
      }
      case 'learn': case 'learnresume': case 'learnagain': case 'learnnext': {
        if (mode === 'online' && room && game && !game.finished) { toast('Erst das Online-Spiel beenden'); return true; }
        if (!(window.Account && window.Account.user) && window.Account && window.Account.available) { toast('Für den Lernpfad bitte am Handy anmelden'); return true; }
        closeDialogs();
        if (c.kind === 'learnresume') { if (mode === 'local' && game) goHome(true); resumeLesson(); return true; }
        let id = null;
        if (c.kind === 'learnagain' && lsess) id = lsess.id;
        else if (c.kind === 'learnnext' && lsess) { const i = Learn.LESSONS.findIndex((l) => l.id === lsess.id), n = Learn.LESSONS[i + 1]; if (n && Learn.unlocked(lprog, n.id)) id = n.id; }
        if (!id) { const n = Learn.nextOpen(lprog); id = n ? n.id : (lsess ? lsess.id : Learn.LESSONS[0].id); }
        if (mode === 'local' && game) goHome(true);
        startLesson(id);
        return true;
      }
      case 'rematch':
        if (mode === 'learn' && lsess) { closeDialogs(); startLesson(lsess.id); return true; }
        if (game && game.finished && !(room && room.tourn)) { closeDialogs(); act.rematch(); }
        return true;
    }
    return false;
  }
  // Lektion am Bildschirm bedienen
  function displayLearn(c, d) {
    if (!lsess || lsess.st.finished) return;
    if (c.kind === 'add' || c.kind === 'miss') { if (lsess.st.curDone) return; learnDart(c.kind === 'miss' ? { seg: 0, mult: 0 } : d); detector.rebaseline(); }
    else if (c.kind === 'undo') $('#lp-undo').click();
    else if (c.kind === 'next') learnNext();
    else if (c.kind === 'correct' && c.which === 'cur' && lsess.cur[c.index]) { Learn.setDart(lsess, c.index, d); renderLearnPlay(); toast('Am Bildschirm korrigiert: ' + B.label(d)); }
    else if (c.kind === 'remove' && c.index === lsess.cur.length - 1) $('#lp-undo').click();
  }
  window.DS.displayCmd = (c) => {
    if (displayMeta(c)) return;
    const d = c.dart ? { seg: c.dart.seg, mult: c.dart.mult, value: c.dart.seg * c.dart.mult } : null;
    if (screen === 'learnplay' && mode === 'learn') return displayLearn(c, d);
    if (!game || screen !== 'game') return;
    if (c.kind === 'miss') { if (myTurn() && !game.finished && !Game.turnComplete(game)) { act.dart({ seg: 0, mult: 0 }); detector.rebaseline(); } return; }
    const lbl = d ? B.label(d) : '';
    if (c.kind === 'correct') {
      if (c.which === 'cur') {
        if (!canEdit() || !game.turn.darts[c.index]) return;
        correctDart(c.index, d, false);
      } else {
        if (game.turn.darts.length) return toast('Erst die aktuelle Aufnahme fertig machen');
        correctDart(c.index, d, false);
      }
      toast('Am Bildschirm korrigiert: ' + lbl);
    } else if (c.kind === 'add') {
      if (!myTurn() || game.finished || Game.turnComplete(game)) return;
      act.dart(d); detector.rebaseline(); toast('Am Bildschirm eingetragen: ' + lbl);
    } else if (c.kind === 'remove') {
      if (canEdit() && game.turn.darts[c.index]) act.remove(c.index);
    } else if (c.kind === 'next') { if (canEdit() && !game.finished) act.next(); }
    else if (c.kind === 'undo') { if (canEdit()) act.undo(); }
  };

  // ---------- Anzeige ----------
  function update() {
    if (!game) return;
    renderPre();
    renderScoreboard();
    renderTurn();
    renderHist();
    renderMini();
    syncDetector();
    announce();
    checkWin();
    $('#game-mode').textContent = `${game.startScore}, ${game.doubleOut ? 'Double-Out' : 'Single-Out'}`;
    hooks.update.forEach((fn) => { try { fn(game); } catch (e) { console.error(e); } });
  }

  function renderScoreboard() {
    const meIdx = window.DS.meIndex();
    $('#scoreboard').innerHTML = game.players
      .map((p, i) => {
        const st = Game.stats(game, i);
        const rp = room && room.players.find((x) => x.id === p.id);
        const offline = mode === 'online' && rp && !rp.online;
        const active = i === game.current && !game.finished;
        const tag = i === meIdx ? '<span class="you">du</span>' : '';
        return `<div class="pcard ${active ? 'active' : ''}">
          <div class="pname"><span class="nm"${rp && rp.uid ? ` data-uid="${esc(rp.uid)}" role="button" tabindex="0" title="Profil ansehen"` : ''}>${esc(p.name)}</span>${tag}${p.legs ? `<span class="legs">${p.legs} ${p.legs > 1 ? 'Legs' : 'Leg'}</span>` : ''}${offline ? '<span class="off">offline</span>' : ''}</div>
          <div class="pscore">${p.score}</div>
          <div class="pmeta"><span>Ø ${st.avg.toFixed(1).replace('.', ',')}</span><span>${st.darts} Pfeile</span></div>
        </div>`;
      })
      .join('');
  }

  function chipHTML(d, i, clickable) {
    if (!d) return `<div class="chip">–</div>`;
    const cls = ['chip', 'filled', d.mult === 2 ? 'd' : d.mult === 3 ? 't' : '', d.void ? 'void' : ''].join(' ');
    return `<div class="${cls}" data-i="${i}" ${clickable ? 'role="button" tabindex="0" title="Korrigieren"' : ''}>${B.label(d)}<small>${d.c2 ? '2. Handy' : d.fused ? '2 Kameras' : d.auto ? 'Kamera' : 'von Hand'}</small></div>`;
  }

  function renderTurn() {
    const t = game.turn;
    const p = game.players[game.current];
    const mine = myTurn();
    $('#turn-name').textContent = mode === 'online' && !mine ? `${p.name} wirft …` : `${p.name} ist dran`;
    const total = t.darts.filter((d) => !d.void).reduce((s, d) => s + d.value, 0);
    $('#turn-total').textContent = t.bust ? 'Bust' : total ? total : '';
    $('#turn-total').classList.toggle('max', total === 180 && !t.bust);
    $('#turn-darts').innerHTML = [0, 1, 2].map((i) => chipHTML(t.darts[i], i, canEdit())).join('');

    let info = '';
    if (t.won) info = `<span class="co">Game shot!</span>`;
    else if (t.bust) info = `<span class="bust">Bust</span> Überworfen – Pfeile ziehen, dann weiter`;
    else if (Game.turnComplete(game)) info = 'Pfeile ziehen – dann geht es weiter';
    else {
      const co = Game.checkout(p.score, 3 - t.darts.length, game.doubleOut);
      if (co) info = `<span class="co-label">Finish</span><span class="co">${co.map((c) => `<b>${c}</b>`).join('')}</span>`;
    }
    $('#turn-info').innerHTML = info;

    ['#b-manual', '#b-miss', '#b-next'].forEach((s) => ($(s).disabled = !(mine && !game.finished)));
    $('#b-undo').disabled = !canEdit();
  }

  // ---------- Frühere Aufnahmen: ansehen und ändern ----------
  function canEditHist(pi) {
    if (!game || game.finished) return false;
    const p = game.players[pi];
    if (!p) return false;
    if (mode === 'online') return !!room && (p.id === myId || (room.kind === 'friends' && room.hostId === myId));
    return !(game.bots && game.bots[p.id]); // gegen den Bot: nur die eigenen Pfeile
  }
  const histChip = (d, attrs, edit) => `<button type="button" class="hchip ${edit ? 'edit' : ''} ${d && d.void ? 'void' : ''}" ${attrs} ${edit ? '' : 'disabled'}>${d ? B.label(d) : '+'}</button>`;
  function renderHist() {
    const n = game.players.length;
    const total = game.players.reduce((a, p) => a + p.history.length, 0);
    const box = $('#g-hist');
    box.classList.toggle('hidden', !total);
    if (!total) { $('#g-hist-list').innerHTML = ''; return; }
    // Aufnahmen in Spielreihenfolge (Startspieler zuerst), neueste oben
    const order = [];
    for (let t = 0; order.length < total && t < total * 2 + n; t++) {
      const pi = (game.starter + t) % n, hi = Math.floor(t / n);
      if (game.players[pi].history[hi]) order.push([pi, hi]);
    }
    $('#g-hist-list').innerHTML = order.reverse().slice(0, 40).map(([pi, hi]) => {
      const p = game.players[pi], h = p.history[hi], ed = canEditHist(pi);
      const chips = h.darts.map((d, di) => histChip(d, `data-pi="${pi}" data-hi="${hi}" data-di="${di}"`, ed));
      if (ed && h.darts.length < 3 && !h.bust) chips.push(`<button type="button" class="hchip edit add" data-pi="${pi}" data-hi="${hi}" data-di="${h.darts.length}" title="Fehlenden Pfeil nachtragen">+</button>`);
      return `<div class="hrow"><span class="hname">${esc(p.name)}</span><span class="hchips">${chips.join('')}</span><span class="hsc ${h.bust ? 'bust' : ''}">${h.bust ? 'Bust' : h.scored}</span></div>`;
    }).join('');
  }
  $('#g-hist-list').addEventListener('click', (e) => {
    const b = e.target.closest('.hchip[data-pi]');
    if (!b || b.disabled) return;
    const pi = Number(b.dataset.pi);
    if (!canEditHist(pi)) return;
    openInput({ pi, hi: Number(b.dataset.hi), di: Number(b.dataset.di) });
  });
  function fixHistory(ref, d) {
    const p = game && game.players[ref.pi], h = p && p.history[ref.hi];
    if (!h) return;
    const old = h.darts[ref.di];
    if (old && old.auto && (old.seg !== d.seg || old.mult !== d.mult)) learnCorrection(old, d);
    if (mode === 'online') { send({ t: 'fixhist', pi: ref.pi, hi: ref.hi, di: ref.di, dart: d }); return; }
    const r = Game.editHistory(game, ref.pi, ref.hi, ref.di, d);
    if (r === 'win') { toast('Damit wäre das Spiel schon früher entschieden – das geht so nicht.', 4500); return; }
    if (!r) return;
    localChanged();
    toast(`${old ? 'Geändert' : 'Nachgetragen'}: ${B.label(d)} – ${p.name} hat jetzt ${p.score} Rest`);
  }

  let miniReady = false;
  function renderMini() {
    if (!miniReady) {
      $('#mini-board').innerHTML = B.svg('<g id="hits"></g>');
      miniReady = true;
    }
    const darts = game.turn.darts;
    $('#hits').innerHTML = darts
      .map((d, i) => {
        const pos = Number.isFinite(d.x) ? [d.x, d.y] : B.position(d);
        if (!pos) return '';
        return `<g transform="translate(${pos[0].toFixed(1)} ${pos[1].toFixed(1)})" opacity="${d.void ? 0.4 : 1}">
          <circle r="10" fill="#ece0bf" stroke="#131518" stroke-width="3"/>
          <text y="1" font-size="13" font-weight="800" text-anchor="middle" dominant-baseline="central" fill="#131518" font-family="Big Shoulders Display, system-ui">${i + 1}</text></g>`;
      })
      .join('');
  }

  // Ansage + Aufblitzen neuer Pfeile
  let ann = null;
  function resetAnnounce() { ann = null; }
  let annSkipFirst = false;
  function announce() {
    if (inPre()) { ann = null; annSkipFirst = true; return; } // Beginner wird nach dem Ausbullen angesagt
    const t = game.turn;
    const cur = { id: game.turnId, n: t.darts.length };
    if (ann && ann.id === cur.id && cur.n === ann.n + 1) {
      const d = t.darts[cur.n - 1];
      const chip = $(`#turn-darts .chip[data-i="${cur.n - 1}"]`);
      if (chip) chip.classList.add('flash');
      // jede Ansage einzeln – nie "Zahl + Punkt" (sonst liest die Stimme z. B. "3. 60" als "dritter sechzig")
      const parts = [say(d)];
      const p = game.players[game.current];
      if (t.won) parts.push('Game shot!');
      else if (t.bust) parts.push('Überworfen');
      else if (cur.n === 3) {
        const total = t.darts.reduce((s, x) => s + x.value, 0);
        parts.push(total === 180 ? 'Hundertachtzig!' : String(total));
        if (Game.checkout(p.score, 3, game.doubleOut)) parts.push('Rest ' + p.score);
      }
      speak(parts);
      // Sounds: Einschlag, und am Ende der Aufnahme ggf. 180 / gute Aufnahme / überworfen
      const S = window.Sound;
      if (S) {
        S.hit(d.void ? 0 : d.mult);
        if (t.bust) setTimeout(() => S.bust(), 160);
        else if (cur.n === 3 && !t.won) {
          const total = t.darts.reduce((s2, x) => s2 + x.value, 0);
          if (total === 180) setTimeout(() => S.max(), 180); else if (total >= 100) setTimeout(() => S.good(total), 180);
        }
      }
    } else if ((!ann || ann.id !== cur.id) && cur.n === 0 && !game.finished && annSkipFirst) {
      annSkipFirst = false; // „Du fängst an“ kam schon beim Ausbullen
    } else if ((!ann || ann.id !== cur.id) && cur.n === 0 && !game.finished) {
      window.Sound && window.Sound.turn(); // nächster Spieler
      // Spielerwechsel ansagen: „Max ist dran“ (bei mehreren Spielern), im Finishbereich mit Rest
      if (game.players.length > 1) {
        const p = game.players[game.current];
        const isBot = game.bots && game.bots[p.id];
        const name = isBot ? 'Der Bot' : String(p.name || '').replace(/\s*·.*$/, '').trim() || 'Nächster Spieler';
        const parts = [mode === 'online' && p.id === myId ? 'Du bist dran' : `${name} ist dran`];
        if (Game.checkout(p.score, 3, game.doubleOut)) parts.push('Rest ' + p.score);
        speak(parts);
      }
    }
    ann = cur;
  }

  // ---------- Vor dem Online-Spiel: Gegner gefunden → 15 s vorbereiten → ausbullen ----------
  let preSeen = null, bullSent = null, preLastSec = null;
  const shortName = (p) => String((p && p.name) || '').replace(/\s*·.*$/, '').trim() || 'Spieler';
  function renderPre() {
    const ov = $('#pre-ov');
    if (!inPre()) {
      if (!ov.classList.contains('hidden')) { ov.classList.add('hidden'); placeCamPanel(); }
      preSeen = null;
      return;
    }
    const P = room.pre;
    const sig = P.phase + ':' + P.round + ':' + (P.tie ? 1 : 0);
    if (sig !== preSeen) { preSeen = sig; preStarted(P); }
    ov.classList.remove('hidden');
    ov.className = 'pre-ov ' + P.phase;
    const me = room.players.find((p) => p.id === myId);
    const others = room.players.filter((p) => p.id !== myId);
    const pl = (p) => `<div class="pl ${p.id === myId ? 'me' : ''} ${P.starter === p.id ? 'start' : ''}">${esc(shortName(p))}${p.id === myId ? '<small>Du</small>' : ''}${P.phase === 'result' && P.throws[p.id] ? `<small>${bullTxt(P.throws[p.id])}</small>` : ''}</div>`;
    $('#pre-vs').innerHTML = others.length === 1 && me ? pl(me) + '<div class="vs">VS</div>' + pl(others[0]) : room.players.map(pl).join('');
    const startName = P.starter ? (P.starter === myId ? 'Du fängst an!' : `${esc(shortName(room.players.find((p) => p.id === P.starter)))} fängt an`) : '';
    $('#pre-title').innerHTML = P.phase === 'found' ? 'Gegner gefunden!' : P.phase === 'prep' ? 'Mach dich bereit' : P.phase === 'bull' ? (P.tie ? 'Gleichstand – nochmal!' : 'Ausbullen!') : startName;
    $('#pre-text').textContent = P.phase === 'found' ? '' : P.phase === 'prep' ? 'Kamera ausrichten, Pfeile bereitlegen. Danach wird ausgebullt: Wer näher am Bull ist, fängt an.'
      : P.phase === 'bull' ? 'Wirf einen Pfeil möglichst nah an die Mitte (Bull). Die Kamera erkennt ihn – oder trag ihn von Hand ein.'
        : 'Pfeil ziehen – gleich geht’s los.';
    const myT = P.throws[myId];
    const thrown = !!(myT && (myT.done || myT.d != null)) || bullSent === 'bull:' + room.code + ':' + P.round;
    $('#pre-bull').classList.toggle('hidden', P.phase !== 'bull');
    if (P.phase === 'bull') {
      $('#pre-throws').innerHTML = room.players.map((p) => { const t = P.throws[p.id]; const done = t && (t.done || t.d != null) || (p.id === myId && thrown); return `<div><span>${esc(shortName(p))}${p.id === myId ? ' (du)' : ''}</span><span class="${done ? 'ok' : 'muted'}">${done ? 'geworfen ✓' : 'wirft …'}</span></div>`; }).join('')
        + (P.tie && P.last ? `<p class="muted small">Letzte Runde: ${P.last.map((t) => esc(shortName(room.players.find((p) => p.id === t.id))) + ' ' + bullTxt(t)).join(' · ')}</p>` : '');
      $('#pre-manual').disabled = $('#pre-miss').disabled = thrown;
    }
    const rc = window.DS.remoteCam;
    const camPhase = P.phase === 'prep' || P.phase === 'bull';
    const rcOn = !!(rc && rc.active());
    $('#pre-cam').classList.toggle('hidden', !camPhase || !!stream || rcOn);
    $('#pre-camoff').classList.toggle('hidden', !camPhase || !stream);
    const cs = $('#pre-camstate');
    const ready = onlineCamOk();
    cs.classList.toggle('ok', ready);
    cs.textContent = !camPhase ? '' : rcOn && !stream ? (ready ? '📷 Handy-Kamera bereit ✓' : '📷 Handy-Kamera sucht die Scheibe …')
      : !stream ? (window.DS.camRequired !== false ? '📷 Kamera aus – online nötig' : '📷 Kamera aus') : ready ? '📷 Kamera an · Scheibe erkannt ✓' : '📷 Kamera an · suche die Scheibe …';
    placeCamPanel();
    const f = others[0] && oppFrames.get(others[0].id);
    $('#pre-opp').classList.toggle('hidden', !(f && Date.now() - f.ts < 8000 && P.phase !== 'found'));
    if (f) $('#pre-opp-img').src = f.img;
    tickPre();
  }
  const bullTxt = (t) => !t || t.d == null ? '–' : t.miss || t.d >= 999 ? 'daneben' : t.d <= 6.35 ? `Bullseye (${t.d.toFixed(1)} mm)` : `${Math.round(t.d)} mm`;
  function tickPre() {
    if (!inPre()) return;
    const P = room.pre;
    const left = Math.max(0, P.left - (Date.now() - (room.recvAt || Date.now())));
    const sec = Math.ceil(left / 1000);
    const el = $('#pre-count');
    const showCount = P.phase === 'prep' || P.phase === 'bull';
    el.textContent = showCount ? String(sec) : '';
    el.classList.toggle('urgent', showCount && sec <= 3);
    if (showCount && sec !== preLastSec) {
      preLastSec = sec;
      el.classList.remove('pulse'); void el.offsetWidth; el.classList.add('pulse');
      if (P.phase === 'prep' && sec <= 3 && sec > 0) window.Sound && window.Sound.tick(false);
    }
  }
  setInterval(tickPre, 200);
  function preStarted(P) {
    preLastSec = null;
    if (P.phase === 'found') { window.Sound && window.Sound.found(); }
    else if (P.phase === 'prep') speak('Mach dich bereit. Fünfzehn Sekunden.');
    else if (P.phase === 'bull') { window.Sound && window.Sound.tick(true); speak(P.tie ? 'Gleichstand. Nochmal ausbullen.' : 'Ausbullen! Wirf auf das Bull.'); }
    else if (P.phase === 'result') {
      const st = room.players.find((p) => p.id === P.starter);
      const mine = P.starter === myId;
      window.Sound && (mine ? window.Sound.max() : window.Sound.turn());
      speak(mine ? 'Du fängst an' : room.players.length === 2 ? 'Dein Gegner fängt an' : `${shortName(st)} fängt an`, { interrupt: true });
    }
  }
  function bullDart(d) {
    const P = room.pre;
    if (!P || P.phase !== 'bull') return;
    const key = 'bull:' + room.code + ':' + P.round;
    if (bullSent === key || (P.throws[myId] && (P.throws[myId].done || P.throws[myId].d != null))) return;
    bullSent = key;
    if (Number.isFinite(d.x) && Number.isFinite(d.y)) send({ t: 'bull', x: d.x, y: d.y });
    else if (!d.seg) send({ t: 'bull', miss: true });
    else { const pos = B.position(d); send({ t: 'bull', x: pos[0], y: pos[1] }); }
    window.Sound && window.Sound.hit(d.seg ? d.mult : 0);
    speak(d.seg === 25 ? (d.mult === 2 ? 'Bullseye!' : 'Bull') : 'Wurf gemeldet');
    window.DS.frameDart && window.DS.frameDart(B.label(d));
    renderPre(); syncDetector();
  }
  // Von Hand: auf der Scheibe antippen, wo der Pfeil steckt
  let bullZoom = true;
  function drawBullBoard() {
    const vb = bullZoom ? '-45 -45 90 90' : '-200 -200 400 400';
    $('#bull-board').innerHTML = B.svg('').replace('viewBox="-200 -200 400 400"', `viewBox="${vb}"`);
    $('#bull-zoom').textContent = bullZoom ? 'Ganze Scheibe zeigen' : 'Nur die Mitte zeigen';
  }
  $('#pre-manual').onclick = () => { bullZoom = true; drawBullBoard(); $('#dlg-bull').showModal(); };
  $('#bull-zoom').onclick = () => { bullZoom = !bullZoom; drawBullBoard(); };
  $('#bull-board').addEventListener('click', (e) => {
    const svg = $('#bull-board svg');
    if (!svg || !inPre()) return;
    const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    $('#dlg-bull').close();
    const d = B.score(p.x, p.y); d.x = p.x; d.y = p.y;
    bullDart(d);
  });
  $('#pre-miss').onclick = () => bullDart({ seg: 0, mult: 0 });
  $('#pre-cam').onclick = async () => { if (await camOn()) renderPre(); };
  $('#pre-camoff').onclick = () => { camOff(); renderPre(); };
  setInterval(() => { if (inPre()) renderPre(); }, 1000); // Kamera-Status im Ausbull-Fenster aktuell halten

  let winShownFor = null;
  function checkWin() {
    const dlg = $('#dlg-win');
    if (!game.finished) { if (dlg.open) dlg.close(); return; }
    if (winShownFor === game.turnId) return;
    winShownFor = game.turnId;
    window.Sound && setTimeout(() => window.Sound.win(), 250);
    const idx = game.players.findIndex((p) => p.id === game.winner);
    const w = game.players[idx];
    const st = Game.stats(game, idx);
    $('#win-text').textContent = `${w.name} gewinnt!`;
    $('#win-sub').textContent = `${st.darts} Pfeile · Ø ${st.avg.toFixed(1)}`;
    const ff = mode === 'online' && room && room.forfeit;
    if (ff) { const lo = game.players.find((p) => p.id === ff.loser); $('#win-sub').textContent = `${lo ? lo.name : 'Gegner'}: ${ff.why}`; }
    const quick = mode === 'online' && room && room.kind === 'quick';
    const host = mode !== 'online' || quick || (room && room.hostId === myId);
    $('#w-rematch').disabled = !host;
    $('#w-rematch').textContent = quick ? 'Revanche anbieten' : host ? 'Revanche' : 'Warte auf Revanche vom Host …';
    if (room && room.tourn) {
      const legs = w.legs + 1, need = room.legsToWin || 1;
      $('#win-sub').textContent += legs >= need ? ' · Match entschieden!' : ` · Leg ${legs}/${need} – nächstes Leg startet gleich …`;
      $('#w-rematch').classList.add('hidden');
      $('#w-home').textContent = 'Zum Turnierbaum';
    } else { $('#w-rematch').classList.remove('hidden'); $('#w-home').textContent = 'Zur Startseite'; }
    $('#w-undo').classList.toggle('hidden', !canEdit() || !!ff || quick); // gegen Fremde ist das Ergebnis endgültig (Trophäen)
    $('#w-report').classList.toggle('hidden', !(mode === 'online' && game.players.some((p) => p.id !== myId)));
    const tr = window.DS.lastTrophy, trEl = $('#win-trophies');
    if (quick && tr && Date.now() - tr.at < 15000) { trEl.textContent = tr.delta ? `${tr.delta > 0 ? '+' : '−'}${Math.abs(tr.delta)} 🏆 · jetzt ${tr.total} Trophäen` : `🏆 bleibt bei ${tr.total}`; trEl.className = 'win-trophies ' + (tr.delta > 0 ? 'up' : 'down'); }
    else trEl.className = 'win-trophies hidden';
    const iWon = mode === 'online' ? game.winner === myId : !(game.bots && game.bots[game.winner]);
    if (mode === 'online') $('#win-text').textContent = iWon ? 'Du gewinnst!' : `${w.name} gewinnt!`;
    if (iWon) winFx(mode === 'online' ? 'Du gewinnst!' : `${String(w.name).replace(/\s*·.*$/, '')} gewinnt!`, ff).then(() => { if (game && game.finished && !dlg.open) dlg.showModal(); });
    else if (!dlg.open) dlg.showModal();
  }
  // Siegesanimation: drehende Strahlen, Scheibe fliegt rein, GAME SHOT!, Konfetti – Tippen überspringt
  function winFx(name, forfeitWin) {
    return new Promise((resolve) => {
      const fx = $('#win-fx'), cv = $('#win-confetti');
      $('#win-fx-name').textContent = name;
      fx.querySelector('.win-big').textContent = forfeitWin ? 'SIEG!' : 'GAME SHOT!';
      fx.classList.remove('hidden');
      // Animationen neu starten
      fx.querySelectorAll('.win-burst,.win-board,.win-big,.win-name').forEach((el) => { el.style.animation = 'none'; void el.offsetWidth; el.style.animation = ''; });
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = cv.width = innerWidth * dpr, H = cv.height = innerHeight * dpr;
      const c2 = cv.getContext('2d');
      const cols = ['#e8c15a', '#d33a2c', '#1f8a4c', '#f4f4f4', '#f6d77a'];
      const bits = Array.from({ length: 160 }, (_, i) => {
        const side = i % 2 ? 1 : -1;
        return { x: side < 0 ? 0 : W, y: H * (0.55 + Math.random() * 0.3), vx: side * -(4 + Math.random() * 9) * dpr, vy: -(10 + Math.random() * 12) * dpr, r: (3 + Math.random() * 5) * dpr, a: Math.random() * 6, va: (Math.random() - 0.5) * 0.4, c: cols[i % cols.length], d: Math.random() * 400 };
      });
      const t0 = performance.now();
      let done = false, raf = 0;
      const finish = () => { if (done) return; done = true; cancelAnimationFrame(raf); fx.classList.add('hidden'); fx.onclick = null; resolve(); };
      const step = (t) => {
        c2.clearRect(0, 0, W, H);
        for (const b of bits) {
          if (t - t0 < b.d) continue;
          b.vy += 0.32 * dpr; b.vx *= 0.99; b.x += b.vx; b.y += b.vy; b.a += b.va;
          c2.save(); c2.translate(b.x, b.y); c2.rotate(b.a); c2.fillStyle = b.c; c2.fillRect(-b.r, -b.r / 2, b.r * 2, b.r); c2.restore();
        }
        if (t - t0 < 3400) raf = requestAnimationFrame(step); else finish();
      };
      raf = requestAnimationFrame(step);
      fx.onclick = finish;
      window.Sound && setTimeout(() => window.Sound.max(), 900);
      setTimeout(() => speak(name.replace('!', '')), 1200);
    });
  }
  $('#w-rematch').onclick = () => { $('#dlg-win').close(); act.rematch(); };
  $('#w-undo').onclick = () => { $('#dlg-win').close(); winShownFor = null; act.undo(); };
  $('#w-home').onclick = () => { $('#dlg-win').close(); if (room && room.tourn) { renderTLobby(); show('tlobby'); } else goHome(); };

  // ---------- Steuerung ----------
  $('#b-miss').onclick = () => { act.dart({ seg: 0, mult: 0 }); detector.rebaseline(); };
  $('#b-undo').onclick = () => act.undo();
  $('#b-next').onclick = () => act.next();
  $('#b-manual').onclick = () => openInput(null);
  $('#s-report').onclick = downloadReport;

  // ---------- Sprachbefehle wie bei Siri: "Hey DartScan, korrigiere auf Triple 20" ----------
  const VC = window.VoiceCmd;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, micOn = false, wakeUntil = 0, micRestartT = null;
  let listening = false, recStartedAt = 0, micFails = 0, micErr = '';
  function setMicUI() {
    const b = $('#b-mic');
    b.classList.toggle('hidden', !SR);
    b.classList.toggle('on', micOn && listening);
    b.classList.toggle('wait', micOn && !listening && !pausedForSpeech);
    b.setAttribute('aria-pressed', String(micOn));
    $('#b-mic-label').textContent = !micOn ? 'Sprachbefehle' : pausedForSpeech ? 'Ansage …' : listening ? 'Hört zu' : micErr ? micErr : 'Startet …';
  }
  let lastChime = 0, ignoreUntil = 0;
  const caption = (t, cls) => { const c = $('#mic-caption'); c.textContent = t || ''; c.className = 'mic-caption' + (cls ? ' ' + cls : ''); };
  function chime() { if (Date.now() - lastChime > 2500) { lastChime = Date.now(); window.Sound && window.Sound.wake(); } }

  // Spracherkennung, die dauerhaft zuhört:
  //  - Während DartScan selbst spricht (Ansage, Töne), ist das Mikro kurz aus – sonst hört es die eigene Ansage,
  //    vermischt sie mit dem nächsten Befehl, und auf Android bleibt die Erkennung danach oft „hängen“.
  //  - Wächter: hängt eine Sitzung (keine Ereignisse mehr), wird sie neu gestartet; lange Sitzungen werden erneuert.
  //  - Doppelte Ergebnisse (Android liefert manche Sätze zweimal) werden ignoriert.
  let lastEvent = 0, pausedForSpeech = false, quietUntil = 0, lastFinal = { text: '', t: 0 };
  function micStart() {
    micRestartT = null;
    if (!SR) { toast('Sprachbefehle gehen in diesem Browser nicht – am besten Chrome oder Edge verwenden.', 4500); return; }
    micOn = true;
    if (rec) return setMicUI();
    if (selfSpeaking()) { pausedForSpeech = true; setMicUI(); return; } // startet nach der Ansage
    const r = new SR();
    rec = r;
    const tainted = new Set(); // Ergebnisse, die (auch) während einer eigenen Ansage entstanden sind
    r.lang = 'de-DE'; r.continuous = true; r.interimResults = true; r.maxAlternatives = 5;
    r.onresult = (e) => {
      if (rec !== r) return;
      lastEvent = Date.now();
      // eigene Ansage – nicht als Befehl werten (das Mikro läuft dabei weiter: jeder Neustart piept auf Android)
      if (selfSpeaking() || Date.now() < quietUntil) { for (let i = e.resultIndex; i < e.results.length; i++) tainted.add(i); return; }
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const alts = Array.from(res, (a) => a.transcript);
        caption('„' + alts[0].trim() + '“', res.isFinal ? '' : 'live');
        if (!res.isFinal) {
          // Aktivierungswort schon während des Sprechens erkennen -> sofort Signalton
          if (alts.some((a) => VC.findWake(VC.normalize(a)) >= 0)) { chime(); wakeUntil = Date.now() + 8000; }
          continue;
        }
        const key = VC.normalize(alts[0]);
        if (key && key === lastFinal.text && Date.now() - lastFinal.t < 2000) continue; // doppelt geliefert
        lastFinal = { text: key, t: Date.now() };
        handleSpeech(alts, tainted.has(i));
      }
    };
    r.onstart = () => { if (rec !== r) return; listening = true; micErr = ''; recStartedAt = Date.now(); lastEvent = Date.now(); setMicUI(); };
    r.onaudiostart = r.onsoundstart = r.onspeechstart = () => { if (rec !== r) return; listening = true; lastEvent = Date.now(); setMicUI(); };
    r.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        micOn = false; settings.mic = false; saveSettings();
        toast('Mikrofon nicht erlaubt – in den Browser-Einstellungen für diese Seite freigeben.', 5000);
      } else if (e.error === 'network') micErr = 'Kein Netz';
      else if (e.error === 'audio-capture') { micErr = 'Kein Mikrofon'; }
      // 'no-speech' und 'aborted' sind normal (Stille / von uns beendet) -> einfach neu starten
    };
    // Die Erkennung beendet sich nach Stille von selbst -> neu starten, solange eingeschaltet.
    // Bricht sie sofort wieder ab (Netz weg, Mikro belegt), mit wachsender Pause neu versuchen statt Dauerschleife.
    r.onend = () => {
      if (rec !== r) return; // alte Sitzung (schon ersetzt)
      const ran = recStartedAt ? Date.now() - recStartedAt : 0;
      rec = null; listening = false; recStartedAt = 0;
      micFails = ran > 1500 || pausedForSpeech ? 0 : micFails + 1;
      const wait = micFails ? Math.min(5000, 250 * 2 ** micFails) : 80;
      clearTimeout(micRestartT); micRestartT = null;
      if (micOn && !pausedForSpeech) micRestartT = setTimeout(micStart, wait);
      if (micFails === 4) toast('Spracherkennung startet nicht richtig – Internet und Mikrofon prüfen', 4000);
      setMicUI();
    };
    try { r.start(); } catch (_) { rec = null; clearTimeout(micRestartT); micRestartT = setTimeout(micStart, 1000); }
    setMicUI();
  }
  // harte Beendigung einer Sitzung (onend kommt manchmal nicht -> nicht darauf warten)
  function micKill() {
    const r = rec;
    rec = null; listening = false; recStartedAt = 0;
    if (r) { try { r.abort(); } catch (_) {} }
  }
  const selfSpeaking = () => !!(window.Speech && window.Speech.talking);
  // Ansage läuft -> Mikro pausieren; danach sofort wieder zuhören
  setInterval(() => {
    if (!micOn) return;
    const speaking = selfSpeaking();
    // Während einer Ansage läuft das Mikro weiter (Ergebnisse werden ignoriert) – kein Aus/An, also kein Piepton nach jedem Wurf
    if (speaking) quietUntil = Date.now() + 600;
    if (pausedForSpeech && !speaking) { pausedForSpeech = false; clearTimeout(micRestartT); micRestartT = null; micStart(); return; }
    // Wächter: läuft nicht, obwohl an (z. B. nach Bildschirm aus) -> starten
    if (!rec && !micRestartT && !pausedForSpeech) { micStart(); return; }
    // hängt (seit 20 s kein einziges Ereignis) oder läuft sehr lange -> erneuern
    if (rec && recStartedAt && Date.now() - lastEvent > 45000) { micKill(); micStart(); }
  }, 250);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !micOn) return;
    micKill(); clearTimeout(micRestartT); micRestartT = setTimeout(micStart, 300);
  });
  function micStop() {
    micOn = false; clearTimeout(micRestartT); micRestartT = null; listening = false; micErr = ''; pausedForSpeech = false;
    micKill();
    caption('');
    setMicUI();
  }

  function handleSpeech(alts, tainted) {
    const direct = settings.voiceDirect !== false;
    let best = null;
    for (const a of alts) {
      let r = VC.parse(a, { direct });
      // "Hey DartScan" … Signalton … "korrigiere 4 auf 18": Befehl kommt kurz danach ohne Aktivierungswort
      if (!r.wake && !r.direct && Date.now() < wakeUntil) { const cmds = VC.parseCommands(a); r = { wake: true, commands: cmds, command: cmds[0] || null, rest: VC.normalize(a) }; }
      if ((r.wake || r.direct) && r.commands.length && r.commands.every((c) => c.type !== 'unknown')) { best = r; break; }
      if ((r.wake || r.direct) && !best) best = r;
    }
    if (!best) return;
    // Satz enthielt (auch) die eigene Ansage: nur eindeutige, vollständige Befehle annehmen, sonst still ignorieren
    if (tainted && (!best.commands.length || best.commands.some((c) => c.type === 'unknown'))) return;
    const b = $('#b-mic');
    b.classList.remove('heard'); void b.offsetWidth; b.classList.add('heard');
    if (!best.commands.length) { chime(); wakeUntil = Date.now() + 8000; caption('Ich höre … z. B. „weiter“ oder „korrigiere 4 auf 18“', 'live'); return; }
    wakeUntil = 0;
    if (best.commands.some((c) => c.type === 'unknown')) return fail(`„${best.rest}“ nicht verstanden – z. B. „korrigiere 4 auf 18“`);
    const done = [];
    // Befehle, die überall gehen
    for (const c of best.commands) {
      if (c.type === 'home') { homeButton(); done.push('Startseite'); }
      else if (c.type === 'stats') { if ($('#dlg-win').open) $('#dlg-win').close(); show('stats'); window.DS.renderStats && window.DS.renderStats(); done.push('Statistik'); }
      else if (c.type === 'mute') { if (window.Speech) window.Speech.disable(); renderVoiceBtns(); done.push('Ansage aus'); }
      else if (c.type === 'unmute') { if (window.Speech) window.Speech.enable(); renderVoiceBtns(); done.push('Ansage an'); }
      else if (c.type === 'help') { caption('Sag z. B.: „weiter“, „zurück“, „Triple 20 eintragen“, „korrigiere 4 auf 18“, „der zweite war Doppel 16“, „Revanche“, „Startseite“', 'live'); wakeUntil = Date.now() + 8000; return; }
      else if (c.type === 'rematch') {
        if (mode === 'learn' && lsess) { if ($('#dlg-learn').open) $('#dlg-learn').close(); startLesson(lsess.id); done.push('Nochmal'); }
        else if (game && game.finished) { if ($('#dlg-win').open) $('#dlg-win').close(); act.rematch(); done.push('Revanche'); }
        else fail('Revanche gibt es, wenn das Spiel vorbei ist');
      }
    }
    if (done.length) { window.Sound && window.Sound.ok(); caption('✓ ' + done.join(', '), 'ok'); toast(done.join(', ')); return; }
    if (mode === 'learn' && lsess && screen === 'learnplay') return learnSpeech(best);
    if (!game || screen !== 'game') return;
    if (!canEdit()) return fail('Du bist gerade nicht dran');
    for (const c of best.commands) {
      if (c.type === 'correct') {
        // Ziel: aktuelle Aufnahme, oder die vorherige, wenn schon weitergeschaltet wurde
        let darts = game.turn.darts;
        if (!darts.length) { const pi = (game.current - 1 + game.players.length) % game.players.length; const h = game.players[pi].history.slice(-1)[0]; darts = h ? h.darts : []; }
        let idx = c.index;
        if (c.from) {
          idx = VC.matchDart(darts, c.from);
          if (idx < 0) { fail(`Keine ${VC.label(c.from)} in der Aufnahme gefunden`); continue; }
        }
        if (correctDart(idx, c.dart, false)) done.push((c.from ? VC.label(c.from) + ' → ' : '') + VC.label(c.dart));
        else if (idx != null || darts.length) done.push(VC.label(c.dart));
      } else if (c.type === 'add') { act.dart(c.dart); detector.rebaseline(); done.push('+ ' + VC.label(c.dart)); }
      else if (c.type === 'next') { act.next(); done.push('Weiter'); }
      else if (c.type === 'undo') { act.undo(); done.push('Zurück'); }
    }
    if (!done.length) return;
    window.Sound && window.Sound.ok();
    caption('✓ ' + done.join(', '), 'ok');
    toast(done.join(', '));
    // Bestätigung ohne die Wörter "korrigiere/auf" – sonst würde die eigene Ansage als Befehl erkannt
    ignoreUntil = Date.now() + 2500;
    speak('Okay. ' + best.commands.filter((c) => c.dart).map((c) => VC.label(c.dart)).join(', '), { force: true, interrupt: true });
  }
  // Sprachbefehle in der Lektion: korrigieren (nur laufende Aufnahme), eintragen, weiter, zurück
  function learnSpeech(best) {
    const done = [];
    for (const c of best.commands) {
      if (!lsess || lsess.st.finished) break;
      if (c.type === 'correct') {
        const darts = lsess.cur;
        let idx = c.index == null ? darts.length - 1 : c.index;
        if (c.from) idx = VC.matchDart(darts, c.from);
        if (!(idx >= 0 && darts[idx])) { fail(c.from ? `Keine ${VC.label(c.from)} in der Aufnahme gefunden` : 'Kein Pfeil zum Korrigieren'); continue; }
        const old = darts[idx];
        if (old.auto && (old.seg !== c.dart.seg || old.mult !== c.dart.mult)) learnCorrection(old, c.dart);
        Learn.setDart(lsess, idx, c.dart); renderLearnPlay();
        done.push((c.from ? VC.label(c.from) + ' → ' : '') + VC.label(c.dart));
      } else if (c.type === 'add') { if (lsess.st.curDone) { fail('Aufnahme ist voll – erst „weiter“'); continue; } learnDart(c.dart); detector.rebaseline(); done.push('+ ' + VC.label(c.dart)); }
      else if (c.type === 'next') { learnNext(); done.push('Weiter'); }
      else if (c.type === 'undo') { $('#lp-undo').click(); done.push('Zurück'); }
    }
    if (!done.length) return;
    window.Sound && window.Sound.ok();
    caption('✓ ' + done.join(', '), 'ok');
    toast(done.join(', '));
  }
  function fail(msg) {
    window.Sound && window.Sound.err();
    caption(msg, 'err');
    toast(msg, 4500);
  }
  $('#b-mic').onclick = () => {
    if (micOn) { micStop(); settings.mic = false; }
    else { micStart(); settings.mic = true; if (SR) { window.Sound && window.Sound.wake(); toast('Sag z. B. „Hey DartScan, korrigiere 4 auf 18“ oder „Hey DartScan, weiter“', 5000); } }
    saveSettings();
  };
  hooks.show.push((name) => { if (name === 'game' || name === 'learnplay') { if (settings.mic && !micOn) micStart(); } else if (micOn) micStop(); setMicUI(); });
  $('#turn-darts').addEventListener('click', (e) => {
    const c = e.target.closest('.chip[data-i]');
    if (c && canEdit()) openInput(Number(c.dataset.i));
  });

  // Eingabe-Dialog
  let inIndex = null, inMult = 1;
  $('#in-grid').innerHTML = Array.from({ length: 20 }, (_, i) => `<button type="button" data-n="${i + 1}">${i + 1}</button>`).join('');
  function setMult(m) {
    inMult = m;
    $$('#in-mult button').forEach((b) => b.classList.toggle('on', Number(b.dataset.m) === m));
  }
  function openInput(index) {
    inIndex = index;
    setMult(1);
    const old = index && typeof index === 'object';
    $('#in-title').textContent = index == null ? 'Wurf eingeben' : old ? (index.lr != null ? `Aufnahme ${index.lr + 1}, Pfeil ${index.i + 1} ändern` : `${game.players[index.pi].name}: Pfeil ${index.di + 1} ändern`) : `Pfeil ${index + 1} korrigieren`;
    $('#in-delete').classList.toggle('hidden', index == null || old);
    $('#dlg-input').showModal();
  }
  function commitInput(d) {
    $('#dlg-input').close();
    if (mode === 'test') { testHits.push(d); renderTestHits(); speak(say(d)); return; }
    if (inIndex && typeof inIndex === 'object') {
      if (inIndex.lr != null) { if (lsess) fixLearnRound(inIndex, d); } else fixHistory(inIndex, d);
      return;
    }
    if (mode === 'learn') {
      if (inIndex == null) { learnDart(d); detector.rebaseline(); }
      else { const old = lsess.cur[inIndex]; if (old && old.auto) learnCorrection(old, d); Learn.setDart(lsess, inIndex, d); renderLearnPlay(); }
      return;
    }
    if (inIndex == null) { act.dart(d); detector.rebaseline(); }
    else correctDart(inIndex, d, false);
  }
  $('#in-mult').onclick = (e) => { const b = e.target.closest('button[data-m]'); if (b) setMult(Number(b.dataset.m)); };
  $('#in-grid').onclick = (e) => { const b = e.target.closest('button[data-n]'); if (b) commitInput({ seg: Number(b.dataset.n), mult: inMult }); };
  $('#dlg-input').addEventListener('click', (e) => {
    const s = e.target.closest('button[data-special]');
    if (!s) return;
    const v = s.dataset.special;
    commitInput(v === '25' ? { seg: 25, mult: 1 } : v === 'bull' ? { seg: 25, mult: 2 } : { seg: 0, mult: 0 });
  });
  $('#in-delete').onclick = () => { $('#dlg-input').close(); if (inIndex != null) act.remove(inIndex); };

  // Einstellungen
  $('#b-settings').onclick = () => {
    $('#s-thr').value = settings.threshold;
    $('#s-thr-v').textContent = settings.threshold;
    $('#s-tip').value = settings.tipMode;
    $('#s-autonext').checked = settings.autoNext;
    $('#s-track').checked = settings.autoTrack !== false;
    $('#s-automiss').checked = settings.autoMiss === true;
    $('#s-lock').checked = settings.lockCam !== false;
    $('#s-sfx').checked = !!(window.Sound && window.Sound.on);
    $('#s-music').checked = !!(window.Music && window.Music.on);
    $('#s-version').textContent = 'DartScan ' + (APP_VERSION || '?') + (BUILD ? ' · ' + BUILD : '');
    $('#s-autozoom').checked = settings.autoZoom2 === true;
    renderVoices();
    $('#s-direct').checked = settings.voiceDirect !== false;
    updateReportCount();
    $('#dlg-settings').showModal();
  };
  $('#s-thr').oninput = (e) => { settings.threshold = Number(e.target.value); $('#s-thr-v').textContent = settings.threshold; detector.threshold = settings.threshold; saveSettings(); };
  $('#s-tip').onchange = (e) => { settings.tipMode = e.target.value; detector.tipMode = settings.tipMode; saveSettings(); };
  function renderVoices() {
    const S = window.Speech;
    if (!S) return;
    const list = S.voices();
    const opts = [`<option value="auto">Automatisch – beste Stimme (${esc(S.currentName())})</option>`];
    if (S.cloud.enabled) opts.push(`<option value="cloud">Google Neural (Server)</option>`);
    list.forEach((v) => opts.push(`<option value="${esc(v.id)}">${esc(v.name)}${v.natural ? ' ★' : ''}</option>`));
    $('#s-voicesel').innerHTML = opts.join('');
    $('#s-voicesel').value = S.voice;
    if ($('#s-voicesel').value !== S.voice) $('#s-voicesel').value = 'auto';
    $('#s-rate').value = S.rate;
    $('#s-voicehint').textContent = list.some((v) => v.natural) || S.cloud.enabled
      ? 'Mit ★ markierte Stimmen sind natürliche (neuronale) Stimmen.'
      : 'Auf diesem Gerät gibt es keine natürliche deutsche Stimme. Tipp: In Edge gibt es „Katja (Natural)“, am iPhone unter Einstellungen → Bedienungshilfen → Gesprochene Inhalte → Stimmen eine „Premium“-Stimme laden.';
  }
  $('#s-voicesel').onchange = (e) => { window.Speech.voice = e.target.value; window.Speech.test(); };
  window.DS.renderVoiceBtns = () => renderVoiceBtns();
  $('#s-rate').oninput = (e) => { window.Speech.rate = Number(e.target.value); };
  $('#s-voicetest').onclick = () => window.Speech.test();
  $('#s-direct').onchange = (e) => { settings.voiceDirect = e.target.checked; saveSettings(); };
  $('#s-autonext').onchange = (e) => { settings.autoNext = e.target.checked; saveSettings(); };
  $('#s-music').onchange = (e) => { if (window.Music) window.Music.on = e.target.checked; };
  $('#s-sfx').onchange = (e) => { if (window.Sound) { window.Sound.on = e.target.checked; if (e.target.checked) window.Sound.hit(3); } };
  $('#s-autozoom').onchange = (e) => {
    settings.autoZoom2 = e.target.checked; saveSettings();
    if (settings.autoZoom2) maybeAutoZoom(true); else applyZoom({ z: 1, cx: 0.5, cy: 0.5 });
  };
  $('#s-track').onchange = (e) => { settings.autoTrack = e.target.checked; detector.autoTrack = settings.autoTrack; saveSettings(); };
  $('#s-automiss').onchange = (e) => { settings.autoMiss = e.target.checked; detector.autoMiss = settings.autoMiss; saveSettings(); };
  $('#s-lock').onchange = async (e) => {
    settings.lockCam = e.target.checked; saveSettings();
    const ok = await lockCamera(settings.lockCam);
    if (settings.lockCam) toast(ok ? 'Belichtung & Fokus fixiert ✓' : 'Dieses Handy erlaubt das Fixieren im Browser nicht');
  };

  // ---------- Erkennung ----------
  let lastTip = null, lostSince = 0;
  const detector = new D.DartDetector({
    onDart(d, info) {
      if (mode === 'cam2') { window.DS.cam2Dart && window.DS.cam2Dart(d, info); lastTip = { u: info.u, v: info.v, t: Date.now(), label: B.label(d) }; return; }
      // Kamera-Handy für den Laptop: Pfeil nur melden, gezählt wird am Laptop
      if (mode === 'rcam') { window.DS.rcamDart && window.DS.rcamDart(d); lastTip = { u: info.u, v: info.v, t: Date.now(), label: B.label(d) }; return; }
      // mit 2. Kamera: kurz auf deren Treffer warten und beide verrechnen
      if (window.DS.fuse && window.DS.fuse.active()) { window.DS.fuse.main(d, info); return; }
      acceptDart(d, info);
    },
    onCleared() {
      if (mode === 'cam2') return;
      if (mode === 'rcam') { window.DS.rcamCleared && window.DS.rcamCleared(); return; }
      boardCleared();
    },
    onStatus(s) { setCamStatus(s); },
    onLargeChange() { /* z. B. Licht geändert */ },
    onRealign(r) {
      lostSince = 0;
      saveCalib();
      if (r.moved > 2) toast('Kamera verrutscht – Raster automatisch nachgeführt ✓');
    },
    onLost() { lostSince = Date.now(); toast('Scheibe nicht mehr gefunden – ich suche sie automatisch …', 4000); },
    onShift() { saveCalib(); }, // kleine Erschütterung ausgeglichen
    onField(f) { LS.set('ds.field', f); }, // gelernte Pfeilrichtung (Spitze -> Flight) bei diesem Aufbau
    onBias(b, reset) {
      saveCalib();
      if (reset) return; // Kamera steht anders -> still neu lernen
      toast('Aus deinen Korrekturen gelernt – die Erkennung ist jetzt feiner auf deine Scheibe eingestellt ✓', 5000);
    },
  });
  // Pfeile gezogen, Scheibe wieder leer (eigene Kamera oder Kamera-Handy)
  function boardCleared() {
    if (mode === 'test') { testHits = []; renderTestHits(); return; }
    if (mode === 'learn') { learnCleared(); return; }
    if (!game || game.finished || !myTurn()) return;
    if (game.turn.darts.length === 0) return;
    if (settings.autoNext) act.next();
    else toast('Scheibe frei – „Weiter" drücken');
  }
  window.DS.boardCleared = boardCleared;
  // „Pfeil von Hand eingetragen“ usw.: auch das Kamera-Handy muss das aktuelle Bild als neue Grundlage nehmen
  { const reb = detector.rebaseline.bind(detector); detector.rebaseline = (...a) => { const r = reb(...a); if (window.DS.remoteCam && mode !== 'rcam' && mode !== 'cam2') window.DS.remoteCam.rebaseline(); return r; }; }
  // Erkannter (ggf. mit der 2. Kamera verrechneter) Pfeil wird gezählt
  function acceptDart(d, info) {
    if (!info && Number.isFinite(d.x)) { const p = detector.toImage(d.x, d.y); if (p) info = { u: p[0], v: p[1] }; }
    if (info) lastTip = { u: info.u, v: info.v, t: Date.now(), label: B.label(d) + (d.fused ? ' ²' : '') };
    if (mode === 'test') { testHits.push(d); renderTestHits(); speak(say(d)); return; }
    if (mode === 'learn') { learnDart(d); return; }
    if (inPre()) { bullDart(d); return; }
    if (!game || game.finished || !myTurn() || Game.turnComplete(game)) return;
    act.dart(d);
    window.DS.frameDart && window.DS.frameDart(B.label(d));
  }
  window.DS.acceptDart = acceptDart;
  window.DS.correctDart = (i, d) => correctDart(i, d, false);
  // Pfeile der laufenden Aufnahme (null, wenn gerade nicht gezählt wird)
  window.DS.turnDarts = () => {
    if (mode === 'learn') return lsess && !lsess.st.finished ? lsess.cur : null;
    if (mode === 'test' || !game || game.finished || !myTurn()) return null;
    return game.turn.darts;
  };
  window.DS.dartCount = () => (mode === 'learn' ? (lsess ? lsess.cur.length : 0) : game ? game.turn.darts.length : 0);
  // Prüf-Kamera hat genauer hingesehen und kommt auf ein anderes Feld: Pfeil still ersetzen (nur wenn er noch
  // unverändert in der laufenden Aufnahme steckt – eine Korrektur von Hand hat immer Vorrang)
  window.DS.fixDart = (ref, d) => {
    if (String(lastTurnKey || '') !== String(ref.key)) return false;
    const nd = { seg: d.seg, mult: d.mult, value: d.seg * d.mult, x: d.x, y: d.y, auto: true, fused: true, bdir: d.bdir };
    let cur = null;
    if (mode === 'learn') cur = lsess && lsess.cur[ref.i];
    else if (game && !game.finished) cur = game.turn.darts[ref.i];
    if (!cur || !cur.auto || cur.seg !== ref.seg || cur.mult !== ref.mult) return false;
    if (mode === 'learn') { Learn.setDart(lsess, ref.i, nd); renderLearnPlay(); }
    else if (mode === 'online') send({ t: 'set', index: ref.i, dart: nd });
    else { Game.setDart(game, ref.i, nd); localChanged(); }
    toast('2. Kamera hat genauer hingesehen: ' + B.label(nd), 2500);
    speak(['Korrektur', say(nd)], { interrupt: true });
    return true;
  };
  // Für den gekoppelten Bildschirm: was auf der Startseite möglich ist / Stand der Lektion
  window.DS.homeInfo = () => {
    const saved = LS.get('ds.localGame', null), lr = LS.get('ds.learnRun', null);
    const acc = window.Account && window.Account.user, nx = Learn.nextOpen(lprog);
    const me = settings.mePlayer ?? 0;
    return {
      startScore: settings.startScore, doubleOut: settings.doubleOut !== false,
      players: localNames.map((n, i) => (acc && i === me && /^Spieler \d+$/.test(n) ? acc.name.split(' ')[0] : n)),
      resume: saved && !saved.finished && saved.players ? saved.players.map((p) => ({ name: p.name, score: p.score })) : null,
      learnResume: lr && Learn.byId[lr.id] ? Learn.byId[lr.id].title : null,
      lesson: nx ? { title: nx.title, stage: Learn.STAGES[nx.stage - 1].name } : null,
      learnOk: !!acc || !(window.Account && window.Account.available),
      online: !!(mode === 'online' && room && game && !game.finished),
    };
  };
  window.DS.learnInfo = () => {
    if (!lsess) return null;
    const st = lsess.st, i = Learn.LESSONS.findIndex((l) => l.id === lsess.id), n = Learn.LESSONS[i + 1];
    return {
      finished: !!st.finished, passed: !!st.passed, stars: st.stars || 0, result: st.finished ? Learn.resultText(lsess) : '',
      curDone: !!st.curDone, cur: lsess.cur.length, canUndo: !!(lsess.cur.length || lsess.rounds.length),
      nextTitle: st.finished && n && Learn.unlocked(lprog, n.id) ? n.title : null,
    };
  };
  window.DS.canRematch = () => {
    if (!game || !game.finished || (room && room.tourn)) return false;
    return mode !== 'online' || (room && (room.kind === 'quick' || room.hostId === myId));
  };
  window.DS.turnKey = () => lastTurnKey;
  detector.threshold = settings.threshold;
  detector.tipMode = settings.tipMode;
  detector.autoTrack = settings.autoTrack !== false;
  detector.autoMiss = settings.autoMiss === true;
  window.DartScanDebug = { detector }; // für die Fehlersuche in der Browser-Konsole
  // v: 2 = Kalibrierung ab v2.4 (genauer: halbes Pixel Versatz behoben, Spitzen-Zylinder berücksichtigt)
  let calFromOld = false;
  function saveCalib() {
    if (detector.calib) LS.set('ds.cal', { v: 2, pts: detector.calib, view: detector.view, hz: detector.hz, bias: detector.tipBias || 0, rot: detector.rotFix || 0, user: !!detector.userOriented, cm: detector.colorMode || 0 });
  }
  (() => {
    const c = LS.get('ds.cal', null);
    if (c && c.pts && c.pts.length === 4) {
      detector.view = c.view || detector.view;
      detector.hz = c.hz || 1;
      // ältere Kalibrierung: beim Start auf jeden Fall frisch nachmessen; gelernte Spitzen-Korrektur galt für die
      // alte Erkennung (die den Spitzen-Zylinder nicht berücksichtigte) -> zurücksetzen
      calFromOld = c.v !== 2;
      detector.tipBias = calFromOld ? 0 : Math.max(-4, Math.min(4, c.bias || 0));
      detector.rotFix = calFromOld ? 0 : Math.max(-3, Math.min(3, c.rot || 0));
      detector.userOriented = !!c.user; // 20 wurde vom Nutzer selbst angetippt
      detector.colorMode = [0, 1, 2].includes(c.cm) ? c.cm : 0;
      detector.setCalibration(c.pts);
      return;
    }
    const old = LS.get('ds.calib', null); // ältere Version
    if (old && old.length === 4) detector.setCalibration(old);
  })();
  detector.importField(LS.get('ds.field', null));

  // Laptop mit Kamera-Handy: Phase und Aufnahme an das Handy weitergeben
  function syncDetector() {
    syncDetectorLocal();
    if (window.DS.remoteCam && mode !== 'cam2' && mode !== 'rcam') window.DS.remoteCam.sync(lastTurnKey, detector.phase);
  }
  function syncDetectorLocal() {
    if (mode === 'cam2' || mode === 'rcam') return; // Zusatz-Kameras werden vom Haupt-Gerät gesteuert
    if (mode === 'test') { if (detector.phase !== 'throw') detector.startTurn(); return; }
    if (mode === 'learn') {
      if (!lsess || lsess.st.finished) { detector.phase = 'idle'; return; }
      const key = 'learn:' + lsess.id + ':' + lsess.rounds.length + ':' + lessonRun;
      if (key !== lastTurnKey) { lastTurnKey = key; detector.startTurn(); }
      detector.phase = lsess.st.curDone ? 'pull' : 'throw';
      return;
    }
    if (inPre()) {
      const P = room.pre;
      if (P.phase !== 'bull') { detector.phase = 'idle'; setCamStatus(P.phase === 'result' ? 'Gleich geht’s los' : 'Gleich wird ausgebullt …'); return; }
      const key = 'bull:' + room.code + ':' + P.round;
      if (key !== lastTurnKey) { lastTurnKey = key; detector.startTurn(); }
      const done = (P.throws[myId] && (P.throws[myId].done || P.throws[myId].d != null)) || bullSent === key;
      detector.phase = done ? 'pull' : 'throw';
      setCamStatus(done ? 'Wurf gemeldet – warte auf den Gegner' : 'Ausbullen: ein Pfeil aufs Bull!');
      return;
    }
    if (!game || game.finished || !myTurn()) {
      detector.phase = 'idle';
      if (botTurn()) setCamStatus('Der Bot wirft …');
      if (game && !game.finished && mode === 'online') setCamStatus(`Pausiert – ${game.players[game.current].name} ist dran`);
      return;
    }
    const key = mode + ':' + game.turnId;
    if (key !== lastTurnKey) { lastTurnKey = key; detector.startTurn(); }
    detector.phase = Game.turnComplete(game) ? 'pull' : 'throw';
  }

  let lastStatusText = '';
  function setCamStatus(s) {
    if (s != null) lastStatusText = s;
    const rc = window.DS.remoteCam;
    if (rc && rc.active() && !stream && mode !== 'rcam' && mode !== 'cam2') {
      $('#cam-status').textContent = '📱 Handy: ' + (rc.text || 'verbunden') + (s && /Bot|dran|Pausiert/.test(s) ? ' · ' + s : '');
      $('#cam-dot').className = 'dot ' + (rc.ready ? (detector.phase === 'throw' ? 'live' : 'wait') : 'lost');
      return;
    }
    const q = detector.quality != null && detector.H && !detector.lost ? (detector.quality > 0.2 ? ' · Scheibe ✓' : ' · Scheibe schlecht sichtbar – Licht/Zoom prüfen') : '';
    $('#cam-status').textContent = !stream ? 'Kamera aus' : calib ? 'Kalibrierung …' : !detector.H ? 'Suche die Scheibe …' : lastStatusText + q;
    const dot = $('#cam-dot');
    dot.className = 'dot ' + (!stream || !detector.H ? '' : detector.lost ? 'lost' : detector.phase === 'throw' ? 'live' : 'wait');
  }

  function renderTestHits() {
    $('#test-hits').innerHTML = testHits.length
      ? testHits.map((d, i) => chipHTML(d, i, false)).join('')
      : '<span class="muted small">Noch nichts erkannt. Wirf einen Pfeil!</span>';
  }

  // ---------- Kamera ----------
  const video = $('#video');
  const canvas = $('#cam-canvas');
  const ctx = canvas.getContext('2d');
  let stream = null, debug = false, wakeLock = null;

  // ---------- Kamera starten: mit Rückfall auf einfachere Einstellungen und klarer Hilfe bei Problemen ----------
  const UA = navigator.userAgent || '';
  const IS_IOS = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
  const IS_ANDROID = /Android/.test(UA);
  // Browser in Apps (TikTok, Instagram, Facebook …): Kamera und Google-Anmeldung gehen dort oft nicht
  const INAPP = /musical_ly|BytedanceWebview|TikTok/i.test(UA) ? 'TikTok' : /Instagram/i.test(UA) ? 'Instagram'
    : /FBAN|FBAV|FB_IAB/i.test(UA) ? 'Facebook' : /Snapchat/i.test(UA) ? 'Snapchat' : /LinkedInApp/i.test(UA) ? 'LinkedIn'
      : /\bGSA\/\d/.test(UA) ? 'Google'
      : IS_ANDROID && /; wv\)/.test(UA) ? 'App' : null;
  window.DS.inApp = INAPP;
  async function getCamStream() {
    const hi = mode === 'cam2'; // Prüf-Kamera (2. Handy): höhere Auflösung – sie schaut sich nur einzelne Stellen genau an
    const tries = [
      { facingMode: { ideal: 'environment' }, width: { ideal: hi ? 2560 : 1920 }, height: { ideal: hi ? 1440 : 1080 } },
      { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      { facingMode: { ideal: 'environment' } },
      true,
    ];
    let last = null;
    for (const video of tries) {
      try { return await navigator.mediaDevices.getUserMedia({ video, audio: false }); }
      catch (e) {
        last = e;
        if (/NotAllowed|Permission|Security/i.test((e && e.name) || '')) throw e; // abgelehnt: andere Einstellungen helfen nicht
      }
    }
    throw last || new Error('Kamera nicht verfügbar');
  }
  function camHelpSteps(kind) {
    if (kind === 'busy') return '<p>Die Kamera wird gerade von einer <b>anderen App</b> benutzt (z. B. Kamera-App, Videoanruf, anderer Tab mit DartScan).</p><ol><li>Andere Apps und Tabs mit Kamera schließen.</li><li>Dann auf <b>„Nochmal versuchen“</b> tippen.</li></ol><p class="ce-alt">Hilft das nicht: Handy kurz neu starten.</p>';
    if (kind === 'none') return '<p>Es wurde <b>keine Kamera</b> gefunden.</p><p class="ce-alt">Am Laptop ohne Kamera: Unter „Geräte koppeln“ ein Handy als Kamera verbinden.</p>';
    if (kind === 'https') return '<p>Die Kamera funktioniert nur über <b>https://dart-scan.com</b>.</p>';
    let steps;
    if (INAPP) steps = `<p>Du bist im <b>${INAPP}-Browser</b>. Dort ist die Kamera oft gesperrt.</p><ol><li>Oben rechts auf <b>⋯</b> bzw. <b>⋮</b> tippen.</li><li><b>„Im Browser öffnen“</b> wählen (Chrome oder Safari).</li><li>Dort auf „Kamera starten“ tippen und <b>Erlauben</b>.</li></ol>`;
    else if (IS_IOS) steps = '<ol><li>In der Adressleiste auf <b>„aA“</b> (bzw. das Symbol links) tippen.</li><li><b>„Website-Einstellungen“</b> → <b>Kamera</b> → <b>„Erlauben“</b>.</li><li>Seite neu laden und nochmal „Kamera starten“.</li></ol><p class="ce-alt">Steht dort nichts: iPhone-Einstellungen → Apps → Safari → Kamera → „Fragen“ oder „Erlauben“.</p>';
    else if (IS_ANDROID) steps = '<ol><li>Oben links neben der Adresse auf das <b>Symbol (🔒 bzw. ⚙︎)</b> tippen.</li><li><b>„Berechtigungen“</b> → <b>Kamera</b> → <b>„Zulassen“</b>.</li><li>Seite neu laden und nochmal „Kamera starten“.</li></ol><p class="ce-alt">Ist es dort schon erlaubt: Android-Einstellungen → Apps → Chrome → Berechtigungen → Kamera → „Zulassen“.</p>';
    else steps = '<ol><li>Links in der Adressleiste auf das <b>Schloss- bzw. Kamera-Symbol</b> klicken.</li><li>Bei <b>Kamera</b> „Zulassen“ wählen.</li><li>Seite neu laden.</li></ol><p class="ce-alt">Unter Windows außerdem: Einstellungen → Datenschutz → Kamera → Zugriff für den Browser erlauben.</p>';
    return '<p>DartScan darf deine Kamera noch nicht benutzen. So erlaubst du es:</p>' + steps;
  }
  function showCamError(kind) {
    const d = $('#dlg-camerr');
    $('#ce-title').textContent = kind === 'busy' ? 'Kamera ist belegt' : kind === 'none' ? 'Keine Kamera gefunden' : kind === 'https' ? 'Unsichere Verbindung' : 'Kamera ist blockiert';
    $('#ce-body').innerHTML = camHelpSteps(kind);
    $('#ce-retry').classList.toggle('hidden', kind === 'none' || kind === 'https');
    if (!d.open) d.showModal();
  }
  $('#dlg-camerr').addEventListener('close', () => {
    const v = $('#dlg-camerr').returnValue;
    if (v === 'reload') location.reload();
    else if (v === 'retry') { const b = $('#b-cam-on'); if (b) b.click(); else camOn(); }
  });
  window.DS.showCamError = showCamError;
  // Hinweis auf der Startseite: im TikTok-/Instagram-Browser gehen Kamera und Google-Anmeldung oft nicht
  if (INAPP && !sessionStorage.getItem('ds.inappNote')) {
    $('#inapp-title').textContent = 'Bitte im Browser öffnen';
    $('#inapp-text').textContent = INAPP === 'Google'
      ? `Du hast DartScan in der Google-App geöffnet. Am zuverlässigsten laufen Kamera und Erkennung direkt in ${IS_IOS ? 'Safari' : 'Chrome'}: Seite teilen → „In ${IS_IOS ? 'Safari' : 'Chrome'} öffnen“, oder dart-scan.com dort eintippen.`
      : `Du bist im ${INAPP}-Browser – dort gehen Kamera und Anmeldung oft nicht. Tippe oben auf ⋯ → „Im Browser öffnen“.`;
    $('#inapp-note').classList.remove('hidden');
  }
  $('#inapp-close').onclick = () => { try { sessionStorage.setItem('ds.inappNote', '1'); } catch (_) {} $('#inapp-note').classList.add('hidden'); };

  async function camOn(opts) {
    if (stream) return true;
    const quiet = !!(opts && opts.quiet === true); // Kamera-Wächter: bei Fehler kein Fenster, später nochmal
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if (quiet) return false;
      showCamError(location.protocol === 'https:' ? 'none' : 'https');
      return false;
    }
    enableMotion(); // Lagesensor jetzt (noch im Tipp) erlauben lassen – nach dem Warten auf die Kamera ginge das am iPhone nicht mehr
    try {
      // schon bekannt blockiert? Dann gleich die Anleitung zeigen
      const st = navigator.permissions && navigator.permissions.query ? await navigator.permissions.query({ name: 'camera' }).catch(() => null) : null;
      if (st && st.state === 'denied') { if (!quiet) showCamError('denied'); return false; }
    } catch (_) {}
    try {
      stream = await getCamStream();
    } catch (e) {
      const n = (e && e.name) || '';
      if (quiet) return false;
      showCamError(/NotAllowed|Permission|Security/i.test(n) ? 'denied' : /NotReadable|TrackStart|Abort/i.test(n) ? 'busy' : /NotFound|DevicesNotFound|Overconstrained/i.test(n) ? 'none' : 'busy');
      return false;
    }
    video.srcObject = stream;
    try { await video.play(); } catch (_) {}
    camWatchAttach();
    $('#cam-off').classList.add('hidden');
    hwCaps = null;
    try {
      const c = track().getCapabilities ? track().getCapabilities() : {};
      // Hardware-Zoom bewusst nicht benutzen: am iPhone wechselt dabei teils die Linse, das Bild springt und das Raster
      // passt nicht mehr. Gezoomt wird nur digital (Ausschnitt) – stabil und für die Erkennung genauso gut.
      void c;
    } catch (_) {}
    hwActual = 1;
    updateZoomRow();
    enableMotion();
    Object.assign(zoom, { z: 1, cx: 0.5, cy: 0.5 });
    await applyZoom(zoom, true, true);
    detector.start(video);
    resUpgraded = false;
    setTimeout(() => upgradeResolution(), 3000);
    requestWakeLock();
    layoutKey = '';
    invalidate();
    // Belichtung/Weißabgleich/Fokus werden erst fixiert, wenn die Scheibe gefunden ist (lockAfterFound) –
    // vorher soll sich die Kamera an Licht und Abstand anpassen (sonst bleibt das Bild evtl. zu dunkel oder unscharf)
    camLocked = false;
    searchFails = 0; nextSearchAt = 0; noBoardSince = Date.now();
    startVerify(); // gespeicherte Kalibrierung nicht blind übernehmen: Scheibe frisch suchen und vergleichen
    if (!detector.H) {
      lastStatusText = 'Suche die Scheibe …';
      if (mode === 'test') setTimeout(startCalibration, 300); // Kamera einrichten: mit Anzeige
      // in Spiel und Lernen sucht autoSearch() im Hintergrund und übernimmt die Scheibe direkt
    }
    else { lastStatusText = 'Bereit'; setTimeout(() => showQuality(false), 1500); }
    setCamStatus();
    if (game) syncDetector();
    return true;
  }

  // Automatik der Kamera an-/ausschalten (geht v. a. bei Android/Chrome; iPhone ignoriert es)
  async function lockCamera(on) {
    const t = track();
    if (!t || !t.getCapabilities) return false;
    let c, st;
    try { c = t.getCapabilities(); st = t.getSettings(); } catch (_) { return false; }
    const adv = {};
    const has = (k, v) => Array.isArray(c[k]) && c[k].includes(v);
    if (on) {
      if (has('exposureMode', 'manual') && st.exposureTime) { adv.exposureMode = 'manual'; adv.exposureTime = st.exposureTime; }
      if (has('whiteBalanceMode', 'manual') && st.colorTemperature) { adv.whiteBalanceMode = 'manual'; adv.colorTemperature = st.colorTemperature; }
      if (has('focusMode', 'manual') && st.focusDistance != null) { adv.focusMode = 'manual'; adv.focusDistance = st.focusDistance; }
    } else {
      for (const k of ['exposureMode', 'whiteBalanceMode', 'focusMode']) if (has(k, 'continuous')) adv[k] = 'continuous';
    }
    if (!Object.keys(adv).length) return false;
    try { await t.applyConstraints({ advanced: [adv] }); return true; } catch (_) { return false; }
  }

  function camOff() {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    detector.stop();
    $('#cam-off').classList.remove('hidden');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    stopCalibration();
    endOrientCheck(false);
    camLocked = false; clearTimeout(lockTimer);
    $('#cam-help').classList.add('hidden');
    $('#zoom-row').classList.add('hidden');
    setCamStatus('');
    if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  }

  async function requestWakeLock() {
    try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch (_) {}
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && stream) requestWakeLock(); });

  // ---------- Kamera-Wächter: stehengebliebenes Kamerabild erkennen und die Kamera selbst neu starten ----------
  // Manche Handys liefern plötzlich keine neuen Bilder mehr (iPhone z. B. nach Spracheingabe, Anruf, Kontrollzentrum,
  // App-Wechsel oder im TikTok-/Instagram-Browser). Das Bild bleibt dann stehen, DartScan zeigt „Bereit – wirf!“ und
  // sieht keinen Pfeil. Ein echtes Kamerabild rauscht immer ein wenig: Ist es ~1,5 s lang Pixel für Pixel gleich
  // (und meldet der Browser keine neuen Bilder), ist es eingefroren → Kamera neu öffnen, Kalibrierung bleibt.
  const camWatch = { vfcAt: 0, vfcOn: false, token: 0, probe: null, pctx: null, last: null, sameSince: 0, mutedSince: 0, startedAt: 0, fixing: false, fixes: [], warnAt: 0, n: 0, lastWhy: '', lastAt: 0, retryAt: 0 };
  function camWatchAttach() {
    camWatch.startedAt = performance.now(); camWatch.last = null; camWatch.sameSince = 0; camWatch.mutedSince = 0;
    const tk = ++camWatch.token;
    camWatch.vfcOn = false;
    if (video.requestVideoFrameCallback) {
      // zählt nur wirklich neue Bilder: zeigt der Browser dasselbe Bild nochmal (gleiche mediaTime), ist das kein Lebenszeichen
      const cb = (_t, md) => {
        if (tk !== camWatch.token || !stream) return;
        const mt = md && md.mediaTime;
        if (mt == null || mt !== camWatch.mt) { camWatch.mt = mt; camWatch.vfcAt = performance.now(); camWatch.vfcOn = true; }
        video.requestVideoFrameCallback(cb);
      };
      try { video.requestVideoFrameCallback(cb); } catch (_) {}
    }
    const vt = track();
    if (vt) {
      vt.addEventListener('ended', () => { if (tk === camWatch.token && stream) setTimeout(() => fixCamera('Kamera beendet'), 300); });
      vt.addEventListener('mute', () => { if (tk === camWatch.token && !camWatch.mutedSince) camWatch.mutedSince = performance.now(); });
      vt.addEventListener('unmute', () => { if (tk === camWatch.token) camWatch.mutedSince = 0; });
    }
  }
  // iPhone hält das Kamerabild manchmal einfach an (z. B. nach einer Ansage) – dann sofort weiterlaufen lassen
  video.addEventListener('pause', () => { if (stream && document.visibilityState === 'visible') video.play().catch(() => {}); });
  // true = Kamerabild seit der letzten Prüfung Pixel für Pixel gleich
  function camProbeSame() {
    if (!video.videoWidth || !video.videoHeight) return false;
    if (!camWatch.probe) {
      camWatch.probe = document.createElement('canvas'); camWatch.probe.width = 160; camWatch.probe.height = 90;
      camWatch.pctx = camWatch.probe.getContext('2d', { willReadFrequently: true });
    }
    let d;
    try { camWatch.pctx.drawImage(video, 0, 0, 160, 90); d = camWatch.pctx.getImageData(0, 0, 160, 90).data; } catch (_) { return false; }
    const prev = camWatch.last;
    camWatch.last = d;
    if (!prev || prev.length !== d.length) return false;
    let mn = 255, mx = 0;
    for (let i = 1; i < d.length; i += 4) { const g = d[i]; if (g < mn) mn = g; if (g > mx) mx = g; }
    if (mx - mn < 12) return false; // schwarzes/weißes Bild (Linse zu, sehr dunkel): nicht beurteilbar
    for (let i = 0; i < d.length; i++) if (d[i] !== prev[i]) return false;
    return true;
  }
  function camWatchTick() {
    if (LS.get('ds.freezeCheck', 'on') === 'off') return; // nur für Tests mit Standbild-Kamera
    const now = performance.now();
    if (!stream || camWatch.fixing || document.visibilityState !== 'visible' || now - camWatch.startedAt < 2500) {
      camWatch.sameSince = 0; if (!stream) camWatch.last = null; return;
    }
    const t = track();
    if (!t) return;
    if (t.readyState === 'ended') { fixCamera('Kamera beendet'); return; }
    if (t.muted) {
      if (!camWatch.mutedSince) camWatch.mutedSince = now;
      if (now - camWatch.mutedSince > 4000) { fixCamera('Kamera unterbrochen'); return; } // kurze Unterbrechungen (Ansage) abwarten
    } else camWatch.mutedSince = 0;
    if (video.paused) video.play().catch(() => {});
    const same = camProbeSame();
    // Meldet der Browser laufend neue Bilder (requestVideoFrameCallback), ist nichts eingefroren – auch wenn das Bild
    // gleich aussieht (Test-Kamera mit Standbild). Ohne diese Meldung zählt nur der Pixelvergleich.
    const frozen = same && (!camWatch.vfcOn || now - camWatch.vfcAt > 1200);
    if (!frozen) { camWatch.sameSince = 0; return; }
    if (!camWatch.sameSince) camWatch.sameSince = now;
    else if (now - camWatch.sameSince >= 1000) fixCamera('Bild stand still');
  }
  setInterval(camWatchTick, 500);
  // Kamera leise neu öffnen: Kalibrierung, Zoom und Spielstand bleiben. Höchstens 3× in 2 Minuten, dann nur ein Hinweis.
  async function fixCamera(why) {
    if (camWatch.fixing || !stream) return;
    const now = Date.now();
    camWatch.sameSince = 0; camWatch.mutedSince = 0;
    if (now < camWatch.retryAt) return;
    camWatch.fixes = camWatch.fixes.filter((x) => now - x < 120000);
    if (camWatch.fixes.length >= 3) {
      if (now - camWatch.warnAt > 30000) {
        camWatch.warnAt = now;
        setCamStatus('📷 Kamerabild bleibt immer wieder stehen');
        toast('📷 Das Kamerabild bleibt immer wieder stehen. Tipp: Spracheingabe aus, Seite neu laden oder DartScan direkt in Safari/Chrome öffnen.', 7000);
      }
      return;
    }
    if (calib) { // gerade beim Einrichten von Hand: nicht dazwischenfunken
      setCamStatus('📷 Kamerabild hängt – bitte „Kamera neu starten“');
      camWatch.retryAt = now + 10000;
      return;
    }
    camWatch.fixes.push(now);
    camWatch.fixing = true;
    camWatch.n++; camWatch.lastWhy = why; camWatch.lastAt = now;
    const throwing = !!game && myTurn() && detector.phase === 'throw';
    setCamStatus('📷 Kamerabild hängt – starte die Kamera neu …');
    let ok = false;
    try {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      stream = null;
      detector.stop();
      await sleep(250);
      ok = await camOn({ quiet: true });
      if (!ok) { await sleep(1500); ok = await camOn({ quiet: true }); }
    } catch (_) { ok = false; }
    camWatch.fixing = false;
    if (ok) {
      toast(throwing
        ? '📷 Das Kamerabild war kurz stehen geblieben – Kamera neu gestartet ✓ Falls du in der Zeit geworfen hast, trag die Pfeile bitte über „Eingeben“ ein.'
        : '📷 Das Kamerabild war kurz stehen geblieben – Kamera neu gestartet ✓', throwing ? 7000 : 3500);
    } else {
      // Kamera gerade nicht zu bekommen (Anruf, andere App): Knopf zum Einschalten zeigen, in 5 s nochmal leise versuchen
      $('#cam-off').classList.remove('hidden');
      setCamStatus('📷 Kamera unterbrochen – tippe auf „Kamera starten“');
      camWatch.retryAt = Date.now() + 5000;
      setTimeout(async () => { if (!stream && !camWatch.fixing && document.visibilityState === 'visible' && (game || mode === 'test')) { if (await camOn({ quiet: true })) toast('📷 Kamera wieder da ✓'); } }, 5000);
    }
  }
  window.DS.camWatchInfo = () => (camWatch.n ? `Bild hing ${camWatch.n}× (zuletzt: ${camWatch.lastWhy}, vor ${Math.round((Date.now() - camWatch.lastAt) / 1000)} s)` : '');

  $('#b-cam-on').onclick = camOn;
  $('#b-cam-off').onclick = camOff;
  $('#b-debug').onclick = () => { debug = !debug; $('#b-debug').classList.toggle('on', debug); invalidate(); };
  // Zoom-Regler gibt es nur beim Kamera-Einrichten – im Spiel stellt sich der Zoom von selbst ein
  // Im Spiel/Lernen gibt es unter der Kamera nur „Kamera neu starten“ – alles andere nur unter „Kamera einrichten“
  function updateZoomRow() {
    const setup = mode === 'test';
    $('#zoom-row').classList.toggle('hidden', !(stream && setup));
    for (const id of ['#b-calib', '#b-debug', '#b-settings', '#b-cam-off']) $(id).classList.toggle('hidden', !setup);
    $('#b-restart').classList.toggle('hidden', setup);
    if (!setup && debug) { debug = false; $('#b-debug').classList.remove('on'); }
  }
  // Kamera neu starten: Kamera aus/an, ganzes Bild, Scheibe frisch suchen (nur eine selbst angetippte 20 bleibt gemerkt)
  $('#b-restart').onclick = async () => {
    const b = $('#b-restart');
    b.disabled = true;
    try {
      if (stream) camOff();
      Object.assign(zoom, { z: 1, cx: 0.5, cy: 0.5 }); LS.set('ds.zoom', zoom);
      lostSince = 0;
      if (!(await camOn())) return;
      searchNow = true; searchFresh = !detector.userOriented;
      // mitten in der eigenen Aufnahme: Pfeile, die schon stecken, gehören jetzt zum Bild und werden nicht mehr erkannt
      if (game && myTurn() && detector.phase === 'throw') toast('Kamera neu gestartet. Stecken schon Pfeile von dieser Aufnahme? Die bitte über „Eingeben“ eintragen – neue Würfe erkennt die Kamera wieder.', 6500);
      else toast('Kamera neu gestartet – suche die Scheibe …');
    } finally { b.disabled = false; }
  };
  window.DS.updateZoomRow = updateZoomRow;
  // In Spiel/Lernen gibt es kein Kalibrieren von Hand: der Knopf sucht die Scheibe einfach automatisch neu.
  $('#b-calib').onclick = async () => {
    if (!(await camOn())) return;
    if (mode === 'test') return startCalibration();
    searchNow = true; searchFresh = true; detector.userOriented = false;
    setCamStatus('Suche die Scheibe …');
    toast('Suche die Scheibe …');
  };

  // ---------- Zoom ----------
  // Zustand bezogen aufs Kamerabild OHNE Hardware-Zoom: z = Gesamtzoom, cx/cy = Mitte des Ausschnitts (0..1)
  const zoom = Object.assign({ z: 1, cx: 0.5, cy: 0.5 }, LS.get('ds.zoom', {}));
  let hwCaps = null, hwActual = 1, zoomChain = Promise.resolve();
  const track = () => stream && stream.getVideoTracks()[0];
  // Ist die Scheibe klein im Bild (Handy weit weg, digital gezoomt), hat der Ausschnitt zu wenige Pixel: dann fragt
  // DartScan die Kamera nach einer höheren Auflösung (bis 4K). Ein Pixel entspricht so wieder unter 1 mm auf der Scheibe.
  let resUpgraded = false;
  async function upgradeResolution() {
    const t = track();
    if (!t || resUpgraded || !t.getCapabilities || !t.getSettings || !video.videoWidth) return;
    const crop = Math.min(video.videoWidth, video.videoHeight) * Math.min(detector.view.w, detector.view.h);
    if (crop >= 640) return; // genug Pixel
    try {
      const caps = t.getCapabilities(), st = t.getSettings();
      if (!caps.width || !caps.height || !st.width || !st.height) return;
      const f = Math.min(720 / crop, 2.2);
      const tw = Math.min(caps.width.max || 0, 3840, Math.round(st.width * f));
      const th = Math.min(caps.height.max || 0, 2160, Math.round(st.height * f));
      if (tw < st.width * 1.2 || th < st.height * 1.2) return;
      resUpgraded = true;
      await t.applyConstraints({ width: { ideal: tw }, height: { ideal: th } });
      await sleep(600);
      detector.setView(detector.view, detector.hz); // neues Bildformat: Referenz neu aufnehmen
      const s2 = t.getSettings();
      console.log('Kameraauflösung erhöht:', st.width + '×' + st.height, '→', s2.width + '×' + s2.height);
      setTimeout(() => showQuality(false), 800);
    } catch (e) { console.warn('Höhere Auflösung nicht möglich', e && e.message); }
  }
  window.DS.upgradeResolution = upgradeResolution;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const zMax = () => (hwCaps ? Math.min(12, Math.max(5, hwCaps.max * 2)) : 5);

  function clampZoom(st, minZ = 1) {
    const z = Math.min(zMax(), Math.max(minZ, st.z));
    const half = 0.5 / z;
    return { z, cx: Math.min(1 - half, Math.max(half, st.cx)), cy: Math.min(1 - half, Math.max(half, st.cy)) };
  }
  // Ausschnitt im (eventuell hardware-gezoomten) Kamerabild
  function viewFor(st, hz) {
    const half = (0.5 / st.z) * hz;
    const hx = 0.5 + (st.cx - 0.5) * hz, hy = 0.5 + (st.cy - 0.5) * hz;
    return { x: hx - half, y: hy - half, w: 2 * half, h: 2 * half };
  }
  // so viel Hardware-Zoom wie möglich, solange der gewünschte Ausschnitt noch drin ist
  function hwFor(st) {
    if (!hwCaps) return 1;
    const need = Math.max(Math.abs(st.cx - 0.5), Math.abs(st.cy - 0.5)) + 0.5 / st.z;
    return Math.max(hwCaps.min, Math.min(hwCaps.max, st.z, 0.5 / need));
  }
  function updateZoomUI() {
    $('#z-range').max = zMax();
    $('#z-range').value = zoom.z;
    $('#z-val').textContent = zoom.z.toFixed(1).replace('.', ',') + '×' + (hwCaps && hwActual > 1.01 ? ' (optisch ' + hwActual.toFixed(1).replace('.', ',') + '×)' : '');
  }
  // auto = true: automatischer Zoom – nur digital (Ausschnitt), die Optik wird nie hochgeschaltet.
  // Umschalten der Optik lässt das Bild kurz hängen und verstellt Schärfe/Belichtung.
  function applyZoom(st, save = true, auto = false) {
    Object.assign(zoom, clampZoom(st));
    if (save) LS.set('ds.zoom', zoom);
    updateZoomUI();
    updateTouch();
    zoomChain = zoomChain.then(async () => {
      if (!stream) return;
      let hz = hwFor(zoom);
      if (auto) hz = Math.min(hz, hwActual);
      if (hwCaps && Math.abs(hz - hwActual) > 0.01) {
        try { await track().applyConstraints({ advanced: [{ zoom: hz }] }); hwActual = hz; await sleep(450); }
        catch (_) { hz = hwActual; }
      } else hz = hwCaps ? hwActual : 1;
      const nv = viewFor(zoom, hz), ov = detector.view;
      const same = ov && hz === detector.hz && ['x', 'y', 'w', 'h'].every((k) => Math.abs(nv[k] - ov[k]) < 1e-6);
      if (same) { updateZoomUI(); return; } // nichts verändert: Kalibrierung nicht unnötig umrechnen
      detector.setView(nv, hz);
      saveCalib();
      invalidate();
      updateZoomUI();
      setTimeout(() => showQuality(false), 400);
      setTimeout(() => upgradeResolution(), 1500);
    });
    return zoomChain;
  }
  function zoomToBoard() {
    if (!detector.Hinv) return toast('Zuerst kalibrieren, dann kann ich auf die Scheibe zoomen');
    const v = detector.view, hz = detector.hz;
    let x0 = 1, x1 = 0, y0 = 1, y1 = 0;
    for (let a = 0; a < 360; a += 10) {
      const [u, w] = D.applyH(detector.Hinv, ...B.polar(200, a));
      const gx = 0.5 + (v.x + u * v.w - 0.5) / hz, gy = 0.5 + (v.y + w * v.h - 0.5) / hz;
      x0 = Math.min(x0, gx); x1 = Math.max(x1, gx); y0 = Math.min(y0, gy); y1 = Math.max(y1, gy);
    }
    applyZoom({ z: 0.94 / Math.max(x1 - x0, y1 - y0), cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 });
    toast('Auf die Scheibe gezoomt');
  }
  $('#z-range').oninput = (e) => { $('#z-val').textContent = Number(e.target.value).toFixed(1).replace('.', ',') + '×'; };
  $('#z-range').onchange = (e) => applyZoom({ ...zoom, z: Number(e.target.value) });
  $('#z-in').onclick = () => applyZoom({ ...zoom, z: zoom.z * 1.25 });
  $('#z-out').onclick = () => applyZoom({ ...zoom, z: zoom.z / 1.25 });
  $('#z-fit').onclick = zoomToBoard;
  $('#z-reset').onclick = () => applyZoom({ z: 1, cx: 0.5, cy: 0.5 });

  // Debug-Maske
  const maskCanvas = document.createElement('canvas');
  const maskCtx = maskCanvas.getContext('2d');
  let maskTime = 0;
  function drawMask(W, H) {
    const now = performance.now();
    if (now - maskTime > 150) {
      maskTime = now;
      const m = detector.debugMask();
      if (m) {
        maskCanvas.width = m.w; maskCanvas.height = m.h;
        const img = maskCtx.createImageData(m.w, m.h);
        for (let i = 0; i < m.bin.length; i++) if (m.bin[i]) { img.data[i * 4] = 255; img.data[i * 4 + 1] = 40; img.data[i * 4 + 3] = 200; }
        maskCtx.putImageData(img, 0, 0);
      }
    }
    if (maskCanvas.width) ctx.drawImage(maskCanvas, 0, 0, W, H);
  }

  // Raster als fertiger Pfad (wird nur neu berechnet, wenn sich Kalibrierung oder Größe ändern)
  let gridCache = { key: null, path: null, nums: null };
  function drawGrid(Hinv, W, H, alpha, dpr, strong) {
    if (!Hinv) return;
    const key = Hinv.join() + ':' + W + ':' + H;
    if (gridCache.key !== key) {
      const P = (x, y) => { const [u, v] = D.applyH(Hinv, x, y); return [u * W, v * H]; };
      const path = new Path2D();
      for (const r of [B.R.bullIn, B.R.bullOut, B.R.trebleIn, B.R.trebleOut, B.R.doubleIn, B.R.doubleOut]) {
        for (let a = 0; a <= 360; a += 4) { const [x, y] = P(...B.polar(r, a)); a === 0 ? path.moveTo(x, y) : path.lineTo(x, y); }
      }
      for (let i = 0; i < 20; i++) {
        const [x1, y1] = P(...B.polar(B.R.bullOut, i * 18 - 9)), [x2, y2] = P(...B.polar(B.R.doubleOut, i * 18 - 9));
        path.moveTo(x1, y1); path.lineTo(x2, y2);
      }
      gridCache = { key, path, nums: B.ORDER.map((n, i) => [n, ...P(...B.polar(190, i * 18))]) };
    }
    ctx.save();
    ctx.strokeStyle = `rgba(242,193,78,${alpha})`;
    ctx.lineWidth = (strong ? 2 : 1.4) * dpr;
    ctx.stroke(gridCache.path);
    ctx.fillStyle = `rgba(242,193,78,${Math.min(1, alpha + 0.3)})`;
    ctx.font = `${strong ? 800 : 700} ${(strong ? 17 : 13) * dpr}px system-ui`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const [n, x, y] of gridCache.nums) {
      if (strong) {
        // Zahlen gut lesbar (dunkler Rand), die 20 hervorgehoben – so sieht man sofort, ob sie richtig liegt
        ctx.lineWidth = 4 * dpr; ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.strokeText(n, x, y);
        ctx.fillStyle = n === 20 ? '#ffffff' : 'rgba(242,193,78,1)';
        if (n === 20) { ctx.save(); ctx.beginPath(); ctx.arc(x, y, 15 * dpr, 0, Math.PI * 2); ctx.fillStyle = 'rgba(229,50,43,0.9)'; ctx.fill(); ctx.restore(); ctx.fillStyle = '#fff'; }
      }
      ctx.fillText(n, x, y);
    }
    ctx.restore();
  }

  // ---------- Kamerabild anzeigen ----------
  // Das Video zeigt der Browser selbst an (Grafikkarte, kein Umkopieren), der Zoom-Ausschnitt ist nur CSS.
  // Darüber liegt eine durchsichtige Ebene für Raster und Treffer – sie wird nur neu gezeichnet, wenn sich etwas ändert.
  const camWrap = canvas.parentElement;
  camWrap.insertBefore(video, canvas);
  let layoutKey = '', drawPending = false, lastHinv = null, tipShown = 0;
  function layoutVideo() {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw) return null;
    const v = detector.view;
    const cw = camWrap.clientWidth || 320;
    const ch = (cw * (v.h * vh)) / (v.w * vw);
    const key = [cw, vw, vh, v.x, v.y, v.w, v.h].join();
    if (key !== layoutKey) {
      layoutKey = key;
      canvas.style.height = ch + 'px';
      const sw = cw / v.w, sh = (sw * vh) / vw;
      video.style.width = sw + 'px'; video.style.height = sh + 'px';
      video.style.transform = `translate(${-v.x * sw}px, ${-v.y * sh}px)`;
    }
    return { cw, ch };
  }
  function invalidate() { if (!drawPending) { drawPending = true; requestAnimationFrame(draw); } }
  function invalidateLayout() { layoutKey = ''; invalidate(); } // Kamerabild ist umgezogen (andere Breite)
  function draw() {
    drawPending = false;
    if (!stream) return;
    const L = layoutVideo();
    if (!L) { setTimeout(invalidate, 100); return; }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.round(L.cw * dpr), H = Math.round(L.ch * dpr);
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    else ctx.clearRect(0, 0, W, H);
    lastHinv = detector.Hinv;
    if (debug && !calib) drawMask(W, H);
    if (calib) drawCalib(W, H, dpr);
    else drawGrid(detector.Hinv, W, H, debug ? 0.7 : orientCheck ? 0.8 : 0.28, dpr, !!orientCheck);
    tipShown = lastTip && Date.now() - lastTip.t < 3500 && !calib ? lastTip.t : 0;
    if (tipShown) {
      const x = lastTip.u * W, y = lastTip.v * H;
      ctx.save();
      ctx.strokeStyle = '#ece0bf'; ctx.lineWidth = 3 * dpr;
      ctx.beginPath(); ctx.arc(x, y, 9 * dpr, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = 'rgba(0,0,0,.7)';
      ctx.font = `800 ${18 * dpr}px "Big Shoulders Display", system-ui`;
      const tw = ctx.measureText(lastTip.label).width;
      ctx.fillRect(x + 12 * dpr, y - 14 * dpr, tw + 12 * dpr, 26 * dpr);
      ctx.fillStyle = '#ece0bf';
      ctx.fillText(lastTip.label, x + 18 * dpr, y + 6 * dpr);
      ctx.restore();
    }
    if (calib || debug) invalidate(); // nur beim Einrichten/Debug laufend (Lupe, Maske)
  }
  // Günstige Prüfung, ob neu gezeichnet werden muss (Raster nachgeführt, Treffer-Markierung abgelaufen, Größe)
  setInterval(() => {
    if (!stream || drawPending) return;
    const tipWant = lastTip && Date.now() - lastTip.t < 3500 ? lastTip.t : 0;
    if (detector.Hinv !== lastHinv || tipWant !== tipShown) invalidate();
    else { const v = detector.view; if ([camWrap.clientWidth || 320, video.videoWidth, video.videoHeight, v.x, v.y, v.w, v.h].join() !== layoutKey) invalidate(); }
  }, 150);
  window.addEventListener('resize', () => invalidate());

  // ---------- Kalibrierung ----------
  const PROMPTS = [
    '<b>1/4</b> Tippe auf den <b>äußeren Rand</b> des Doppelrings, mittig bei der <b>20</b> (oben)',
    '<b>2/4</b> Jetzt den äußeren Rand mittig bei der <b>6</b> (rechts)',
    '<b>3/4</b> … mittig bei der <b>3</b> (unten)',
    '<b>4/4</b> … mittig bei der <b>11</b> (links)',
  ];
  // kleine Scheibe als Bild: der Punkt, auf den man tippen soll, blinkt
  function miniBoard(step) {
    const [x, y] = B.polar(170, [0, 90, 180, 270][step] || 0);
    return `<svg class="mini-board" viewBox="-235 -235 470 470" aria-hidden="true"><circle r="232" fill="#151515"/>
      <circle r="170" fill="#d23a33"/><circle r="162" fill="#efe3c6"/><circle r="107" fill="#2f9455"/><circle r="99" fill="#efe3c6"/>
      <circle r="16" fill="#2f9455"/><circle r="6.4" fill="#d23a33"/><text x="0" y="-196" text-anchor="middle" font-size="44" font-weight="800" fill="#fff">20</text>
      <circle class="tgt" cx="${x}" cy="${y}" r="28" fill="none" stroke="#fff" stroke-width="13"/><circle cx="${x}" cy="${y}" r="10" fill="#fff"/></svg>`;
  }
  // mode: 'search' (sucht) | 'review' (automatisch gefunden) | 'manual' (4 Punkte tippen)
  let calib = null;
  const pct = (q) => Math.round(Math.min(1, q / 0.45) * 100);

  // Kamera einrichten: Die Scheibe wird ohne Knopfdruck laufend gesucht und sofort übernommen.
  // Steht die 20 nicht oben, tippt man auf die echte 20. Von Hand (4 Punkte) geht es nur hier.
  function startCalibration() {
    calib = { pts: [], drag: -1, mode: 'search', quality: null, since: Date.now() };
    updateTouch();
    $('#cam-tools').classList.add('hidden');
    $('#calib-tools').classList.remove('hidden');
    updateCalibHint();
  }
  function startManual() {
    calib = calib || { drag: -1 };
    calib.pts = []; calib.mode = 'manual'; calib.quality = null; calib.snapped = false;
    updateCalibHint();
  }
  // Wischen über das Kamerabild scrollt die Seite – außer beim Kalibrieren und wenn gezoomt (dann verschiebt es den Ausschnitt)
  function updateTouch() { canvas.classList.toggle('capture', !!calib); invalidate(); }
  function stopCalibration() {
    calib = null;
    setTimeout(updateTouch, 0);
    $('#cam-tools').classList.remove('hidden');
    $('#calib-tools').classList.add('hidden');
    $('#cam-hint').classList.add('hidden');
  }
  function updateCalibHint() {
    const h = $('#cam-hint');
    h.classList.remove('hidden');
    const slow = calib.mode === 'search' && Date.now() - (calib.since || 0) > 9000;
    if (calib.mode === 'search') h.innerHTML = slow
      ? 'Suche die Scheibe … Tipp: Licht an, ganze Scheibe ins Bild. Klappt es nicht, tippe auf <b>Selbst markieren</b> – du tippst nur 4 Punkte an.'
      : 'Suche die Scheibe …';
    else if (calib.mode === 'review') h.innerHTML = `Scheibe erkannt ✓ (${pct(calib.quality)} %). Steht die <b>20</b> nicht oben, <b>tippe auf die echte 20</b>.`;
    else if (calib.pts.length < 4) h.innerHTML = miniBoard(calib.pts.length) + '<span>' + PROMPTS[calib.pts.length] + '</span>';
    else h.innerHTML = 'Das gelbe Raster muss auf den Drähten liegen. Punkte bei Bedarf ziehen, dann <b>Fertig</b>.';
    // Hinweis nicht über den Punkt legen, der gerade angetippt werden soll (die 3 liegt unten)
    h.classList.toggle('at-top', calib.mode === 'manual' && calib.pts.length === 2);
    $('#c-done').disabled = calib.mode === 'search' ? !detector.H : calib.pts.length < 4;
    $('#c-auto').classList.toggle('hidden', calib.mode === 'search');
  }
  // Kalibrierung übernehmen (automatisch gefunden, gedreht oder von Hand gesetzt)
  // refinedQ: Punkte sind schon fein eingepasst (Suche im Hintergrund) – dann nicht nochmal rechnen (spart Zeit am Handy)
  function applyCalib(pts, quiet, userOriented, refinedQ) {
    if (!D.solveH(pts, D.CAL_DST)) { if (!quiet) toast('Punkte ungültig – bitte neu setzen'); return false; }
    detector.userOriented = !!userOriented;
    detector.setCalibration(pts);
    detector.tipBias = 0; detector.biasSamples = []; detector.rotFix = 0; detector.rotSamples = []; // neue Kameraposition: neu lernen
    const q = refinedQ != null ? { quality: refinedQ } : detector.refineCalibration(pts);
    // frisch im Hintergrund gefunden und verfeinert: beim nächsten Bild nicht gleich nochmal nachmessen
    // (spart einen spürbaren Hänger; der Auto-Zoom misst danach ohnehin im schärferen Ausschnitt nach)
    detector.skipRealignOnce = refinedQ != null;
    detector.quality = q ? q.quality : null;
    detector.lost = false; lostSince = 0;
    saveCalib();
    lastTurnKey = null;
    if (game || mode === 'learn') syncDetector(); else if (mode === 'test') detector.startTurn();
    return true;
  }
  $('#c-auto').onclick = () => { calib.mode = 'search'; calib.pts = []; calib.since = Date.now(); updateCalibHint(); };
  $('#c-manual').onclick = startManual;
  $('#c-cancel').onclick = () => { stopCalibration(); setCamStatus('Bereit'); };
  $('#c-done').onclick = () => {
    if (calib.mode === 'manual' && !applyCalib(calib.pts, false, true)) return;
    stopCalibration();
    if (detector.H) showQuality(true);
  };

  // ---------- Lagesensor: wo ist oben? (damit die 20 sicher oben liegt) ----------
  // Das Rot/Grün-Muster der Scheibe wiederholt sich alle 36°. Der Lagesensor sagt, wo „oben“ ist – auch wenn das
  // Handy schräg steht. Ohne Sensor gilt: oben im Bild.
  const grav = { v: null, t: 0, on: false, shakeUntil: 0 };
  function onMotion(e) {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x == null) return;
    const now = Date.now();
    // Wackelt das Handy (Stativ)? -> Kamera kurz „nicht bereit“ (grau)
    const lin = e.acceleration, rr = e.rotationRate;
    let shake = false;
    if (lin && lin.x != null) shake = Math.hypot(lin.x, lin.y, lin.z || 0) > 0.15;
    else if (grav.v) shake = Math.hypot(a.x - grav.v[0], a.y - grav.v[1], a.z - grav.v[2]) > 0.4;
    if (rr && rr.alpha != null && Math.hypot(rr.alpha, rr.beta || 0, rr.gamma || 0) > 3) shake = true;
    if (shake) grav.shakeUntil = now + 700;
    if (now - grav.t < 90) return; // 10× pro Sekunde reicht
    const k = grav.v ? 0.3 : 1;
    grav.v = grav.v ? [grav.v[0] + (a.x - grav.v[0]) * k, grav.v[1] + (a.y - grav.v[1]) * k, grav.v[2] + (a.z - grav.v[2]) * k] : [a.x, a.y, a.z];
    grav.t = now;
  }
  function enableMotion() {
    if (grav.on || !window.DeviceMotionEvent) return;
    grav.on = true;
    window.addEventListener('devicemotion', onMotion);
    // iPhone (und manche neuere Browser): Sensor nur nach Erlaubnis – die Abfrage muss in einem Tipp passieren
    try {
      if (typeof DeviceMotionEvent.requestPermission === 'function') DeviceMotionEvent.requestPermission().then((st) => { if (st !== 'granted') grav.on = false; }).catch(() => { grav.on = false; });
    } catch (_) {}
  }
  window.addEventListener('pointerdown', () => { if (stream && !grav.on) enableMotion(); }, { capture: true, passive: true });
  // Richtung von „oben“ im Kamerabild (Grad, 0 = oben, im Uhrzeigersinn) – aus der Neigung des Handys
  function upAngle() {
    if (!grav.v || Date.now() - grav.t > 4000) return null;
    const [ax, ay, az] = grav.v, n = Math.hypot(ax, ay, az);
    if (n < 6 || n > 14) return null; // Handy wird gerade bewegt
    const deg = (screen.orientation && typeof screen.orientation.angle === 'number') ? screen.orientation.angle : (window.orientation || 0);
    const t = (deg * Math.PI) / 180;
    const sx = ax * Math.cos(t) - ay * Math.sin(t), sy = ax * Math.sin(t) + ay * Math.cos(t);
    if (Math.hypot(sx, sy) / n < 0.45) return null; // Handy liegt fast flach: Neigung nicht aussagekräftig
    return (Math.atan2(sx, sy) * 180) / Math.PI;
  }
  window.DS.upAngle = upAngle;
  setInterval(() => {
    const moved = Date.now() < grav.shakeUntil || Date.now() - (detector.camMovedAt || 0) < 700; // Lagesensor oder Bild
    const on = !!stream && moved && ['game', 'learnplay', 'cam', 'cam2'].includes(screen);
    $('#cam-shake').classList.toggle('hidden', !on);
  }, 120);

  // ---------- Automatische Scheibensuche (ohne Knopf) ----------
  // Läuft, solange die Kamera an ist und (noch) keine Scheibe bekannt ist, die Scheibe verloren ging,
  // im Einrichten-Modus gesucht wird – und einmal bei jedem Kamerastart: Die gespeicherte Kalibrierung vom letzten Mal
  // wird nicht blind übernommen (Handy steht oft etwas anders -> Raster rastet sonst eine Zahl daneben ein).
  let searchNow = false, searchFresh = false, searchBusy = false, verifyOn = false, verifyTries = 0, lostTick = 0, lastOrient = null;
  // Rückt die Suche nichts, wird seltener gesucht (Akku, Rechenzeit) – „Neu suchen“ oder Kamerastart setzen das zurück
  let searchFails = 0, nextSearchAt = 0, noBoardSince = 0, lastCheckAt = Date.now(), periodicCheck = false, movingSkips = 0, lastMoveSeen = 0, checkAfterMove = false;
  function startVerify() { verifyOn = true; verifyTries = 0; }
  setInterval(() => {
    if (!stream || searchBusy || !detector.rgba) return;
    const inSetup = calib && calib.mode === 'search';
    if (calib && !inSetup) return; // Einrichten: Nutzer prüft gerade bzw. setzt Punkte von Hand
    const lostFor = detector.H && detector.lost && lostSince ? Date.now() - lostSince : 0;
    // lange verloren und gezoomt: erst wieder das ganze Bild ansehen
    if (lostFor > 9000 && zoom.z > 1.01) { applyZoom({ z: 1, cx: 0.5, cy: 0.5 }, true, true); lostSince = Date.now() - 2600; startVerify(); return; }
    // verloren, weil das Handy bewegt wurde (nicht nur verdeckt): gleich suchen statt 2,5 s zu warten
    const lostLong = lostFor > 2500 || (lostFor > 300 && Date.now() - Math.max(detector.camMovedAt || 0, grav.shakeUntil || 0) < 4000);
    if (lostLong && !inSetup && !searchNow && !verifyOn && ++lostTick % 3) return; // verdeckt (z. B. beim Ziehen): seltener suchen
    // Kontrolle im Hintergrund: alle 20 s (wenn keine Pfeile stecken) nachsehen, ob das Raster noch zur Scheibe passt –
    // sonst bliebe ein verschobenes Raster stehen, solange das Nachführen „irgendetwas“ Passendes findet
    if (!inSetup && detector.H && !detector.lost && !verifyOn && !searchNow && Date.now() - lastCheckAt > 20000 && !detector.dartsIn() && detector.phase !== 'pull') { startVerify(); periodicCheck = true; }
    // Handy wurde bewegt (z. B. gerade aufs Stativ gestellt): sobald es 1 s ruhig steht, einmal frisch suchen und
    // vergleichen – das Nachführen allein kann nach großen Bewegungen an der falschen Stelle hängen bleiben
    const camMoved = Math.max(detector.camMovedAt || 0, grav.shakeUntil || 0);
    if (camMoved > lastMoveSeen) { lastMoveSeen = camMoved; checkAfterMove = true; }
    if (checkAfterMove && detector.H && Date.now() - camMoved > 1000 && !detector.dartsIn()) { checkAfterMove = false; if (!inSetup) startVerify(); }
    if (!(inSetup || !detector.H || lostLong || searchNow || verifyOn)) { maybeAutoZoom(false); return; }
    if (!searchNow && Date.now() < nextSearchAt) return;
    searchBusy = true;
    const started = { lostLong, verify: verifyOn, now: searchNow, periodic: periodicCheck };
    periodicCheck = false;
    detector.autoCalibrateAsync()
      .then((r) => onSearchResult(r, started))
      .catch((e) => console.warn('Scheibensuche', e))
      .finally(() => { searchBusy = false; });
  }, 600);

  function onSearchResult(r, started) {
    if (!stream) return;
    const inSetup = calib && calib.mode === 'search';
    if (calib && !inSetup) return; // inzwischen wird von Hand kalibriert
    if (!r) {
      searchFails++;
      // nach Fehlversuchen seltener suchen: 0,6 s … höchstens 4 s Pause (beim Einrichten höchstens 1,5 s)
      nextSearchAt = Date.now() + Math.min(inSetup ? 1500 : 4000, 250 * searchFails);
      searchNow = false;
      if (verifyOn) {
        verifyTries++;
        if (verifyTries >= 2 && zoom.z > 1.01) { applyZoom({ z: 1, cx: 0.5, cy: 0.5 }, true, true); verifyTries = 0; }
        // weitersuchen, bis die Scheibe bestätigt ist – nur seltener (die alte Kalibrierung bleibt so lange stehen)
        if (verifyTries >= 6) nextSearchAt = Date.now() + Math.min(5000, 1000 + 400 * verifyTries);
      }
      if (inSetup) updateCalibHint();
      else if (!detector.H) setCamStatus('Suche die Scheibe … (ganze Scheibe ins Bild, Licht an)');
      updateCamHelp();
      return;
    }
    // Handy wird gerade bewegt (Bild oder Lagesensor): Ergebnis nicht übernehmen, gleich nochmal suchen
    if ((Date.now() < grav.shakeUntil || Date.now() - (detector.camMovedAt || 0) < 800) && movingSkips < 4) {
      movingSkips++; nextSearchAt = Date.now() + 500; if (started.verify) verifyOn = true; if (started.now) searchNow = true;
      return;
    }
    movingSkips = 0;
    searchFails = 0; nextSearchAt = 0; lastCheckAt = Date.now();
    const lostFor = detector.H && detector.lost && lostSince ? Date.now() - lostSince : 0;
    const lostLong = started.lostLong || lostFor > 2500;
    const prev = detector.calib;
    // Bisherige Ausrichtung nur nutzen, wenn sie verlässlich ist: vom Nutzer angetippt oder gerade erst verloren
    const usePrev = prev && !searchFresh && (detector.userOriented || lostLong || started.periodic);
    const o = detector.orientPts(r.pts, { upAngle: upAngle(), prev: usePrev ? prev : null });
    lastOrient = { how: o.how, up: upAngle(), t: Date.now() };
    const pts = o.pts;
    const hadCalib = !!detector.H;
    const checkOnly = verifyOn && hadCalib && !lostLong && !searchNow && !inSetup;
    verifyOn = false; searchNow = false; searchFresh = false;
    if (checkOnly && !calFromOld) {
      // passt die alte Kalibrierung (gleiche Lage, gleiche 20, gleich gut)? Dann bleibt sie – kein Springen
      const moved = Math.max(...pts.map((p, i) => Math.hypot(p[0] - prev[i][0], p[1] - prev[i][1])));
      if (moved < 0.012 && (detector.quality || 0) >= r.quality - 0.03) { detector.colorMode = r.mode; maybeAutoZoom(true); updateCamHelp(); return; }
      // Hintergrund-Kontrolle: nur umstellen, wenn das neue Raster klar besser passt
      if (started.periodic && moved < 0.05 && r.quality < (detector.quality || 0) + 0.04) { updateCamHelp(); return; }
    }
    calFromOld = false;
    detector.colorMode = r.mode || 0; // Farbaufbereitung, mit der die Scheibe gefunden wurde (z. B. Weißabgleich bei warmem Licht)
    const keepOrient = o.how === 'vorher' && detector.userOriented;
    if (!applyCalib(pts, true, keepOrient, r.quality)) return;
    noBoardSince = 0;
    if (inSetup) {
      calib.pts = detector.calib.slice(); calib.quality = detector.quality || r.quality; calib.mode = 'review';
      updateCalibHint();
      toast('Scheibe erkannt ✓ – steht die 20 oben?');
    } else {
      if (!checkOnly || !hadCalib) toast(hadCalib && lostLong ? 'Scheibe wiedergefunden ✓' : 'Scheibe erkannt ✓ – los geht’s!');
      // neu gefunden und die 20 nicht vom Nutzer bestätigt: kurz nachfragen, ob die Zahlen stimmen
      if (!keepOrient && (!hadCalib || !checkOnly)) startOrientCheck();
    }
    lockAfterFound();
    setTimeout(() => showQuality(false), 300);
    setCamStatus('Bereit');
    updateCamHelp();
    if (!inSetup) setTimeout(() => maybeAutoZoom(true), 200);
  }
  window.DS.searchDiag = () => `Suche ${detector.searchOk || 0}/${detector.searchN || 0} ok${detector.searchLastQ ? ', q ' + detector.searchLastQ.toFixed(2) : ''}${detector.searchMs ? ', ' + detector.searchMs + ' ms' : ''}${detector.searchErr ? ', Fehler: ' + detector.searchErr : ''} · Scheibe ${detector.H ? (detector.lost ? 'verloren' : 'erkannt') : 'nicht gefunden'} · Bild ${video.videoWidth}×${video.videoHeight}, Zoom ${zoom.z.toFixed(1)}`;
  window.DS.searchInfo = () => ({ fails: searchFails, lastMs: detector.searchMs || null, busy: searchBusy, verify: verifyOn, vt: verifyTries, lost: !!detector.lost, lostFor: detector.lost && lostSince ? Date.now() - lostSince : 0, next: Math.max(0, nextSearchAt - Date.now()), z: +zoom.z.toFixed(2) });

  // ---------- Belichtung erst fixieren, wenn die Scheibe gefunden ist ----------
  let camLocked = false, lockTimer = null;
  function lockAfterFound() {
    if (settings.lockCam === false || camLocked) return;
    clearTimeout(lockTimer);
    lockTimer = setTimeout(async () => {
      if (stream && detector.H && !detector.lost && !camLocked) camLocked = await lockCamera(true);
    }, 1500);
  }

  // ---------- Hilfe, wenn die Scheibe nicht gefunden wird (im Spiel und in Lektionen) ----------
  function updateCamHelp() {
    const el = $('#cam-help');
    if (!el) return;
    const t = Date.now();
    const found = !!detector.H && !detector.lost;
    if (!stream || found) noBoardSince = 0;
    else if (!noBoardSince) noBoardSince = t;
    const wait = detector.H ? 15000 : 8000; // nie gefunden: nach 8 s helfen, verloren: nach 15 s
    const on = !!stream && !calib && !found && !!noBoardSince && t - noBoardSince > wait && (screen === 'game' || screen === 'learnplay');
    el.classList.toggle('hidden', !on);
    // fehlt die Scheibe lange, Belichtung wieder freigeben (die Kamera soll sich an das Licht anpassen können)
    if (camLocked && !found && noBoardSince && t - noBoardSince > 10000) { camLocked = false; lockCamera(false); }
  }
  setInterval(updateCamHelp, 1000);
  $('#ch-manual').onclick = () => { $('#cam-help').classList.add('hidden'); endOrientCheck(false); startCalibration(); startManual(); };
  $('#ch-tips').onclick = () => $('#ch-tiplist').classList.toggle('hidden');

  // ---------- Stimmt die 20? (nach dem automatischen Finden) ----------
  // Das Rot/Grün-Muster wiederholt sich alle 36°, deshalb kann die Suche die 20 auf ein anderes rotes Feld legen.
  // Kurz nachfragen: Raster mit Zahlen deutlich zeigen, drehen per ↺/↻ oder einfach im Bild auf die echte 20 tippen.
  let orientCheck = null;
  function startOrientCheck() {
    if (!(screen === 'game' || screen === 'learnplay') || calib || !detector.calib) return;
    orientCheck = { until: Date.now() + 20000 };
    $('#cam-orient').classList.remove('hidden');
    invalidate();
  }
  function endOrientCheck(confirmed) {
    if (!orientCheck) return;
    orientCheck = null;
    $('#cam-orient').classList.add('hidden');
    if (confirmed && detector.calib) { detector.userOriented = true; saveCalib(); }
    invalidate();
  }
  setInterval(() => { if (orientCheck && (Date.now() > orientCheck.until || !stream || !detector.H || calib)) endOrientCheck(false); }, 500);
  // Tipp ins Bild -> um wie viele 36°-Schritte muss die 20 wandern? (null = neben die Scheibe getippt)
  function tapSteps(pts, uv) {
    const Hi2b = D.solveH(pts, D.CAL_DST);
    if (!Hi2b) return null;
    const [bx, by] = D.applyH(Hi2b, uv[0], uv[1]);
    if (Math.hypot(bx, by) > 240) return null;
    return Math.round((Math.atan2(bx, -by) * 180) / Math.PI / 36) % 10;
  }
  function turnBoard(deg) {
    if (!detector.calib || !deg) return;
    const turned = window.BoardFinder.rotate(detector.calib, deg);
    const ref = detector.refineCalibration(turned);
    applyCalib(ref && ref.quality > 0.1 ? ref.pts : turned, true, true);
    if (orientCheck) orientCheck.until = Date.now() + 20000;
    invalidate();
  }
  window.DS.turnBoard = turnBoard;
  $('#co-left').onclick = () => turnBoard(-36);
  $('#co-right').onclick = () => turnBoard(36);
  $('#co-ok').onclick = () => { endOrientCheck(true); toast('Super – los geht’s! 🎯'); };
  canvas.addEventListener('click', (e) => {
    if (!orientCheck || calib || !detector.calib) return;
    const k = tapSteps(detector.calib, toUV(e));
    if (k == null) return;
    if (k) { turnBoard(k * 36); toast('Gedreht – stimmt die 20 jetzt? Dann „✓ Passt“.'); }
    else toast('Die 20 liegt schon dort ✓');
  });

  // ---------- Automatischer Zoom auf die Scheibe ----------
  // Die Scheibe (mit Platz für herausragende Pfeile) soll das Bild füllen: genauer und weniger Rechenarbeit.
  // Nie mitten in einer Aufnahme (Pfeile stecken) – nur wenn die Scheibe leer ist.
  let zoomCheckAt = 0;
  function boardBox(R) {
    const v = detector.view, hz = detector.hz;
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (let a = 0; a < 360; a += 15) {
      const [u, w] = D.applyH(detector.Hinv, ...B.polar(R, a));
      const gx = 0.5 + (v.x + u * v.w - 0.5) / hz, gy = 0.5 + (v.y + w * v.h - 0.5) / hz;
      x0 = Math.min(x0, gx); x1 = Math.max(x1, gx); y0 = Math.min(y0, gy); y1 = Math.max(y1, gy);
    }
    return { x0, x1, y0, y1 };
  }
  function maybeAutoZoom(force) {
    if (!stream || !detector.Hinv || detector.lost || calib || settings.autoZoom2 !== true) return;
    if (!force && (Date.now() - zoomCheckAt < 5000 || mode === 'test')) return; // beim Einrichten zoomt man selbst
    if (detector.turnDarts || detector.awaitClear || detector.phase === 'pull') return;
    zoomCheckAt = Date.now();
    const b = boardBox(232);
    const target = clampZoom({ z: 0.96 / Math.max(b.x1 - b.x0, b.y1 - b.y0), cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2 });
    const cur = viewFor(zoom, 1);
    const cut = b.x0 < cur.x - 0.005 || b.y0 < cur.y - 0.005 || b.x1 > cur.x + cur.w + 0.005 || b.y1 > cur.y + cur.h + 0.005;
    const gain = target.z / zoom.z;
    const shift = Math.hypot(target.cx - zoom.cx, target.cy - zoom.cy) * zoom.z;
    if (cut || gain > 1.2 || (force && (Math.abs(gain - 1) > 0.1 || shift > 0.08))) applyZoom(target, true, true);
  }
  window.DS.autoZoom = () => maybeAutoZoom(true);
  // Messwerte für die Diagnose-Ansicht am gekoppelten Laptop (?bildschirm&diagnose)
  window.DS.diag = () => {
    const d = detector, r3 = (x) => (x == null ? null : Math.round(x * 1000) / 1000);
    const vw = video.videoWidth, vh = video.videoHeight;
    let dir20 = null;
    try { if (d.calib && d.w) dir20 = Math.round(window.BoardFinder.dirOf20(d.calib.map(([u, v]) => [u * d.w, v * d.h]))); } catch (_) {}
    return {
      version: (APP_VERSION || '?') + ' ' + BUILD,
      geraet: ((navigator.userAgent.match(/\(([^)]*)\)/) || [])[1] || '').slice(0, 60),
      kamera: stream ? vw + '×' + vh : 'aus',
      status: lastStatusText,
      scheibe: d.H ? (d.lost ? 'verloren' : 'erkannt') : 'gesucht',
      qualitaet: r3(d.quality),
      zwanzig: dir20 == null ? null : dir20 + '° (0 = oben im Bild)',
      ausrichtung: lastOrient ? lastOrient.how + (lastOrient.up != null ? ' (Sensor ' + Math.round(lastOrient.up) + '°)' : '') : '-',
      sensor: upAngle() == null ? (grav.v ? 'flach/bewegt' : 'keine Daten') : Math.round(upAngle()) + '°',
      selbst20: !!d.userOriented,
      zoom: zoom.z.toFixed(2) + '× (Optik ' + (d.hz || 1).toFixed(2) + ')',
      ausschnitt: [r3(d.view.x), r3(d.view.y), r3(d.view.w), r3(d.view.h)],
      verarbeit: d.w + '×' + d.h,
      tickMs: d.tickMs == null ? null : Math.round(d.tickMs * 10) / 10,
      phase: d.phase + (d.awaitClear ? ' (wartet auf Ziehen)' : '') + ' · Pfeile ' + (d.turnDarts || 0),
      ziehen: d.lastClear || '-',
      richtung: d.field && d.field.fit ? 'gelernt aus ' + d.field.fit.n + ' Pfeilen' + (d.field.fit.V ? ' (Fluchtpunkt)' : ' (eine Richtung)') : 'Kameramodell (noch ' + Math.max(0, 3 - ((d.field && d.field.obs.length) || 0)) + ' eindeutige Pfeile bis gelernt)',
      spitze: d.lastBy ? 'letzter Pfeil: Ende bestimmt per ' + d.lastBy : '-',
      mikro: micOn ? (pausedForSpeech ? 'Pause (Ansage)' : listening ? 'hört zu' : 'startet') : 'aus',
      kalib: d.calib ? d.calib.map(([u, v]) => [r3(u), r3(v)]) : null,
    };
  };

  // Wie genau kann diese Kameraposition messen? Anzeige + konkreter Tipp
  function showQuality(withToast) {
    const q = detector.qualityInfo();
    const el = $('#cam-quality');
    if (!q) { el.classList.add('hidden'); return; }
    const labels = ['grob', 'ok', 'gut', 'sehr gut'];
    el.className = 'quality q' + q.level;
    LS.set('ds.calq', q.level);
    el.textContent = `Genauigkeit ${labels[q.level]} (±${(q.mmPerPx * 0.8).toFixed(1).replace('.', ',')} mm)`;
    if (!withToast) return;
    let tip = '';
    if (q.level <= 1) {
      if (q.angle != null && q.angle > 55) tip = 'Das Handy steht sehr flach zur Scheibe – etwas mehr nach vorne stellen (30–50° sind ideal).';
      else if (detector.view.w > 0.8) tip = 'Tippe auf „Auf Scheibe“, damit die Scheibe das Bild ausfüllt.';
      else tip = 'Handy näher an die Scheibe stellen, damit sie größer im Bild ist.';
    }
    toast(`Kalibriert ✓ – Genauigkeit ${labels[q.level]}${tip ? '. ' + tip : ''}`, tip ? 6500 : 3000);
  }
  window.DS.showQuality = showQuality;

  // manuell gesetzte Punkte an den Farbringen „einrasten“
  function snapManual() {
    const r = detector.refineCalibrationBest ? detector.refineCalibrationBest(calib.pts) : detector.refineCalibration(calib.pts);
    if (r && r.quality > 0.15) {
      calib.pts = r.pts; calib.quality = r.quality;
      if (r.mode != null) detector.colorMode = r.mode;
      toast('Punkte an den Ringen ausgerichtet ✓');
    }
  }

  function toUV(e) {
    const r = canvas.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (!calib || calib.mode === 'search') return;
    e.preventDefault();
    const uv = toUV(e);
    const r = canvas.getBoundingClientRect();
    calib.drag = -1;
    if (calib.mode === 'manual' && calib.pts.length < 4) {
      calib.pts.push(uv.slice());
      calib.drag = calib.pts.length - 1;
    } else {
      let best = -1, bd = Infinity;
      calib.pts.forEach((p, i) => {
        const d = Math.hypot((p[0] - uv[0]) * r.width, (p[1] - uv[1]) * r.height);
        if (d < bd) { bd = d; best = i; }
      });
      if (bd <= 40) calib.drag = best;
      else if (calib.mode === 'review') {
        // auf die echte 20 getippt -> Raster drehen, neu einpassen und gleich übernehmen
        const k = tapSteps(calib.pts, uv);
        if (k == null) return;
        if (!k) { toast('Die 20 liegt schon dort ✓'); return; }
        const turned = window.BoardFinder.rotate(calib.pts, k * 36);
        const ref = detector.refineCalibration(turned);
        calib.pts = ref && ref.quality > 0.1 ? ref.pts : turned;
        applyCalib(calib.pts, true, true);
        toast('Ausrichtung geändert – passt die 20 jetzt?');
        return;
      } else return;
    }
    calib.start = uv;
    calib.orig = calib.pts[calib.drag].slice();
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!calib || calib.drag < 0) return;
    const uv = toUV(e);
    calib.pts[calib.drag] = [calib.orig[0] + uv[0] - calib.start[0], calib.orig[1] + uv[1] - calib.start[1]];
  });
  const endDrag = (e) => {
    if (calib && calib.drag >= 0) {
      const wasNew = calib.mode === 'manual' && calib.drag === 3 && calib.pts.length === 4 && !calib.snapped;
      calib.drag = -1;
      if (wasNew) { calib.snapped = true; snapManual(); }
      if (calib.mode === 'review') applyCalib(calib.pts, true, detector.userOriented);
      updateCalibHint();
    }
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  function drawCalib(W, H, dpr) {
    if (calib.pts.length === 4) {
      const Hm = D.solveH(calib.pts, D.CAL_DST);
      drawGrid(Hm && D.invertH(Hm), W, H, 0.85, dpr);
    }
    const names = ['20', '6', '3', '11'];
    calib.pts.forEach((p, i) => {
      const x = p[0] * W, y = p[1] * H;
      ctx.save();
      ctx.strokeStyle = i === calib.drag ? '#fff' : '#22a05a';
      ctx.lineWidth = 2.5 * dpr;
      ctx.beginPath(); ctx.arc(x, y, 11 * dpr, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x - 5 * dpr, y); ctx.lineTo(x + 5 * dpr, y); ctx.moveTo(x, y - 5 * dpr); ctx.lineTo(x, y + 5 * dpr); ctx.stroke();
      ctx.fillStyle = '#22a05a';
      ctx.font = `700 ${13 * dpr}px system-ui`;
      ctx.fillText(names[i], x + 14 * dpr, y - 12 * dpr);
      ctx.restore();
    });
    // Lupe beim Ziehen
    if (calib.drag >= 0) {
      const p = calib.pts[calib.drag], view = detector.view;
      const vw = video.videoWidth, vh = video.videoHeight;
      const R = 70 * dpr, mag = 3;
      const cx = p[0] < 0.5 ? W - R - 10 * dpr : R + 10 * dpr, cy = R + 10 * dpr;
      const sw = ((2 * R) / mag) * ((vw * view.w) / W), sh = ((2 * R) / mag) * ((vh * view.h) / H);
      const px = (view.x + p[0] * view.w) * vw, py = (view.y + p[1] * view.h) * vh;
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
      ctx.drawImage(video, px - sw / 2, py - sh / 2, sw, sh, cx - R, cy - R, 2 * R, 2 * R);
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * dpr;
      ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = '#ece0bf'; ctx.lineWidth = 3 * dpr;
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
    }
  }


  // ---------- Lernmodus ----------
  const Learn = window.Learn;
  let lprog = LS.get('ds.learn', {});
  let lsess = null, lessonRun = 0;
  const starSvg = (on) => `<svg viewBox="0 0 24 24" class="star ${on ? 'on' : ''}" aria-hidden="true"><path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z"/></svg>`;
  const stars = (n) => [1, 2, 3].map((i) => starSvg(i <= n)).join('');

  // ---------- Lernpfad als Karte: von Punkt zu Punkt, jede Stufe endet mit einer Prüfung ----------
  const LOCK_SVG = '<svg viewBox="0 0 24 24" class="lock" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
  const CROWN_SVG = '<svg viewBox="0 0 24 24" class="crown" aria-hidden="true"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"/></svg>';
  const TYPE_NAME = { hits: 'Treffer', atc: 'Rund um die Uhr', score: 'Punkte', checkout: 'Checkout', x01: 'Spiel', shanghai: 'Shanghai', bobs27: 'Doppel-Spiel' };
  function renderLearnList() {
    const lvl = Learn.level(lprog), tot = Learn.totalStars(lprog), max = Learn.LESSONS.length * 3;
    const rank = lvl ? Learn.STAGES[lvl - 1].name : 'Neuling';
    const nextL = Learn.nextOpen(lprog);
    let h = `<div class="lv-card">
      <div class="lv-badge">${lvl || '–'}</div>
      <div class="lv-info"><small>Dein Level</small><b>${rank}</b><span>${tot} / ${max} Sterne · ${Learn.LESSONS.filter((l) => lprog[l.id] && lprog[l.id].stars).length}/${Learn.LESSONS.length} Übungen</span></div>
      ${nextL ? `<button class="btn cta" id="lv-go">Weiter</button>` : '<span class="lv-done">Alles gemeistert 🏆</span>'}
    </div>`;
    const ROW = 96;
    let n = 0;
    for (const S of Learn.STAGES) {
      const ls = Learn.LESSONS.filter((l) => l.stage === S.id);
      const got = ls.reduce((a, l) => a + ((lprog[l.id] && lprog[l.id].stars) || 0), 0);
      const pts = ls.map((L, i) => ({ L, x: 50 + 30 * Math.sin((n + i) * 1.05), y: ROW / 2 + i * ROW }));
      n += ls.length;
      const height = ls.length * ROW;
      let path = '', done = '';
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], my = (a.y + b.y) / 2;
        const seg = `M${a.x} ${a.y} C${a.x} ${my} ${b.x} ${my} ${b.x} ${b.y}`;
        path += seg + ' ';
        if (lprog[b.L.id] && lprog[b.L.id].stars) done += seg + ' ';
      }
      h += `<section class="map-stage" style="--c:${S.color}">
        <div class="map-banner"><span class="map-num">${S.id}</span><span class="map-name"><b>${S.name}</b><small>${S.sub}</small></span><span class="map-stars">${starSvg(true)} ${got}/${ls.length * 3}</span></div>
        <div class="map-track" style="height:${height}px">
          <svg class="map-path" viewBox="0 0 100 ${height}" preserveAspectRatio="none" aria-hidden="true"><path class="todo" d="${path}"/><path class="done" d="${done}"/></svg>
          ${pts.map(({ L, x, y }, i) => {
            const p = lprog[L.id], open = Learn.unlocked(lprog, L.id), cur = nextL && nextL.id === L.id;
            const cls = ['map-node', L.boss ? 'boss' : '', p && p.stars ? 'done' : '', open ? '' : 'locked', cur ? 'cur' : ''].join(' ');
            const inner = !open ? LOCK_SVG : L.boss ? CROWN_SVG : `<b>${i + 1}</b>`;
            return `<button class="${cls}" data-l="${L.id}" style="left:${x}%;top:${y}px" aria-label="${esc(L.title)}">
              <span class="mn-dot">${inner}</span>
              <span class="mn-label">${cur ? '<em>Start</em>' : ''}${esc(L.title)}</span>
              ${p && p.stars ? `<span class="mn-stars">${stars(p.stars)}</span>` : ''}
            </button>`;
          }).join('')}
        </div>
      </section>`;
    }
    $('#learn-body').innerHTML = h;
    const go = $('#lv-go');
    if (go) go.onclick = () => openLessonInfo(nextL.id);
  }
  function scrollToCurrent() {
    const c = $('#learn-body .map-node.cur');
    if (c) c.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  function bestText(L, p) {
    if (!p || p.best == null) return '';
    const v = String(p.best).replace('.', ',');
    if (L.type === 'atc' || L.type === 'x01') return `Bestes Ergebnis: ${v} Pfeile`;
    if (L.type === 'score') return `Bester Schnitt: Ø ${v}`;
    if (L.type === 'checkout') return `Bestes Ergebnis: ${v} Checkouts`;
    if (L.type === 'hits') return `Bestes Ergebnis: ${v} Treffer`;
    return `Bestes Ergebnis: ${v} Punkte`;
  }
  function openLessonInfo(id) {
    const L = Learn.byId[id], S = Learn.STAGES[L.stage - 1], p = lprog[id], open = Learn.unlocked(lprog, id);
    $('#li-stage').textContent = `Stufe ${S.id} · ${S.name}${L.boss ? ' · Prüfung' : ''} · ${TYPE_NAME[L.type] || ''}`;
    $('#li-stage').style.color = S.color;
    $('#li-title').textContent = L.title;
    $('#li-goal').textContent = L.goal;
    $('#li-stars').innerHTML = stars(p ? p.stars : 0);
    $('#li-best').textContent = bestText(L, p) + (p && p.tries ? ` · ${p.tries}× gespielt` : '');
    $('#li-tip').textContent = L.coach[0] || '';
    $('#li-start').classList.toggle('hidden', !open);
    $('#li-start').textContent = p && p.stars ? 'Nochmal spielen' : 'Starten';
    $('#li-locked').classList.toggle('hidden', open);
    $('#li-start').onclick = () => { $('#dlg-lesson').close(); startLesson(id); };
    $('#dlg-lesson').showModal();
  }
  $('#learn-body').addEventListener('click', (e) => { const b = e.target.closest('.map-node[data-l]'); if (b) openLessonInfo(b.dataset.l); });

  function startLesson(id, resume) {
    if (!resume && !payRound('training')) return;
    lsess = Learn.create(id);
    if (resume) { lsess.rounds = resume.rounds || []; lsess.cur = resume.cur || []; Learn.replay(lsess); }
    lessonRun++;
    mode = 'learn'; game = null; lastTurnKey = null;
    const L = Learn.byId[id];
    $('#lp-title').textContent = L.title;
    $('#lp-stage').textContent = 'Stufe ' + L.stage + ' · ' + Learn.STAGES[L.stage - 1].name;
    $('#lp-coach-body').innerHTML = `<p class="lp-goal">${esc(L.goal)}</p><ul>${L.coach.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`;
    show('learnplay');
    renderLearnPlay();
    speak(resume ? ['Weiter geht\'s', L.title] : L.title, { force: false });
    if (!stream) toast('Tipp: Kamera starten – oder Würfe mit „Eingeben“ eintragen.');
  }

  function renderLearnPlay() {
    if (!lsess) return;
    const L = Learn.byId[lsess.id], st = lsess.st;
    let label = 'Ziel', val = st.target, sub = '';
    if (L.type === 'atc') { label = 'Triff'; sub = L.mult === 2 ? 'Nur Doppel zählen' : L.mult === 3 ? 'Nur Triple zählen' : 'Single, Doppel oder Triple'; }
    if (L.type === 'score') { label = 'Ziel'; val = 'T' + (L.seg || 20); sub = `Möglichst viele Punkte auf die ${L.seg || 20}`; }
    if (L.type === 'shanghai') { label = 'Runde ' + Math.min(L.seq.length, lsess.rounds.length + 1); sub = 'Single 1×, Doppel 2×, Triple 3× · S+D+T = Shanghai!'; }
    if (L.type === 'bobs27') { const n = L.seq[Math.min(L.seq.length - 1, lsess.rounds.length)]; label = 'Triff'; sub = st.dead ? 'Unter 0 – vorbei' : `${st.info.score} Punkte · Treffer +${2 * n}, keiner −${2 * n}`; }
    if (L.type === 'checkout' || L.type === 'x01') {
      label = L.type === 'x01' ? L.start + ' – Rest' : 'Checkout';
      const co = st.rest > 0 && !st.curDone ? Game.checkout(st.rest, st.info.dartsLeft, L.doubleOut !== false) : null;
      sub = st.curDone && L.type === 'checkout' ? (st.results[lsess.rounds.length].out === 'ok' ? 'Checkout! ✓ Pfeile ziehen' : 'Nicht geschafft – Pfeile ziehen') : co ? 'Weg: ' + co.join(' · ') : st.rest > 0 ? 'Kein Finish möglich – stell dir ein Doppel' : '';
    }
    if (L.type === 'hits') sub = L.target.any ? 'Hauptsache auf der Scheibe' : 'Jeder Treffer zählt';
    $('#lp-tlabel').textContent = label;
    $('#lp-tval').textContent = val;
    $('#lp-tsub').textContent = sub;
    $('#lp-bar').style.width = Math.round(st.progress * 100) + '%';
    $('#lp-metric').textContent = st.metric;
    $('#lp-need').textContent = st.need;
    $('#lp-darts').innerHTML = [0, 1, 2].map((i) => chipHTML(lsess.cur[i], i, true)).join('');
    renderLearnHist();
    $('#lp-next').disabled = !lsess.cur.length || st.finished;
    $('#lp-undo').disabled = !lsess.cur.length && !lsess.rounds.length;
    $('#lp-miss').disabled = st.curDone || st.finished;
    $('#lp-manual').disabled = st.curDone || st.finished;
    syncDetector();
    saveLearnRun();
    hooks.learn.forEach((fn) => { try { fn(lsess); } catch (e) { console.error(e); } });
    if (st.finished) setTimeout(learnFinished, 700);
  }

  function renderLearnHist() {
    const R = lsess.rounds, ed = !lsess.st.finished;
    $('#lp-hist').classList.toggle('hidden', !R.length);
    $('#lp-hist-list').innerHTML = R.map((r, ri) => {
      const chips = r.map((d, i) => histChip(d, `data-lr="${ri}" data-i="${i}"`, ed));
      if (ed && r.length < 3) chips.push(`<button type="button" class="hchip edit add" data-lr="${ri}" data-i="${r.length}" title="Fehlenden Pfeil nachtragen">+</button>`);
      return { ri, html: `<div class="hrow"><span class="hname">Aufnahme ${ri + 1}</span><span class="hchips">${chips.join('')}</span><span class="hsc">${r.reduce((a, d) => a + d.value, 0)}</span></div>` };
    }).reverse().slice(0, 40).map((x) => x.html).join('');
  }
  $('#lp-hist-list').addEventListener('click', (e) => {
    const b = e.target.closest('.hchip[data-lr]');
    if (!b || b.disabled || !lsess || lsess.st.finished) return;
    openInput({ lr: Number(b.dataset.lr), i: Number(b.dataset.i) });
  });
  function fixLearnRound(ref, d) {
    const r = lsess.rounds[ref.lr];
    const old = r && r[ref.i];
    if (old && old.auto && (old.seg !== d.seg || old.mult !== d.mult)) learnCorrection(old, d);
    if (Learn.setRoundDart(lsess, ref.lr, ref.i, d)) { renderLearnPlay(); toast((old ? 'Geändert: ' : 'Nachgetragen: ') + B.label(d)); }
  }

  function learnDart(d) {
    if (!lsess || lsess.st.finished || lsess.st.curDone) return;
    const L = Learn.byId[lsess.id];
    const before = lsess.st;
    if (!Learn.addDart(lsess, d)) return;
    const st = lsess.st, parts = [say(d)];
    if (L.type === 'atc' && st.info.pos > before.info.pos) {
      // Treffer: erst ansagen, was getroffen wurde, dann das nächste Ziel
      const nx = L.seq[st.info.pos];
      parts.push(st.info.pos >= L.seq.length ? 'Geschafft!' : 'Jetzt ' + (nx === 25 ? 'Bull' : (L.mult === 2 ? 'Doppel ' : L.mult === 3 ? 'Triple ' : '') + nx));
    }
    if (L.type === 'hits' && !L.target.any && st.value > (before.value || 0)) parts.push('Treffer!');
    if (L.type === 'shanghai' && st.shanghai) parts.push('Shanghai!');
    if ((L.type === 'shanghai' || L.type === 'bobs27') && lsess.cur.length === 3 && !st.finished) parts.push(L.type === 'bobs27' ? 'Doppel ' + L.seq[lsess.rounds.length + 1] : String(L.seq[lsess.rounds.length + 1]));
    if (L.type === 'checkout' && st.curDone) { const r = st.results[lsess.rounds.length]; parts.push(r.out === 'ok' ? 'Checkout!' : r.out === 'bust' ? 'Überworfen' : ''); }
    if (L.type === 'x01' && st.curBust) parts.push('Überworfen');
    if (L.type === 'x01' && st.rest === 0) parts.push('Game shot!');
    if ((L.type === 'score' || L.type === 'shanghai') && lsess.cur.length === 3) {
      const tg = L.type === 'shanghai' ? L.seq[lsess.rounds.length] : null;
      const t = lsess.cur.filter((x) => tg == null || x.seg === tg).reduce((a, x) => a + x.value, 0);
      parts.splice(1, 0, t === 180 ? 'Hundertachtzig!' : String(t));
    }
    speak(parts.filter(Boolean));
    renderLearnPlay();
    const chip = $(`#lp-darts .chip[data-i="${lsess.cur.length - 1}"]`); if (chip) chip.classList.add('flash');
  }
  function learnNext() { if (lsess && Learn.next(lsess)) renderLearnPlay(); }
  // Pfeile gezogen: Aufnahme abschließen. Nicht erkannte Pfeile (z. B. neben die Scheibe) zählen als Miss –
  // sonst stimmt bei Übungen mit fester Pfeilzahl die Rechnung nicht mehr.
  function learnCleared() {
    if (!lsess || !lsess.cur.length || lsess.st.finished) return;
    if (!settings.autoNext) { toast('Scheibe frei – „Weiter" drücken'); return; }
    const n = lsess.cur.length;
    while (lsess.cur.length < 3 && !lsess.st.curDone && !lsess.st.finished && Learn.addDart(lsess, { seg: 0, mult: 0 }));
    if (lsess.cur.length > n) toast(n === 1 ? '1 Pfeil erkannt – die anderen zählen als Miss' : `${n} Pfeile erkannt – der 3. zählt als Miss`, 2500);
    if (lsess.st.finished) { renderLearnPlay(); return; }
    learnNext();
  }
  // Laufende Lektion merken (Home-Taste, Neuladen): auf der Startseite geht es dort weiter
  function saveLearnRun() {
    if (lsess && !lsess.st.finished && (lsess.rounds.length || lsess.cur.length)) LS.set('ds.learnRun', { id: lsess.id, rounds: lsess.rounds, cur: lsess.cur, t: Date.now() });
    else LS.del('ds.learnRun');
  }
  function resumeLesson() {
    const r = LS.get('ds.learnRun', null);
    if (!r || !Learn.byId[r.id]) { LS.del('ds.learnRun'); return; }
    startLesson(r.id, r);
  }
  window.DS.resumeLesson = resumeLesson;

  let learnShown = null;
  function learnFinished() {
    if (!lsess || !lsess.st.finished || learnShown === lessonRun || screen !== 'learnplay') return;
    learnShown = lessonRun;
    const L = Learn.byId[lsess.id], st = lsess.st;
    const wasOpen = Learn.LESSONS.map((l) => Learn.unlocked(lprog, l.id));
    Learn.record(lprog, lsess.id, st);
    saveLearnLocal();
    window.Account && window.Account.saveLearn && window.Account.saveLearn(lprog);
    const idx = Learn.LESSONS.findIndex((l) => l.id === lsess.id);
    const nextL = Learn.LESSONS[idx + 1];
    const newly = nextL && !wasOpen[idx + 1] && Learn.unlocked(lprog, nextL.id);
    $('#lr-stars').innerHTML = stars(st.stars);
    $('#lr-title').textContent = st.passed ? (st.stars === 3 ? 'Perfekt!' : 'Bestanden!') : 'Noch nicht geschafft';
    $('#lr-text').textContent = Learn.resultText(lsess) + (st.passed ? '' : ' – ' + L.goal.replace(/\.$/, '') + '.');
    const lvlUp = newly && nextL.stage > L.stage;
    $('#lr-unlock').classList.toggle('hidden', !newly);
    $('#lr-unlock').textContent = lvlUp ? `Neue Stufe erreicht: ${Learn.STAGES[L.stage - 1].name} geschafft! Weiter mit „${nextL.title}“` : newly ? `Freigeschaltet: ${nextL.title}` : '';
    $('#lr-next').classList.toggle('hidden', !(nextL && Learn.unlocked(lprog, nextL.id)));
    $('#lr-next').onclick = () => { $('#dlg-learn').close(); startLesson(nextL.id); };
    $('#lr-again').onclick = () => { $('#dlg-learn').close(); startLesson(lsess.id); };
    $('#lr-list').onclick = () => { $('#dlg-learn').close(); openLearn(); };
    syncLearn();
    speak(st.passed ? (lvlUp ? ['Bestanden!', 'Neue Stufe erreicht'] : 'Bestanden!') : 'Noch nicht geschafft', { force: false });
    $('#dlg-learn').showModal();
  }

  function openLearn() { mode = null; lsess = null; detector.phase = 'idle'; renderLearnList(); show('learn'); setTimeout(scrollToCurrent, 120); }
  $('#go-learn').onclick = () => { if (requireAccount('den Lernpfad', openLearn)) openLearn(); };
  $('#lp-back').onclick = () => { LS.del('ds.learnRun'); openLearn(); };
  $('#lp-manual').onclick = () => openInput(null);
  $('#lp-miss').onclick = () => { learnDart({ seg: 0, mult: 0 }); detector.rebaseline(); };
  // Zurück: Die Aufnahme läuft weiter (Pfeile stecken noch) – die Erkennung NICHT neu starten, sonst hält sie die
  // steckenden Pfeile für alte und erkennt beim Ziehen „Geister-Pfeile“ bzw. schaltet nicht mehr automatisch weiter.
  $('#lp-undo').onclick = () => { if (lsess && Learn.undo(lsess)) renderLearnPlay(); };
  $('#lp-next').onclick = learnNext;
  $('#lp-darts').addEventListener('click', (e) => { const c = e.target.closest('.chip[data-i]'); if (c && lsess && !lsess.st.finished) openInput(Number(c.dataset.i)); });
  function learnTile() {
    const lvl = Learn.level(lprog), tot = Learn.totalStars(lprog);
    $('#learn-tile-status').textContent = tot ? `${lvl ? Learn.STAGES[lvl - 1].name : 'Stufe 1'} · ${tot} ★` : 'Vom Anfänger zum Profi';
  }
  hooks.home.push(learnTile);

  // ---------- Konto nötig (Online, Turniere, Lernpfad) ----------
  let afterLogin = null;
  function requireAccount(what, fn) {
    const A = window.Account;
    if (A && A.user) return true;
    if (A && !A.ready) { toast('Anmeldung wird geladen …'); afterLogin = fn || null; return false; }
    afterLogin = fn || null;
    toast(A && A.error ? A.error : `Für ${what} brauchst du ein kostenloses Konto – kurz anmelden, dann geht’s los.`, 4500);
    $('#acct-chip').click();
    return false;
  }
  window.DS.requireAccount = requireAccount;
  window.addEventListener('account', (e) => {
    const u = e.detail;
    if (u) {
      syncLearn();
      if (!settings.name) { settings.name = u.name.split(' ')[0].slice(0, 16); saveSettings(); }
      if (afterLogin) { const f = afterLogin; afterLogin = null; setTimeout(f, 60); }
      if (net.open && !net.authed) ensureAuth();
    } else afterLogin = null;
  });

  // Lernpfad mit dem Konto abgleichen (Fortschritt auf allen Geräten)
  async function syncLearn() {
    const A = window.Account;
    if (!A || !A.user || !A.loadUser) return;
    const key = 'ds.learn.' + A.user.uid;
    let local = Learn.mergeProgress(LS.get(key, {}), lprog);
    const legacy = LS.get('ds.learn', null); // Fortschritt aus der Zeit vor dem Konto
    if (legacy) { local = Learn.mergeProgress(local, legacy); LS.del('ds.learn'); }
    try {
      const doc = await A.loadUser();
      const merged = Learn.mergeProgress(local, (doc && doc.learn) || {});
      lprog = merged;
      LS.set(key, merged);
      if (JSON.stringify(merged) !== JSON.stringify((doc && doc.learn) || {})) await A.saveLearn(merged);
    } catch (_) { lprog = local; LS.set(key, local); }
    if (screen === 'learn') renderLearnList();
    learnTile();
  }
  function saveLearnLocal() {
    const A = window.Account;
    LS.set(A && A.user ? 'ds.learn.' + A.user.uid : 'ds.learn', lprog);
  }

  // ---------- Verbindung zum Server (Online, Turniere, gekoppelte Geräte) ----------
  const netListeners = {};
  const emitNet = (t, m) => (netListeners[t] || []).forEach((fn) => { try { fn(m); } catch (e) { console.error(e); } });
  const net = {
    on(t, fn) { (netListeners[t] || (netListeners[t] = [])).push(fn); },
    send: (m) => send(m, true),
    connect: () => connect(),
    get open() { return !!(ws && ws.readyState === 1); },
    authed: false,
    keep: new Set(), // weitere Gründe, die Verbindung zu halten (gekoppelte Geräte)
    rtt: null,        // geglättete Antwortzeit des Servers (ms)
    // Noch viel unterwegs (große Kamerabilder)? Dann lieber kein weiteres Bild schicken – Würfe sollen vorne bleiben
    queued: () => (ws && ws.readyState === 1 ? ws.bufferedAmount || 0 : 0),
    slow: () => netState.weak,
  };
  window.DS.net = net;
  net.emit = (t, m) => emitNet(t, m);
  net.goOnline = () => goOnline();
  net.ensureAuth = () => ensureAuth();
  let queueing = null; // Zufallsgegner: { startScore }

  function send(m, quiet) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(m));
    else if (!quiet) toast('Keine Verbindung zum Server …');
  }
  const needsConnection = () => !!((mode === 'online' && room) || tourn || queueing || net.keep.size || sessionStorage.getItem('ds.tourn') || sessionStorage.getItem('ds.online'));

  let connecting = null, authWaiter = null;
  function connect() {
    if (ws && ws.readyState === 1) return ensureAuth();
    if (connecting) return connecting;
    connecting = new Promise((resolve, reject) => {
      const sock = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
      ws = sock;
      net.authed = false;
      sock.onopen = async () => {
        clearInterval(pingTimer);
        netState.missed = 0; netState.sent = null;
        pingTimer = setInterval(pingNow, 1000);
        netState.closedAt = 0;
        try { await ensureAuth(); } catch (_) {}
        connecting = null;
        resolve(net.authed);
        emitNet('open');
      };
      sock.onerror = () => { if (connecting) { connecting = null; reject(new Error('Keine Verbindung zum Server')); } };
      sock.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch (_) { return; } onServer(m); };
      sock.onclose = () => {
        if (ws !== sock) return;
        ws = null; net.authed = false; connecting = null;
        clearInterval(pingTimer);
        netState.closedAt = Date.now(); netState.sent = null;
        emitNet('close');
        if (needsConnection()) {
          if ((mode === 'online' && room) || tourn || queueing) toast('Verbindung weg – verbinde neu …');
          setTimeout(reconnect, (mode === 'online' && room) || tourn ? 1500 : 4000);
        }
      };
    });
    return connecting;
  }
  // ---------- Verbindungsqualität: Antwortzeit messen, bei schwachem Internet Hinweis zeigen ----------
  const netState = { rtts: [], weak: false, missed: 0, sent: null, seq: 0, lastPing: 0, closedAt: 0 };
  function pingNow() {
    if (!(ws && ws.readyState === 1)) return;
    const t = Date.now();
    if (netState.sent && t - netState.sent.t > 4000) { netState.missed++; netState.sent = null; updateNetWarn(); } // keine Antwort
    const every = needsConnection() ? 5000 : 25000; // im Online-Spiel öfter messen
    if (netState.sent || t - netState.lastPing < every) return;
    netState.lastPing = t;
    netState.sent = { id: ++netState.seq, t };
    send({ t: 'ping', id: netState.seq }, true);
  }
  function onPong(m) {
    const s = netState.sent;
    if (!s || (m.id != null && m.id !== s.id)) return;
    netState.sent = null; netState.missed = 0;
    const rtt = Date.now() - s.t;
    netState.rtts.push(rtt); if (netState.rtts.length > 5) netState.rtts.shift();
    net.rtt = Math.round(netState.rtts.reduce((a, b) => a + b, 0) / netState.rtts.length);
    updateNetWarn();
  }
  function updateNetWarn() {
    const el = $('#net-warn');
    if (!el) return;
    const c = navigator.connection || {};
    const offline = navigator.onLine === false;
    const sorted = netState.rtts.slice().sort((a, b) => a - b), med = sorted.length ? sorted[sorted.length >> 1] : 0;
    // schwach: Antworten dauern lange, bleiben aus, oder das Handy meldet sehr langsames Netz
    const weak = !offline && (med > 650 || netState.missed >= 2 || ['slow-2g', '2g'].includes(c.effectiveType));
    netState.weak = weak || offline;
    const reconnecting = needsConnection() && !(ws && ws.readyState === 1) && netState.closedAt && Date.now() - netState.closedAt > 2500;
    const show = needsConnection() && (offline || weak || reconnecting);
    el.classList.toggle('hidden', !show);
    if (!show) return;
    el.innerHTML = offline ? '📵 <b>Kein Internet</b> – Verbindung prüfen'
      : reconnecting ? '🔄 <b>Verbindung unterbrochen</b> – verbinde neu …'
        : `📶 <b>Schwaches Internet</b> – Würfe kommen verzögert an${net.rtt ? ` (${net.rtt} ms)` : ''}`;
  }
  window.addEventListener('online', updateNetWarn);
  window.addEventListener('offline', updateNetWarn);
  setInterval(updateNetWarn, 2000);

  // Anmeldung beim Server (er prüft das Konto selbst). Klappt es nicht, steht in authFail warum:
  // 'netz' (Google/Internet nicht erreichbar), 'konto' (Anmeldung wirklich ungültig), 'server' (Server antwortet nicht)
  let authFail = null, lastAuthErr = '';
  async function ensureAuth() {
    const A = window.Account;
    if (net.authed) return true;
    if (!A || !A.user || !A.getToken) return false;
    for (let round = 0; round < 2; round++) {
      // Schlüssel (Token) von Google holen – bei Netzproblemen bis zu 3× probieren, beim 2. Durchgang frisch erzwingen
      let token = null, code = '';
      for (let i = 0; i < 3 && !token; i++) {
        try { token = await A.getToken(round > 0 || i === 2); } catch (e) { code = String((e && (e.code || e.message)) || ''); }
        if (!token && i < 2) await sleep(700 * (i + 1));
      }
      if (!token) {
        authFail = /user-token-expired|invalid-user-token|user-disabled|user-not-found|requires-recent-login/i.test(code) ? 'konto' : 'netz';
        return false;
      }
      if (!(ws && ws.readyState === 1)) { authFail = 'server'; return false; }
      lastAuthErr = '';
      const ok = await new Promise((resolve) => {
        const done = (v) => { if (authWaiter === done) authWaiter = null; resolve(v); };
        authWaiter = done;
        send({ t: 'auth', token, name: settings.name || A.user.name }, true);
        setTimeout(() => done(net.authed), 15000);
      });
      if (ok) { authFail = null; return true; }
      if (window.DS.bannedMsg) { authFail = 'bann'; return false; }
      // abgelaufen (z. B. falsch gehende Uhr am Handy) oder ungültig: einmal mit ganz frischem Schlüssel probieren
      if (!/abgelaufen|ungültig|Zeit/i.test(lastAuthErr)) { authFail = lastAuthErr ? 'konto' : 'server'; return false; }
    }
    authFail = 'konto';
    return false;
  }
  function authFailMsg() {
    if (window.DS.bannedMsg) return window.DS.bannedMsg;
    if (authFail === 'netz') return 'Keine Verbindung zu Google – bitte Internet prüfen und nochmal tippen.';
    if (authFail === 'server') return 'Der Server antwortet gerade nicht – bitte gleich nochmal versuchen.';
    return 'Deine Anmeldung ist abgelaufen – bitte im Profil kurz ab- und wieder anmelden.';
  }
  window.DS.authFailMsg = authFailMsg;
  // online-fähig? (verbunden + angemeldet)
  async function goOnline() {
    try { await connect(); } catch (e) { toast(navigator.onLine === false ? 'Kein Internet – bitte Verbindung prüfen.' : 'Keine Verbindung zum Server – bitte nochmal versuchen.'); return false; }
    if (!(await ensureAuth())) { toast(authFailMsg(), window.DS.bannedMsg ? 9000 : 6000); return false; }
    return true;
  }

  async function reconnect() {
    if (!needsConnection()) return;
    try { await connect(); } catch (_) { setTimeout(reconnect, 3000); return; }
    const tsaved = JSON.parse(sessionStorage.getItem('ds.tourn') || 'null');
    if (tsaved) send({ t: 'trejoin', code: tsaved.code, id: tsaved.id }, true);
    const saved = JSON.parse(sessionStorage.getItem('ds.online') || 'null');
    if (saved && (mode === 'online' || tsaved)) send({ t: 'rejoin', code: saved.code, id: saved.id }, true);
    if (queueing) send({ t: 'quick', startScore: queueing.startScore, name: settings.name }, true);
    emitNet('reconnected');
  }

  // Kamerabild der Gegner (Fair Play)
  const oppFrames = new Map(); // Spieler-ID -> { img, dart, ts }
  let oppShown = null;

  function onServer(m) {
    switch (m.t) {
      case 'authok':
        net.authed = true;
        window.DS.bannedMsg = null;
        if (authWaiter) authWaiter(true);
        break;
      case 'autherr':
        net.authed = false;
        lastAuthErr = String(m.msg || '');
        if (m.banned) { window.DS.bannedMsg = m.msg; toast(m.msg, 9000); }
        if (authWaiter) authWaiter(false);
        break;
      case 'pong':
        onPong(m);
        break;
      case 'needcam':
        toast(m.msg || 'Online nur mit Kamera – bitte Kamera einschalten.', 5000);
        if (!onlineCamOk() && !inPre()) camCheck(() => {});
        else if (inPre()) renderPre();
        break;
      case 'banned':
        window.DS.bannedMsg = m.msg;
        toast(m.msg, 12000);
        if (mode === 'online' || screen === 'queue' || screen === 'tlobby') goHome();
        break;
      case 'needauth':
        if (window.DS.bannedMsg) toast(window.DS.bannedMsg, 9000);
        else requireAccount('Online-Spiele');
        break;
      case 'joined':
        myId = m.id;
        sessionStorage.setItem('ds.online', JSON.stringify({ code: m.code, id: m.id }));
        break;
      case 'queued':
        $('#queue-info').textContent = `${m.startScore} · Double-Out${m.waiting > 1 ? ' · ' + m.waiting + ' warten' : ''}`;
        if (screen !== 'queue') show('queue');
        break;
      case 'unqueued':
        queueing = null;
        break;
      case 'room': {
        const wasGame = !!game && mode === 'online';
        const prevCode = room && room.code;
        mode = 'online';
        room = m.room; room.recvAt = Date.now();
        if (room.code !== prevCode) { oppFrames.clear(); oppShown = null; }
        if (queueing && room.kind === 'quick') { queueing = null; window.Sound && window.Sound.ok(); speak('Gegner gefunden'); }
        const prevTurn = game && game.turnId;
        game = room.game;
        // jedes neue Online-Spiel (auch Revanche / Turnier-Match) kostet einen Coin
        if (game && game.id !== paidGameId && game.players.some((p) => p.id === myId)) { paidGameId = game.id; Coins.spend(1, room.tourn ? 'turnier' : 'online'); }
        if (game) {
          if (!wasGame || screen !== 'game') { lastTurnKey = null; winShownFor = null; resetAnnounce(); show('game'); if (!stream) setTimeout(() => toast('Kamera starten – dein Gegner sieht dann deine Scheibe.', 4000), 600); }
          if (prevTurn && game.turnId < prevTurn) winShownFor = null; // Revanche
          update();
        } else {
          if ($('#dlg-win').open) $('#dlg-win').close();
          show('lobby');
          renderLobby();
        }
        break;
      }
      case 'frame':
        if (m.from === 'me') { emitNet('frame', m); break; } // eigenes Bild (am gekoppelten Bildschirm)
        oppFrames.set(m.from, { img: m.img, dart: m.dart, ts: Date.now() });
        renderOpp();
        break;
      case 'forfeit':
        toast(m.loser === myId ? 'Du hast das Match verloren (' + m.why + ').' : 'Dein Gegner ist raus (' + m.why + ') – du gewinnst!', 5000);
        break;
      case 'rematchvote':
        if (!m.mine) toast('Dein Gegner möchte eine Revanche – tippe auf „Revanche“.', 5000);
        else toast('Revanche angeboten – warte auf den Gegner …');
        break;
      case 'reported':
        toast(m.again ? 'Du hast diesen Spieler schon gemeldet.' : 'Danke! Die Meldung ist eingegangen – wir schauen sie uns an.', 4500);
        break;
      case 'error':
        toast(m.msg);
        break;
      case 'tlist':
        tlistCache = m.list;
        renderTList();
        break;
      case 'tjoined':
        tId = m.id;
        sessionStorage.setItem('ds.tourn', JSON.stringify({ code: m.code, id: m.id }));
        if (mode !== 'online') mode = 'tourn';
        break;
      case 'tourn': {
        const first = !tourn;
        const wasDone = tourn && tourn.status === 'done';
        tourn = m.tourn;
        if (first && mode !== 'online') mode = 'tourn';
        if (screen === 'tlobby' || screen === 'tourn' || (first && screen !== 'game')) { renderTLobby(); if (screen !== 'tlobby') show('tlobby'); }
        if (!wasDone && tourn.status === 'done' && tourn.champion === tId) { speak('Turniersieg!'); toast('🏆 Du hast das Turnier gewonnen!', 6000); }
        tournTile();
        break;
      }
      case 'tmatchdone':
        room = null; game = null; myId = null; mode = 'tourn';
        sessionStorage.removeItem('ds.online');
        if ($('#dlg-win').open) $('#dlg-win').close();
        detector.phase = 'idle';
        speak(m.won ? 'Match gewonnen!' : 'Match verloren');
        toast(m.won ? 'Match gewonnen! 🎯 Du bist weiter.' : `${m.winnerName} gewinnt das Match.`, 4500);
        renderTLobby(); show('tlobby');
        break;
      case 'tgone':
        toast('Das Turnier existiert nicht mehr.');
        leaveTourn(true); goHome(true);
        break;
      case 'gone':
        toast('Der Raum existiert nicht mehr.');
        leaveOnline();
        goHome(true);
        break;
      default:
        emitNet(m.t, m);
    }
  }

  function renderLobby() {
    const host = room.hostId === myId;
    $('#lobby-code').textContent = room.code;
    $('#lobby-players').innerHTML = room.players
      .map((p) => `<li><span>${esc(p.name)}${p.id === myId ? ' <span class="muted">(du)</span>' : ''}</span>${p.id === room.hostId ? '<span class="tag">Host</span>' : p.online ? '' : '<span class="off">offline</span>'}</li>`)
      .join('');
    renderGameSettings($('#lobby-settings'), host, { bull: true });
    $('#lobby-start').classList.toggle('hidden', !host);
    $('#lobby-wait').classList.toggle('hidden', host);
  }

  function leaveOnline() {
    send({ t: 'leave' }, true);
    sessionStorage.removeItem('ds.online');
    room = null; myId = null; queueing = null;
    oppFrames.clear(); renderOpp();
    if (mode === 'online') { mode = null; game = null; }
  }

  function getName() {
    const n = $('#on-name').value.trim();
    if (!n) { toast('Bitte zuerst deinen Spielernamen eingeben'); $('#on-name').focus(); return null; }
    settings.name = n; saveSettings();
    return n;
  }
  // ---------- Online nur mit Kamera: Kamera-Check vor dem Spiel ----------
  function onlineCamOk() {
    const rc = window.DS.remoteCam;
    if (!stream && rc && rc.active && rc.active()) return !!(rc.ready !== false); // Handy als Kamera am Laptop
    return !!stream && !!detector.H && !detector.lost;
  }
  window.DS.onlineCamOk = onlineCamOk;
  // true = vor dem Online-Spiel erst die Kamera prüfen (Server kann die Pflicht mit CAM_REQUIRED=0 abschalten)
  const camMissing = () => window.DS.camRequired !== false && !onlineCamOk();
  let ccNext = null, ccTimer = null, ccReadySince = 0;
  function camCheck(next) {
    if (onlineCamOk()) { next(); return; }
    ccNext = next;
    ccReadySince = 0;
    const d = $('#dlg-camcheck');
    if (!d.open) d.showModal();
    placeCamPanel();
    if (!stream && !(window.DS.remoteCam && window.DS.remoteCam.active())) camOn().then(ccUpdate);
    clearInterval(ccTimer);
    ccTimer = setInterval(ccUpdate, 400);
    ccUpdate();
  }
  window.DS.camCheck = camCheck;
  function ccUpdate() {
    const d = $('#dlg-camcheck');
    if (!d.open) { clearInterval(ccTimer); return; }
    const ok = onlineCamOk();
    const st = $('#cc-state');
    st.classList.toggle('ok', ok);
    st.textContent = ok ? '✓ Scheibe erkannt – bereit!' : !stream ? 'Kamera ist aus – tippe auf „Kamera starten“' : 'Suche die Scheibe … (ganze Scheibe ins Bild, Licht an)';
    $('#cc-go').disabled = !ok;
    // bereit: nach kurzem Moment automatisch weiter (ein Tipp weniger)
    if (ok) { if (!ccReadySince) ccReadySince = Date.now(); else if (Date.now() - ccReadySince > 1500) ccClose(true); }
    else ccReadySince = 0;
  }
  function ccClose(go) {
    clearInterval(ccTimer);
    const d = $('#dlg-camcheck');
    if (d.open) d.close();
    placeCamPanel();
    const n = ccNext; ccNext = null;
    if (go && n) n();
  }
  $('#cc-go').onclick = () => ccClose(true);
  $('#cc-cancel').onclick = () => ccClose(false);
  $('#dlg-camcheck').addEventListener('cancel', (e) => { e.preventDefault(); ccClose(false); });

  let qScore = 501;
  $('#q-score').onclick = (e) => { const b = e.target.closest('button[data-v]'); if (!b) return; qScore = Number(b.dataset.v); $$('#q-score button').forEach((x) => x.classList.toggle('on', x === b)); };
  $('#on-quick').onclick = async () => {
    const name = getName(); if (!name) return;
    if (!requireAccount('Online-Spiele', () => $('#go-online').click())) return;
    if (camMissing()) return camCheck(() => $('#on-quick').click());
    if (!(await goOnline())) return;
    queueing = { startScore: qScore };
    $('#queue-info').textContent = `${qScore} · Double-Out`;
    show('queue');
    send({ t: 'quick', startScore: qScore, name });
  };
  $('#queue-cancel').onclick = () => { send({ t: 'quickcancel' }, true); queueing = null; show('online'); };
  $('#on-tourns').onclick = () => $('#go-tourn').click();
  $('#on-create').onclick = async () => {
    const name = getName(); if (!name) return;
    if (!requireAccount('Online-Spiele', () => $('#go-online').click())) return;
    if (camMissing()) return camCheck(() => $('#on-create').click());
    if (!(await goOnline())) return;
    mode = 'online'; send({ t: 'create', name });
  };
  $('#on-join').onclick = async () => {
    const name = getName(); if (!name) return;
    const code = $('#on-code').value.trim().toUpperCase();
    if (code.length !== 4) return toast('Der Code hat 4 Zeichen');
    if (!requireAccount('Online-Spiele', () => { $('#go-online').click(); $('#on-code').value = code; })) return;
    if (camMissing()) return camCheck(() => $('#on-join').click());
    if (!(await goOnline())) return;
    mode = 'online'; send({ t: 'join', code, name });
  };
  $('#on-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#on-join').click(); });
  $('#lobby-start').onclick = () => send({ t: 'start', startScore: settings.startScore, doubleOut: settings.doubleOut, bull: settings.bullOff !== false });
  $('#lobby-leave').onclick = () => { leaveOnline(); goHome(true); };
  $('#copy-link').onclick = async () => {
    const url = location.origin + location.pathname + '?raum=' + room.code;
    try {
      if (navigator.share) await navigator.share({ title: 'DartScan', text: 'Spiel mit mir Darts! Raum ' + room.code, url });
      else { await navigator.clipboard.writeText(url); toast('Link kopiert'); }
    } catch (_) {}
  };

  // ---------- Live-Bild des Gegners + Melden ----------
  function oppTarget() {
    if (mode !== 'online' || !room || !game) return null;
    const others = game.players.filter((p) => p.id !== myId);
    if (!others.length) return null;
    const cur = game.players[game.current];
    if (cur && cur.id !== myId) return cur;
    // ich bin dran: wer zuletzt geworfen hat (bzw. der einzige Gegner)
    let best = others[0], bt = -1;
    for (const p of others) { const f = oppFrames.get(p.id); if (f && f.ts > bt) { bt = f.ts; best = p; } }
    return best;
  }
  function renderOpp() {
    const box = $('#opp-cam');
    const p = oppTarget();
    if (!p) { box.classList.add('hidden'); oppShown = null; return; }
    box.classList.remove('hidden');
    oppShown = p.id;
    const f = oppFrames.get(p.id);
    const rp = room.players.find((x) => x.id === p.id);
    const fresh = f && Date.now() - f.ts < 8000;
    $('#opp-title').textContent = `Live-Bild: ${p.name}` + (fresh ? '' : rp && rp.online === false ? ' (offline)' : '');
    if (f) $('#opp-img').src = f.img;
    $('#opp-img').classList.toggle('stale', !fresh);
    $('#opp-none').classList.toggle('hidden', !!f);
    $('#opp-none').textContent = rp && rp.cam ? 'Bild kommt gleich …' : `${p.name} hat die Kamera nicht an`;
    $('#opp-dart').textContent = f && f.dart && fresh ? f.dart : '';
    box.classList.toggle('nocam', !(rp && rp.cam));
  }
  setInterval(() => { if (screen === 'game' && mode === 'online') renderOpp(); }, 2000);
  // Gegner im laufenden Online-Spiel melden (mit Kamerabildern und Spielverlauf)
  function reportOpponent(pid) {
    const others = game ? game.players.filter((x) => x.id !== myId) : [];
    const p = (pid && others.find((x) => x.id === pid)) || others[0];
    if (!p || mode !== 'online') return;
    const rp = room && room.players && room.players.find((x) => x.id === p.id);
    window.DS.community.reportPlayer({ target: p.id, uid: rp && rp.uid, name: p.name });
  }
  window.DS.reportOpponent = reportOpponent;
  $('#b-report').onclick = () => reportOpponent(oppShown);
  $('#w-report').onclick = () => { $('#dlg-win').close(); reportOpponent(oppShown); };

  // Eigenes Kamerabild senden: an Gegner (online, eigener Zug) und an gekoppelte Bildschirme
  const shot = document.createElement('canvas');
  let myTurnEnd = 0, pendingDart = null, lastShot = 0;
  function wantFrames() {
    const rc = window.DS.remoteCam;
    if (!(stream && canvas.width) && !(rc && rc.active() && rc.frameFresh())) return false;
    if ((window.DS.linkCount || 0) > 0) return true;
    if (mode !== 'online' || !room) return false;
    if (room.pre) return true; // vor dem Spiel sieht der Gegner deine Scheibe (fair ausbullen)
    if (!game) return false;
    if (myTurn() && !game.finished) { myTurnEnd = Date.now(); return true; }
    return Date.now() - myTurnEnd < 4000; // kurz nach der Aufnahme: Pfeile stecken noch, Gegner kann prüfen
  }
  // Kamerabild (gleicher Ausschnitt wie am Handy) + Raster/Treffer-Ebene darüber als JPEG
  // Bild der Scheibe als JPEG. crop: nur die Scheibe (mit Zahlenring) – so ist sie auf Laptop/Gegner-Ansicht groß und scharf
  function boardCropBox() {
    if (!detector.Hinv) return null;
    let u0 = 1, v0 = 1, u1 = 0, v1 = 0;
    for (let a = 0; a < 360; a += 15) {
      const [u, v] = D.applyH(detector.Hinv, ...B.polar(255, a));
      u0 = Math.min(u0, u); v0 = Math.min(v0, v); u1 = Math.max(u1, u); v1 = Math.max(v1, v);
    }
    u0 = Math.max(0, u0); v0 = Math.max(0, v0); u1 = Math.min(1, u1); v1 = Math.min(1, v1);
    if (u1 - u0 < 0.15 || v1 - v0 < 0.15) return null;
    return { u0, v0, u1, v1 };
  }
  function snapshot(w = 400, q = 0.6, crop = false) {
    if (!stream || !canvas.width) return null;
    const bx = crop ? boardCropBox() : null;
    const box = bx || { u0: 0, v0: 0, u1: 1, v1: 1 };
    const bw = box.u1 - box.u0, bh = box.v1 - box.v0;
    const ar = (bh * canvas.height) / (bw * canvas.width); // Höhe : Breite des Ausschnitts
    let h = Math.round(w * ar);
    if (h > w) { h = w; w = Math.max(1, Math.round(w / ar)); } // längste Seite = w (auch bei Hochformat)
    if (shot.width !== w || shot.height !== h) { shot.width = w; shot.height = h; }
    const sc = shot.getContext('2d'), v = detector.view, vw = video.videoWidth, vh = video.videoHeight;
    if (vw) sc.drawImage(video, (v.x + box.u0 * v.w) * vw, (v.y + box.v0 * v.h) * vh, bw * v.w * vw, bh * v.h * vh, 0, 0, w, h);
    sc.drawImage(canvas, box.u0 * canvas.width, box.v0 * canvas.height, bw * canvas.width, bh * canvas.height, 0, 0, w, h);
    try { return shot.toDataURL('image/jpeg', q); } catch (_) { return null; }
  }
  window.DS.snapshot = snapshot;
  function sendFrame() {
    if (!wantFrames()) return;
    if (net.queued() > 96e3) return; // Verbindung kommt nicht nach: dieses Bild auslassen (Würfe haben Vorrang)
    // Laptop ohne eigene Kamera: das Bild vom Kamera-Handy weitergeben (verkleinert, falls es groß ist)
    const rc = window.DS.remoteCam;
    const weak = net.slow();
    const img = stream ? snapshot(weak ? 300 : 400, weak ? 0.5 : 0.6, true) : rc && rc.frameFresh() ? rc.frameSmall || null : null;
    if (!img) return;
    send({ t: 'frame', img, dart: pendingDart }, true);
    pendingDart = null;
    lastShot = Date.now();
  }
  setInterval(() => { if (ws && ws.readyState === 1 && Date.now() - lastShot > 480) sendFrame(); }, 250);
  window.DS.frameDart = (label) => { pendingDart = label; setTimeout(sendFrame, 300); };

  // ---------- Turniere gegen Fremde ----------
  let tlistCache = null, tlistTimer = null;
  const fmtText = (f) => `${f.startScore} · ${f.doubleOut ? 'Double-Out' : 'Single-Out'} · ${f.legs === 1 ? '1 Leg' : 'Best of ' + (f.legs * 2 - 1)}`;
  const mmss = (ms) => { const t = Math.max(0, Math.round(ms / 1000)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
  function renderTList() {
    const el = $('#t-list');
    if (!tlistCache) { el.innerHTML = '<p class="muted">Lade Turniere …</p>'; return; }
    el.innerHTML = tlistCache.map((f) => {
      const mine = tourn && tourn.fmt === f.fmt && tourn.status !== 'done';
      const st = f.startsAt ? `Start in ${mmss(f.startsAt - Date.now())}` : f.waiting ? `${f.waiting}/${f.size} warten` : 'Sei der Erste!';
      return `<div class="t-card">
        <div class="t-card-head"><b>${esc(f.title)}</b><span class="t-size">${f.size} Spieler</span></div>
        <div class="t-fmt">${fmtText(f)}</div>
        <div class="t-meter"><i style="width:${Math.round((f.waiting / f.size) * 100)}%"></i></div>
        <div class="t-foot"><span>${st}${f.running ? ` · ${f.running} läuft gerade` : ''}</span>
          <button class="btn ${mine ? '' : 'cta'}" data-fmt="${f.fmt}">${mine ? 'Zum Turnier' : 'Mitmachen'}</button></div>
      </div>`;
    }).join('');
  }
  $('#t-list').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-fmt]');
    if (!b) return;
    if (tourn && tourn.fmt === b.dataset.fmt && tourn.status !== 'done') { renderTLobby(); show('tlobby'); return; }
    if (tourn && tourn.status !== 'done') return toast('Du bist schon in einem Turnier.');
    if (!requireAccount('Turniere', () => $('#go-tourn').click())) return;
    if (camMissing()) return camCheck(() => b.click());
    if (!(await goOnline())) return;
    if (tourn && tourn.status === 'done') leaveTourn(false);
    send({ t: 'tjoin', fmt: b.dataset.fmt, name: settings.name || (window.Account.user && window.Account.user.name) });
  });
  // Wochenturnier: Check-in (öffnet 15 Minuten vor Beginn)
  window.DS.joinWeekly = async () => {
    if (tourn && tourn.fmt === 'weekly' && tourn.status !== 'done') { renderTLobby(); show('tlobby'); return; }
    if (tourn && tourn.status !== 'done') return toast('Du bist schon in einem anderen Turnier.');
    if (!requireAccount('Turniere', () => $('#go-tourn').click())) return;
    if (camMissing()) return camCheck(() => window.DS.joinWeekly());
    if (!(await goOnline())) return;
    if (tourn && tourn.status === 'done') leaveTourn(false);
    send({ t: 'tjoin', fmt: 'weekly', name: settings.name || (window.Account.user && window.Account.user.name) });
  };
  $('#go-tourn').onclick = async () => {
    if (!requireAccount('Turniere', () => $('#go-tourn').click())) return;
    if (tourn && tourn.status !== 'done') { renderTLobby(); show('tlobby'); return; }
    renderTList(); show('tourn'); fairNotice();
    if (!(await goOnline())) return;
    send({ t: 'tlist' });
  };
  setInterval(() => {
    if (screen === 'tourn' && ws && ws.readyState === 1) send({ t: 'tlist' }, true);
    if (screen === 'tlobby' && tourn && (tourn.status === 'starting' || tourn.status === 'lobby')) renderTLobby();
    if (screen === 'tourn') emitNet('tourscreen');
  }, 3000);
  setInterval(() => { if (screen === 'tlobby' && tourn && tourn.status === 'starting') renderTLobby(); if (screen === 'tourn' && tlistCache && tlistCache.some((f) => f.startsAt)) renderTList(); }, 1000);
  function tournTile() {
    $('#tourn-tile-status').textContent = tourn && tourn.status !== 'done' ? `Du bist dabei: ${tourn.title}` : 'Gegen Spieler aus aller Welt';
  }
  hooks.home.push(tournTile);
  $('#tl-leave').onclick = () => {
    if (tourn && tourn.status === 'running' && !tourn.players.find((p) => p.id === tId).out && !confirm('Turnier wirklich verlassen? Dein laufendes oder nächstes Match zählt dann als verloren.')) return;
    leaveTourn(false); goHome(true);
  };
  $('#tl-play').onclick = () => { if (room && game) show('game'); };
  $('#b-tree').onclick = () => { renderTLobby(); show('tlobby'); };

  function leaveTourn(silent) {
    if (!silent) send({ t: 'tleave' }, true);
    sessionStorage.removeItem('ds.tourn');
    tourn = null; tId = null;
    if (mode === 'tourn') mode = null;
    tournTile();
  }

  const roundName = (r, n) => (r === n - 1 ? 'Finale' : r === n - 2 ? 'Halbfinale' : r === n - 3 ? 'Viertelfinale' : 'Runde ' + (r + 1));
  function renderTLobby() {
    if (!tourn) return;
    const T = tourn;
    const nm = (id) => { const p = T.players.find((x) => x.id === id); return p ? p.name : ''; };
    $('#tl-title').textContent = T.status === 'done' ? 'Turnier beendet' : T.title;
    $('#tl-mode').textContent = fmtText({ ...T.opts, legs: T.opts.legs });
    let st = '';
    if (T.status === 'lobby' && T.fmt === 'weekly') {
      st = `<div class="tl-info live">Check-in läuft: <b>${T.players.length}</b> Spieler da. Das Wochenturnier startet in <b>${mmss((T.startsAt || Date.now()) - Date.now())}</b> – Kamera bereit machen und hier bleiben!</div>`;
    } else if (T.status === 'lobby') {
      const minP = { 4: 3, 8: 4, 16: 6 }[T.size] || 2;
      st = `<div class="tl-info"><b>${T.players.length}/${T.size}</b> Spieler da. Start, sobald das Feld voll ist${T.waitUntil ? ` – spätestens in ${mmss(T.waitUntil - Date.now())}, wenn mindestens ${minP} dabei sind` : ''}.</div>`;
    } else if (T.status === 'starting') {
      st = `<div class="tl-info live">Turnier startet in <b>${mmss((T.startsAt || Date.now()) - Date.now())}</b> – Kamera bereit?</div>`;
    } else if (T.status === 'running') {
      const me = T.players.find((p) => p.id === tId);
      const mine = T.rounds.flat().find((m) => (m.a === tId || m.b === tId) && m.status !== 'bye' && m.status !== 'done');
      st = me && me.out ? `<div class="tl-info">Du bist ausgeschieden – schau zu, wie es weitergeht.</div>`
        : mine && mine.status === 'live' ? `<div class="tl-info live">Dein Match läuft: gegen ${esc(nm(mine.a === tId ? mine.b : mine.a))}</div>`
        : `<div class="tl-info">Warte auf deinen nächsten Gegner …</div>`;
    } else if (T.status === 'done' && T.cancelled) {
      st = `<div class="tl-info">Zu wenige Spieler beim Check-in – das Wochenturnier fällt diese Woche aus. Nächsten Samstag wieder!</div>`;
    } else if (T.status === 'done') {
      st = `<div class="tl-champ"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4zM7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4"/></svg><small>Turniersieger</small><b>${esc(nm(T.champion))}</b>${T.champion === tId ? '<span>Glückwunsch! 🏆</span>' : ''}</div>`;
    }
    $('#tl-status').innerHTML = st;
    $('#tl-count').textContent = T.fmt === 'weekly' ? `(${T.players.length})` : `(${T.players.length}/${T.size})`;
    $('#tl-players').innerHTML = T.players.map((p) => `<li><span>${esc(p.name)}${p.id === tId ? ' <span class="muted">(du)</span>' : ''}</span>${p.online ? '' : '<span class="off">offline</span>'}</li>`).join('');
    $('#tl-players-panel').classList.toggle('hidden', T.status === 'running' || T.status === 'done');
    const R = T.rounds.length;
    $('#tl-bracket').innerHTML = R ? T.rounds.map((round, r) => `<div class="b-round"><div class="b-title">${roundName(r, R)}</div>${round.map((m) => {
      const row = (pid, legs, sc) => {
        const cls = [pid === tId ? 'me' : '', m.winner && pid === m.winner ? 'win' : '', m.winner && pid && pid !== m.winner ? 'lose' : ''].join(' ');
        const turn = m.status === 'live' && m.live && m.live.turn === pid;
        return `<div class="b-p ${cls}"><span class="b-n">${pid ? esc(nm(pid)) : m.status === 'bye' ? '<i>Freilos</i>' : '<i>offen</i>'}${turn ? '<i class="b-turn"></i>' : ''}</span>${m.status === 'live' && sc != null ? `<span class="b-sc">${sc}</span>` : ''}<span class="b-l">${m.status === 'bye' || (m.status !== 'done' && T.opts.legs === 1) ? '' : legs}</span></div>`;
      };
      return `<div class="b-m ${m.status}">${m.status === 'live' ? '<span class="b-live">live</span>' : m.walk ? `<span class="b-live walk">${esc(m.walk)}</span>` : ''}${row(m.a, m.legsA, m.live && m.live.a)}${row(m.b, m.legsB, m.live && m.live.b)}</div>`;
    }).join('')}</div>`).join('') : '';
    $('#tl-bracket').classList.toggle('hidden', !R);
    $('#tl-play').classList.toggle('hidden', !(room && room.tourn && game));
    $('#tl-leave').textContent = T.status === 'done' ? 'Zur Startseite' : 'Turnier verlassen';
  }

  // ---------- Navigation ----------
  function goHome(force) {
    if (!force && game && !game.finished && (mode === 'online' || mode === 'local')) {
      const quickOrT = mode === 'online' && room && room.kind !== 'friends';
      if (!confirm(mode === 'online' ? (quickOrT ? 'Spiel verlassen? Das zählt als Aufgabe.' : 'Raum verlassen?') : 'Zur Startseite? (Das Spiel wird gespeichert.)')) return;
    }
    if (tourn) {
      // Turnier läuft weiter im Hintergrund – nur verlassen, wenn es vorbei ist
      if (tourn.status === 'done') leaveTourn(false);
    }
    if (queueing) { send({ t: 'quickcancel' }, true); queueing = null; }
    if (mode === 'online' && !(room && room.tourn)) leaveOnline();
    if (mode === 'local' && game) LS.set('ds.localGame', game);
    if (!(room && room.tourn)) { mode = tourn ? 'tourn' : null; game = null; }
    lsess = null;
    detector.phase = 'idle';
    renderHome();
    show('home');
  }
  // Home-Taste (oben Mitte und Logo): Spielstand bzw. Lektion wird gespeichert, ohne Nachfrage zur Startseite.
  // Nur ein laufendes Online-Spiel fragt nach (Verlassen zählt dort als Aufgabe).
  function homeButton() {
    if ($('#dlg-win').open) $('#dlg-win').close();
    if ($('#dlg-learn').open) $('#dlg-learn').close();
    if (mode === 'learn' && lsess && !lsess.st.finished) {
      saveLearnRun();
      if (lsess.rounds.length || lsess.cur.length) toast('Lektion gespeichert – auf der Startseite geht es weiter');
    }
    const savedLocal = mode === 'local' && game && !game.finished;
    goHome(mode === 'local');
    if (savedLocal) toast('Spiel gespeichert – „Weiterspielen“ setzt es fort');
  }
  window.DS.homeButton = homeButton;
  $('#btn-home').onclick = homeButton;
  $('#btn-homec').onclick = homeButton;

  function renderHome() {
    hooks.home.forEach((fn) => fn());
    const saved = LS.get('ds.localGame', null);
    let btn = $('#go-resume');
    if (saved && !saved.finished && saved.players) {
      if (!btn) {
        btn = document.createElement('button');
        btn.id = 'go-resume';
        btn.className = 'resume';
        $('#screen-home').prepend(btn);
        btn.onclick = () => { game = LS.get('ds.localGame', null); if (game) startGameView('local'); };
      }
      btn.innerHTML = `<span class="r-label">Weiterspielen</span><span class="r-scores">${saved.players.map((p) => `<span><small>${esc(p.name)}</small><b>${p.score}</b></span>`).join('')}</span>`;
    } else if (btn) btn.remove();
    // Lektion unterbrochen? -> fortsetzen
    const lr = LS.get('ds.learnRun', null), lrL = lr && Learn.byId[lr.id];
    let lb = $('#go-lresume');
    if (lrL) {
      if (!lb) { lb = document.createElement('button'); lb.id = 'go-lresume'; lb.className = 'resume'; $('#screen-home').prepend(lb); lb.onclick = () => { if (requireAccount('den Lernpfad', resumeLesson)) resumeLesson(); }; }
      const tmp = Learn.create(lr.id); tmp.rounds = lr.rounds || []; tmp.cur = lr.cur || []; Learn.replay(tmp);
      lb.innerHTML = `<span class="r-label">Lektion fortsetzen</span><span class="r-scores"><span><small>${esc(lrL.title)}</small><b>${Math.round(tmp.st.progress * 100)} %</b></span></span>`;
    } else if (lb) lb.remove();
    // Turnier läuft im Hintergrund? -> zurück zum Turnier
    let tb = $('#go-tback');
    if (tourn && tourn.status !== 'done') {
      if (!tb) { tb = document.createElement('button'); tb.id = 'go-tback'; tb.className = 'resume'; $('#screen-home').prepend(tb); tb.onclick = () => { if (room && room.tourn && game) show('game'); else { renderTLobby(); show('tlobby'); } }; }
      tb.innerHTML = `<span class="r-label">Zurück zum Turnier</span><span class="r-scores"><span><small>${esc(tourn.title)}</small><b>${tourn.status === 'running' ? 'läuft' : tourn.players.length + '/' + tourn.size}</b></span></span>`;
    } else if (tb) tb.remove();
    // Schnellstart
    $$('#quick-mode button').forEach((b) => b.classList.toggle('on', Number(b.dataset.v) === settings.startScore));
    const me = settings.mePlayer ?? 0, acc = window.Account && window.Account.user;
    $('#quick-players').innerHTML = localNames.map((n, i) => {
      const name = acc && i === me && /^Spieler \d+$/.test(n) ? acc.name.split(' ')[0] : n;
      return `<span class="pchip ${i === me ? 'me' : ''}">${esc(name)}</span>`;
    }).join('') + `<button class="pchip add" id="quick-add" aria-label="Spieler hinzufügen">+</button>`;
    $('#quick-add').onclick = () => $('#go-local').click();
    $('#home-title').textContent = `Neues Spiel${settings.doubleOut === false ? ', Single-Out' : ''}`;
    // Kamera-Status
    const cal = LS.get('ds.cal', null), q = LS.get('ds.calq', null);
    const labels = ['grob', 'ok', 'gut', 'sehr gut'];
    $('#cam-tile-status').innerHTML = cal && cal.pts ? `<i class="sdot ok"></i>Kalibriert${q != null ? ', Genauigkeit ' + labels[q] : ''}` : '<i class="sdot"></i>Noch nicht eingerichtet';
  }
  $('#quick-mode').onclick = (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    settings.startScore = Number(b.dataset.v); saveSettings(); renderHome();
  };
  $('#quick-start').onclick = () => $('#start-local').click();

  $('#go-local').onclick = () => { renderLocalPlayers(); renderGameSettings($('#local-settings'), true); show('local'); };
  $('#go-online').onclick = () => {
    if (!requireAccount('Online-Spiele', () => $('#go-online').click())) return;
    const A = window.Account;
    $('#on-name').value = settings.name || (A && A.user ? A.user.name.split(' ')[0].slice(0, 16) : '');
    show('online');
    fairNotice();
  };
  // Fairness-Hinweis bei jedem Betreten von Online- und Turniermodus
  function fairNotice() {
    const d = $('#dlg-fair'); if (d && !d.open) d.showModal();
  }
  $('#go-cam').onclick = async () => { mode = 'test'; testHits = []; renderTestHits(); show('cam'); if (await camOn()) detector.startTurn(); };
  window.DS.camOn = () => camOn();
  window.DS.camOff = () => camOff();
  window.DS.detector = detector;
  window.DS.setMode = (m) => { mode = m; };
  window.DS.isStreaming = () => !!stream;
  window.DS.setCamStatus = (t) => setCamStatus(t);

  // ---------- Start ----------
  updateTouch();
  renderHome();
  show('home');
  hooks.show.push(() => renderVoiceBtns());
  hooks.show.push((n) => window.Music && window.Music.screen(n));
  window.addEventListener('speechchange', renderVoiceBtns);
  renderVoiceBtns();
  const params = new URLSearchParams(location.search);
  const inviteCode = params.get('raum');
  const whenAccountReady = (fn) => {
    const A = window.Account;
    if (A && A.ready) return fn();
    const h = () => { window.removeEventListener('account', h); fn(); };
    window.addEventListener('account', h);
  };
  if (params.get('turnier')) {
    history.replaceState(null, '', location.pathname);
    whenAccountReady(() => $('#go-tourn').click());
  } else if (sessionStorage.getItem('ds.tourn')) {
    mode = 'tourn';
    whenAccountReady(() => reconnect());
  } else if (inviteCode) {
    $('#on-name').value = settings.name || '';
    $('#on-code').value = inviteCode.toUpperCase().slice(0, 4);
    history.replaceState(null, '', location.pathname);
    whenAccountReady(() => { if (requireAccount('Online-Spiele', () => { $('#go-online').click(); $('#on-code').value = inviteCode.toUpperCase().slice(0, 4); })) { $('#go-online').click(); $('#on-code').value = inviteCode.toUpperCase().slice(0, 4); } });
  } else if (sessionStorage.getItem('ds.online')) {
    mode = 'online';
    room = { code: JSON.parse(sessionStorage.getItem('ds.online')).code, players: [] };
    whenAccountReady(() => reconnect());
  }
})();
