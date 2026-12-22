// Spielerklärung (in den Einstellungen und im Profil) und Erklärmodus (geführte Tour zum Selbermachen, im Profil)
(() => {
  'use strict';
  const DS = window.DS;
  const $ = (s) => document.querySelector(s);
  const LS = DS.LS, esc = DS.esc;

  // ======================= Spielerklärung =======================
  // [Titel, HTML] – alles in einfachen Worten
  const HELP = [
    ['So geht’s in 30 Sekunden', `
      <ol>
        <li>Startseite: Modus wählen (<b>301</b>, <b>501</b> oder <b>701</b>) und <b>Spiel starten</b>.</li>
        <li><b>Kamera starten</b>, das Handy so hinstellen, dass die ganze Scheibe im Bild ist – DartScan findet sie selbst.</li>
        <li>Werfen. Jeder Pfeil wird erkannt und gezählt. Pfeile ziehen = nächster Spieler.</li>
        <li>Falsch erkannt? Den Pfeil antippen und das richtige Feld wählen.</li>
      </ol>
      <p>Ohne Kamera geht alles auch von Hand mit <b>Eingeben</b>.</p>`],
    ['Startseite', `
      <ul>
        <li><b>Neues Spiel</b>: 301/501/701 wählen, darunter siehst du die Spieler. <b>Spieler &amp; Optionen</b> öffnet Namen, mehr Spieler (bis 8), wer „Ich“ ist (dessen Würfe landen in deiner Statistik) und <b>Double-Out</b> (zum Beenden muss ein Doppel oder Bull getroffen werden) bzw. <b>Single-Out</b> (jedes Feld darf beenden).</li>
        <li><b>Weiterspielen</b> / <b>Lektion fortsetzen</b>: erscheint, wenn ein Spiel oder eine Lektion gespeichert ist.</li>
        <li><b>Online</b>: gegen Zufallsgegner oder Freunde (Raumcode bzw. Einladungslink).</li>
        <li><b>Gegen Bot</b>: sofort ein Spiel gegen den Computer – 5 Stärken von Anfänger (Ø ca. 30) bis Weltklasse (Ø ca. 98).</li>
        <li><b>Lernpfad</b>: Training vom Anfänger zum Profi.</li>
        <li><b>Turniere</b>: K.-o.-Turniere mit Spielern aus aller Welt.</li>
        <li><b>Kamera</b>: Kamera einrichten und Treffer testen.</li>
        <li><b>Geräte koppeln</b>: am Laptop oder Fernseher spielen, ein oder zwei Handys sind die Kamera.</li>
      </ul>`],
    ['Home-Taste (oben in der Mitte)', `
      <p>Die <b>Home-Taste</b> bringt dich von überall zur Startseite. Ein lokales Spiel und eine laufende Lektion werden dabei <b>gespeichert</b> – auf der Startseite geht es mit <b>Weiterspielen</b> bzw. <b>Lektion fortsetzen</b> genau dort weiter. Nur ein laufendes Online-Spiel fragt vorher nach, weil Verlassen dort als Aufgabe zählt.</p>`],
    ['Kamera einrichten', `
      <ul>
        <li>Vor dem ersten Spiel öffnet sich <b>„Kamera einrichten“</b> – ohne fertige Einrichtung geht es nicht ins Spiel (lokal kannst du auch „Ohne Kamera spielen“ und die Punkte eintippen).</li>
        <li><b>1. Handy hinstellen</b>: 1–2 m vor die Scheibe, am besten etwas unterhalb, die ganze Scheibe im Bild, Licht an. DartScan findet die Scheibe von selbst – meist in unter einer Sekunde.</li>
        <li><b>2. Raster prüfen</b>: Liegen die gelben Linien auf den Drähten und steht die 20 richtig? Dann <b>„✓ Passt“</b>. Falsche 20: im Bild auf die echte 20 tippen oder ↺ ↻.</li>
        <li>Findet DartScan die Scheibe nicht: <b>„Scheibe selbst markieren“</b> → auf die Mitte tippen. Klappt auch das nicht, ziehst du das Raster an 4 Punkten selbst auf die Scheibe (mit Lupe, rastet an den Ringen ein).</li>
        <li>Verrutscht das Handy etwas, wird das Raster automatisch nachgeführt. Wird es richtig bewegt, zählt DartScan so lange nicht, sucht die Scheibe von selbst neu – oder bietet <b>„Neu einrichten“</b> an.</li>
        <li>Der Punkt neben dem Kamerabild zeigt den Zustand: grün = bereit zum Werfen, gelb = wartet (z. B. Pfeile ziehen), rot = Handy bewegt.</li>
        <li><b>Zoom</b>: Die Kamera zoomt auf Wunsch automatisch auf die Scheibe.</li>
      </ul>`],
    ['Im Spiel', `
      <ul>
        <li>Oben der <b>Punktestand</b> aller Spieler, darunter der <b>Ø</b> (Durchschnitt pro 3 Pfeile). Wer dran ist, ist hervorgehoben.</li>
        <li>Die drei Felder zeigen die Pfeile der aktuellen Aufnahme. <b>Antippen</b> = korrigieren.</li>
        <li><b>Frühere Aufnahmen</b> (unter den Feldern aufklappen): Jeden älteren Pfeil kannst du antippen und ändern – oder mit „+“ einen vergessenen Pfeil nachtragen. Der Rest wird automatisch neu berechnet. Geht im normalen Spiel, gegen den Bot (deine Pfeile), online (deine Pfeile; bei Freunden darf der Host alle) und im Lernpfad.</li>
        <li><b>Eingeben</b>: Pfeil von Hand eintragen (erst Single/Double/Triple, dann die Zahl; Bull, 25 und Miss extra).</li>
        <li><b>Miss</b>: Fehlwurf eintragen. <b>Zurück</b>: letzten Pfeil zurücknehmen. <b>Weiter</b>: Aufnahme beenden, nächster Spieler.</li>
        <li><b>Automatisch weiter</b>: Sobald du die Pfeile aus der Scheibe ziehst, ist der nächste dran (abschaltbar in den Einstellungen).</li>
        <li><b>Finish-Vorschlag</b>: Ist ein Checkout möglich, zeigt DartScan den Weg (z. B. T20 · D20).</li>
        <li><b>Überworfen (Bust)</b>: Mehr als der Rest, genau 1 übrig oder bei Double-Out nicht mit einem Doppel auf 0 – dann zählt die ganze Aufnahme nicht.</li>
        <li>Am Spielende: <b>Revanche</b>, <b>Zurück</b> (letzten Pfeil korrigieren) oder <b>Zur Startseite</b>.</li>
      </ul>`],
    ['Ansage & Töne', `
      <ul>
        <li>Der <b>Lautsprecher-Knopf</b> (im Spiel und in der Lektion) schaltet die Ansage ein: „Triple 20“, „Hundertachtzig!“, „Rest 40“ …</li>
        <li>DartScan merkt sich deine Wahl. Weil Browser Ton erst nach einem Tipp erlauben, schaltet sich die Ansage nach dem Öffnen der Seite beim <b>ersten Tipp</b> von selbst wieder ein.</li>
        <li>Stimme und Tempo stellst du in den Einstellungen ein. <b>Soundeffekte</b> (Einschlag, 180-Fanfare, Sieg) lassen sich extra abschalten.</li>
      </ul>`],
    ['Sprachbefehle', `
      <p>Mikrofon-Knopf antippen (im Spiel oder in der Lektion). Sag zuerst <b>„Hey DartScan“</b> (gesprochen „Dart-Skän“) – nach dem Signalton darf der Befehl auch kurz danach kommen.</p>
      <ul>
        <li><b>„weiter“</b>, <b>„nächster“</b> · <b>„zurück“</b>, <b>„rückgängig“</b>, <b>„löschen“</b></li>
        <li><b>„korrigiere auf Triple 20“</b> (letzter Pfeil) · <b>„korrigiere den zweiten Pfeil auf Doppel 16“</b></li>
        <li><b>„korrigiere 4 auf 18“</b> (der Pfeil mit der 4) · <b>„nicht 4 sondern 18“</b> · <b>„18 statt 4“</b></li>
        <li><b>„der zweite war Triple 19“</b> · <b>„das war daneben“</b></li>
        <li><b>„Triple 20 eintragen“</b> · <b>„Bull eintragen“</b> · <b>„Fehlwurf“</b></li>
        <li><b>„Revanche“</b> / <b>„nochmal“</b> · <b>„Startseite“</b> · <b>„Statistik“</b> · <b>„Ansage aus/an“</b> · <b>„Hilfe“</b></li>
      </ul>
      <p>Mehrere Befehle auf einmal gehen auch: „korrigiere 4 auf 18 und 13 auf 1“. Korrekturen mit „korrigiere … auf …“ funktionieren auf Wunsch auch ohne „Hey DartScan“ (Einstellungen → Sprachbefehle).</p>
      <p class="muted small">Tipp: deutlich und nicht zu weit weg sprechen. Chrome oder Edge verwenden – andere Browser können keine Sprachbefehle.</p>`],
    ['Lernpfad', `
      <ul>
        <li>5 Stufen vom Anfänger zum Profi. Jede Übung schaltet die nächste frei, die letzte jeder Stufe ist eine <b>Prüfung</b>.</li>
        <li>Oben steht dein <b>Ziel</b> (z. B. „Triff 20“), darunter Fortschritt und wie viel noch fehlt. 1–3 Sterne je nach Ergebnis.</li>
        <li>Wie im Spiel: Kamera zählt mit, Pfeile ziehen = nächste Aufnahme. Nicht erkannte Pfeile (z. B. neben die Scheibe) zählen beim Ziehen als Miss.</li>
        <li>Eingeben, Miss, Zurück, Weiter, Ansage und Sprachbefehle funktionieren genauso wie im Spiel.</li>
        <li>Die <b>Tipps vom Coach</b> unter dem Kamerabild erklären die Technik.</li>
      </ul>`],
    ['Trophäen & Ligen', `
      <ul>
        <li>Online gegen <b>Zufallsgegner</b>: Sieg <b>+50 🏆</b>, Niederlage <b>−40 🏆</b> (nie unter 0). Gegen Freunde, Bots und im Turnier gibt es keine Trophäen.</li>
        <li>Ligen: Holz, Bronze (300), Silber (800), Gold (1500), Platin (2500), Diamant (4000), Champion (6000).</li>
        <li>Gegen denselben Gegner zählen höchstens 5 Spiele pro Tag. Ein entschiedenes Spiel kann nicht mehr geändert werden.</li>
        <li>Die <b>Trophäen-Rangliste</b> findest du unter Rangliste.</li>
      </ul>`],
    ['Wochenturnier (Samstag 17:00)', `
      <ul>
        <li>Jeden <b>Samstag um 17:00</b> (österreichische Zeit) gibt es ein großes Turnier für alle. Anmelden kannst du dich die ganze Woche unter <b>Turniere</b>.</li>
        <li>Ab <b>16:45</b> läuft der <b>Check-in</b>: online sein und „Jetzt einchecken“ tippen. Wer nicht eincheckt, ist nicht dabei.</li>
        <li>501, Double-Out, Best of 3, K.-o.-System. Der Sieger steht danach bei allen auf der Turnier-Seite.</li>
      </ul>`],
    ['Dartclub', `
      <ul>
        <li>Unten auf <b>Club</b>: einen Club gründen oder mit einem Code beitreten (bis 50 Mitglieder). Mit „Einladen“ schickst du deinen Freunden den Link.</li>
        <li><b>Chat</b> für alle Mitglieder, <b>Mitglieder</b> mit Trophäen, Average, Darts und Spielzeit dieser Woche, <b>Vergleich</b> als Club-Rangliste.</li>
        <li>Der Club-Chef kann Mitglieder entfernen und einen neuen Einladungscode erzeugen.</li>
      </ul>`],
    ['Profil: meine Darts', `
      <p>Im <b>Profil</b> trägst du ein, mit welchen Darts du spielst (Hersteller, Modell, Gewicht, Material, Schaft, Flight). Andere sehen das in deinem Spielerprofil – tippe online oder im Club auf einen Namen.</p>`],
    ['Online & Turniere', `
      <ul>
        <li><b>Zufallsgegner</b>: DartScan sucht einen Gegner auf deinem Niveau. Verlassen zählt als Aufgabe.</li>
        <li><b>Ausbullen</b>: Nach „Gegner gefunden“ hast du 15 Sekunden Zeit, dich bereit zu machen. Dann wirft jeder einen Pfeil aufs Bull – wer näher an der Mitte ist, fängt an (bei Gleichstand im Bullseye nochmal). Die Kamera erkennt den Pfeil, sonst „Von Hand eintragen“ und auf der Scheibe antippen. Bei Freunden kann der Host das Ausbullen im Warteraum ein- oder ausschalten.</li>
        <li><b>Mit Freunden</b>: Raum erstellen, Code oder Link teilen. Der Host wählt den Modus.</li>
        <li>Während der Gegner wirft, siehst du sein Live-Bild. Verdächtiges kannst du <b>melden</b>.</li>
        <li><b>Turniere</b>: anmelden, warten bis es voll ist, dann K.-o.-Runden. Der <b>Turnierbaum</b> zeigt, gegen wen du als Nächstes spielst.</li>
        <li>Für Online, Turniere und den Lernpfad brauchst du ein <b>Konto</b> (Profil → Anmelden).</li>
      </ul>`],
    ['Geräte koppeln (Laptop / Fernseher + Handys)', `
      <p>Gespielt wird am <b>Laptop/Computer</b> oder am <b>Fernseher</b> – mit allen Funktionen (online, Turniere, Bot, Club, Lernpfad, Statistik). Die Handys stehen an der Scheibe und zählen die Pfeile.</p>
      <ol>
        <li>Am Laptop bzw. Fernseher <b>dart-scan.com</b> öffnen → <b>Geräte koppeln</b> → „<b>Laptop / Computer</b>“ bzw. „<b>Fernseher</b>“. Es erscheinen ein Code und ein QR-Code.</li>
        <li>Am Handy <b>dart-scan.com</b> öffnen → <b>Geräte koppeln</b> → „<b>1. Handy als Kamera</b>“ → Code eingeben (oder einfach den QR-Code mit der Handykamera scannen).</li>
        <li>Erst wenn die Kopplung geklappt hat, schaltet sich die Kamera am Handy ein. Handy vor die Scheibe stellen – fertig.</li>
        <li>Freiwillig: ein <b>2. Handy</b> von der anderen Seite („<b>2. Handy als Kamera</b>“, gleicher Code). Es schaut sich jeden Pfeil zusätzlich an – das macht die Erkennung knapp an den Drähten noch genauer. Gezählt wird trotzdem nie doppelt.</li>
      </ol>
      <p>Am Laptop/Fernseher siehst du die Bilder <b>beider Handys</b> und ob sie die Scheibe erkannt haben. Mit dem Symbol oben im Spiel kannst du den Code jederzeit wieder anzeigen.</p>
      `],
    ['Statistik & Rangliste', `
      <ul>
        <li><b>Statistik</b>: 3-Dart-Average, First 9, Doppelquote, 180er, höchstes Finish, Siege, Heatmap (wohin du triffst), Ringe, Zahlen und Verlauf.</li>
        <li><b>Letzte Spiele</b>: jedes Spiel mit Datum, Modus, Gegner, Ergebnis und Average. Antippen zeigt die Punkte jeder Aufnahme.</li>
        <li>Es zählen nur die Würfe des Spielers, der als „Ich“ markiert ist. Mit Konto wird alles gesichert und ist auf jedem Gerät da.</li>
        <li><b>Rangliste</b>: weltweit nach Trophäen, Average, 180ern, Siegen usw.</li>
      </ul>`],
    ['Profil & Dartcoins', `
      <ul>
        <li><b>Profil</b>: anmelden (Google oder E-Mail), Namen für die Rangliste ändern, Erklärmodus und Einstellungen.</li>
        <li><b>Dartcoins</b> (Münze oben): 1 Runde = 1 Coin. In der Testphase sind die Coins unbegrenzt.</li>
      </ul>`],
    ['Einstellungen', `
      <ul>
        <li><b>Empfindlichkeit</b>: weiter links = empfindlicher. Bei Fehlerkennungen durch Licht oder Schatten nach rechts schieben.</li>
        <li><b>Wo ist die Pfeilspitze?</b> „Automatisch“ passt fast immer; nur bei sehr ungewöhnlichem Aufbau „unteres/oberes Ende“ wählen.</li>
        <li><b>Stimme</b> und <b>Tempo</b> der Ansage, mit „Testen“ anhören.</li>
        <li><b>Korrekturen ohne „Hey DartScan“</b>: „Korrigiere 4 auf 18“ geht dann auch ohne Aktivierungswort.</li>
        <li><b>Automatisch weiter</b>: nächster Spieler, sobald die Pfeile gezogen sind.</li>
        <li><b>Soundeffekte</b>: Einschlag, 180, Sieg …</li>
        <li><b>Automatischer Zoom</b> auf die Scheibe, <b>Raster nachführen</b>, wenn das Handy verrutscht, <b>Belichtung &amp; Fokus fixieren</b> (verhindert Fehlerkennungen durch nachregelnde Kamera).</li>
        <li><b>Pfeile außerhalb automatisch als Miss</b>: Sonst trägst du einen echten Fehlwurf mit „Miss“ ein.</li>
        <li><b>Erkennungsprotokoll</b>: Jede Korrektur wird mit Bild gespeichert – damit lässt sich die Erkennung verbessern.</li>
      </ul>`],
    ['Wenn etwas nicht klappt', `
      <p><b>Problem melden</b> (in den Einstellungen und im Profil): kurz beschreiben, Screenshot anhängen – wir bekommen die Meldung sofort.</p>
      <ul>
        <li><b>Pfeile werden erkannt, obwohl keine da sind</b>: Licht gleichmäßiger machen, Empfindlichkeit nach rechts, „Belichtung &amp; Fokus fixieren“ einschalten, nicht vor der Kamera stehen bleiben.</li>
        <li><b>Spitze knapp daneben</b>: einfach korrigieren – DartScan lernt aus deinen Korrekturen.</li>
        <li><b>Kein automatisches Weiter</b>: „Automatisch weiter“ in den Einstellungen prüfen; nach dem Ziehen kurz aus dem Bild gehen.</li>
        <li><b>Keine Ansage</b>: Lautsprecher-Knopf antippen, Handy nicht stumm, Lautstärke hoch.</li>
        <li><b>Sprachbefehle reagieren nicht</b>: Mikrofon im Browser erlauben, Chrome/Edge verwenden, Internet nötig.</li>
      </ul>`],
  ];

  let dlg = null;
  function build() {
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.id = 'dlg-help';
    dlg.className = 'help-dlg';
    dlg.innerHTML = `<form method="dialog" class="dlg">
        <div class="help-head"><h3>Spielerklärung</h3><button value="x" class="btn icon ghost" aria-label="Schließen">✕</button></div>
        <p class="muted small">Alle Funktionen und Einstellungen von DartScan. Tippe auf ein Thema.</p>
        <div class="help-list">${HELP.map(([t, h], i) => `<details${i === 0 ? ' open' : ''}><summary>${esc(t)}</summary><div class="help-body">${h}</div></details>`).join('')}</div>
        <div class="row help-foot"><button type="button" class="btn" id="help-tour">Erklärmodus starten</button><button value="ok" class="btn cta">Fertig</button></div>
      </form>`;
    document.body.appendChild(dlg);
    dlg.querySelector('#help-tour').onclick = () => {
      dlg.close();
      const st = $('#dlg-settings'); if (st && st.open) st.close();
      Tour.start();
    };
    return dlg;
  }
  const Help = { open() { const d = build(); if (!d.open) d.showModal(); d.querySelector('.help-list').scrollTop = 0; }, topics: HELP.map((h) => h[0]) };
  window.Help = Help;

  // Knopf in den Einstellungen
  (() => {
    const form = $('#dlg-settings form');
    if (!form || $('#s-help')) return;
    const b = document.createElement('button');
    b.type = 'button'; b.id = 's-help'; b.className = 'btn wide help-btn';
    b.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5"/></svg> Spielerklärung – alle Funktionen &amp; Einstellungen';
    b.onclick = () => Help.open();
    form.prepend(b);
  })();

  // ======================= Erklärmodus (Tour) =======================
  // Jeder Schritt: erst erklärt, dann macht es der Spieler selbst (Aufgabe). Info-Schritte gehen mit „Weiter“.
  const vis = (sel) => { const e = typeof sel === 'string' ? $(sel) : sel; if (!e) return null; const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2 && getComputedStyle(e).visibility !== 'hidden' ? e : null; };
  const onScreen = (name) => { const e = $('#screen-' + name); return !!e && !e.classList.contains('hidden'); };
  const G = () => DS.game;
  const lbl = (d) => (d ? `${d.seg}:${d.mult}` : '');

  const STEPS = [
    { t: 'Willkommen beim Erklärmodus!', x: 'Ich zeige dir Schritt für Schritt alles, was DartScan kann. Bei jedem Schritt erkläre ich kurz – dann <b>machst du es selbst</b>. Das Übungsspiel zählt nicht in deine Statistik und kostet keine Coins.', next: 'Los geht’s', pre: () => { if (!onScreen('home')) DS.homeButton(); } },
    { el: '#quick-mode', t: 'Spielmodus wählen', x: 'Bei 301, 501 oder 701 startet jeder mit so vielen Punkten. Wer zuerst genau auf 0 kommt, gewinnt.', task: 'Tipp auf <b>301</b> – das geht für die Übung am schnellsten.', done: () => DS.settings.startScore === 301 },
    { el: '#quick-players', t: 'Spieler', x: 'Hier stehen die Spieler. Über <b>Spieler &amp; Optionen</b> änderst du Namen, fügst Spieler hinzu, markierst wer „Ich“ ist und stellst Double-Out oder Single-Out ein.' },
    { el: '#quick-start', t: 'Spiel starten', x: 'Damit beginnt das Spiel.', task: 'Tipp auf <b>Spiel starten</b>.', done: () => onScreen('game') && G() && G().tour },
    { el: '#scoreboard', t: 'Der Punktestand', x: 'Wer dran ist, ist hervorgehoben. Die große Zahl ist der Rest, darunter der Ø (Durchschnitt pro 3 Pfeile).' },
    { el: '#cam-panel', t: 'Die Kamera', x: 'Mit <b>Kamera starten</b> zählt DartScan jeden Pfeil von selbst. Das Handy einfach so hinstellen, dass die ganze Scheibe im Bild ist. Für diese Übung tragen wir von Hand ein.' },
    { el: '#b-manual', t: 'Pfeil eintragen', x: 'Ohne Kamera – oder wenn ein Pfeil nicht erkannt wurde – trägst du ihn von Hand ein.', task: 'Tipp auf <b>Eingeben</b>, dann <b>Triple</b> und <b>20</b>.', start: (s) => { s.n = G() ? G().turn.darts.length : 0; }, done: (s) => G() && G().turn.darts.length > s.n },
    { el: '#turn-darts', t: 'Pfeil korrigieren', x: 'Hat die Kamera etwas falsch erkannt, tippst du einfach auf den Pfeil und wählst das richtige Feld. DartScan lernt aus deinen Korrekturen.', task: 'Tipp auf deinen Pfeil und ändere ihn, z. B. auf <b>Doppel 16</b>.', start: (s) => { const g = G(); s.was = g ? g.turn.darts.map(lbl).join() : ''; }, done: (s) => { const g = G(); return g && g.turn.darts.length > 0 && g.turn.darts.map(lbl).join() !== s.was; } },
    { el: '#b-miss', t: 'Fehlwurf', x: 'Ging ein Pfeil neben die Scheibe, trägst du ihn als Miss ein.', task: 'Tipp auf <b>Miss</b>.', start: (s) => { s.n = G() ? G().turn.darts.length : 0; }, done: (s) => G() && G().turn.darts.length > s.n },
    { el: '#b-undo', t: 'Zurücknehmen', x: 'Versehentlich eingetragen? <b>Zurück</b> nimmt den letzten Pfeil wieder raus.', task: 'Tipp auf <b>Zurück</b>.', start: (s) => { s.n = G() ? G().turn.darts.length : 0; s.id = G() ? G().turnId : 0; }, done: (s) => G() && (G().turn.darts.length < s.n || G().turnId !== s.id) },
    { el: '#b-next', t: 'Nächster Spieler', x: 'Mit <b>Weiter</b> ist der nächste Spieler dran. Mit Kamera passiert das automatisch, sobald du die Pfeile aus der Scheibe ziehst.', task: 'Tipp auf <b>Weiter</b>.', start: (s) => { s.id = G() ? G().turnId : 0; }, done: (s) => G() && G().turnId !== s.id },
    { el: '#screen-game [data-voice]', t: 'Ansage', x: 'DartScan sagt jeden Wurf an – „Triple 20“, „Hundertachtzig!“, „Rest 40“. Deine Wahl wird gemerkt.', task: 'Tipp auf den <b>Lautsprecher</b>, damit die Ansage an ist.', done: () => window.Speech && window.Speech.enabled, skipIf: () => window.Speech && window.Speech.enabled },
    { el: '#b-mic', t: 'Sprachbefehle', x: 'Mit dem Mikrofon steuerst du DartScan per Stimme: <b>„Hey DartScan, weiter“</b>, <b>„Hey DartScan, korrigiere 4 auf 18“</b> oder <b>„der zweite war Doppel 16“</b>. Alle Befehle stehen in der Spielerklärung.' },
    { el: '#b-link', t: 'Geräte koppeln', x: 'Hier zeigst du den Code für deine Handys an: am Laptop oder Fernseher spielen, ein oder zwei Handys sind die Kamera.' },
    { el: '#btn-homec', t: 'Die Home-Taste', x: 'Oben in der Mitte: Von überall zurück zur Startseite. Das Spiel wird dabei gespeichert.', task: 'Tipp auf <b>Home</b>.', done: () => onScreen('home') },
    { el: '#go-resume', t: 'Weiterspielen', x: 'Hier geht es mit dem gespeicherten Spiel genau dort weiter, wo du aufgehört hast.' },
    { el: '#go-bot', t: 'Gegen den Bot', x: 'Kein Gegner da? Spiel gegen den Bot – von Anfänger bis Weltklasse. Er wirft wie ein echter Spieler.' },
    { el: '#go-learn', t: 'Lernpfad', x: 'Training vom Anfänger zum Profi: Übungen mit Ziel, Sternen und Prüfungen. Jede geschaffte Übung schaltet die nächste frei.' },
    { el: '#go-online', t: 'Online spielen', x: 'Gegen Zufallsgegner auf deinem Niveau oder gegen Freunde per Code. Während der Gegner wirft, siehst du sein Live-Bild.' },
    { el: '#go-tourn', t: 'Turniere', x: 'K.-o.-Turniere mit Spielern aus aller Welt – mit Turnierbaum.' },
    { el: '#go-cam', t: 'Kamera einrichten', x: 'Hier richtest du die Kamera ein und testest die Erkennung, bevor du spielst.' },
    { el: '#tabbar [data-tab="stats"]', t: 'Statistik', x: 'Deine Zahlen: Average, Doppelquote, 180er und wohin du triffst.', task: 'Tipp auf <b>Statistik</b>.', done: () => onScreen('stats') },
    { el: '#stats-body', t: 'Deine Auswertung', x: 'Oben die wichtigsten Werte, darunter die Heatmap: je heller, desto öfter triffst du dort hin. Es zählen nur Würfe des Spielers, der als „Ich“ markiert ist.' },
    { el: '#tabbar [data-tab="club"]', t: 'Dartclub', x: 'Gründe mit deinen Freunden einen Club: Chat, eure Statistiken im Vergleich und wer wie viel spielt.', task: 'Tipp auf <b>Club</b>.', done: () => onScreen('club') },
    { el: '#tabbar [data-tab="rank"]', t: 'Rangliste', x: 'Vergleich dich mit Spielern aus aller Welt – nach Trophäen, Average, 180ern und mehr.', task: 'Tipp auf <b>Rangliste</b>.', done: () => onScreen('rank') },
    { el: '#tabbar [data-tab="profile"]', t: 'Profil', x: 'Konto, Name in der Rangliste, Einstellungen – und dieser Erklärmodus.', task: 'Tipp auf <b>Profil</b>.', done: () => onScreen('profile') },
    { el: '#pf-settings', t: 'Einstellungen', x: 'Empfindlichkeit, Stimme, automatisches Weiter und mehr. Ganz oben findest du die <b>Spielerklärung</b> zum Nachlesen.', task: 'Öffne die <b>Einstellungen</b>, schau dich um und schließ sie mit <b>Fertig</b>.', start: (s) => { s.opened = false; }, done: (s) => { const d = $('#dlg-settings'); if (d.open) s.opened = true; return s.opened && !d.open; } },
    { t: 'Geschafft! 🎯', x: 'Du kennst jetzt alles Wichtige. Die <b>Spielerklärung</b> findest du jederzeit in den Einstellungen, den Erklärmodus im Profil. Viel Spaß beim Werfen!', next: 'Abschließen' },
  ];

  const T = { active: false, i: 0, st: {}, hl: null, card: null, timer: null, okT: 0 };
  function ui() {
    if (T.card) return;
    T.hl = document.createElement('div'); T.hl.className = 'tour-hl'; T.hl.id = 'tour-hl';
    T.card = document.createElement('div'); T.card.className = 'tour-card'; T.card.id = 'tour-card';
    T.card.setAttribute('role', 'dialog'); T.card.setAttribute('aria-live', 'polite');
    document.body.append(T.hl, T.card);
    T.card.addEventListener('click', (e) => {
      const b = e.target.closest('[data-tour]');
      if (!b) return;
      const a = b.dataset.tour;
      if (a === 'next') go(T.i + 1);
      else if (a === 'skip') go(T.i + 1);
      else if (a === 'end') { if (confirm('Erklärmodus beenden?')) stop(false); }
    });
  }
  // Während der Tour nur das markierte Element (und offene Dialoge) bedienbar
  function guard(e) {
    if (!T.active || !e.isTrusted) return; // Klicks, die die App selbst auslöst (z. B. Schnellstart -> Spiel starten), nie blockieren
    const s = STEPS[T.i];
    if (e.target.closest('#tour-card') || e.target.closest('dialog[open]')) return;
    const el = s && s.task && s.el && $(s.el);
    if (el && el.contains(e.target)) return;
    e.preventDefault(); e.stopPropagation();
    if (e.type === 'click') { T.card.classList.remove('nudge'); void T.card.offsetWidth; T.card.classList.add('nudge'); }
  }
  document.addEventListener('click', guard, true);
  document.addEventListener('pointerdown', guard, true);

  function render() {
    const s = STEPS[T.i];
    const el = s.el ? vis(s.el) : null;
    const n = STEPS.length, done = T.okT && Date.now() - T.okT < 900;
    T.card.innerHTML = `<div class="tour-top"><span class="tour-n">Schritt ${T.i + 1} von ${n}</span><button class="tour-x" data-tour="end" aria-label="Erklärmodus beenden">✕</button></div>
      <div class="tour-prog"><i style="width:${Math.round(((T.i + 1) / n) * 100)}%"></i></div>
      <h3>${esc(s.t)}</h3><p>${s.x}</p>
      ${s.task ? `<p class="tour-task ${done ? 'ok' : ''}">${done ? '✓ Super!' : '<b>Jetzt du:</b> ' + s.task}</p>` : ''}
      <div class="tour-btns">${s.task ? '<button class="btn ghost" data-tour="skip">Überspringen</button>' : `<button class="btn cta" data-tour="next">${esc(s.next || 'Weiter')}</button>`}</div>`;
    place(el);
  }
  function place(el) {
    const anyDlg = document.querySelector('dialog[open]');
    T.card.classList.toggle('behind', !!anyDlg);
    T.hl.classList.toggle('hidden', !el || !!anyDlg);
    if (!el) { T.card.classList.add('center'); T.card.classList.remove('top'); return; }
    T.card.classList.remove('center');
    const r = el.getBoundingClientRect(), pad = 6;
    Object.assign(T.hl.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + 2 * pad + 'px', height: r.height + 2 * pad + 'px' });
    T.card.classList.toggle('top', r.top + r.height / 2 > window.innerHeight * 0.55);
  }
  function go(i) {
    T.okT = 0;
    if (i >= STEPS.length) return stop(true);
    T.i = i; T.st = {};
    const s = STEPS[i];
    try { s.pre && s.pre(); } catch (_) {}
    // Element fehlt (z. B. kein Mikrofon im Browser) -> Schritt überspringen; Aufgaben, die schon erledigt sind, auch
    if (s.skipIf && s.skipIf()) return go(i + 1);
    if (s.el && !s.task && !vis(s.el)) return go(i + 1); // Aufgaben ohne sichtbares Element bleiben (mit „Überspringen“)
    try { s.start && s.start(T.st); } catch (_) {}
    const el = s.el && $(s.el);
    if (el && !el.closest('.tabbar') && !el.closest('.topbar')) el.scrollIntoView({ block: 'center' });
    render();
  }
  function tick() {
    if (!T.active) return;
    const s = STEPS[T.i];
    if (s.task && !T.okT) {
      let ok = false;
      try { ok = s.done(T.st); } catch (_) {}
      if (ok) {
        T.okT = Date.now(); render();
        window.Sound && window.Sound.ok && window.Sound.ok();
        const at = T.i;
        setTimeout(() => { if (T.active && T.i === at) go(T.i + 1); }, 900);
        return;
      }
    }
    // Info-Schritt, dessen Element (noch) nicht sichtbar ist (z. B. andere Seite) -> trotzdem anzeigen, mittig
    place(s.el ? vis(s.el) : null);
  }

  function start() {
    if (T.active) return;
    if (document.body.classList.contains('display-mode')) return;
    ui();
    // Gespeichertes Spiel und Modus sichern – das Übungsspiel überschreibt sie sonst
    if (!LS.get('ds.tourBackup', null)) LS.set('ds.tourBackup', { localGame: LS.get('ds.localGame', null), startScore: DS.settings.startScore });
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    T.active = true;
    document.body.classList.add('touring');
    clearInterval(T.timer); T.timer = setInterval(tick, 200);
    window.addEventListener('resize', tick); window.addEventListener('scroll', tick, true);
    go(0);
  }
  function restore() {
    const b = LS.get('ds.tourBackup', null);
    if (!b) return;
    if (b.localGame) LS.set('ds.localGame', b.localGame); else LS.del('ds.localGame');
    if (b.startScore) { DS.settings.startScore = b.startScore; DS.saveSettings(); }
    LS.del('ds.tourBackup');
  }
  function stop(finished) {
    T.active = false;
    clearInterval(T.timer);
    window.removeEventListener('resize', tick); window.removeEventListener('scroll', tick, true);
    document.body.classList.remove('touring');
    if (T.card) { T.card.remove(); T.hl.remove(); T.card = T.hl = null; }
    if (DS.dropTourGame) DS.dropTourGame();
    restore();
    if (finished) {
      LS.set('ds.tourDone', true);
      DS.toast('Erklärmodus abgeschlossen ✓', 3000);
    }
    if (DS.renderHome) DS.renderHome();
    if (DS.renderProfile && onScreen('profile')) DS.renderProfile();
  }
  const Tour = { start, stop: () => stop(false), get active() { return T.active; }, get step() { return T.active ? T.i : -1; }, steps: STEPS.length };
  window.Tour = Tour;
  // Tour wurde mitten drin abgebrochen (Seite neu geladen) -> gesichertes Spiel zurückholen
  if (LS.get('ds.tourBackup', null)) { const g = LS.get('ds.localGame', null); if (!g || g.tour) restore(); else LS.del('ds.tourBackup'); DS.renderHome && DS.renderHome(); }
})();
