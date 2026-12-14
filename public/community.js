// Gemeinschaft (Browser): Verbindung halten, Spielzeit melden, Trophäen, Dartclub mit Chat, Darts-Profil,
// Wochenturnier, Spielerprofile, Hinweise auf der Startseite und „Problem melden“.
(() => {
  'use strict';
  const DS = window.DS;
  const $ = (s) => document.querySelector(s);
  const esc = DS.esc, LS = DS.LS, net = DS.net;
  const acct = () => window.Account || {};
  const me = { profile: null, club: undefined, weekly: null, cfg: null, top: null };
  const waiters = {};
  const wait = (t, ms = 6000) => new Promise((res) => { (waiters[t] || (waiters[t] = [])).push(res); setTimeout(() => res(null), ms); });
  const resolveWait = (t, v) => { const w = waiters[t]; waiters[t] = []; (w || []).forEach((f) => f(v)); };

  // ---------- Fehler mitschreiben (für „Problem melden“) ----------
  const errors = [];
  const keepErr = (s) => { errors.push(new Date().toLocaleTimeString('de-AT') + ' ' + String(s).slice(0, 300)); if (errors.length > 15) errors.shift(); };
  window.addEventListener('error', (e) => keepErr((e.message || 'Fehler') + (e.filename ? ' @' + e.filename.split('/').pop() + ':' + e.lineno : '')));
  window.addEventListener('unhandledrejection', (e) => keepErr('Promise: ' + ((e.reason && e.reason.message) || e.reason)));
  const origErr = console.error.bind(console);
  console.error = (...a) => { keepErr(a.map((x) => (x && x.message) || String(x)).join(' ')); origErr(...a); };

  // ---------- Verbindung & Spielzeit ----------
  let device = LS.get('ds.device', null);
  if (!device) { device = Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(16).padStart(2, '0')).join(''); LS.set('ds.device', device); }
  const send = (m) => { if (net.open) net.send(m); };
  net.keep.add('app');
  net.on('open', () => send({ t: 'hello', device, screen: DS.screen }));
  setTimeout(() => net.connect().catch(() => {}), 1200); // nach dem Laden, damit die Seite schnell startet

  function currentMode() {
    const g = DS.game;
    if (DS.screen === 'learnplay') return 'learn';
    if (!g) return null;
    if (DS.mode === 'online' && DS.room) return DS.room.kind === 'tourn' ? (DS.tourn && DS.tourn.fmt === 'weekly' ? 'weekly' : 'tourn') : DS.room.kind;
    if (DS.mode === 'local') return g.bots ? 'bot' : 'local';
    return DS.mode;
  }
  setInterval(() => {
    if (document.hidden) return;
    const playing = (DS.screen === 'game' && DS.game && !DS.game.finished) || DS.screen === 'learnplay';
    send({ t: 'activity', screen: DS.screen, mode: currentMode(), playing });
  }, 60e3);
  DS.onGameRecorded = (mode) => {
    send({ t: 'gamedone', mode });
    const s = DS.statsSummary && DS.statsSummary();
    if (s && acct().user) send({ t: 'statsync', stats: s });
  };
  DS.hooks.learn.push((ls) => { if (ls && ls.st.finished && !ls._reported) { ls._reported = true; send({ t: 'gamedone', mode: 'learn' }); } });

  // ---------- Nachrichten vom Server ----------
  net.on('me', (m) => { me.profile = m.me; if (DS.onMyProfile) DS.onMyProfile(m.me); renderHomeBanner(); if (DS.screen === 'profile') renderProfile($('#pf-community')); });
  net.on('trophies', (m) => {
    if (me.profile) { me.profile.trophies = m.total; me.profile.league = m.league; me.profile.leagueIcon = m.leagueIcon; }
    const up = m.delta > 0;
    DS.lastTrophy = { delta: m.delta, total: m.total, at: Date.now() };
    DS.toast(m.delta ? `${up ? '+' : '−'}${Math.abs(m.delta)} 🏆  ·  jetzt ${m.total} Trophäen (${m.leagueIcon} ${m.league})` : `Niederlage – deine Trophäen bleiben bei ${m.total} (weniger als 0 geht nicht)`, 5000);
    const box = $('#win-trophies');
    if (box) { box.textContent = `${up ? '+' : '−'}${Math.abs(m.delta)} 🏆 · ${m.total} Trophäen`; box.className = 'win-trophies ' + (up ? 'up' : 'down'); }
  });
  net.on('club', (m) => {
    me.club = m.club;
    if ('req' in m) me.clubReq = m.req;
    if (m.club) me.clubReq = null;
    if (m.kicked) DS.toast('Du wurdest aus dem Club entfernt.');
    if (m.joined && m.club) DS.toast(`Willkommen im Club „${m.club.name}“! 🎉`, 5000);
    if (m.declined) DS.toast(`Deine Anfrage bei „${m.declined}“ wurde abgelehnt.`, 5000);
    resolveWait('club', m.club);
    if (DS.screen === 'club') renderClub();
  });
  net.on('clublist', (m) => { clubDir = m.clubs || []; if (DS.screen === 'club' && !me.club) renderClubDir(); });
  net.on('clubreqnew', (m) => { DS.toast(`🔔 ${m.from} möchte deinem Club beitreten – unter Mitglieder annehmen.`, 6000); });
  net.on('clubmsg', (m) => {
    if (!me.club) return;
    me.club.chat.push(m.msg);
    if (me.club.chat.length > 120) me.club.chat.shift();
    if (DS.screen === 'club' && clubTab === 'chat') appendMsg(m.msg, true);
    else if (m.msg.uid !== (acct().user && acct().user.uid)) { unread++; badge(); }
  });
  net.on('weekly', (m) => { me.weekly = m.weekly; resolveWait('weekly', m.weekly); renderWeekly(); renderHomeBanner(); });
  net.on('profile', (m) => resolveWait('profile', m.profile));
  net.on('trophytop', (m) => resolveWait('trophytop', m.list));
  net.on('tourscreen', () => { if (!me.weekly || Date.now() - lastWeeklyAsk > 20e3) askWeekly(); else renderWeekly(); });
  let lastWeeklyAsk = 0;
  function askWeekly() { lastWeeklyAsk = Date.now(); send({ t: 'weekly' }); }
  net.on('open', () => { askWeekly(); if (acct().user) setTimeout(() => send({ t: 'clubget' }), 800); });
  window.addEventListener('account', () => setTimeout(() => { if (net.open) { if (acct().user) send({ t: 'clubget' }); askWeekly(); } }, 1500));

  async function ensure() {
    if (!net.open) { try { await net.connect(); } catch (_) { DS.toast('Keine Verbindung zum Server'); return false; } }
    if (acct().user && !net.authed) await net.ensureAuth();
    return true;
  }

  // ---------- Startseite: Gratis-Woche, Ankündigung, Wochenturnier ----------
  fetch('/api/config').then((r) => r.json()).then((c) => { me.cfg = c; DS.camRequired = c.camRequired !== false; renderHomeBanner(); }).catch(() => {});
  const fmtDay = (d) => new Date(d + 'T12:00:00').toLocaleDateString('de-AT', { weekday: 'short', day: 'numeric', month: 'numeric' });
  function untilText(ms) {
    if (ms <= 0) return 'jetzt';
    const m = Math.round(ms / 60e3);
    if (m < 60) return `in ${m} min`;
    const h = Math.floor(m / 60);
    if (h < 24) return `in ${h} h ${m % 60} min`;
    return `in ${Math.floor(h / 24)} Tagen`;
  }
  function renderHomeBanner() {
    const el = $('#home-banner');
    if (!el) return;
    const parts = [];
    const c = me.cfg || {};
    if (c.freeUntil && new Date(c.freeUntil + 'T23:59:59') > new Date()) parts.push(`<div class="hb free"><span>🎁</span><div><b>Gratis-Testwoche</b><small>Unbegrenzt Dartcoins bis ${esc(fmtDay(c.freeUntil))} – probier alles aus!</small></div></div>`);
    if (c.announce) parts.push(`<div class="hb ann"><span>📣</span><div><small>${esc(c.announce)}</small></div></div>`);
    const w = me.weekly;
    if (w) {
      const now = Date.now(), checkin = now >= w.checkinAt && now < w.startsAt;
      if (checkin && w.me) parts.push(`<div class="hb live"><span>🏆</span><div><b>Wochenturnier: Check-in läuft!</b><small>Start ${untilText(w.startsAt - now)} – jetzt einchecken.</small></div><button class="btn cta" data-hb="checkin">Einchecken</button></div>`);
      else if (now < w.startsAt && w.startsAt - now < 3 * 86400e3) parts.push(`<div class="hb"><span>🏆</span><div><b>Wochenturnier Samstag 17:00</b><small>${w.me ? 'Du bist angemeldet ✓ · ' : ''}Start ${untilText(w.startsAt - now)} · ${w.registered} angemeldet</small></div><button class="btn ${w.me ? '' : 'cta'}" data-hb="weekly">${w.me ? 'Details' : 'Anmelden'}</button></div>`);
    }
    const p = me.profile;
    if (p) parts.push(`<div class="hb trophy" data-hb="rank"><span>${esc(p.leagueIcon)}</span><div><b>🏆 ${p.trophies} Trophäen</b><small>Liga ${esc(p.league)} · ${p.won} Siege online</small></div></div>`);
    el.innerHTML = parts.join('');
    el.classList.toggle('hidden', !parts.length);
  }
  $('#home-banner').addEventListener('click', (e) => {
    const b = e.target.closest('[data-hb]');
    if (!b) return;
    const k = b.dataset.hb;
    if (k === 'checkin') DS.joinWeekly();
    else if (k === 'weekly') $('#go-tourn').click();
    else if (k === 'rank') { DS.show('rank'); document.querySelector('#tabbar [data-tab="rank"]').click(); }
  });
  DS.hooks.home.push(() => renderHomeBanner());
  setInterval(() => { if (DS.screen === 'home') renderHomeBanner(); }, 30e3);

  // ---------- Wochenturnier (Turnier-Seite) ----------
  function renderWeekly() {
    const el = $('#t-weekly');
    if (!el) return;
    const w = me.weekly;
    if (!w) { el.innerHTML = ''; return; }
    const now = Date.now();
    const when = new Date(w.startsAt).toLocaleString('de-AT', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
    const checkin = now >= w.checkinAt && now < w.startsAt;
    const running = w.live && (w.live.status === 'running' || (now >= w.startsAt && w.live.status !== 'done'));
    let action = '';
    if (running) action = '<span class="muted">Läuft gerade</span>';
    else if (checkin) action = w.me ? '<button class="btn cta" data-w="checkin">Jetzt einchecken</button>' : '<span class="muted">Anmeldung geschlossen</span>';
    else if (now < w.checkinAt) action = w.me ? '<button class="btn" data-w="unreg">Abmelden</button>' : '<button class="btn cta" data-w="reg">Anmelden</button>';
    el.innerHTML = `<div class="t-card weekly-card">
      <div class="t-card-head"><b>🏆 Wochenturnier</b><span class="t-size">jeden Samstag 17:00</span></div>
      <div class="t-fmt">501 · Double-Out · Best of 3 · alle angemeldeten Spieler · K.-o.-System</div>
      <p class="wk-when"><b>${esc(when)}</b><br><span class="muted">${running ? 'Das Turnier läuft.' : checkin ? `Check-in läuft – Start ${untilText(w.startsAt - now)}` : `Start ${untilText(w.startsAt - now)} · Check-in öffnet 15 Minuten vorher`}</span></p>
      <div class="t-foot"><span>${w.registered} angemeldet${w.me ? ' · <b>du bist dabei ✓</b>' : ''}${w.last ? ` · Letzter Sieger: <b>${esc(w.last.name)}</b>` : ''}</span>${action}</div>
      ${w.me && !checkin && !running ? '<p class="muted small">Sei am Samstag ab 16:45 online und tippe auf „Jetzt einchecken“ – wer nicht eincheckt, ist nicht dabei.</p>' : ''}
    </div>`;
  }
  $('#t-weekly').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-w]');
    if (!b) return;
    if (!DS.requireAccount('das Wochenturnier', () => $('#go-tourn').click())) return;
    if (!(await ensure())) return;
    if (b.dataset.w === 'checkin') return DS.joinWeekly();
    send({ t: b.dataset.w === 'reg' ? 'weeklyreg' : 'weeklyunreg' });
    const w = await wait('weekly');
    if (w) DS.toast(w.me ? 'Angemeldet ✓ – Samstag 17:00, Check-in ab 16:45' : 'Abgemeldet');
  });

  // ---------- Trophäen-Rangliste ----------
  async function trophyTop() {
    if (!(await ensure())) throw new Error('Keine Verbindung zum Server');
    send({ t: 'trophytop' });
    const list = await wait('trophytop');
    if (!list) throw new Error('Rangliste gerade nicht erreichbar');
    return list.map((r) => ({ ...r, league: leagueName(r.trophies) }));
  }
  const LEAGUES = [[0, 'Holz'], [300, 'Bronze'], [800, 'Silber'], [1500, 'Gold'], [2500, 'Platin'], [4000, 'Diamant'], [6000, 'Champion']];
  const leagueName = (t) => { let n = 'Holz'; for (const [min, name] of LEAGUES) if (t >= min) n = name; return n; };

  // ---------- Spielerprofil (Dialog) ----------
  function dartsText(d) {
    if (!d) return '';
    return [d.brand, d.model, d.weight ? d.weight + ' g' : '', d.material].filter(Boolean).map(esc).join(' · ') + (d.shaft || d.flight ? `<br><span class="muted small">${[d.shaft && 'Schaft: ' + esc(d.shaft), d.flight && 'Flight: ' + esc(d.flight)].filter(Boolean).join(' · ')}</span>` : '') + (d.note ? `<br><span class="muted small">${esc(d.note)}</span>` : '');
  }
  async function showPlayer(uid) {
    if (!uid) return;
    if (!(await ensure())) return;
    send({ t: 'profile', uid });
    const p = await wait('profile');
    if (!p) return DS.toast('Profil nicht gefunden.');
    const s = p.stats;
    $('#player-body').innerHTML = `<div class="pp-head"><span class="avatar big">${DS.avatarHTML ? DS.avatarHTML(p) : esc((p.name || '?').slice(0, 1).toUpperCase())}</span><div><h3>${esc(p.name)}</h3><span class="muted">${esc(p.leagueIcon)} ${esc(p.league)} · 🏆 ${p.trophies}${p.club ? ' · ' + esc(p.club.name) : ''}</span></div></div>
      <div class="figures pp-fig"><div><b>${s ? s.avg.toFixed(1).replace('.', ',') : '–'}</b><span>Average</span></div><div><b>${p.won}/${p.won + p.lost}</b><span>Online-Siege</span></div><div><b>${s ? s.t180 : 0}</b><span>180er</span></div><div><b>${s && s.bestCheckout ? s.bestCheckout : '–'}</b><span>Höchstes Finish</span></div></div>
      <h4>Darts</h4><p>${p.darts ? dartsText(p.darts) : '<span class="muted">Noch keine Darts eingetragen.</span>'}</p>
      ${p.weeklyWins ? `<p>🏆 ${p.weeklyWins}× Wochenturnier gewonnen</p>` : ''}
      <p class="muted small">Dabei seit ${p.since ? new Date(p.since).toLocaleDateString('de-AT') : '–'} · ${Math.round(p.minutes / 60)} h gespielt</p>`;
    const mine = acct().user && acct().user.uid === p.uid;
    $('#pp-report').classList.toggle('hidden', !!mine);
    $('#pp-report').onclick = () => {
      $('#dlg-player').close();
      // spielt der Spieler gerade gegen mich? Dann mit Kamerabildern und Spielverlauf melden
      const room = DS.room, game = DS.game;
      const rp = DS.mode === 'online' && DS.screen === 'game' && room && room.players && room.players.find((x) => x.uid === p.uid && x.id !== DS.myId);
      if (rp && game && game.players.some((x) => x.id === rp.id) && DS.reportOpponent) DS.reportOpponent(rp.id);
      else reportPlayer({ uid: p.uid, name: p.name });
    };
    $('#dlg-player').showModal();
  }
  document.addEventListener('click', (e) => {
    const n = e.target.closest('#scoreboard .nm[data-uid], [data-profile]');
    if (n) showPlayer(n.dataset.uid || n.dataset.profile);
  });

  // ---------- Profil: Trophäen & meine Darts ----------
  function renderProfile(el) {
    if (!el) return;
    const p = me.profile;
    const d = (p && p.darts) || {};
    el.innerHTML = `<section class="panel trophy-card">
        <div class="tc-main"><span class="tc-icon">${p ? esc(p.leagueIcon) : '🪵'}</span><div><b>🏆 ${p ? p.trophies : 0} Trophäen</b><small>Liga ${p ? esc(p.league) : 'Holz'} · Rekord ${p ? p.best : 0} · ${p ? p.won : 0} Siege / ${p ? p.lost : 0} Niederlagen online</small></div></div>
        <p class="muted small">Online gegen Zufallsgegner: Sieg <b>+50</b>, Niederlage <b>−40</b>. Ligen: Holz, Bronze (300), Silber (800), Gold (1500), Platin (2500), Diamant (4000), Champion (6000).</p>
      </section>
      <section class="panel">
        <h3>Meine Darts</h3>
        <p class="muted small">Andere Spieler sehen in deinem Profil und im Club, mit welchen Darts du spielst.</p>
        <form id="darts-form" class="darts-form">
          <label>Hersteller<input name="brand" maxlength="30" placeholder="z. B. Target" value="${esc(d.brand || '')}"></label>
          <label>Modell<input name="model" maxlength="40" placeholder="z. B. Phil Taylor Power 9Five" value="${esc(d.model || '')}"></label>
          <label>Gewicht (g)<input name="weight" type="number" min="10" max="60" step="0.5" placeholder="22" value="${d.weight || ''}"></label>
          <label>Material<input name="material" maxlength="30" placeholder="z. B. 90 % Tungsten" value="${esc(d.material || '')}"></label>
          <label>Schaft<input name="shaft" maxlength="30" placeholder="z. B. Carbon, kurz" value="${esc(d.shaft || '')}"></label>
          <label>Flight<input name="flight" maxlength="30" placeholder="z. B. Standard" value="${esc(d.flight || '')}"></label>
          <label class="full">Notiz<input name="note" maxlength="120" placeholder="z. B. Lieblings-Setup fürs Training" value="${esc(d.note || '')}"></label>
          <button class="btn cta" type="submit">Darts speichern</button>
        </form>
      </section>`;
    $('#darts-form').onsubmit = async (e) => {
      e.preventDefault();
      if (!(await ensure())) return;
      const f = new FormData(e.target);
      send({ t: 'setdarts', darts: Object.fromEntries(f.entries()) });
      DS.toast('Darts gespeichert ✓');
    };
  }

  // ---------- Dartclub ----------
  let clubTab = 'chat', unread = 0;
  function badge() {
    const b = document.querySelector('#tabbar [data-tab="club"]');
    if (b) b.dataset.badge = unread ? String(Math.min(unread, 99)) : '';
  }
  async function renderClub() {
    const body = $('#club-body');
    if (!acct().user) {
      body.innerHTML = `<div class="empty"><h3>Dartclub</h3><p>Gründe mit deinen Freunden einen Club: gemeinsamer Chat, eure Statistiken im Vergleich und wer wie viel spielt.</p><button class="btn cta" id="cl-login">Anmelden</button></div>`;
      $('#cl-login').onclick = () => DS.requireAccount('den Dartclub', () => { DS.show('club'); renderClub(); });
      return;
    }
    if (me.club === undefined) {
      body.innerHTML = '<div class="loading">Lade Club …</div>';
      if (!(await ensure())) { body.innerHTML = '<div class="empty"><h3>Keine Verbindung</h3><p>Bitte später noch einmal.</p></div>'; return; }
      send({ t: 'clubget' });
      const c = await wait('club');
      if (c === null && me.club === undefined) me.club = null;
    }
    const c = me.club;
    $('#club-title').textContent = c ? c.name : 'Dartclub';
    if (!c) {
      const req = me.clubReq;
      body.innerHTML = `${req ? `<section class="panel club-req"><p>⏳ Deine Beitrittsanfrage bei <b>${esc(req.name)}</b> wartet auf den Club-Chef.</p><button class="btn ghost small" id="cl-reqcancel">Anfrage zurückziehen</button></section>` : ''}
        <section class="panel"><h3>Clubs entdecken</h3>
          <p class="muted small">Beitreten mit dem Einladungscode des Clubs – oder schick dem Club-Chef eine Anfrage.</p>
          <input id="cl-search" class="cl-search" maxlength="30" placeholder="🔍 Club suchen …" autocomplete="off">
          <div id="cl-dir" class="cl-dir"><div class="loading">Lade Clubs …</div></div></section>
        <section class="panel"><h3>Mit Code beitreten</h3><form id="cl-join" class="row"><input id="cl-code" maxlength="6" class="code-input" placeholder="CODE" autocapitalize="characters" required><button class="btn" type="submit">Beitreten</button></form></section>
        <section class="panel"><h3>Club gründen</h3>
          <p class="muted small">Du wirst Club-Chef und bekommst einen Einladungscode für deine Freunde (bis zu 50 Mitglieder).</p>
          <form id="cl-create" class="form"><input id="cl-name" maxlength="30" placeholder="Clubname, z. B. Triple Trouble" required minlength="3"><input id="cl-desc" maxlength="200" placeholder="Beschreibung (freiwillig)"><button class="btn cta wide" type="submit">Club gründen</button></form></section>`;
      $('#cl-create').onsubmit = (e) => { e.preventDefault(); send({ t: 'clubcreate', name: $('#cl-name').value, desc: $('#cl-desc').value }); };
      $('#cl-join').onsubmit = (e) => { e.preventDefault(); send({ t: 'clubjoin', code: $('#cl-code').value }); };
      const rc = $('#cl-reqcancel'); if (rc) rc.onclick = () => send({ t: 'clubreqcancel' });
      let st = null;
      $('#cl-search').oninput = () => { clearTimeout(st); st = setTimeout(() => send({ t: 'clublist', q: $('#cl-search').value }), 300); };
      const inv = new URLSearchParams(location.search).get('club');
      if (inv) $('#cl-code').value = inv.toUpperCase().slice(0, 6);
      renderClubDir();
      send({ t: 'clublist', q: '' });
      return;
    }
    const myUid = acct().user.uid, chef = c.owner === myUid;
    const nReq = chef && c.reqs ? c.reqs.length : 0; // offene Beitrittsanfragen (nur der Chef sieht sie)
    body.innerHTML = `<section class="panel club-head">
        ${c.desc ? `<p class="muted small">${esc(c.desc)}</p>` : ''}
        <div class="club-code"><span>Einladungscode</span><b>${esc(c.code || '')}</b><button class="btn" id="cl-share">Einladen</button></div>
        <p class="muted small">${c.members.length}/${c.max} Mitglieder · ${c.members.filter((x) => x.online).length} online</p>
      </section>
      ${nReq && clubTab !== 'members' ? `<button type="button" class="club-reqnote" id="cl-reqnote">📨 <b>${nReq} Beitrittsanfrage${nReq > 1 ? 'n' : ''}</b> – jetzt ansehen</button>` : ''}
      <div class="seg club-tabs" id="cl-tabs"><button data-t="chat" class="${clubTab === 'chat' ? 'on' : ''}">Chat</button><button data-t="members" class="${clubTab === 'members' ? 'on' : ''}">Mitglieder${nReq ? ` <span class="req-dot">${nReq}</span>` : ''}</button><button data-t="stats" class="${clubTab === 'stats' ? 'on' : ''}">Vergleich</button></div>
      <div id="cl-pane"></div>
      <div class="club-foot">${chef ? '<button class="btn ghost" id="cl-newcode">Neuen Code erzeugen</button>' : ''}<button class="btn ghost" id="cl-leave">Club verlassen</button></div>`;
    $('#cl-tabs').onclick = (e) => { const b = e.target.closest('button[data-t]'); if (!b) return; clubTab = b.dataset.t; renderClub(); };
    const rn = $('#cl-reqnote'); if (rn) rn.onclick = () => { clubTab = 'members'; renderClub(); };
    $('#cl-share').onclick = async () => {
      const url = location.origin + '/?club=' + encodeURIComponent(c.code);
      const text = `Komm in meinen Dartclub „${c.name}“ bei DartScan! Code: ${c.code}`;
      try { if (navigator.share) await navigator.share({ title: 'DartScan Club', text, url }); else { await navigator.clipboard.writeText(text + ' ' + url); DS.toast('Einladung kopiert ✓'); } } catch (_) {}
    };
    $('#cl-leave').onclick = () => { if (confirm(chef && c.members.length > 1 ? 'Club verlassen? Ein anderes Mitglied wird Club-Chef.' : 'Club wirklich verlassen?')) send({ t: 'clubleave' }); };
    const nc = $('#cl-newcode'); if (nc) nc.onclick = () => { if (confirm('Neuen Einladungscode erzeugen? Der alte gilt dann nicht mehr.')) send({ t: 'clubedit', newCode: true }); };
    const pane = $('#cl-pane');
    if (clubTab === 'chat') {
      unread = 0; badge();
      pane.innerHTML = `<div class="chat" id="cl-chat"></div><form id="cl-send" class="chat-send"><input id="cl-text" maxlength="300" placeholder="Nachricht an den Club …" autocomplete="off"><button class="btn cta" type="submit">Senden</button></form>`;
      c.chat.forEach((m) => appendMsg(m, false));
      const box = $('#cl-chat'); box.scrollTop = box.scrollHeight;
      $('#cl-send').onsubmit = (e) => { e.preventDefault(); const t = $('#cl-text').value.trim(); if (!t) return; send({ t: 'clubmsg', text: t }); $('#cl-text').value = ''; };
    } else if (clubTab === 'members') {
      const reqHtml = chef && c.reqs && c.reqs.length ? `<section class="panel club-reqs"><h3>Beitrittsanfragen (${c.reqs.length})</h3><ul class="members">${c.reqs.map((r) => `<li>
          <button class="mem" data-profile="${esc(r.uid)}"><span class="avatar">${DS.avatarHTML ? DS.avatarHTML(r) : esc((r.name || '?').slice(0, 1).toUpperCase())}</span><span class="who"><b>${esc(r.name)}</b><small>${esc(r.icon || '')} 🏆 ${r.trophies || 0}</small></span></button>
          <button class="btn cta small" data-acc="${esc(r.uid)}">Annehmen</button><button class="btn ghost small" data-dec="${esc(r.uid)}" aria-label="Ablehnen">✕</button></li>`).join('')}</ul></section>` : '';
      const ago = (t) => { if (!t) return ''; const m = (Date.now() - t) / 60e3; return m < 60 ? `vor ${Math.max(1, Math.round(m))} min` : m < 1440 ? `vor ${Math.round(m / 60)} h` : `vor ${Math.round(m / 1440)} Tagen`; };
      pane.innerHTML = reqHtml + `<ul class="members">${c.members.sort((a, b) => b.trophies - a.trophies).map((x) => `<li>
          <button class="mem" data-profile="${esc(x.uid)}"><span class="avatar">${DS.avatarHTML ? DS.avatarHTML(x) : esc(x.name.slice(0, 1).toUpperCase())}${x.online ? '<i class="on"></i>' : ''}</span>
          <span class="who"><b>${esc(x.name)}${x.owner ? ' <span class="tag">Chef</span>' : ''}</b><small>${esc(x.icon)} 🏆 ${x.trophies} · ${x.stats ? 'Ø ' + x.stats.avg.toFixed(1).replace('.', ',') : 'noch keine Statistik'} · ${x.online ? 'online' : ago(x.lastSeen)}</small>
          ${x.darts ? `<small class="darts">🎯 ${esc([x.darts.brand, x.darts.model, x.darts.weight ? x.darts.weight + ' g' : ''].filter(Boolean).join(' '))}</small>` : ''}</span>
          <span class="val"><b>${Math.round(x.week / 60 * 10) / 10} h</b><small>diese Woche</small></span></button>
          ${chef && !x.owner ? `<button class="btn ghost small" data-kick="${esc(x.uid)}" aria-label="${esc(x.name)} entfernen">✕</button>` : ''}</li>`).join('')}</ul>`;
      pane.querySelectorAll('[data-kick]').forEach((b) => (b.onclick = () => { if (confirm('Mitglied aus dem Club entfernen?')) send({ t: 'clubkick', uid: b.dataset.kick }); }));
      pane.querySelectorAll('[data-acc]').forEach((b) => (b.onclick = () => send({ t: 'clubanswer', uid: b.dataset.acc, ok: true })));
      pane.querySelectorAll('[data-dec]').forEach((b) => (b.onclick = () => send({ t: 'clubanswer', uid: b.dataset.dec, ok: false })));
    } else {
      const rows = (key, label, fmt) => {
        const list = c.members.filter((x) => key(x) != null).sort((a, b) => key(b) - key(a));
        return `<section class="panel"><h3>${label}</h3><ol class="ranklist compact">${list.map((x, i) => `<li class="${x.uid === myUid ? 'me' : ''}"><span class="pos">${i + 1}</span><span class="who"><b>${esc(x.name)}</b></span><span class="val">${fmt(key(x))}</span></li>`).join('') || '<li class="muted">noch keine Daten</li>'}</ol></section>`;
      };
      pane.innerHTML = rows((x) => (x.stats ? x.stats.avg : null), 'Average', (v) => v.toFixed(1).replace('.', ',')) +
        rows((x) => x.week, 'Spielzeit diese Woche', (v) => (v >= 60 ? Math.floor(v / 60) + ' h ' + Math.round(v % 60) + ' min' : Math.round(v) + ' min')) +
        rows((x) => x.minutes, 'Spielzeit gesamt', (v) => Math.round(v / 6) / 10 + ' h') +
        rows((x) => x.trophies, 'Trophäen', (v) => '🏆 ' + v) +
        rows((x) => (x.stats ? x.stats.t180 : null), '180er', (v) => String(v)) +
        rows((x) => x.games, 'Gespielte Spiele', (v) => String(v));
    }
  }
  // Öffentliche Clubliste (nur sichtbar, solange man in keinem Club ist)
  let clubDir = null;
  function renderClubDir() {
    const box = $('#cl-dir');
    if (!box) return;
    if (!clubDir) { box.innerHTML = '<div class="loading">Lade Clubs …</div>'; return; }
    if (!clubDir.length) { box.innerHTML = '<p class="muted small">Keine Clubs gefunden. Gründe doch einfach deinen eigenen!</p>'; return; }
    const req = me.clubReq;
    box.innerHTML = clubDir.map((c) => `<div class="cl-card">
        <div class="cl-card-head"><b>${esc(c.name)}</b><span class="muted small">${c.members}/${c.max} · 🏆 ${c.trophies}${c.online ? ` · <span class="on-dot"></span>${c.online} online` : ''}</span></div>
        ${c.desc ? `<p class="muted small">${esc(c.desc)}</p>` : ''}
        <div class="cl-card-foot"><span class="muted small">Chef: ${esc(c.owner)}</span>
          ${c.full ? '<span class="muted small">voll</span>' : req && req.id === c.id ? '<span class="tag">Anfrage gesendet ✓</span>'
            : `<span class="cl-card-btns"><button type="button" class="btn ghost small" data-code="1">Mit Code</button><button type="button" class="btn cta small" data-req="${esc(c.id)}">Anfrage senden</button></span>`}</div>
      </div>`).join('');
    box.querySelectorAll('[data-req]').forEach((b) => (b.onclick = () => { b.disabled = true; send({ t: 'clubreq', id: b.dataset.req }); }));
    box.querySelectorAll('[data-code]').forEach((b) => (b.onclick = () => { const i = $('#cl-code'); if (i) { i.focus(); i.scrollIntoView({ block: 'center' }); } }));
  }
  function appendMsg(m, scroll) {
    const box = $('#cl-chat');
    if (!box) return;
    const mine = acct().user && m.uid === acct().user.uid;
    const div = document.createElement('div');
    div.className = 'msg' + (m.sys ? ' sys' : mine ? ' mine' : '');
    const time = new Date(m.t).toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' });
    div.innerHTML = m.sys ? `<span>${esc(m.text)}</span>` : `${mine ? '' : `<b data-profile="${esc(m.uid)}">${esc(m.name)}</b>`}<span>${esc(m.text)}</span><small>${time}</small>`;
    box.appendChild(div);
    if (scroll) box.scrollTop = box.scrollHeight;
  }
  // Einladungslink ?club=CODE: nach dem Anmelden direkt beitreten
  if (new URLSearchParams(location.search).get('club')) setTimeout(() => { DS.show('club'); renderClub(); }, 1500);

  // ---------- Problem melden ----------
  let bugImg = null;
  function shrink(file, maxSide = 1280, maxLen = 850e3) {
    return new Promise((res) => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, maxSide / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        let q = 0.8, out = c.toDataURL('image/jpeg', q);
        while (out.length > maxLen && q > 0.25) { q -= 0.1; out = c.toDataURL('image/jpeg', q); }
        if (out.length > maxLen) out = null;
        URL.revokeObjectURL(img.src);
        res(out);
      };
      img.onerror = () => res(null);
      img.src = URL.createObjectURL(file);
    });
  }
  function camShot() {
    const v = document.querySelector('#cam-panel video');
    if (!v || !v.videoWidth) return null;
    const k = Math.min(1, 960 / v.videoWidth);
    const c = document.createElement('canvas'); c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
    try { c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.7); } catch (_) { return null; }
  }
  function reportBug() {
    bugImg = null;
    $('#bug-text').value = '';
    $('#bug-prev').classList.add('hidden');
    $('#bug-err').classList.add('hidden');
    const v = document.querySelector('#cam-panel video');
    $('#bug-cam').closest('label').classList.toggle('hidden', !(v && v.videoWidth));
    const st = $('#dlg-settings'); if (st && st.open) st.close();
    $('#dlg-bug').showModal();
  }
  $('#bug-pick').onclick = () => $('#bug-file').click();
  $('#bug-file').onchange = async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    bugImg = await shrink(f);
    if (bugImg) { $('#bug-prev').src = bugImg; $('#bug-prev').classList.remove('hidden'); }
  };
  $('#bug-send').onclick = async () => {
    const text = $('#bug-text').value.trim();
    const err = (m) => { $('#bug-err').textContent = m; $('#bug-err').classList.remove('hidden'); };
    if (text.length < 5) return err('Bitte beschreib das Problem kurz (mindestens ein paar Wörter).');
    const btn = $('#bug-send'); btn.disabled = true;
    let img = bugImg;
    if (!img && $('#bug-cam').checked) img = camShot();
    let token = null;
    try { if (acct().getToken && acct().user) token = await acct().getToken(); } catch (_) {}
    const meta = {
      screen: DS.screen, mode: currentMode(), version: (document.querySelector('meta[name="ds-version"]') || {}).content, build: (document.querySelector('meta[name="ds-build"]') || {}).content,
      ua: navigator.userAgent, size: `${innerWidth}×${innerHeight} @${devicePixelRatio}`, cam: (DS.isStreaming && DS.isStreaming() ? 'an' : 'aus') + (DS.camWatchInfo && DS.camWatchInfo() ? ' · ' + DS.camWatchInfo() : '') + (DS.searchDiag && DS.isStreaming && DS.isStreaming() ? ' · ' + DS.searchDiag() : ''), errors: errors.join('\n'), url: location.pathname + location.search,
    };
    try {
      const r = await fetch('/api/bug', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, img, meta, token, name: DS.settings.name || '' }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Senden fehlgeschlagen');
      $('#dlg-bug').close();
      DS.toast('Danke! Deine Meldung ist angekommen 🙏', 4000);
    } catch (e) { err(e.message); }
    btn.disabled = false;
  };
  // ---------- Spieler melden (Schummeln, Beleidigung …) ----------
  // target = Spieler-ID im laufenden Online-Spiel (dann schickt der Server Kamerabilder + Spielverlauf mit),
  // sonst wird über die Konto-ID gemeldet (z. B. aus Profil, Club oder Rangliste).
  let rpImg = null;
  async function reportPlayer(o) {
    if (!o || (!o.target && !o.uid)) return;
    if (!(await ensure())) return;
    rpImg = null;
    $('#rp-text').value = '';
    $('#rp-prev').classList.add('hidden');
    $('#rp-err').classList.add('hidden');
    $('#rp-who').textContent = o.target ? `Du meldest ${o.name}. Die letzten Kamerabilder und der Spielverlauf werden automatisch mitgeschickt.` : `Du meldest ${o.name}.`;
    $('#rp-note').textContent = o.target ? 'Wir schauen uns die Kamerabilder, den Spielverlauf und deinen Screenshot an. Falsche Meldungen können zur Sperre führen.' : 'Beschreib kurz, was passiert ist, und häng am besten einen Screenshot an. Falsche Meldungen können zur Sperre führen.';
    const first = document.querySelector('#rp-reasons input'); if (first) first.checked = true;
    $('#rp-send').disabled = false;
    $('#rp-send').onclick = () => {
      const reason = (document.querySelector('#rp-reasons input:checked') || {}).value || 'Sonstiges';
      const text = $('#rp-text').value.trim();
      if (!o.target && text.length < 3 && !rpImg) { $('#rp-err').textContent = 'Bitte beschreib kurz, was passiert ist, oder häng einen Screenshot an.'; $('#rp-err').classList.remove('hidden'); return; }
      if (!net.open) { $('#rp-err').textContent = 'Keine Verbindung – bitte gleich noch einmal versuchen.'; $('#rp-err').classList.remove('hidden'); return; }
      $('#rp-send').disabled = true;
      net.send(o.target ? { t: 'report', target: o.target, reason, text, img: rpImg || undefined } : { t: 'preport', uid: o.uid, reason, text, img: rpImg || undefined });
      $('#dlg-report').close();
      DS.toast('Meldung wird gesendet …');
    };
    $('#dlg-report').showModal();
  }
  $('#rp-pick').onclick = () => $('#rp-file').click();
  $('#rp-file').onchange = async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    rpImg = await shrink(f, 1024, 200e3); // muss in eine Nachricht passen
    if (rpImg) { $('#rp-prev').src = rpImg; $('#rp-prev').classList.remove('hidden'); }
    else DS.toast('Das Bild konnte nicht gelesen werden.');
  };

  // Knopf in den Einstellungen (neben der Spielerklärung)
  (() => {
    const form = $('#dlg-settings form');
    if (!form || $('#s-bug')) return;
    const b = document.createElement('button');
    b.type = 'button'; b.id = 's-bug'; b.className = 'btn wide ghost';
    b.textContent = '🐞 Problem melden';
    b.onclick = reportBug;
    const help = $('#s-help');
    if (help) help.after(b); else form.prepend(b);
  })();

  DS.community = { trophyTop, showPlayer, renderProfile, renderClub, reportBug, reportPlayer, get profile() { return me.profile; } };
})();
