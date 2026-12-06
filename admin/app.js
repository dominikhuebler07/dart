// Chef-Übersicht (Browser): Anmeldung mit Google (Firebase) oder ADMIN_KEY, dann Zahlen vom Server holen
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtMin = (m) => (m >= 60 ? `${Math.floor(m / 60)} h ${Math.round(m % 60)} min` : `${Math.round(m || 0)} min`);
const ago = (t) => { if (!t) return '–'; const s = (Date.now() - t) / 1000; return s < 90 ? 'gerade' : s < 3600 ? Math.round(s / 60) + ' min' : s < 86400 ? Math.round(s / 3600) + ' h' : Math.round(s / 86400) + ' Tage'; };
const KIND = { quick: 'Zufallsgegner', friends: 'Spiel mit Freunden', tourn: 'Turnier', profil: 'Spielerprofil' };
const DAYS = [[1, '1 Tag'], [3, '3 Tage'], [7, '7 Tage'], [30, '30 Tage'], [0, 'dauerhaft']];
const daySel = () => `<select data-days>${DAYS.map(([v, t]) => `<option value="${v}"${v === 7 ? ' selected' : ''}>${t}</option>`).join('')}</select>`;
const banText = (b) => (b.until ? 'bis ' + new Date(b.until).toLocaleString('de-AT', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'dauerhaft');
function repHtml(r) {
  return `<div class="rep ${esc(r.status)}" data-id="${esc(r.id)}" data-uid="${esc(r.target.uid || '')}" data-name="${esc(r.target.name)}">
    <b>${esc(r.reporter.name)}</b> meldet <b>${esc(r.target.name)}</b> <span class="muted">${esc(r.target.uid || '')}</span>
    <span class="muted"> · ${esc(KIND[r.kind] || r.kind)} · ${new Date(r.at).toLocaleString('de-AT')}</span>
    ${r.banned ? '<span class="pill red">gesperrt</span>' : ''} ${r.against > 1 ? `<span class="pill">${r.against} Meldungen gegen diesen Spieler</span>` : ''}
    <p>Grund: <b>${esc(r.reason || '–')}</b>${r.text ? `<br>„${esc(r.text)}“` : ''}</p>
    <p class="muted">${r.targetCam == null ? '' : `Kamera des Gemeldeten zuletzt aktiv: <b style="color:${r.targetCam ? 'var(--g)' : 'var(--red)'}">${r.targetCam ? 'ja' : 'NEIN'}</b> · `}${r.nFrames} Kamerabilder${r.hasShot ? ' · Screenshot vom Melder' : ''} · Melder-ID ${esc(r.reporter.uid)}</p>
    ${r.log && r.log.length ? `<details><summary>Spielverlauf (letzte Aufnahmen)</summary>${r.log.map((p) => `<p><b>${esc(p.name)}</b> (Rest ${esc(p.score)})<br>${(p.turns || []).map(esc).join('<br>') || '–'}</p>`).join('')}</details>` : ''}
    <div class="imgs"></div>
    <p>${r.nFrames || r.hasShot ? '<button class="btn" data-rimg>Bilder zeigen</button> ' : ''}
      ${r.target.uid ? (r.banned ? '<button class="btn" data-unban>Entsperren</button>' : `${daySel()} <button class="btn danger" data-ban>Sperren</button>`) : ''}
      <button class="btn" data-rdone>${r.status === 'erledigt' ? 'Wieder öffnen' : 'Erledigt (kein Verstoß)'}</button> <button class="btn" data-rdel>Löschen</button></p>
  </div>`;
}
const MODE = { local: 'Lokal', bot: 'Bot', quick: 'Zufallsgegner', friends: 'Freunde', tourn: 'Turnier', weekly: 'Wochenturnier', learn: 'Lernpfad' };

let getAuth = null; // () => Promise<headers>
let fb = null;

async function api(url, opts = {}) {
  const h = await getAuth();
  const r = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), ...h, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Fehler ' + r.status);
  return j;
}

async function tryLogin() {
  try {
    const w = await api('/api/admin/whoami');
    $('#login').hidden = true; $('#app').hidden = false;
    load();
    // automatisch neu laden – aber nicht, während du gerade etwas ansiehst oder eintippst
    setInterval(() => {
      const a = document.activeElement;
      if (a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) return;
      if (document.querySelector('#main .imgs img, #main details[open], #main .bug img')) return;
      load();
    }, 20000);
    return w;
  } catch (e) { $('#lerr').textContent = e.message; throw e; }
}

$('#keygo').onclick = () => {
  const k = $('#key').value.trim();
  sessionStorage.setItem('ds.adminkey', k);
  getAuth = async () => ({ 'x-admin-key': k });
  tryLogin().catch(() => {});
};
$('#google').onclick = async () => {
  try {
    const cfg = window.FIREBASE_CONFIG;
    if (!cfg || !cfg.apiKey) throw new Error('Firebase ist nicht eingerichtet (firebase-config.js).');
    if (!fb) {
      const V = '10.12.2';
      const appMod = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
      const A = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`);
      const auth = A.getAuth(appMod.initializeApp(cfg, 'admin'));
      fb = { A, auth };
    }
    if (!fb.auth.currentUser) await fb.A.signInWithPopup(fb.auth, new fb.A.GoogleAuthProvider());
    getAuth = async () => ({ Authorization: 'Bearer ' + (await fb.auth.currentUser.getIdToken()) });
    await tryLogin();
  } catch (e) { $('#lerr').textContent = e.message; }
};
$('#logout').onclick = async () => { sessionStorage.removeItem('ds.adminkey'); if (fb) await fb.A.signOut(fb.auth); location.reload(); };
$('#reload').onclick = () => load();
const saved = sessionStorage.getItem('ds.adminkey');
if (saved) { getAuth = async () => ({ 'x-admin-key': saved }); tryLogin().catch(() => sessionStorage.removeItem('ds.adminkey')); }

function kpi(label, value, cls = '') { return `<div class="kpi ${cls}"><b>${esc(value)}</b><span>${esc(label)}</span></div>`; }

function bars(days, key, label, color) {
  const w = 900, h = 150, pad = 24, n = days.length || 1, bw = (w - pad) / n;
  const max = Math.max(1, ...days.map((d) => d[key] || 0));
  return `<svg viewBox="0 0 ${w} ${h + 20}" width="100%" role="img" aria-label="${esc(label)}">
    ${days.map((d, i) => { const v = d[key] || 0, bh = (v / max) * (h - 20); return `<rect x="${pad + i * bw + 2}" y="${h - bh}" width="${Math.max(2, bw - 4)}" height="${bh}" rx="3" fill="${color}"><title>${esc(d.day)}: ${v}</title></rect>${v ? `<text x="${pad + i * bw + bw / 2}" y="${h - bh - 3}" text-anchor="middle">${v}</text>` : ''}<text x="${pad + i * bw + bw / 2}" y="${h + 14}" text-anchor="middle">${esc(d.day.slice(8))}.${esc(d.day.slice(5, 7))}</text>`; }).join('')}
  </svg>`;
}

async function load() {
  let d;
  try { d = await api('/api/admin/overview'); } catch (e) { $('#main').innerHTML = `<div class="card">${esc(e.message)}</div>`; return; }
  $('#stamp').textContent = 'Stand ' + new Date(d.at).toLocaleTimeString('de-AT');
  const today = d.days[d.days.length - 1] || { active: 0, minutes: 0, newPlayers: 0, games: {} };
  const gamesToday = Object.values(today.games || {}).reduce((a, b) => a + b, 0);
  const st = d.server.store;
  const warn = st.backend !== 'firestore' ? `<div class="card warn"><b>⚠️ Daten werden noch nicht dauerhaft gespeichert.</b> Trag auf Render die Umgebungsvariable <code>FIREBASE_SERVICE_ACCOUNT</code> ein (Anleitung in der README). Bis dahin gehen Trophäen, Clubs und Zahlen bei jedem Neustart verloren.</div>` : st.lastError ? `<div class="card warn"><b>Speicherfehler:</b> ${esc(st.lastError)}</div>` : '';
  const fairHtml = `  <div class="card" id="fair"><h2>🚩 Schummel-Meldungen (${d.fair.open} offen)</h2>
    <p class="muted">Spieler können im Online-Spiel (Live-Bild → „Melden“, nach dem Spiel) oder im Spielerprofil melden. Gesperrte Konten können nicht mehr online spielen, keine Trophäen sammeln, nicht im Club schreiben und verschwinden aus den Ranglisten.</p>
    ${d.fair.reports.map(repHtml).join('') || '<p class="muted">Keine Meldungen 🎉</p>'}
  </div>
  <div class="card"><h2>⛔ Gesperrte Spieler (${d.fair.bans.length})</h2>
    <table><tr><th>Name</th><th>Gesperrt</th><th>Grund</th><th>seit</th><th></th></tr>
    ${d.fair.bans.map((b) => `<tr class="banrow" data-uid="${esc(b.uid)}"><td>${esc(b.name || '–')}<br><span class="muted">${esc(b.uid)}</span></td><td>${banText(b)}</td><td>${esc(b.reason || '–')}</td><td>${new Date(b.at).toLocaleDateString('de-AT')}${b.by ? '<br><span class="muted">' + esc(b.by) + '</span>' : ''}</td><td><button class="btn" data-unban>Entsperren</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">niemand gesperrt</td></tr>'}</table>
    <p class="muted">Spieler direkt sperren: oben bei „Spieler nach Spielzeit“ suchen → „Sperren“.</p>
  </div>`;
  $('#main').innerHTML = `${warn}
  <div class="card"><h2>Gerade jetzt</h2><div class="kpis">
    ${kpi('Leute auf der Seite', d.now.connections, 'live')}${kpi('davon spielen gerade', d.now.playing, 'live')}${kpi('angemeldet online', d.now.accounts)}${kpi('Gäste online', d.now.guests)}
    ${kpi('laufende Online-Spiele', d.live.games)}${kpi('Turniere offen/laufend', d.live.tourns.length)}${kpi('offene Schummel-Meldungen', d.fair.open, d.fair.open ? 'alert' : '')}${kpi('gesperrte Spieler', d.fair.bans.length)}
  </div>
  <p class="muted">Im Spiel: ${Object.entries(d.now.byMode).map(([k, v]) => `<span class="pill">${esc(MODE[k] || k)}: ${v}</span>`).join(' ') || '–'} · Seiten: ${Object.entries(d.now.screens).map(([k, v]) => `<span class="pill">${esc(k)}: ${v}</span>`).join(' ')}</p></div>
  ${d.fair.open ? fairHtml : ''}
  <div class="card"><h2>Spieler</h2><div class="kpis">
    ${kpi('Konten insgesamt (Firebase)', d.accounts == null ? '–' : d.accounts)}${kpi('Spieler, die schon da waren', d.players.known)}${kpi('aktiv letzte 24 h', d.players.active24h)}${kpi('aktiv letzte 7 Tage', d.players.active7d)}
    ${kpi('neu letzte 7 Tage', d.players.new7d)}${kpi('Warteliste', d.waitlist == null ? '–' : d.waitlist)}${kpi('gespielte Zeit gesamt', fmtMin(d.players.totalMinutes))}${kpi('Ø Spielzeit pro Spieler', fmtMin(d.players.avgMinutes))}
    ${kpi('heute aktiv', today.active)}${kpi('heute gespielt', fmtMin(today.minutes))}${kpi('heute neu', today.newPlayers)}${kpi('Spiele heute', gamesToday)}
  </div>${d.accountsErr ? `<p class="muted">Konten-Zahl: ${esc(d.accountsErr)}</p>` : ''}</div>
  <div class="grid2">
    <div class="card"><h2>Aktive Spieler pro Tag</h2>${bars(d.days, 'active', 'Aktive Spieler', '#17a35f')}</div>
    <div class="card"><h2>Gespielte Minuten pro Tag</h2>${bars(d.days, 'minutes', 'Minuten', '#d8b04a')}</div>
    <div class="card"><h2>Neue Spieler pro Tag</h2>${bars(d.days, 'newPlayers', 'Neue Spieler', '#e5322b')}</div>
    <div class="card"><h2>Spiele nach Modus (gesamt)</h2><table>${Object.entries(d.games).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td>${esc(MODE[k] || k)}</td><td>${v}</td></tr>`).join('') || '<tr><td>–</td></tr>'}</table></div>
  </div>
  <div class="card"><h2>Spieler nach Spielzeit</h2><p><input id="pq" placeholder="Name oder Konto-ID suchen"> <button class="btn" id="pgo">Suchen</button></p>
    <div id="plist"><table><tr><th>Name</th><th>Spielzeit</th><th>Spiele</th><th>Ø</th><th>Trophäen</th><th>zuletzt</th><th>seit</th></tr>
    ${d.topPlayers.map((p) => `<tr><td>${esc(p.name)}<br><span class="muted">${esc(p.uid)}</span></td><td>${fmtMin(p.minutes)}</td><td>${p.games}</td><td>${p.avg ? p.avg.toFixed(1) : '–'}</td><td>🏆 ${p.trophies}</td><td>${ago(p.lastSeen)}</td><td>${p.firstSeen ? new Date(p.firstSeen).toLocaleDateString('de-AT') : '–'}</td></tr>`).join('')}</table></div></div>
  <div class="grid2">
    <div class="card"><h2>Trophäen-Rangliste</h2><table>${d.trophies.map((p, i) => `<tr><td>${i + 1}.</td><td>${esc(p.icon)} ${esc(p.name)}</td><td>🏆 ${p.trophies}</td></tr>`).join('') || '<tr><td>noch keine</td></tr>'}</table></div>
    <div class="card"><h2>Clubs (${d.clubs.length})</h2><table>${d.clubs.map((c) => `<tr><td>${esc(c.name)}</td><td>${c.members} Mitglieder</td><td>${new Date(c.created).toLocaleDateString('de-AT')}</td></tr>`).join('') || '<tr><td>noch keine</td></tr>'}</table></div>
    <div class="card"><h2>Wochenturnier</h2><p>Nächstes: <b>${new Date(d.weekly.startsAt).toLocaleString('de-AT', { weekday: 'long', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}</b><br>Angemeldet: <b>${d.weekly.registered}</b>${d.weekly.live ? ` · Lobby/Spiel: ${esc(d.weekly.live.status)} mit ${d.weekly.live.players} Spielern` : ''}<br>Letzter Sieger: ${d.weekly.last ? esc(d.weekly.last.name) + ' (' + esc(d.weekly.last.day) + ')' : '–'}</p></div>
    <div class="card"><h2>Einstellungen</h2>
      <p>Gratis-Testphase bis (Datum): <input id="free" type="date" value="${esc(d.config.freeUntil || '')}"></p>
      <p>Hinweis auf der Startseite: <input id="ann" style="width:100%" maxlength="200" value="${esc(d.config.announce || '')}" placeholder="z. B. Samstag 17 Uhr Wochenturnier!"></p>
      <p><button class="btn cta" id="savecfg">Speichern</button> <span id="cfgok" class="muted"></span></p>
      <p class="muted">Server: Version ${esc(d.server.version)} · läuft seit ${fmtMin(d.server.uptimeMin)} · ${d.server.memMB} MB · Speicher: ${esc(st.backend)} (${st.writes} Schreibvorgänge, ${st.pending} offen)</p></div>
  </div>
  ${d.fair.open ? '' : fairHtml}
  <div class="card"><h2>Gemeldete Probleme (${d.bugs.filter((b) => b.status !== 'erledigt').length} offen)</h2>
    ${d.bugs.map((b) => `<div class="bug ${esc(b.status)}" data-id="${esc(b.id)}"><b>${esc(b.name || 'Gast')}</b> <span class="muted">· ${new Date(b.at).toLocaleString('de-AT')} · ${esc((b.meta && b.meta.screen) || '')} · v${esc((b.meta && b.meta.version) || '?')}</span>
      <p>${esc(b.text)}</p>${b.meta && b.meta.errors ? `<pre>${esc(b.meta.errors)}</pre>` : ''}<p class="muted">${esc((b.meta && b.meta.ua) || '')}</p>
      <p>${b.hasImg ? '<button class="btn" data-img>Screenshot zeigen</button> ' : ''}<button class="btn" data-done>${b.status === 'erledigt' ? 'Wieder öffnen' : 'Erledigt'}</button> <button class="btn" data-del>Löschen</button></p></div>`).join('') || '<p class="muted">Keine Meldungen 🎉</p>'}
  </div>`;
  $('#savecfg').onclick = async () => { await api('/api/admin/config', { method: 'POST', body: JSON.stringify({ freeUntil: $('#free').value || null, announce: $('#ann').value }) }); $('#cfgok').textContent = 'Gespeichert ✓'; };
  $('#pgo').onclick = searchPlayers;
  $('#pq').onkeydown = (e) => { if (e.key === 'Enter') searchPlayers(); };
}

async function searchPlayers() {
  const q = $('#pq').value.trim();
  const { list } = await api('/api/admin/players?q=' + encodeURIComponent(q));
  $('#plist').innerHTML = `<table><tr><th>Name</th><th>Spielzeit</th><th>Seite offen</th><th>Besuche</th><th>Spiele</th><th>Ø</th><th>Trophäen</th><th>Club</th><th>Darts</th><th>zuletzt</th><th></th></tr>
    ${list.map((p) => `<tr><td>${esc(p.name)}<br><span class="muted">${esc(p.uid)}</span></td><td>${fmtMin(p.minutes)}</td><td>${fmtMin(p.openMin)}</td><td>${p.sessions}</td><td>${Object.entries(p.games).map(([k, v]) => `${esc(MODE[k] || k)} ${v}`).join(', ') || '–'}</td><td>${p.avg ? p.avg.toFixed(1) : '–'}</td><td>${p.trophies}</td><td>${esc(p.club || '–')}</td><td>${p.darts ? esc([p.darts.brand, p.darts.model, p.darts.weight ? p.darts.weight + ' g' : ''].filter(Boolean).join(' ')) : '–'}</td><td>${ago(p.lastSeen)}</td><td class="banrow" data-uid="${esc(p.uid)}" data-name="${esc(p.name)}">${p.banned ? `<span class="pill red">gesperrt ${banText(p.banned)}</span><br><button class="btn" data-unban>Entsperren</button>` : `${daySel()} <button class="btn danger" data-ban>Sperren</button>`}</td></tr>`).join('')}</table>`;
}

async function doBan(box, report) {
  const uid = box.dataset.uid;
  const days = Number((box.querySelector('[data-days]') || {}).value || 7);
  const reason = prompt(`${box.dataset.name || uid} sperren (${days ? days + ' Tage' : 'dauerhaft'}).\nGrund (sieht der Spieler):`, report ? 'Schummeln' : '');
  if (reason == null) return;
  await api('/api/admin/ban', { method: 'POST', body: JSON.stringify({ uid, days, reason, name: box.dataset.name, report }) });
  if ($('#pq') && $('#pq').value) searchPlayers().catch(() => {});
  load();
}
async function doUnban(uid) {
  if (!confirm('Sperre aufheben?')) return;
  await api('/api/admin/unban', { method: 'POST', body: JSON.stringify({ uid }) });
  if ($('#pq') && $('#pq').value) searchPlayers().catch(() => {});
  load();
}

document.addEventListener('click', async (e) => {
  const rb = e.target.closest('.rep, .banrow');
  if (rb && e.target.matches('button')) {
    try {
      const id = rb.dataset.id;
      if (e.target.matches('[data-ban]')) return await doBan(rb, id || null);
      if (e.target.matches('[data-unban]')) return await doUnban(rb.dataset.uid);
      if (e.target.matches('[data-rimg]')) {
        e.target.disabled = true;
        const { frames, shot } = await api(`/api/admin/report/${encodeURIComponent(id)}/img`);
        const ok = (s) => typeof s === 'string' && /^data:image\/jpeg;base64,/.test(s);
        const fig = (src, cap) => { const f = document.createElement('figure'); const im = document.createElement('img'); im.src = src; im.alt = cap; const c = document.createElement('figcaption'); c.textContent = cap; f.append(im, c); return f; };
        const box = rb.querySelector('.imgs');
        box.replaceChildren(...(shot && ok(shot) ? [fig(shot, 'Screenshot vom Melder')] : []), ...frames.filter((f) => ok(f.img)).map((f) => fig(f.img, new Date(f.ts).toLocaleTimeString('de-AT') + (f.dart ? ' · Treffer ' + f.dart : ''))));
        e.target.textContent = box.children.length ? 'Bilder geladen' : 'keine Bilder gefunden';
        return;
      }
      if (e.target.matches('[data-rdone]')) { await api(`/api/admin/report/${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify({ status: rb.classList.contains('erledigt') ? 'neu' : 'erledigt' }) }); return load(); }
      if (e.target.matches('[data-rdel]')) { if (!confirm('Meldung löschen?')) return; await api(`/api/admin/report/${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify({ del: true }) }); return load(); }
    } catch (err) { alert(err.message); }
    return;
  }
  const box = e.target.closest('.bug');
  if (!box) return;
  const id = box.dataset.id;
  if (e.target.matches('[data-img]')) {
    const { img } = await api(`/api/admin/bug/${encodeURIComponent(id)}/img`);
    if (img && /^data:image\/jpeg;base64,/.test(img)) { const im = document.createElement('img'); im.src = img; im.alt = 'Screenshot'; e.target.replaceWith(im); }
    else e.target.textContent = 'kein Bild gefunden';
  } else if (e.target.matches('[data-done]')) {
    await api(`/api/admin/bug/${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify({ status: box.classList.contains('erledigt') ? 'neu' : 'erledigt' }) });
    load();
  } else if (e.target.matches('[data-del]')) {
    if (!confirm('Meldung löschen?')) return;
    await api(`/api/admin/bug/${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify({ del: true }) });
    load();
  }
});
