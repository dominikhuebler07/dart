# DartScan 🎯

Website, die eine Dartscheibe mit der Handykamera beobachtet und die Punkte automatisch zählt.
Spielmodi 301 / 501 / 701 (Double- oder Single-Out), lokal mit 1–8 Spielern oder online gegeneinander per Raum-Code.
Dazu Statistik (Heatmap, Felder, Average, Doppelquote …), Konten per Google oder E-Mail und eine Weltrangliste.

## Projektstruktur

| Datei | Inhalt |
|---|---|
| `server.js` | Express-Server (liefert die Seite aus) + WebSocket unter `/ws` |
| `rooms.js` | Online: Räume mit Freunden, Zufallsgegner, öffentliche Turniere, Live-Kamerabild, Melden, Aufgabe bei Abwesenheit |
| `links.js` | Geräte koppeln: Fernseher/Laptop als Bildschirm, zweites Handy als 2. Kamera |
| `auth.js` | Prüft die Firebase-Anmeldung auf dem Server (ohne Zusatzpaket) |
| `store.js` | Dauerhafter Speicher auf dem Server (Firestore mit Dienstkonto, sonst Datei `data/store.json`) |
| `social.js` | Trophäen & Ligen, Dartclubs mit Chat, Spielzeit, Wochenturnier, Bug-Meldungen, Chef-Zahlen |
| `guard.js` | Sicherheit: Sicherheits-Header (CSP), Begrenzung von Verbindungen und Nachrichten |
| `moderation.js` | Spieler melden (Bilder, Spielverlauf, Screenshot) und Sperren |
| `admin.js` + `admin/` | Chef-Übersicht unter `/admin` (nur für dich) |
| `reports.js` | Meldungen per Telegram (oder Discord/Brevo) + Übersicht `/admin/meldungen` |
| `public/game.js` | Spiellogik X01 (Bust, Double-Out, Undo, Checkout-Vorschläge), läuft im Browser und auf dem Server |
| `public/board.js` | Scheibengeometrie (mm), Punkteberechnung, SVG-Scheibe |
| `public/boardfinder.js` | Scheibensuche 3.0: findet die Scheibe über Speichen, Ringe und das Schwarz-Weiß-Muster (Einrichtung, Nachführen), Kameramodell |
| `public/finder-worker.js` | Scheibensuche im Hintergrund (Web Worker), damit die Seite flüssig bleibt |
| `public/detector.js` | Pfeilerkennung (Bild- und Farbvergleich, Pfeilspitze, Zoom, Pfeile-gezogen-Erkennung) |
| `public/fuse.js` | Verrechnet die Treffer von zwei Kameras zu einem genaueren Punkt |
| `public/app.js` | Spiel-Oberfläche, Kamera, Einrichtungs-Assistent („Kamera einrichten“), Lernpfad, Online-Client |
| `public/link.js` | Geräte koppeln (Handy-Seite), Bildschirm-Modus, 2.-Kamera-Modus |
| `public/bot.js` | Bot-Gegner in 5 Stärken (wirft wie ein echter Spieler mit Streuung) |
| `public/community.js` | Club, Trophäen, Spielerprofile, Wochenturnier-Karte, „Problem melden“, Startseiten-Hinweise |
| `public/learn.js` | Lernpfad: 32 Übungen in 5 Stufen (Karte), Fortschritt im Konto |
| `public/qr.js` | QR-Code für den Koppel-Code am Bildschirm |
| `public/ui.js` | Navigation, Statistik-Seite, Weltrangliste, Profil/Anmeldung |
| `public/stats.js` | Statistik erfassen und auswerten |
| `public/account.js` | Konten, Cloud-Speicher (Statistik + Lernpfad), Rangliste (Firebase) |
| `public/speech.js` / `voicecmd.js` | Ansage, Sprachbefehle („Hey DartScan“) |
| `public/help.js` | Spielerklärung (alle Funktionen & Einstellungen) und Erklärmodus (geführte Tour zum Selbermachen) |
| `public/scrollrail.js` | Scroll-Streifen rechts (normal wischen, ohne das Kamerabild zu berühren) |
| `public/firebase-config.js` | **Deine Firebase-Zugangsdaten** (nicht im ZIP, bleibt bei dir) |
| `firestore.rules` | Sicherheitsregeln für die Datenbank (in Firebase einfügen) |
| `test/` | `npm test`: Regeln, Erkennung, Pfeile ziehen, Online, Turniere, Kopplung, 2 Kameras, Anmeldung, Lernpfad, Sprachbefehle. `npm run bench-scheibe`: Prüfstand Scheibensuche mit 60 nachgebauten Zimmern |

## Neu in Version 3.0 – Kamera einrichten, komplett neu

Nach vielen Meldungen („Scheibe wird nicht erkannt“, „Pfeile werden nicht gezählt“, „zeigt Bewegung, obwohl keine war“) ist die Einrichtung der Kamera von Grund auf neu gebaut.

**Ablauf: erst einrichten, dann spielen**
- Vor jedem Spiel (lokal, gegen den Bot, online, Turnier, Lernpfad) öffnet sich **„Kamera einrichten“**, solange die Kamera nicht eingerichtet ist. Mit falschem oder fehlendem Raster kommt man nicht mehr ins Spiel.
- Nur 2 Schritte: **1. Handy hinstellen** – DartScan findet die Scheibe selbst. **2. Raster prüfen** – das Bild zoomt auf die Scheibe, man sieht klar, ob die gelben Linien auf den Drähten liegen, und tippt **„✓ Passt“**. Falsche 20: auf die echte 20 tippen oder ↺ ↻.
- Klappt es nicht: nach ein paar Sekunden kommen konkrete Tipps und **„Scheibe selbst markieren“** (Mitte antippen, dann wird dort gesucht). Als letzte Stufe zieht man das Raster an 4 Punkten selbst auf die Scheibe (große Anfasser, Lupe, rastet an den Ringen ein).
- Lokal geht weiterhin **„Ohne Kamera spielen“** (Punkte eintippen), online nicht.
- Ist die Kamera eingerichtet, startet das nächste Spiel sofort ohne Assistent. **„Neu einrichten“** unter dem Kamerabild öffnet ihn jederzeit, auch mitten im Spiel (der Spielstand bleibt).

**Scheibensuche 3.0**
- Die alte Suche hat alle roten und grünen Pixel im Bild benutzt. Rote/grüne Wände, Holzschränke, Poster oder ein farbiger Surround haben sie in die Irre geführt, und sie brauchte 2–5 s.
- Die neue Suche findet zuerst den Mittelpunkt über die 20 Speichen (Kanten im Bild „zeigen“ auf die Mitte), misst dann entlang von 96 Strahlen Triple- und Doppelring und prüft am Ende das Schwarz-Weiß-Muster der 20 Felder. Ein Raster, bei dem das Muster nicht passt, wird nie mehr angenommen.
- Prüfstand mit 120 nachgebauten Zimmern (Schränke, farbige Wände, LED-Ring, Poster, Gegenlicht, schräge Handys, Pfeile in der Scheibe): **alte Suche 20 %**, **neue Suche 98 %** auf ±2,5 mm genau, **0 falsche Raster**. Dauer im Median **0,2 s** statt 2 s.
- Am langsamen Handy (CPU 4× gedrosselt) dauert die Suche gut 1 s.

**Pfeile werden gezählt, auch bei schwierigem Licht**
- Bisher wurde die Scheibe als „verloren“ markiert, sobald die Farben schlecht zu erkennen waren (warmes Licht, blasse Ringe) – dann wurde gar nichts mehr gezählt. Jetzt entscheidet nur noch das Schwarz-Weiß-Muster, ob die Scheibe noch am selben Platz ist.
- Das Nachführen verschiebt das Raster nur noch, wenn die neue Lage eindeutig besser passt.

**Keine falsche „Bewegung“ mehr**
- Helligkeitsänderungen (Lampe, Wolken, automatische Belichtung) zählen nicht mehr als Bewegung.
- Der Lagesensor ist weniger empfindlich, und „Handy wird bewegt“ erscheint nur noch, wenn sich auch das Bild wirklich verschoben hat.
- Wird das Handy richtig bewegt, pausiert die Erkennung, DartScan sucht die Scheibe selbst neu („Handy wurde bewegt – Scheibe neu erkannt ✓“). Klappt das nicht, erscheint **„Neu einrichten“**.

**Online bei schwachem Internet**
- Das Live-Kamerabild wird jetzt nur noch geschickt, wenn das vorige angekommen ist. Vorher haben sich bei langsamem Upload die Bilder gestaut und Würfe kamen 6 bis über 20 s verspätet an. Im Test mit sehr langsamem Upload (12 KB/s) kommen Würfe jetzt nach 0,4–0,6 s an, das Live-Bild läuft weiter.

**Für die Kopplung**
- Ist ein Handy als Kamera gekoppelt, richtet man die Kamera direkt am Handy ein. Der Laptop/Fernseher zeigt so lange „Kamera wird am Handy eingerichtet …“.

## Neu in Version 2.9.9 – Aufgabe-Siege zählen nicht mehr als Finish

- Gab der Gegner online auf, während man selbst am Zug war, wurden die Restpunkte als „Höchstes Finish“ gezählt (in der Rangliste auf 170 begrenzt) und im Spielprotokoll als letzte Aufnahme (oft als 180er). Jetzt zählt nur ein echtes Finish (Rest genau auf 0). Solche Spiele stehen im Protokoll als „Sieg (Aufgabe)“.
- Bestehende falsche Werte (Höchstes Finish über 170) werden beim Laden der Statistik automatisch bereinigt und in die Rangliste übertragen.

## Neu in Version 2.9.8 – Kamera hinstellen, Scheibe wird von selbst erkannt

- **Nach dem Hinstellen wird frisch gesucht**: Wurde das Handy bewegt (Bild oder Lagesensor), sucht DartScan die Scheibe neu, sobald es 1 s ruhig steht, und vergleicht mit dem Raster. Ein verschobenes Raster bleibt nicht mehr stehen. Ergebnisse, die während einer Bewegung gefunden werden, werden verworfen.
- **Alte Kalibrierung bleibt nicht falsch stehen**: Die Prüfung beim Kamerastart gibt nicht mehr nach ein paar Versuchen auf, und alle 20 s (wenn keine Pfeile stecken) wird im Hintergrund kontrolliert.
- **Kamerastart immer mit dem ganzen Bild**, Auto-Zoom standardmäßig aus (in den Einstellungen einschaltbar), Hardware-Zoom wird nicht mehr benutzt (am iPhone wechselt sonst teils die Linse und das Bild springt). Zoomen geht weiter mit + / − oder „Auf Scheibe“.
- **Suchergebnisse gehen nicht mehr verloren**, wenn sich währenddessen Bildgröße oder Ausschnitt ändern (wird umgerechnet). Fehler im Hintergrund-Rechner: automatisch normale Suche.
- **Meldungen** enthalten jetzt Such-Infos (Versuche, Qualität, Dauer, Fehler, Bildgröße, Zoom).

## Neu in Version 2.9.7 – Kamerabild bleibt stehen

- **Kamera-Wächter**: Manche Handys liefern plötzlich keine neuen Kamerabilder mehr (iPhone z. B. nach Spracheingabe, Anruf, Kontrollzentrum, App-Wechsel oder im TikTok-/Instagram-Browser). Das Bild blieb stehen, DartScan zeigte „Bereit – wirf!“ und sah keinen Pfeil. Jetzt erkennt DartScan das nach etwa 3 s (Bild Pixel für Pixel gleich und keine neuen Bilder vom Browser) und startet die Kamera selbst neu – Kalibrierung, Zoom und Spielstand bleiben. Der Spieler bekommt einen Hinweis, Pfeile aus dieser Zeit über „Eingeben“ einzutragen. Ein angehaltenes Video läuft sofort weiter; eine unterbrochene Kamera (Anruf, andere App) wird nach 4 s neu geöffnet. Höchstens 3 Neustarts in 2 Minuten, danach ein Tipp (Spracheingabe aus, im normalen Browser öffnen).
- **Meldungen**: Im Feld „Kamera“ steht jetzt, ob und wie oft das Bild hing – in `/admin` sichtbar.
- **„Kamera neu starten“ mitten in der Aufnahme**: Hinweis, dass bereits steckende Pfeile eingetragen werden müssen.
- Nach dem Finden der Scheibe wird einmal weniger nachgemessen (kürzerer Hänger).

## Neu in Version 2.9.6 – Feedback nach dem Release

- **Kalibrierung**: Die Scheibensuche läuft im Hintergrund (`public/finder-worker.js`), die Seite bleibt flüssig. Drei Farbaufbereitungen (normal, verstärkt, Weißabgleich) finden die Scheibe auch bei warmem/gelbem Licht und blassen Farben. Nach dem Finden fragt die App „Stimmt die 20?“ (↺/↻ dreht in 36°-Schritten, Antippen der echten 20 geht auch). Wird nichts gefunden, erscheint nach 8 s Hilfe mit Tipps und „Von Hand (4 Punkte)“ samt kleiner Zeigescheibe.
- **Kamera-Start**: Mehrere Versuche mit kleinerer Auflösung; bei „Zugriff verweigert“, „Kamera belegt“ usw. ein Hilfe-Fenster mit Schritten für iPhone, Android und Windows. Hinweis im TikTok-/Instagram-/Google-App-Browser.
- **Online nur mit Kamera**: Vor dem Spiel ein Kamera-Check; der Server nimmt Würfe nur an, wenn in den letzten 30 s ein Kamerabild kam. Abschalten am Server mit `CAM_REQUIRED=0`.
- **Ausbull-Fenster**: Kamerabild direkt im Fenster, Knöpfe „Kamera an/aus“.
- **Schwaches Internet**: Antwortzeit wird gemessen, Hinweis oben („Schwaches Internet“, „Verbindung unterbrochen“). Große Bilder werden bei voller Leitung ausgelassen, Würfe haben Vorrang.
- **Anmeldung**: Mehrere Versuche beim Holen des Schlüssels, klare Meldungen (Internet, Server, Konto).
- **Clubs**: Liste „Clubs entdecken“ für alle; beitreten mit Code oder per Anfrage an den Club-Chef (annehmen/ablehnen unter Mitglieder).
- **Profilbild**: Symbol auswählen (keine Foto-Uploads). Firestore-Regeln: Feld `av` in `leaderboard` erlaubt.
- **Automatisch weiter**: Sicherheitsnetz – 12 s nach dem 3. Pfeil geht es weiter, auch wenn das Ziehen nicht erkannt wird.
- **Laptop/Gegner-Ansicht**: Kamerabild auf die Scheibe zugeschnitten (bis 720 px) – größer und schärfer.

## Neu in Version 2.9.1 – Warteliste herunterladen

- Chef-Übersicht (`/admin`): neue Karte **„Warteliste“** mit Knopf **„Warteliste herunterladen (CSV)“**. Liest alle Einträge der Warteliste aus Firestore (`waitlist`), jede E-Mail einmal, sortiert nach Platz. Spalten: EMAIL, FIRSTNAME, PLATZ, DARTCOINS, EINGELADEN – passt direkt für den Import in Brevo.

## Neu in Version 2.9 – Ausbullen, Gewinnanimation, Rechtliches

- **Online: „Gegner gefunden“** als Animation, danach **15 Sekunden Vorbereitung** (Countdown) und dann **Ausbullen**: Jeder wirft einen Pfeil aufs Bull, wer näher an der Mitte ist, fängt an. Würfe des Gegners werden erst gezeigt, wenn beide geworfen haben; beide im Bullseye = nochmal. Wer nicht wirft (60 s), verliert das Ausbullen. Erkennung per Kamera (auch Laptop + Handy) oder „Von Hand eintragen“ (Stelle auf der Scheibe antippen).
- Online-Zufallsgegner und Turniere: Ausbullen immer. **Freunde-Raum**: im Warteraum „Wer fängt an?“ → Ausbullen / Reihenfolge.
- **Ansagen online**: „Du fängst an“ / „Dein Gegner fängt an“, danach bei jedem Wechsel „Du bist dran“ bzw. „Name ist dran“.
- **Gewinnanimation** (Strahlen, Scheibe, „GAME SHOT!“, Konfetti) – lokal, gegen den Bot und online für den Sieger. Antippen überspringt.
- **Ranglisten nur mit E-Mail-Konto** (Trophäen-Rangliste und Weltrangliste; Firestore-Regel prüft die E-Mail im Anmelde-Ausweis).
- **Heatmap leeren** in der Statistik (zweimal tippen; die übrige Statistik bleibt).
- **Rechtliches**: `/rechtliches` mit Impressum, Datenschutzerklärung und Nutzungsbedingungen (Links unten in den Einstellungen und beim Anmelden; Kurzadressen `/impressum`, `/datenschutz`, `/nutzungsbedingungen`).
- Schriften liegen jetzt auf dem eigenen Server (`public/fonts`, SIL Open Font License) – keine Verbindung mehr zu Google Fonts.
- Für Tests: `BULL_OFF=0` schaltet das Ausbullen am Server aus, `PREP_MS` verkürzt die Vorbereitung.

## Neu in Version 2.8.1 – Das 2. Handy zählt mit

- Pfeile, die **nur das 2. Handy** sieht (z. B. weil sie für das 1. Handy verdeckt sind), werden jetzt auch gezählt. Das 2. Handy meldet alle Pfeile, die es selbst erkannt hat; der Laptop ordnet sie den schon gezählten Pfeilen zu. Bleibt einer übrig und hat das 1. Handy ihn nach 1,8 s nicht gemeldet, zählt er – im Feld steht dann „2. Handy“.
- Nie doppelt: Meldet das 1. Handy denselben Pfeil später doch noch, wird er nicht nochmal gezählt. Nimmst du einen solchen Pfeil mit „Zurück“ weg, kommt er nicht wieder.

## Neu in Version 2.8 – Einfach koppeln, frühere Aufnahmen ändern

- **Geräte koppeln ganz einfach**: vier Auswahlen – „Laptop / Computer“, „Fernseher“, „1. Handy als Kamera“, „2. Handy als Kamera“. Laptop bzw. Fernseher zeigen einen Code + QR-Code, die Handys geben ihn ein (oder scannen den QR-Code, dann wird automatisch 1. bzw. 2. Handy gewählt). Am Fernseher gehen jetzt **alle Funktionen** wie am Laptop (größere Schrift).
- **Kamera erst nach der Kopplung**: Das Handy schaltet die Kamera erst ein, wenn die Kopplung geklappt hat – und wieder aus, wenn getrennt wird.
- **Beide Handys am Laptop/Fernseher**: Liste mit 1. und 2. Handy (verbunden / Scheibe erkannt) und die Livebilder beider Handys nebeneinander. Die Pfeile vom 1. Handy werden mit dem Blick des 2. Handys verrechnet (nie doppelt gezählt).
- Neu laden am Laptop/Fernseher oder Handy: gleicher Code, die Verbindung kommt von selbst wieder.
- **Frühere Aufnahmen ändern**: Unter „Frühere Aufnahmen“ jeden älteren Pfeil antippen und ändern oder mit „+“ einen vergessenen Pfeil nachtragen – Rest, Bust und Statistik werden neu berechnet. Normal, gegen den Bot (eigene Pfeile), online (eigene Pfeile, bei Freunden der Host alle; der Server prüft das) und im Lernpfad. Würde eine Änderung das Spiel schon früher beenden, wird sie abgelehnt.

## Neu in Version 2.7.2 – Mehr Pixel auf der Scheibe

- Ist die Scheibe klein im Kamerabild (Handy weit weg, stark gezoomt), fragt DartScan die Kamera automatisch nach einer höheren Auflösung (bis 4K), damit ein Pixel wieder unter ca. 1 mm auf der Scheibe entspricht. Auswertung von Erkennungsprotokollen: Fehler lagen fast nur 1–4 mm neben einer Feldgrenze bei ca. 1,3 mm pro Pixel.

## Neu in Version 2.7.1 – Erkennung nachschärfen

- **Fein-Drehung lernen**: Werden Pfeile genau an einer Segmentgrenze mehrmals dem Nachbarfeld zugeordnet (z. B. 17 statt 3, 19 statt 7) und korrigiert, dreht DartScan das Raster nach 3 gleichartigen Korrekturen minimal nach (höchstens ±3°). Wird zurückgesetzt, wenn das Handy anders steht.
- **Laptop + Kamera-Handy**: Korrekturen am Laptop gehen ans Handy – dort wird daraus gelernt, und der Eintrag im Erkennungsprotokoll kommt **mit Bildausschnitten und Kalibrierung** zurück (vorher war das Protokoll am Laptop ohne Bilder).

## Neu in Version 2.7 – Am Laptop spielen

- **Am Laptop/PC spielen, Handy ist nur die Kamera**: Handy → Geräte koppeln → „Dieses Handy ist die Kamera für den Laptop“ (zeigt einen Code, oder direkt `?kamera`). Laptop → dart-scan.com → Geräte koppeln → Code eingeben. Der Laptop ist dann eine ganz normale DartScan-App mit **allen** Funktionen (online, Turniere, Bot, Club, Lernpfad, Statistik, Konto); das Handy erkennt die Pfeile und schickt sie an den Laptop, dazu ein Livebild (auch für Online-Gegner). Der alte Modus „nur Bildschirm“ bleibt für Fernseher.
- **Bot** realistischer: Anfänger Ø ca. 18, Hobby ~26, Vereinsspieler ~40, Profi ~60, Weltklasse ~88. Schwächere Stufen zielen aufs große Feld, verziehen öfter und treffen Doppel schlechter. Der Bot wirft ca. alle 2 Sekunden und wartet, bis die Ansage fertig ist.
- **Ansage beim Spielerwechsel**: „Max ist dran“ (im Finishbereich mit Rest), „Der Bot ist dran“.
- **Erkennung**: Das Lernen aus Korrekturen ist vorsichtiger (erst nach 6 gleichartigen Korrekturen, höchstens ±4 mm) und wird automatisch zurückgesetzt, wenn das Handy anders steht. Eine falsche Korrektur kann die Erkennung so nicht mehr dauerhaft verstellen.

## Neu in Version 2.6.1 – Melden & Sperren

- **Spieler melden** (Schummeln, Kamera aus, falsche Pfeile, Beleidigung): direkt im laufenden Online-Spiel mit dem Knopf „🚩 Melden“ beim Live-Bild des Gegners, nach dem Spiel („Gegner melden“) und in jedem Spielerprofil („🚩 Melden“). Mit Grund, Beschreibung und Screenshot; im Spiel werden die letzten Kamerabilder und der Spielverlauf automatisch mitgeschickt.
- **Chef-Übersicht** `/admin` → „🚩 Schummel-Meldungen“: Bilder ansehen, Spielverlauf, wie oft der Spieler schon gemeldet wurde, **Sperren** (1/3/7/30 Tage oder dauerhaft, mit Grund) oder „Erledigt“. Liste „⛔ Gesperrte Spieler“ mit „Entsperren“. Spieler lassen sich auch über die Suche direkt sperren.
- Gesperrte Konten fliegen sofort raus, sehen Dauer und Grund und können nicht mehr online spielen, keine Trophäen sammeln, nicht im Club schreiben und stehen in keiner Rangliste. „Problem melden“ geht weiterhin.
- Behoben: Fehlermeldung „social.hello is not a function“ (z. B. bei Rangliste → Trophäen); dadurch klappte auch die Anmeldung beim Server manchmal nicht.
- Wichtig: Die neue `firestore.rules` einmal in Firebase einfügen (sperrt Gesperrte aus der Weltrangliste).

## Neu in Version 2.6 – Launch-Version

- **Wochenturnier**: jeden Samstag 17:00 (österreichische Zeit). Anmelden die ganze Woche unter *Turniere*, Check-in ab 16:45, dann 501 Double-Out, Best of 3, K.-o.-System. Wer gewinnt, steht als Wochensieger auf der Turnierseite.
- **Gegen Bot**: 5 Stärken (Anfänger Ø ~30, Hobby ~45, Vereinsspieler ~60, Profi ~80, Weltklasse ~98). Der Bot zielt wie ein echter Spieler und streut.
- **Letzte Spiele** in der Statistik: jedes Spiel mit Modus, Gegner, Ergebnis, Average, 180ern, Finish – antippen zeigt jede Aufnahme.
- **Dartclub** (neuer Tab *Club*): gründen oder per Code/Link beitreten (bis 50), Chat, Mitglieder mit Trophäen/Average/Darts/Spielzeit, Vergleich.
- **Trophäen** wie bei Clash Royale: online gegen *Zufallsgegner* Sieg +50, Niederlage −40 (nie unter 0), Ligen Holz bis Champion, Trophäen-Rangliste. Ein entschiedenes Zufallsspiel kann nicht mehr geändert werden; gegen denselben Gegner zählen höchstens 5 Spiele pro Tag.
- **Meine Darts** im Profil – andere sehen sie im Spielerprofil.
- **Problem melden** (Einstellungen und Profil): Beschreibung + Screenshot, kommt sofort per Telegram und steht in der Chef-Übersicht.
- **Chef-Übersicht** `/admin`: wer gerade online ist und spielt, Konten, aktive Spieler, Neuanmeldungen, Spielminuten, Spiele je Modus, Diagramme der letzten 30 Tage, Clubs, Trophäen, Wochenturnier, Bug-Meldungen mit Screenshot, Einstellungen (Gratis-Woche bis, Hinweis an alle).
- **Gratis-Woche**: Banner auf der Startseite, Datum in `/admin` oder per `FREE_UNTIL=2026-12-12` einstellbar (Dartcoins sind unbegrenzt).
- **Sicherheit**: Content-Security-Policy und weitere Sicherheits-Header, Begrenzung pro Verbindung/IP (gegen Spam und Überlastung), Server prüft alle Eingaben, Trophäen/Clubs/Chat werden nur vom Server gespeichert (Browser kann sie nicht fälschen), strengere Firestore-Regeln.

### Einrichtung für Version 2.6 (einmalig)

Damit Trophäen, Clubs, Chat und Spielzeit **dauerhaft** gespeichert werden, braucht der Server einen Firebase-Dienstkonto-Schlüssel:

1. Firebase-Konsole → Zahnrad ⚙ → **Projekteinstellungen** → **Dienstkonten** → **Neuen privaten Schlüssel generieren** → JSON-Datei wird heruntergeladen. (Diese Datei niemals hochladen oder weitergeben!)
2. Render → dein Dienst → **Environment** → **Add Environment Variable**:
   - `FIREBASE_SERVICE_ACCOUNT` = kompletter Inhalt der JSON-Datei (mit Editor öffnen, alles kopieren, einfügen)
   - `ADMIN_EMAILS` = deine Google-E-Mail (mehrere mit Komma)
   - optional `ADMIN_KEY` = ein langes eigenes Passwort (Anmeldung in `/admin` ohne Google)
   - optional `FREE_UNTIL` = letzter Tag der Gratis-Woche, z. B. `2026-12-12`
3. **Save Changes** → Render startet neu. In `/admin` darf oben **keine** gelbe Warnung „Daten werden noch nicht dauerhaft gespeichert“ mehr stehen.
4. Firestore-Regeln: Inhalt von `firestore.rules` in Firebase → Firestore → **Regeln** einfügen → **Veröffentlichen**.
5. In Firebase → Authentication → Einstellungen → **Autorisierte Domains** muss deine Render-Adresse (und dart-scan.com) stehen, damit die Google-Anmeldung in `/admin` klappt.

## Neu in Version 2.5.1 – Prüf-Kamera statt doppelt zählen

- **Mehrere Handys als Kamera**: Gezählt wird nur noch am Haupt-Handy. Zu jedem Pfeil schickt es die Stelle an alle gekoppelten Prüf-Kameras; die sehen sich genau diesen Punkt in voller Auflösung an (2. Handy filmt mit bis zu 2560 px) und antworten mit ihrer Messung. Jede Antwort gehört zu genau einem Pfeil – **nie mehr doppelt gezählt**. Antworten, die nicht zur Messung des Haupt-Handys passen, werden verworfen (eine schlecht stehende Kamera kann das Ergebnis nicht mehr verschlechtern).
- **Schnell**: Höchstens 0,4 s wird auf die Prüf-Kameras gewartet. Kommt eine Antwort später und ergibt ein anderes Feld, wird der Pfeil automatisch korrigiert („Korrektur …“) – eine Korrektur von Hand hat immer Vorrang.

## Neu in Version 2.5 – Steuerung am Laptop, Home-Taste, Erklärmodus

- **Laptop/Fernseher steuert alles**: Auch nach dem Spiel lässt sich am gekoppelten Bildschirm alles bedienen – Revanche, neues Spiel mit Modus (301/501/701, Double-/Single-Out), Weiterspielen, Startseite, Statistik, Lektionen starten/fortsetzen und in der Lektion Eintragen/Miss/Zurück/Weiter.
- **Home-Taste oben in der Mitte**: von überall zur Startseite; ein lokales Spiel bzw. eine laufende Lektion wird gespeichert („Weiterspielen“ / „Lektion fortsetzen“).
- **Lernmodus repariert**: „Zurück“ startet die Erkennung nicht mehr neu (das führte zu Geister-Pfeilen und hängendem Auto-Weiter), Auto-Weiter nach dem Ziehen zuverlässig (nicht erkannte Pfeile zählen als Miss), klarere Ansagen, Sprachbefehle auch in der Lektion.
- **Ansage wird gemerkt**: einmal eingeschaltet, schaltet sie sich nach dem Öffnen beim ersten Tipp von selbst wieder ein.
- **Mehr Sprachbefehle**: viele weitere Schreibweisen von „Hey DartScan“ (Dad Scan, Skän, Scan …), Mundart („weida“, „zruck“, „nix“), „der zweite war Triple 20“, „nicht 4 sondern 18“, „18 statt 4“, „Fehlwurf“, „Revanche“, „Startseite“, „Statistik“, „Ansage aus/an“, „Hilfe“.
- **Spielerklärung** (Einstellungen und Profil) und **Erklärmodus** (Profil): geführte Tour, bei der jede Funktion erklärt und gleich selbst ausprobiert wird – zählt nicht in die Statistik, kostet keine Coins.

## Neu in Version 2.4 – genauere Pfeilerkennung

Gemessen auf einem neuen, realistischen Prüfstand (`npm run bench2`: Handy-Video mit halber Farbauflösung, echte
Spitzen-Form, Schatten, mehrere Pfeil-Sets, 5 Kamera-Aufbauten, ~400 Würfe, viele davon knapp an Drähten):
Feld richtig **92 %** (v2.3: 56 %), mittlerer Fehler (Median) **0,9 mm** (v2.3: 9,5 mm), Fehler über 1 cm: 2 % (v2.3: 49 %).
Ohne Schatten (Ringlicht): Feld richtig 94 % statt 90 %, Median 0,75 mm statt 1,3 mm.

- **Kalibrierung lag ein halbes Pixel daneben** (Rechenfehler bei der Übergabe der gefundenen Scheibe) – je nach Aufbau
  0,3–0,8 mm Versatz bei *jedem* Wurf. Behoben; dazu neue Feinanpassung über die Ringkanten (Doppel, Triple, Bull,
  Grenzen rot|grün): Kalibrierung jetzt auf ~0,1 mm genau. Alte gespeicherte Kalibrierungen werden beim Start einmal
  frisch nachgemessen.
- **Schatten** des Pfeils werden erkannt (dunkler, aber gleiche Farbe) und nicht mehr als Pfeil gezählt – vorher lief die
  Spitze bei Deckenlicht in den Schatten hinein (Fehler bis mehrere cm).
- **Pfeilachse über die dünnen Teile** (Spitze, Barrel, Schaft) bestimmt statt über den ganzen Fleck: ein großer oder
  seitlich gesehener Flight zieht die Richtung nicht mehr weg; getrennte Teile eines Pfeils werden zuverlässig zusammengefasst.
- **Spitzen-Ende genauer:** feinere, an das Bildrauschen angepasste Schwellen; das Ende wird per Modell (scharf/stumpf,
  leicht unscharf) bestimmt; Hintergrundwechsel (z. B. Triple-Ring → helles Feld) verkürzen die Spitze nicht mehr.
- **Spitzen-Zylinder:** Sichtbar ist das Ende des ~2 mm dicken Spitzen-Schafts – es reicht im Bild ~1 mm über die
  Einstichstelle hinaus. Gewertet wird jetzt die Mitte (Einstichstelle).
- **Pfeil hinter/auf einem anderen Pfeil** (Gruppierung in T20/T19): Die Suche läuft durch ältere Pfeile hindurch; ist die
  Spitze verdeckt, wird sie aus der gelernten Pfeillänge geschätzt (statt mitten am Schaft zu landen).
- **Hochformat:** Die erwartete Brennweite wurde über die kurze Bildseite berechnet (~1,8x zu klein). Dadurch stimmte die
  vorhergesagte Pfeilrichtung/-länge nicht, erste Würfe wurden teils als „zu lang“ verworfen. Behoben.
- Gelernte Pfeilrichtung sicherer: keine Vorhersagen weit außerhalb der beobachteten Richtungen; eine sehr eindeutige
  Pfeilform hat Vorrang vor einer noch jungen gelernten Richtung.

## Neu in Version 2.3

- **Pfeilspitze richtig erkennen, auch wenn die Kamera weiter weg steht:** Die App hat aus der Kalibrierung berechnet, in welche Richtung ein Pfeil im Bild aus der Scheibe ragt. Bei einem Handy, das weiter weg und nur leicht schräg steht, ging das schief, in Teilen der Scheibe sogar genau verkehrt herum. Dann wurde der **Flight für die Spitze** gehalten und z. B. „18“ statt „1“ gelesen. Jetzt gilt:
  - Das breite Ende (Flight) und das schmale Ende (Spitze) werden am Pfeil selbst erkannt.
  - Ab 3 eindeutigen Würfen **lernt** die App die echte Richtung bei deinem Aufbau und merkt sie sich.
  - Steht die Kamera woanders, lernt sie neu.
  - Im Test: Auch mit völlig falsch berechneter Richtung werden 12 von 12 Würfen quer über die Scheibe richtig gelesen (vorher 0 von 12).
- **Erkennungsprotokoll mit ganzen Bildern:** Jeder korrigierte Pfeil wird mit dem kompletten Kamerabild des Wurfs gespeichert (die neuesten 30, übersteht Neuladen). Herunterladen unter **Kamera einrichten → ⚙ → Erkennungsprotokoll herunterladen**.
- **Diagnose:** zeigt jetzt, ob die Pfeilrichtung schon gelernt ist und wie das Ende des letzten Pfeils bestimmt wurde.

## Neu in Version 2.2

- **Immer die neueste Version:** Safari am iPhone hat offene Tabs mit der alten Version weiterlaufen lassen. Jetzt lädt die Seite alle Dateien mit Versionskennung, fragt alle 5 Minuten und beim Zurückkehren in die App nach einer neuen Version und lädt sich dann selbst neu (im laufenden Spiel erscheint nur ein Hinweis „Jetzt laden“). Die Version steht unten in den Einstellungen.
- **Im Spiel unter der Kamera nur noch ein Knopf: „Kamera neu starten“.** Alles andere (Kalibrieren, Zoom, Debug, Einstellungen, Kamera aus) gibt es nur unter **Kamera einrichten**.
- **Auto-Zoom nur digital:** Die Optik des Handys wird nie automatisch umgeschaltet (das ließ das Bild hängen und verstellte Schärfe/Belichtung).
- **20 per Neigung des Handys:** Statt einer Kamera-Lageschätzung wird nur die Neigung aus dem Lagesensor genutzt. Das ist robuster und braucht keine Brennweite.
- **Diagnose am Laptop:** `…/?bildschirm&diagnose` öffnen und das Handy koppeln. Dann zeigt der Laptop alle Messwerte des Handys (Kalibrierung, 20-Richtung, Zoom, Sensor, Rechenzeit, Mikro).

## Neu in Version 2.1

- **Raster nicht mehr verdreht (18 auf der 20):** Die gespeicherte Kalibrierung vom letzten Mal wird beim Kamerastart nicht mehr blind übernommen. Die Scheibe wird frisch gesucht und verglichen. Wo die 20 ist, sagt der **Lagesensor des Handys** (die Scheibe hängt mit der 20 nach oben), auch wenn das Handy schräg steht. Ohne Sensor gilt „oben im Bild“. Hat man die 20 beim Einrichten selbst angetippt, merkt sich die App das.
- **Automatische Kalibrierung legt das Raster sauber auf**, auch direkt im Spiel, ohne vorher in den Kalibriermodus zu gehen.
- **Automatischer Zoom:** Die Kamera zoomt von selbst auf die Scheibe (mit Platz für herausragende Pfeile). Das ist genauer und braucht weniger Rechenleistung. Nie mitten in einer Aufnahme. Ist die Scheibe länger verloren, zoomt die App heraus und sucht neu.
- **Im Spiel nichts mehr verstellbar:** Wischen über das Kamerabild scrollt einfach die Seite. Zoom-Regler und Debug gibt es nur noch unter **Kamera einrichten**.
- **Spracheingabe hört dauerhaft zu:** Während der eigenen Ansage ist das Mikro kurz aus (sonst hört es sich selbst und bleibt auf Android hängen). Eine hängende Erkennung wird automatisch neu gestartet, doppelte Ergebnisse werden ignoriert.
- **Auto-Weiter nach „Weiter“ von Hand:** Drückt man „Weiter“, nachdem die Pfeile schon gezogen sind, wartet die Erkennung nicht mehr auf ein Ziehen, das nie kommt. Auto-Weiter klappt in der nächsten Aufnahme sofort wieder.
- **Laptop/Fernseher:**
  - Würfe am Laptop korrigieren (Pfeil anklicken), fehlende Pfeile eintragen, „Weiter“ und „Zurück“.
  - **Letzte Aufnahmen** aller Spieler werden angezeigt, die letzte ist auch korrigierbar. Das Trefferbild zeigt nach dem Weiterschalten noch die letzten Pfeile.
- **Weniger Leistung nötig:** Das Kamerabild wird direkt angezeigt statt 60× pro Sekunde umgezeichnet. Für die Bewegungserkennung reicht ein kleines Bild, das große wird nur geholt, wenn es ruhig ist. Im Test braucht das Spiel rund **halb so viel Rechenzeit** wie vorher, bei gleicher Erkennung.
- **Sounds:** Treffer-Einschlag (Triple/Double heller), Fanfare bei 180, Ton bei 100+, „Überworfen“, Sieg, Spielerwechsel. Abschaltbar in den Einstellungen.
- **Scrollleiste** rechts ganz schlicht: eine dünne Linie.

## Neu in Version 2.0

- **Ansage-Knopf** (Lautsprecher) neben „Sprachbefehle“: Die Ansage startet immer aus und wird mit einem Tipp eingeschaltet. Erst dieser Tipp erlaubt dem Browser den Ton, deshalb ging sie früher erst nach dem Aus- und Einschalten.
- **„Hey DartScan“** wird jetzt nach Klang erkannt: auch „Dartskind“, „Dartskin“, „Darts kann“, „Dart Skin“, „Darts Kinn“, „Datscan“ … „Das kann“ oder „Dort kann“ lösen dagegen nicht aus.
- **Automatische Scheibensuche ohne Knopf:** Kamera an, dann wird die Scheibe gesucht und sofort übernommen. Im Spiel gibt es kein Kalibrieren von Hand mehr, nur „Scheibe neu suchen“. Wird die Scheibe verloren, sucht die App selbst weiter. Von Hand geht es nur noch unter **Kamera einrichten → Manuell**.
- **Pfeile ziehen → nächster Spieler:** Das klappt jetzt auch nach 1 oder 2 Pfeilen. Es bleibt nicht mehr hängen, wenn nach dem Ziehen kleine Spuren bleiben (Löcher, Fasern), das Handy wackelt, sich das Licht ändert oder jemand beim Ziehen vor der Scheibe steht. Zieht man die Pfeile einzeln, entsteht kein falscher Extra-Pfeil mehr.
- **Konto nötig** für Online, Turniere und Lernpfad. Das lokale Spiel geht weiterhin ohne Anmeldung. Der Server prüft die Anmeldung selbst.
- **Online gegen Fremde:**
  - **Zufallsgegner:** 301 oder 501, sofort los, wer anfängt wird ausgelost.
  - **Öffentliche Turniere:** Blitz 4 Spieler / 501-Cup 8 Spieler / Masters 16 Spieler. Sie starten automatisch, wenn das Feld voll ist, oder nach der Wartezeit mit Freilosen. Es gibt keinen Turnierleiter: Wer ca. 75 s offline ist oder 2½ Minuten nicht wirft, verliert das Match.
- **Fair Play:**
  - Online sieht man das **Live-Bild der Scheibe des Gegners**, inklusive Markierung des erkannten Treffers.
  - **Melden** schickt dir eine Telegram-Nachricht mit den letzten Kamerabildern und dem Spielverlauf.
  - Fremde dürfen keine Pfeile des Gegners ändern.
- **Lernpfad als Karte:**
  - 32 Übungen statt 15, jede Stufe endet mit einer Prüfung.
  - Neu dabei: 19er-Training, Shanghai, Doppel und Triple rund um die Uhr, Bob’s 27, 301 Single-Out, Finishes über 100 …
  - Der Fortschritt wird im Konto gespeichert und auf allen Geräten abgeglichen. Alter Fortschritt bleibt erhalten.
- **Geräte koppeln:**
  - Fernseher oder Laptop zeigt Spielstand, Kamerabild und Trefferbild groß an, auf Wunsch auch mit Ansage über die Lautsprecher des Fernsehers. Gekoppelt wird per 5-stelligem Code oder QR-Code.
  - Ein **zweites Handy als 2. Kamera**: Beide erkennen den Pfeil, das Haupt-Handy verrechnet beide Blickwinkel. Im Test (40 Würfe knapp neben Drähten) lagen beide Kameras zusammen deutlich öfter richtig als jede allein.

### Einstellungen auf Render (Environment)

| Variable | Wofür | Muss? |
|---|---|---|
| `FIREBASE_PROJECT_ID` | Projekt für die Anmeldeprüfung (Standard `dart-1f6be`) | nein |
| `TELEGRAM_BOT_TOKEN` | Meldungen als Telegram-Nachricht mit Bildern aufs Handy (empfohlen) | für Nachrichten ja |
| `TELEGRAM_CHAT_ID` | Deine Chat-ID (zeigt dir die Übersicht `/admin/meldungen` an) | für Telegram ja |
| `DISCORD_WEBHOOK_URL` | Alternative: Meldungen in einen Discord-Kanal | nein |
| `BREVO_API_KEY`, `REPORT_TO`, `REPORT_FROM` | Alternative: Meldungen per E-Mail über Brevo | nein |
| `ADMIN_KEY` | Passwort für die Übersicht `https://…/admin/meldungen?key=DEIN_PASSWORT` | nein |
| `BANNED_UIDS` | Gesperrte Konten (Konto-IDs aus der Meldung, mit Komma getrennt) | nein |
| `GOOGLE_TTS_KEY`, `TTS_VOICE` | Natürliche Server-Stimme (wie bisher) | nein |

**Meldungen aufs Handy (Telegram) einrichten:**
1. In Telegram den Chat **@BotFather** öffnen, `/newbot` schreiben, einen Namen und einen Benutzernamen (endet auf `bot`) wählen.
2. BotFather schickt dir einen **Token** (sieht aus wie `123456:ABC-…`). Auf Render bei deinem Dienst: **Environment → Add Environment Variable** → `TELEGRAM_BOT_TOKEN` = der Token. Zusätzlich `ADMIN_KEY` = ein Passwort deiner Wahl. Speichern (Render startet neu).
3. In Telegram deinen neuen Bot öffnen und **Start** tippen (bzw. `/start` schreiben).
4. Im Browser `https://DEINE-ADRESSE/admin/meldungen?key=DEIN_PASSWORT` öffnen. Dort steht dein Name mit einer Zahl (deine Chat-ID). Auf Render `TELEGRAM_CHAT_ID` = diese Zahl eintragen und speichern.
5. Seite neu öffnen und **Test-Nachricht senden** tippen – die Nachricht kommt in Telegram an.

Sicherheit: Den Bot-Token und `ADMIN_KEY` nur auf Render eintragen, nie in eine Datei auf GitHub. Ist der Token doch einmal irgendwo sichtbar geworden: in @BotFather `/revoke` und den neuen Token auf Render eintragen. Gesendet wird nur an die eingetragene Chat-ID – schreibt ein Fremder deinem Bot, bekommt er nichts.

Normale E-Mail (Gmail usw.) geht auf Render im Gratis-Plan nicht, weil Render die Mail-Ports sperrt.

Wichtig: Turniere, Räume und Kopplungen liegen im Speicher des Servers. Bei einem Redeploy gehen laufende Spiele verloren, deshalb am besten nicht während eines Turniers hochladen.

## Lokal starten

```bash
npm install
npm start          # http://localhost:3000
npm test
npm run bench     # Härtetest (dauert ~1 Minute)
```

Die Kamera funktioniert im Browser nur über **HTTPS** oder `localhost`.
Am Handy also am einfachsten direkt die Render-Adresse verwenden.

## Auf Render.com veröffentlichen

1. Ordner in ein GitHub-Repo hochladen.
2. Auf Render **New → Web Service** wählen und das Repo verbinden.
3. Als Build Command `npm install` eintragen, als Start Command `npm start`.
4. Fertig. Render liefert automatisch HTTPS, die WebSockets laufen über dieselbe Adresse.

Hinweis: Beim Gratis-Plan schläft der Dienst nach etwa 15 Minuten ohne Nutzung ein.
Der erste Aufruf danach dauert dann rund 30 Sekunden.

## Konten & Weltrangliste einrichten (Firebase, kostenlos)

Ohne diesen Schritt läuft alles, die Statistik wird dann aber nur auf dem jeweiligen Gerät gespeichert.

1. Geh auf [console.firebase.google.com](https://console.firebase.google.com) und klicke auf **Projekt hinzufügen**. Name z. B. `dartscan`, Google Analytics brauchst du nicht.
2. **Web-App anlegen:** Klicke in der Projektübersicht auf das Symbol **`</>`** (Web), gib einen Namen ein und klicke auf **App registrieren**. Firebase zeigt dir dann einen Block `const firebaseConfig = { apiKey: …, … }`.
3. Öffne `public/firebase-config.js`. Ersetze `window.FIREBASE_CONFIG = null;` durch `window.FIREBASE_CONFIG = { … }` mit genau diesen Werten aus Schritt 2.
4. **Anmeldung aktivieren:** Gehe links auf **Build → Authentication → Jetzt starten → Anmeldemethode**.
   - Aktiviere **Google** und wähle eine Support-E-Mail.
   - Aktiviere **E-Mail-Adresse/Passwort**.
5. **Domain freigeben:** Unter **Authentication → Einstellungen → Autorisierte Domains → Domain hinzufügen** trägst du deine Render-Adresse ein, z. B. `dartscan.onrender.com` (ohne `https://`).
6. **Datenbank anlegen:** Gehe auf **Build → Firestore Database → Datenbank erstellen**.
   - Wähle als Standort **europe-west3 (Frankfurt)** und den **Produktionsmodus**.
   - Öffne danach den Reiter **Regeln**, ersetze den Inhalt durch den Inhalt der Datei `firestore.rules` und klicke auf **Veröffentlichen**.
7. Lade die geänderte `firebase-config.js` auf GitHub hoch. Render baut die Seite neu, danach erscheinen unter **Profil** die Anmeldeknöpfe.

Die Firebase-Werte aus Schritt 2 sind nicht geheim, sie dürfen öffentlich auf GitHub stehen. Geschützt werden die Daten durch die Regeln aus Schritt 6: Jeder darf nur seine eigene Statistik lesen und schreiben. Die Rangliste ist für alle lesbar.

**Statistik:**
- Würfe werden im lokalen Spiel für den als **„Ich“** markierten Spieler erfasst, online für dich selbst.
- Was du ohne Anmeldung gespielt hast, wird beim ersten Anmelden automatisch ins Konto übernommen.

**Weltrangliste:**
- Es gibt die Wertungen Average, 180er, höchstes Finish und Siege.
- In die Average-Wertung kommt man erst ab 99 Pfeilen, damit eine einzelne Glücksaufnahme nicht reicht.
- Die Werte werden vom Handy aus gemeldet und von den Regeln nur auf Plausibilität geprüft. Für eine Hobby-Rangliste reicht das, fälschungssicher wie ein Turniersystem ist es nicht.

## Ansage & Sprachbefehle

**Ansage:** Die App wählt automatisch die natürlichste deutsche Stimme, die das Gerät hat. Wählen und testen kannst du sie unter ⚙ → Ansage.
- Am natürlichsten klingen in Edge „Katja (Natural)“, auf dem iPhone die „Premium“-Stimmen und in Chrome „Google Deutsch“.
- Jede Zahl wird als eigene Ansage gesprochen, damit z. B. „3“ nicht als „dritter“ vorgelesen wird.

**Noch natürlicher (optional): Google-Neural-Stimme über den Server**
1. Öffne die [Google Cloud Console](https://console.cloud.google.com) und wähle dein Firebase-Projekt. Unter **APIs & Dienste → Bibliothek** suchst du „Cloud Text-to-Speech API“ und klickst auf **Aktivieren**. Dafür ist ein Rechnungskonto nötig, die ersten 1 Million Zeichen pro Monat sind aber kostenlos. Dart-Ansagen sind kurz und werden zwischengespeichert.
2. Unter **APIs & Dienste → Anmeldedaten → Anmeldedaten erstellen → API-Schlüssel** legst du einen Schlüssel an. Beschränke ihn am besten auf die Text-to-Speech-API.
3. Auf **Render** gehst du in deinem Dienst auf **Environment → Add Environment Variable**: `GOOGLE_TTS_KEY` = dein Schlüssel. Optional setzt du `TTS_VOICE`, z. B. `de-DE-Neural2-B` (männlich) oder `de-DE-Neural2-C` (weiblich).
4. Nach dem Neustart erscheint unter ⚙ → Stimme „Google Neural (Server)“.

**Ansage:** Tippe im Spiel oben links auf den Lautsprecher (**Ansage aus/an**).

**Sprachbefehle:** Tippe im Spiel oben auf **Sprachbefehle** und erlaube das Mikrofon. Das funktioniert in Chrome und Edge. Unter dem Knopf siehst du live, was verstanden wurde.
- **Korrigieren nach Wert:** „Korrigiere 4 auf 18“. Mehrere geht auch: „Korrigiere 4 auf 18. Korrigiere 13 auf 1“ oder „Korrigiere 4 auf 18 und 13 auf 1“.
- **Nach Position:** „Korrigiere den zweiten Pfeil auf Doppel 16“ oder „Korrigiere auf Triple 20“ (ändert den letzten Pfeil).
- **Ohne „Dartcounter“:** Korrekturen mit „korrigiere … auf …“ klappen direkt, ohne Aktivierungswort. Aus der Entfernung ist das deutlich zuverlässiger. Abschalten kannst du das unter ⚙ → Sprachbefehle.
- **Mit „Dartcounter“:** Sobald das Wort erkannt wird, kommt ein Signalton. Danach hast du 8 Sekunden für den Befehl, z. B. „weiter“, „zurück“ oder „korrigiere …“.
- Ist schon weitergeschaltet, wird automatisch die vorherige Aufnahme korrigiert.
- Töne: aufsteigend heißt „ich höre“ bzw. „erledigt“, absteigend heißt „nicht verstanden“.

**Tipps für die Entfernung:**
- Leg das Handy mit dem Mikrofon (meist unten am Gerät) Richtung Abwurflinie.
- Schalt laute Musik leiser.
- Am zuverlässigsten ist ein Bluetooth-Headset oder ein Ohrhörer mit Mikrofon. Den nimmt der Browser automatisch als Mikrofon.

**Die Erkennung lernt aus Korrekturen:** Erkennt die App die Spitze immer wieder ein Stück zu weit hinten (oder vorne), gleicht sie das nach einigen Korrekturen selbst aus. Beim neuen Kalibrieren wird das zurückgesetzt.

**Erkennungsprotokoll:** Unter ⚙ → „Erkennungsprotokoll herunterladen“ bekommst du eine Datei mit den Bildausschnitten aller korrigierten Pfeile. Damit lässt sich die Erkennung an echten Bildern verbessern.

## So stellst du das Handy auf

- Stell das Handy **1–2 m vor die Scheibe**, am besten etwas unterhalb oder leicht seitlich (z. B. auf ein Stativ). Die **ganze Scheibe** muss im Bild sein.
- Sorge für **gleichmäßiges Licht**, etwa einen LED-Ring.
- Nimm die normale Hauptkamera (1×), nicht die Weitwinkel-Kamera.

## Kamera einrichten

Vor dem ersten Spiel öffnet sich der Assistent **„Kamera einrichten“**:
1. **Hinstellen:** DartScan sucht die Scheibe selbst, meist in unter einer Sekunde.
2. **Prüfen:** Das Bild zoomt auf die Scheibe. Liegen die gelben Linien auf den Drähten und steht die 20 richtig, tippst du **„✓ Passt“**. Steht die 20 falsch: auf die echte 20 tippen oder ↺ ↻. Liegt das Raster daneben: **„Anpassen“** und die 4 Punkte ziehen.
- Findet DartScan die Scheibe nicht, erscheinen Tipps und **„Scheibe selbst markieren“**: Mitte antippen, dann wird dort gesucht. Klappt auch das nicht, ziehst du das Raster selbst auf die Scheibe (Lupe, rastet an den Ringen ein).
- Erst danach geht es ins Spiel. **„Neu einrichten“** unter dem Kamerabild öffnet den Assistenten jederzeit wieder.

## Automatisches Nachführen

Die Seite prüft laufend, ob die Scheibe noch dort ist, wo sie sein sollte.
Verrutscht das Handy ein wenig, auch wenn ein Pfeil beim Einschlag dagegen stößt, schiebt sie das Raster automatisch nach. Bereits gezählte Pfeile bleiben dabei richtig.
Wird das Handy richtig bewegt (das Schwarz-Weiß-Muster passt nicht mehr), pausiert die Erkennung und DartScan sucht die Scheibe selbst neu. Klappt das nicht, erscheint „Neu einrichten“.

## Zoom

- Echter Kamera-Zoom, wo das Handy ihn unterstützt (viele Android-Handys in Chrome). Sonst wird aus dem Full-HD-Bild ausgeschnitten.
- Die Kalibrierung wird beim Zoomen automatisch umgerechnet, du musst nicht neu kalibrieren.

## Wie die Erkennung funktioniert

1. **Kameramodell:** Aus der Kalibrierung berechnet die Seite, wo das Handy relativ zur Scheibe steht. Damit weiß sie, in welche Richtung ein Pfeil im Bild aus der Scheibe ragt und wo seine Spitze sein muss.
2. **Bildvergleich nach jedem Wurf:** Sobald das Bild wieder ruhig ist, wird es mit dem Bild vor dem Wurf verglichen, und zwar Helligkeit **und** Farbe. Dabei werden herausgerechnet:
   - **Erschütterung:** Die Bewegung des Bildes beim Einschlag wird auf Bruchteile eines Pixels genau gemessen (Verschiebung und leichte Drehung). Das Raster wird gleich mit nachgezogen.
   - **Belichtung und Farbstich:** Ausgleich in Bildbereichen, ohne dass ein Pfeil oder Flight die Korrektur verfälscht.
3. **Pfeil zusammensetzen:** Spitze, Barrel und Flight erscheinen oft als getrennte Flecken, etwa wenn ein Teil vor einem gleichfarbigen Feld steckt. Teile, die auf einer gemeinsamen Linie in Pfeilrichtung liegen, werden zu einem Pfeil zusammengefasst.
4. **Unplausibles verwerfen:** Was nicht auf der Scheibe beginnt (Halterungen, Wand, Zahlenring), dünne Kantenreste, zu lange oder zu breite Flecken. Die Statuszeile zeigt dann „Ignoriert (…)“.
5. **Spitze:** Das Ende Richtung Scheibe ist die Spitze. Von dort folgt die Seite der dünnen Stahlspitze weiter bis zu ihrem Ende, auch wenn die Spitze kaum Kontrast hat.
6. Die Spitze wird in mm auf der Scheibe umgerechnet. Daraus ergeben sich Sektor und Ring.
7. Nach 3 Pfeilen (oder Bust) wartet die Seite, bis die Scheibe wieder leer ist, und schaltet dann weiter.

**Härtetest** (`npm run bench`, mit `EDGE=1` gezielt knapp neben Drähten): 5 Handy-Positionen, je 4 Aufnahmen à 3 Pfeile plus Leerversuche nur mit Erschütterung.
- **97 %** der Würfe richtig gezählt, die Spitze liegt im Median **1,2–1,4 mm** daneben.
- **0 Fehlalarme**.
- Liegt der Treffer nur 0,3–2,5 mm neben einem Draht, sind es je nach Kameraposition 73–82 %. Die letzten 1–2 mm einer Stahlspitze über einem gleichfarbigen Draht sind für eine einzelne Kamera schlicht nicht sichtbar.

**Genauigkeitsanzeige:** Nach dem Einrichten zeigt die App, wie genau diese Kameraposition messen kann. Das hängt von Blickwinkel, Abstand und Zoom ab. Bei „grob“ oder „ok“ gibt sie einen konkreten Tipp.
- Ein Blickwinkel von 30–50° zur Scheibe ist ideal.
- Sehr flach von der Seite (über 55°) wird es ungenau.

## Einstellungen (⚙)

- **Empfindlichkeit:** Bei Fehlerkennungen den Regler nach rechts schieben, bei übersehenen Pfeilen nach links.
- **Pfeilspitze:** Am besten auf „Automatisch“ lassen, die Richtung kommt aus dem Kameramodell.
- **Belichtung & Fokus fixieren** (Standard: an): Verhindert Helligkeitssprünge zwischen den Würfen. Das funktioniert vor allem mit Android und Chrome, das iPhone ignoriert es.
- **Misses automatisch zählen** (Standard: aus): Ohne Häkchen wird alles außerhalb des Doppelrings ignoriert. Einen echten Fehlwurf trägst du mit **Miss** ein.
- **Raster automatisch nachführen** ist standardmäßig an.
- Die Auswertung läuft mit bis zu 1280 Pixeln. Ist das Handy dafür zu langsam, regelt die App die Auflösung automatisch herunter.
- Außerdem lässt sich das automatische Weiterschalten ein- und ausschalten (die Ansage über den Lautsprecher-Knopf im Spiel).
- **Debug** zeigt die erkannte Veränderung rot im Kamerabild.

## Grenzen (1 Kamera)

- Pfeile, die ganz knapp (1–3 mm) an einem Draht stecken, können ins Nachbarfeld fallen.
- Steckt ein neuer Pfeil aus Sicht der Kamera direkt hinter einem älteren, ist er verdeckt und wird nicht erkannt.

Korrigieren geht schnell: Tippe auf den Pfeil in der Anzeige, dann wählst du das richtige Feld oder löschst den Pfeil.
Für **Miss** und Abpraller gibt es eigene Tasten.

## Fehlersuche

In der Browser-Konsole liefert `DartScanDebug.detector.lastAnalyze` die Details der letzten Auswertung: Größe und Länge des Flecks, Front und Spitze in Pixeln.

## Online-Modus

- **Mit Freunden:** Ein Spieler erstellt einen Raum und teilt den 4-stelligen Code oder den Einladungslink. Der Host startet.
- **Zufallsgegner:** „Gegner suchen“ – sobald jemand anderes auch sucht, geht es los. Revanche nur, wenn beide zustimmen.
- **Turniere:** siehe oben.

Jeder spielt an seiner eigenen Scheibe mit eigenem Handy. Nur das Handy des Spielers, der gerade dran ist, zählt mit. Die anderen sehen die Würfe und das Kamerabild live. Wenn die Verbindung abreißt, verbindet sich die Seite automatisch neu und der Spielstand bleibt erhalten.

## Geräte koppeln

1. Am Fernseher oder Laptop DartScan öffnen → **Geräte koppeln** → **Dieses Gerät ist der Bildschirm**. Direkt geht es auch mit `…/?bildschirm` (Lesezeichen am Fernseher).
2. Am Handy **Geräte koppeln** (oder im Spiel das Bildschirm-Symbol) → den Code eingeben. Alternativ den QR-Code am Bildschirm mit der Handykamera scannen.
3. Fertig: Der Bildschirm zeigt Spielstand, Treffer und Kamerabild. Mit „Ton an“ sagt er auch die Punkte an.

**Zweite Kamera:** Am zweiten Handy **Geräte koppeln → Dieses Handy ist die 2. Kamera**, auf die andere Seite der Scheibe stellen, Code am Haupt-Handy eingeben. Die Scheibe wird automatisch erkannt. Treffer, die beide Kameras sehen, werden verrechnet; in der Anzeige steht dann „2 Kameras“.

## Neu: Dartcoins, Lernmodus, Turniere

- **Dartcoins** (`public/coins.js`): 1 Runde = 1 Coin (lokales Spiel, Online-Spiel, Lektion, Turnier-Match). In der Testphase unbegrenzt (`UNLIMITED = true`). Später auf `false` setzen und `earnByVideo()` mit dem Werbepartner verbinden.
- **Lernpfad** (`public/learn.js`): 32 Übungen in 5 Stufen als Karte, mit Zielen, Sternen und Coach-Tipps. Funktioniert mit Kamera oder Eingabe von Hand. Fortschritt im Konto.
- **Öffentliche Turniere** (`rooms.js`): gegen Fremde, K.-o.-System mit Freilosen, Start automatisch, Aufgabe bei Abwesenheit.
- **Sprachbefehle wie bei Siri:** „Hey DartScan, korrigiere 4 auf 18“, „Hey DartScan, weiter“, „Hey DartScan, zurück“. Nach „Hey DartScan“ allein kommt ein Signalton, dann darf der Befehl folgen.
- **Scroll-Streifen** (`public/scrollrail.js`): rechts, normal wischen.
- Tests: `npm test` (inkl. Lernmodus und Turniere).
