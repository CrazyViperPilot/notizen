# Notizen – Architektur (Stand: v34, Dezember 2026)

Grundlage: [`../PRD.md`](../PRD.md). Die hier genannten Dateinamen, Funktionsnamen, Tabellen und API-Routen sind
**verbindlich** für alle Arbeitspakete in [`../PLAN.md`](../PLAN.md). Abweichungen nur nach Rücksprache mit Opus, und
das Dokument wird dann angepasst.

## 1. Überblick

```
iPad (Safari / Home-Bildschirm-App)                       phpexpert.de/notizen/ (Apache + PHP)
┌───────────────────────────────────────────┐            ┌──────────────────────────────────────┐
│ index.html  ── Bibliothek, Editor, Konto   │  HTTPS     │ api.php  (Front-Controller, JSON)     │
│ admin.html  ── Admin-Bereich (nur online)  │  gleiche   │ backend/*.php (Auth, Sync, Teilen, Admin) │
│                                            │  Domain    │ migrations/*.sql                       │
│ model.js ── IndexedDB (lokale Wahrheit)    │◀──────────▶│ MySQL/MariaDB (Tabellen notizen_*)     │
│ sync.js  ── Push/Pull im Hintergrund       │  Cookie    └──────────────────────────────────────┘
│ ink/*    ── Pencil-Eingabe + Canvas        │  + CSRF
│ sw.js    ── App-Shell offline              │
└───────────────────────────────────────────┘
```

- **Offline zuerst:** Die Oberfläche liest und schreibt nur die lokale IndexedDB. `sync.js` gleicht im Hintergrund
  mit dem Server ab. Die UI wartet nie auf das Netz (Ausnahmen: Login, Teilen-Dialog, „Mit mir geteilt“, Admin).
- **Gleiche Domain:** Oberfläche und API kommen von `phpexpert.de`. Damit funktioniert ein `HttpOnly`-Session-Cookie
  ohne CORS, und Safaris Tracking-Schutz greift nicht.
- **Hoster:** heute dogado, Umzug zu all-inkl geplant; PHP und MySQL bleiben.
- **Kein Build-Schritt:** ES-Module, direkt ausgeliefert. Keine externen Bibliotheken, Fonts oder CDNs.
- **PHP 7.4-kompatibel** (kein `match`, keine benannten Argumente, kein Nullsafe-Operator, keine Union-Typen, keine
  `readonly`-Eigenschaften), Produktiv MySQL 8 (Port per Secret, z. B. 3307), lokal/CI MariaDB 10.6+ bzw. MySQL 8; also kompatibel zu beiden (kein `JSON`-Spaltentyp, keine CTEs nötig), InnoDB, `utf8mb4`.

## 2. Ordnerstruktur

```
(Repo-Wurzel)
  .github/workflows/  test.yml (Tests bei jedem Push) · deploy.yml (Tests + FTP-Upload bei Push auf main)
  .claude/agents/implementer.md
  index.html            App (Hash-Router: #/ #/f/<folderId> #/n/<noteId>[/p/<pageId>] #/shared #/shared/n/<noteId> #/trash #/account)
  admin.html            Admin-Bereich
  manifest.json  sw.js  icons/
  .htaccess             CSP + Sicherheits-Header, sperrt backend/, backups/, migrations/, test/, docs/, config.php
  api.php               einziger PHP-Einstieg
  config.example.php    Vorlage; config.php wird vom Deploy erzeugt (nie im Repo)
  labor.html            Spielwiese ohne Konto
  backend/
    bootstrap.php       lädt config, setzt Header, Fehlerbehandlung, Migration/Erst-Admin
    http.php            JSON-Ein-/Ausgabe, Fehler
    db.php              PDO, Tabellenpräfix, Transaktionen
    migrate.php         Migrationen + Erst-Admin aus config
    auth.php            Passwörter, Sitzungen, CSRF, Login-Bremse
    sync.php            Sync-Protokoll (Push/Pull, Konflikte, Papierkorb-Bereinigung, Quota, Datenstand-Kennung)
    assets.php          Hintergrundbilder
    tree.php            Lesezugriff auf Bäume/Seiten fremder Benutzer (Teilen + Admin)
    share.php           Freigaben
    review.php          Korrekturen
    account.php         eigenes Konto
    admin.php           Admin-Routen
    backup.php          Gesamtsicherung und Wiederherstellung (18.1)
    autobackup.php      wöchentliche Sicherung auf dem Server (18.5)
    backupmail.php      Sicherung verschlüsselt per Mail (18.6)
    util.php            Zeit, UUID-Prüfung, Admin-Protokoll
  migrations/001_init.sql … 007_guitar_papers.sql
  backups/              nur auf dem Server: automatische Sicherungen (18.5), nie im Repo
  css/                  base.css (Grundlage) und je Ansicht eine Datei
  js/
    config.js           Konstanten (Version, Farben, Stärken, Papier, Seitenmaße)
    app.js              Einstieg index.html: Login-Zustand, Router, Verdrahtung
    theme.js            helle/dunkle Oberfläche, läuft im <head> (kein Modul, 7.4)
    update.js           Hinweis „Neue Version verfügbar“ (7.3)
    labor.js            Einstieg labor.html
    api.js              fetch-Wrapper
    db.js               IndexedDB-Schicht
    model.js            Datenoperationen der App (einzige Schreibstelle für lokale Daten)
    sync.js             Sync-Engine
    ink/                Zeichenfläche und reine Logik ohne DOM
      codec.js  stroke.js  paper.js  render.js  surface.js  layers.js  shapes.js  leitner.js
      glyphs.js  texts.js  guitar.js  tab-import.js  gitarre-vorlage.js  rechnen.js  rechnen-vorlage.js
    ui/                 Ansichten, Panels, Dialoge
      dom.js            kleine DOM-Helfer (h(), Dialoge, Menü, Toast)
      login.js  library.js  editor.js  toolbar.js  pages.js  trash.js  account.js  status.js  thumbs.js  share.js  shared.js
      guitar-panel.js  rechnen-panel.js  layers-panel.js  export-dialog.js  present.js  fullscreen.js  color-slots.js
      metronome.js      Metronom der Mitspielen-Leiste (16.5)
      ruler.js  geodreieck.js  compass.js  (je mit *-geom.js)
    import/importer.js  Fotos und PDFs als Hintergrundbilder
    export/             pdf.js  cover.js  save.js  backup.js  backup-format.js (Dateiformate, 18.1)
    admin/              admin.js (Einstieg admin.html)  backup.js (Sichern und Einspielen)
    vendor/pdfjs/       pdf.js, nur für den PDF-Import
  test/
    php/run.php         PHP-Tests gegen eine MariaDB (Tabellenpräfix test_)
    js/*.test.mjs       node --test
    e2e/*.e2e.mjs       Playwright gegen php -S + MariaDB
  docs/ARCHITEKTUR.md
  PRD.md  PLAN.md  README.md
```

## 3. Datenmodell

### 3.1 Gemeinsame Konventionen
- **IDs** von Ordnern, Notizen und Seiten sind UUIDs v4, die der **Client** erzeugt (`crypto.randomUUID()`).
  Server-IDs (Benutzer, Freigaben, Protokoll) sind `INT UNSIGNED AUTO_INCREMENT`.
- **Zeitstempel**: überall Millisekunden seit 1970 (UTC) als `BIGINT` bzw. JS-`number`. Der Server begrenzt `updated_at`/`created_at`
  beim Push auf seine eigene Uhrzeit (ein Gerät mit vorgehender Uhr gewinnt sonst jeden Konflikt).
- **Seitenkoordinaten**: Einheit 0,1 mm. A4 hoch = 2100 × 2970, quer = 2970 × 2100. Ursprung oben links.
- **Löschen** = `deleted_at` setzen (Papierkorb). **Endgültig löschen** = `purged = 1` (Inhalt geleert,
  Zeile bleibt als Grabstein, bis die Bereinigung sie entfernt, siehe 5.6).
- Jede synchronisierte Zeile hat `rev` (Version der Zeile, beginnt bei 1) und `seq` (Änderungszähler des Besitzers, siehe 5).

### 3.2 MySQL-Tabellen (Präfix aus config, Standard `notizen_`)

| Tabelle | Spalten (Kurzform) |
|---|---|
| `users` | `id` PK, `username` VARCHAR(32) UNIQUE, `display_name` VARCHAR(64), `password_hash` VARCHAR(255), `role` ENUM('user','admin'), `status` ENUM('active','locked'), `must_change_pw` TINYINT, `quota_bytes` BIGINT, `used_bytes` BIGINT, `seq` BIGINT (Änderungszähler), `purge_floor` BIGINT, `last_purge_at` BIGINT, `created_at`, `last_login_at` |
| `sessions` | `id_hash` CHAR(64) PK (SHA-256 des Cookie-Werts), `user_id` FK, `csrf` CHAR(43), `created_at`, `last_seen_at`, `expires_at`, `user_agent` VARCHAR(200); Index `user_id` |
| `login_attempts` | `id` PK, `username` VARCHAR(64), `ip` VARCHAR(45), `at` BIGINT; Index (`username`,`at`), (`ip`,`at`) |
| `folders` | `id` CHAR(36) PK, `user_id` FK, `parent_id` CHAR(36) NULL, `name` VARCHAR(200), `created_at`, `updated_at`, `deleted_at` NULL, `purged` TINYINT, `rev` INT, `seq` BIGINT; Index (`user_id`,`seq`) |
| `notes` | `id` CHAR(36) PK, `user_id`, `folder_id` CHAR(36) NULL, `title` VARCHAR(200), `created_at`, `updated_at`, `deleted_at`, `purged`, `rev`, `seq`; Index (`user_id`,`seq`), (`folder_id`) |
| `pages` | `id` CHAR(36) PK, `user_id`, `note_id` CHAR(36), `pos` DOUBLE, `paper` ENUM('blank','lined','grid','dotted','vocab'), `orient` ENUM('p','l'), `strokes` MEDIUMTEXT, `bytes` INT, `conflict` TINYINT, `created_at`, `updated_at`, `deleted_at`, `purged`, `rev`, `seq`; Index (`user_id`,`seq`), (`note_id`) |
| `shares` | `id` PK, `owner_id`, `target_id`, `kind` ENUM('folder','note'), `item_id` CHAR(36), `created_at`; UNIQUE (`owner_id`,`target_id`,`kind`,`item_id`), Index `target_id` |
| `admin_log` | `id` PK, `admin_id`, `action` VARCHAR(40), `target_user_id` NULL, `details` VARCHAR(500), `at` BIGINT |
| `settings` | `k` VARCHAR(64) PK, `v` TEXT (`schema_version`, `admin_fp`, `epoch` 18.2, `last_backup_at` 18.1) |

Fremdschlüssel mit `ON DELETE CASCADE` von `sessions`, `folders`, `notes`, `pages`, `shares` auf `users`.
Benutzer löschen = eine `DELETE`-Anweisung. `folders.parent_id` und `notes.folder_id` haben **keinen**
Fremdschlüssel, weil sich beim Offline-Sync die Reihenfolge der Änderungen nicht garantieren lässt.

### 3.3 Strich-Format (`pages.strokes`, vom Server als undurchsichtiger Text behandelt)
JSON-Array von Strichen. Der Server prüft nur: gültiges JSON-Array, höchstens 8 MB pro Seite.

```json
[{"i":"k3x9a1","t":"p","c":0,"w":1,"p":[x0,y0,p0, dx1,dy1,dp1, dx2,dy2,dp2, …]}]
```
- `i`: Strich-ID (8 zufällige Zeichen, eindeutig pro Seite), `t`: `"p"` Stift | `"h"` Textmarker | `"b"` Bleistift (Abschnitt 12),
  `c`: Farbindex (in `PEN_COLORS` bzw. `HL_COLORS`) **oder** eigene Farbe als `"#rrggbb"` (Helfer `penColor()`/`hlColor()` in `config.js`), `w`: Stärkenindex 0–2 (bei `"h"` immer 0).
- `p`: Punkte, **delta-kodiert** als Ganzzahlen. Erster Punkt absolut, danach Differenzen. `x`,`y` in 0,1 mm,
  Druck `p` 0–255 (Maus/Finger: 128). Punkte sind bereits geglättet und entdoppelt gespeichert.
- `l` (optional): Ebene des Strichs (ID aus `meta.layers`, Abschnitt 15); fehlt sie oder ist sie unbekannt, gehört der Strich zur untersten Ebene.
- `codec.js` exportiert `encodeStrokes(strokes) → string` und `decodeStrokes(string) → Stroke[]`, wobei
  `Stroke = {id, type:'p'|'h'|'b', color, width, pts: Int32Array /* x,y,p,x,y,p… absolut */}`.

### 3.4 IndexedDB (`notizen-u<userId>`, Version 2)
| Store | Schlüssel | Indizes | Inhalt |
|---|---|---|---|
| `folders` | `id` | `parent_id`, `dirty` | wie Server-Zeile + `dirty` (0/1/2), `lrev`, `error` |
| `notes` | `id` | `folder_id`, `dirty` | wie Server-Zeile + `dirty` |
| `pages` | `id` | `note_id`, `dirty`, `need` | wie Server-Zeile + `dirty`; `strokes` als String oder `null` (noch nicht geladen), `need = 1` = Striche fehlen oder sind veraltet |
| `meta` | `k` | – | `cursor` (letzte gesehene seq), `epoch`, `owner` (18.2), `draft:<Seite>` (18.3) |
| `thumbs` | `note_id` | – | `{note_id, page_rev, blob}` (wird nicht synchronisiert) |
| `assets` | `id` | `uploaded` | Hintergrundbilder (10.1) |
| `shared` | `key` | – | Zwischenspeicher für geteilte Bäume/Seiten (nur lesen) |

`dirty = 1` heißt, dass die Zeile lokal geändert und noch nicht vom Server bestätigt ist, `dirty = 2`, dass der Server sie abgelehnt hat (18.3). `rev` ist immer die zuletzt vom
Server bestätigte Version (neue Zeilen: `rev = 0`).

`localStorage`: `notizen:lastUser` = `{id, username, display_name, role}` (für Offline-Start), `notizen:prefs` (zuletzt
gewähltes Papier, Werkzeug, „Mit Finger zeichnen“).

## 4. HTTP-API

Einstieg `api.php?r=<route>`. Anfragen und Antworten sind JSON (`Content-Type: application/json`).
Erfolg: HTTP 200 mit `{"ok":true, …}`. Fehler: passender Status mit `{"error":{"code":"…","message":"…"}}`
(`message` deutsch, für die Anzeige).

**Schutz:** Jede `POST`-Route außer `login` verlangt den Header `X-CSRF-Token` passend zur Sitzung. Zusätzlich muss
der `Origin`-Header (falls vorhanden) zur eigenen Domain passen. Fehlende oder ungültige Sitzung → 401 `unauthenticated`.
Ist `must_change_pw` gesetzt, sind nur `me`, `password` und `logout` erlaubt (403 `must_change_password`).

| Route | Methode | Recht | Ein → Aus |
|---|---|---|---|
| `ping` | GET | – | → `{schema}` (Versionen von PHP und MySQL werden nicht verraten) |
| `login` | POST | – | `{username, password}` → setzt Cookie, `{user, csrf}`; 401 `bad_credentials`, 429 `too_many_attempts`, 403 `locked` |
| `logout` | POST | user | → löscht Sitzung + Cookie |
| `me` | GET | user | → `{user, csrf}` |
| `password` | POST | user | `{old, new}` → `{ok}`; beendet alle **anderen** Sitzungen; bei `must_change_pw` ist `old` nicht nötig |
| `logout_all` | POST | user | → beendet alle Sitzungen inkl. der eigenen |
| `account` | GET | user | → `{user, used_bytes, quota_bytes, admins_can_read: true}` |
| `sync_pull` | GET | user | `since`, `limit`, `epoch?` → `{items, cursor, more, reset, restored?, epoch, owner}` (5.3, 18.2), Seiten **ohne** `strokes` |
| `sync_pages` | POST | user | `{ids}` (max. 100) → `{pages}` eigene Seiten **mit** `strokes`; höchstens ~4 MB pro Antwort, fehlende IDs erneut anfragen |
| `sync_push` | POST | user | `{changes}` → `{results, cursor}` (5.2) |
| `directory` | GET | user | → `{users:[{id, display_name}]}` aktive Benutzer außer einem selbst |
| `shares_of` | GET | user | `kind`, `id` → `{shares:[{id, target_id, display_name}]}` (eigenes Element) |
| `share` | POST | user | `{kind, id, target_ids}` → `{shares}` |
| `unshare` | POST | user | `{share_id}` → `{ok}` |
| `shared_tree` | GET | user | → `{owners:[{owner:{id,display_name}, folders:[…], notes:[…]}]}` freigegebene Ordner inkl. aller Unterordner/Notizen + einzeln freigegebene Notizen; ohne `strokes` |
| `shared_pages` | GET | user | `note` → `{note, pages}` mit `strokes`; 404 ohne Lesezugriff |
| `admin_users` | GET | admin | → `{users:[{…, notes_count, sessions_count}], last_backup_at}` |
| `admin_user_create` | POST | admin | `{username, display_name, role, quota_mb, password?, id?}` → `{user, temp_password}` (`id` = alte Nummer beim Einspielen, nur wenn frei) |
| `admin_user_update` | POST | admin | `{id, display_name?, role?, quota_mb?}` → `{user}` |
| `admin_user_reset` | POST | admin | `{id}` → `{temp_password}` |
| `admin_user_lock` | POST | admin | `{id, locked}` → `{user}` |
| `admin_user_logout` | POST | admin | `{id}` → `{ok}` |
| `admin_user_delete` | POST | admin | `{id, confirm_username}` → `{ok}` |
| `admin_tree` | GET | admin | `user` → `{folders, notes}` (alle, nicht gelöschte; ohne `strokes`) + Protokolleintrag `view_tree` |
| `admin_pages` | GET | admin | `user`, `note` → `{note, pages}` + Protokolleintrag `view_note` |
| `admin_log` | GET | admin | `before?` (id), `limit` → `{entries}` |
| `admin_auto_backups` | GET | admin | → `{backups:[{name, at, bytes}], running, next, error, mail: null \| {to, from, weekly, last, error}, mailing, mail_from}` (18.5, 18.6) |
| `admin_backup_mail` | POST | admin | `{to, from, weekly, key?, salt?, iter?}` oder `{remove: true}` → `{mail}` (18.6) |
| `admin_backup_mail_now` | POST | admin | neue Sicherung bestellen und danach verschicken |
| `admin_auto_backup_file` | GET | admin | `name` → JSON-Text der Sicherung als Datenstrom + Protokolleintrag `backup` |
| `admin_backup_*`, `admin_restore_*`, `admin_renew_epoch` | GET/POST | admin | Sichern und Einspielen (18.1), Kennung erneuern (18.2) |

Ausgegebene Benutzer (`user_public`): `{id, username, display_name, role, status, must_change_pw, created_at, last_login_at}`.

## 5. Sync-Protokoll

### 5.1 Grundidee
- Pro Benutzer gibt es einen Zähler `users.seq`. Jede Änderung an einer seiner Zeilen bekommt `seq = ++users.seq`
  (in derselben Transaktion, `SELECT … FOR UPDATE` auf die Benutzerzeile serialisiert parallele Pushes desselben Benutzers).
- Der Client merkt sich `cursor` = höchste gesehene `seq` und fragt danach nur Neueres ab.
- Optimistische Nebenläufigkeit: Der Client schickt mit jeder Änderung `base_rev`, die Version, auf der seine Änderung beruht.

### 5.2 Push (`sync_push`)
```json
{"changes":[{"kind":"folder|note|page","id":"<uuid>","base_rev":3,"data":{…alle Felder der Zeile ohne rev/seq/user_id…}}]}
```
Der Client schickt geänderte Zeilen in der Reihenfolge **Ordner, Notizen, Seiten**, höchstens 50 Änderungen bzw.
etwa 8 MB pro Anfrage. Der Server verarbeitet jede Änderung in derselben Transaktion:

1. **Prüfen:** UUID gültig, Feldlängen, `paper`/`orient` gültig, `strokes` gültiges JSON ≤ 8 MB.
   Gehört die ID einem anderen Benutzer → `rejected/forbidden`.
2. **Neu** (ID unbekannt): einfügen mit `rev = 1`. Eine Seite, deren Notiz dem Benutzer nicht gehört → `rejected/orphan`.
3. **`base_rev == rev`**: übernehmen, `rev + 1`.
4. **`base_rev != rev` (Konflikt)**:
   - **Ordner/Notiz:** Wer das neuere `updated_at` hat, gewinnt die ganze Zeile (Last-Write-Wins).
   - **Seite:** Der neuere Stand (`updated_at`) gewinnt die Zeile. Unterscheidet sich der **unterlegene** Stand in
     `strokes` und ist er nicht gelöscht, legt der Server ihn als **neue Seite** an (neue UUID, `conflict = 1`,
     `pos` direkt hinter der Gewinnerseite). So geht keine Handschrift verloren.
   - Gelöscht gegen bearbeitet entscheidet ebenfalls `updated_at`. Ein Löschen setzt `updated_at = deleted_at`.
   - `rev + 1` für die Gewinnerzeile.
5. **Quota (HTTP-Code im Ergebnis `quota`):** Würde `used_bytes` (Summe `pages.bytes` nicht endgültig gelöschter Seiten) das Limit überschreiten → `rejected/quota`
   (nur für Seiten, die wachsen).

Antwort: `{"results":[{"id","status":"ok|conflict|rejected","code"?,"message"?,"row"?:{…Serverstand…}}], "cursor": <users.seq>}`
(`cursor` nur zur Info – der Client darf seinen Pull-Cursor damit **nicht** vorrücken, sonst verpasst er Änderungen anderer Geräte).
Bei `ok` und `conflict` enthält `row` den aktuellen Serverstand. Seiten-`row` enthält `strokes` nur, wenn der Server-Stand gewonnen hat
(sonst hat der Client sie schon). `rejected`-Codes: `invalid`, `forbidden`, `orphan`, `cycle`, `quota`, `page_too_large`.
Konfliktkopien und Kaskaden (Endgültig löschen) kommen beim nächsten Pull.
Der Client übernimmt `row` und setzt `dirty = 0`, **außer** die lokale Zeile wurde seit dem Absenden erneut geändert.
Das erkennt er an einem lokalen Zähler `lrev`, den jede lokale Änderung erhöht: Dann bleibt `dirty = 1`, und nur `rev` wird aktualisiert.
Bei `rejected` behält der Client die Zeile (`dirty = 2`), versucht sie später erneut und nennt den Grund (18.3).

### 5.3 Pull (`sync_pull`)
`GET api.php?r=sync_pull&since=<cursor>&limit=200` → alle eigenen Zeilen mit `seq > since`, nach `seq` sortiert,
höchstens `limit` Zeilen (aus einem konsistenten Snapshot). Seiten kommen **ohne** `strokes`, aber mit `bytes`. Der Client holt die
Striche per `sync_pages` nur für Seiten, deren `rev` neuer ist als die lokale (also nie für seine eigenen gerade hochgeladenen Seiten). Antwort `{"items":[{"kind","row"}], "cursor":<höchste gelieferte seq>, "more":bool, "reset":bool}`.
- Lokale Zeile `dirty = 0` → durch `row` ersetzen (Seiten: `strokes` behalten, wenn `rev` gleich, sonst nachladen). Lokale Zeile `dirty ≥ 1` → nur `rev` übernehmen **nicht**
  (sie wird beim nächsten Push als Konflikt aufgelöst). Die lokale Zeile bleibt.
- `row.purged = 1` → lokal endgültig entfernen (inkl. `thumbs`).
- `reset = true`, wenn `since < users.purge_floor`: Der Client holt alles neu (`since = 0`) und entfernt danach
  lokale Zeilen mit `dirty = 0`, die nicht mehr geliefert wurden.
- `restored = true`: Der Datenstand des Servers ist ein anderer (zurückgespielte Datenbank) → voller Abgleich ohne Verlust (18.2).

### 5.4 Ablauf im Client (`sync.js`)
- Auslöser: App-Start, `online`-Ereignis, Rückkehr in den Vordergrund, alle 60 s, und 3 s nach einer lokalen
  Änderung (entprellt, höchstens alle 3 s).
- Ein Durchlauf: **Push** (bis nichts mehr `dirty = 1` ist) → **Pull** (bis `more = false`). Es läuft nie mehr als ein Durchlauf gleichzeitig.
- Fehler: Netzfehler → Status `offline`, nächster Versuch mit Backoff (5 s … 5 min). 401 → Status `auth`, die App zeigt
  den Login. Die Daten bleiben erhalten, nach dem Login geht es weiter.
- Benutzerwechsel: Jeder Benutzer hat eine eigene IndexedDB. Daten fremder Benutzer werden nie hochgeladen.

### 5.5 Papierkorb im Datenmodell
- Ordner löschen setzt nur beim Ordner `deleted_at`. Unterordner und Notizen gelten als „mitgelöscht“, solange ein Vorfahr
  gelöscht ist (Berechnung im Client und in `tree.php`). Wiederherstellen setzt `deleted_at = null`.
- „Endgültig löschen“ / „Papierkorb leeren“ setzt `purged = 1` am gelöschten Element. Der Server leert dann
  `strokes`/`name`/`title`, löscht alle Nachkommen-Zeilen ebenfalls mit `purged = 1` und setzt `deleted_at` falls leer.

### 5.6 Bereinigung (Server, höchstens einmal pro Tag und Benutzer, beim `sync_pull`)
- Elemente mit `deleted_at` älter als 30 Tage werden `purged = 1` (wie 5.5).
- Grabsteine (`purged = 1`) älter als 30 Tage werden physisch gelöscht. Dabei setzt der Server
  `users.purge_floor = users.seq`, sodass Clients, die länger offline waren, einen `reset` bekommen.
- `used_bytes` wird neu berechnet.

### 5.7 Reihenfolge der Seiten
`pos` ist eine Gleitkommazahl. Neue Seite am Ende: `max(pos) + 1`. Zwischen zwei Seiten: Mittelwert. Seiten zweier Geräte
kollidieren dadurch nicht. Sind die Abstände kleiner als 1e-9, nummeriert der Client die Notiz neu (1, 2, 3 …).

## 6. Authentifizierung und Sicherheit
- Passwörter: `password_hash(PASSWORD_DEFAULT)`, Prüfung mit `password_verify`, `password_needs_rehash` beim Login.
- Sitzung: Zufallswert 32 Byte (base64url) im Cookie `notizen_sid`, `Path=/notizen/; HttpOnly; Secure; SameSite=Strict`,
  `Max-Age` 60 Tage. In der DB steht nur der SHA-256 (`id_hash`). `last_seen_at`/`expires_at` werden höchstens einmal pro Stunde
  fortgeschrieben (gleitend 60 Tage). Sperren, Passwort-Reset und Löschen beenden alle Sitzungen des Benutzers.
- CSRF: `csrf`-Token (32 Byte) pro Sitzung, kommt mit `login`/`me` zum Client (nur im Speicher), wird als `X-CSRF-Token` gesendet.
- Login-Bremse: Vor der Prüfung werden die Fehlversuche der letzten 15 min gezählt. Ab 5 für den Benutzernamen oder ab
  20 für die IP antwortet der Server mit 429. Fehlversuche werden protokolliert, Einträge älter als 1 Tag gelöscht. Unbekannter
  Benutzer und falsches Passwort liefern dieselbe Antwort, und `password_verify` läuft auch bei unbekannten Benutzern
  (gegen einen Dummy-Hash), damit die Antwortzeit nichts verrät.
- Rechte: Jede Datenabfrage filtert auf `user_id = <angemeldeter Benutzer>`. Fremde Daten liest nur `tree.php`, und zwar
  nach der Prüfung `can_read_note()` (Freigabe) bzw. `require_admin()`.
- Header (über `.htaccess` und zusätzlich in `bootstrap.php` für `api.php`):
  `Content-Security-Policy: default-src 'self'; img-src 'self' data: blob:; script-src 'self'; style-src 'self'; connect-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `Cache-Control: no-store` für die API.
- Ausgabe: Die UI setzt Benutzertexte nur über `textContent` und Attribute, nie über `innerHTML`.
- Jede Datei in `backend/` und die `config.php` beginnen mit `if (!defined('NZ_ENTRY')) { http_response_code(403); exit; }`
  (nur `api.php` und `test/php/run.php` definieren `NZ_ENTRY`), weil der Webspace `.htaccess`-Sperren für PHP nicht zuverlässig anwendet.
  Der Ordner heißt `backend/`, weil dogado einen Ordner `/lib` im FTP-Wurzelverzeichnis nicht zulässt.
- `.htaccess` verweigert zusätzlich den Zugriff auf `backend/`, `migrations/`, `test/`, `docs/`, `config*.php`, `*.md`, `*.sql`.

### 6.1 Konfiguration und Erst-Admin
`config.php` (vom Deploy erzeugt):
```php
<?php return [
  'db' => ['host' => '…', 'port' => 3306, 'name' => '…', 'user' => '…', 'pass' => '…', 'prefix' => 'notizen_'],
  'base_path' => '/notizen/',
  'cookie_secure' => true,
  'admin' => ['username' => '…', 'password_hash' => '<bcrypt>', 'fp' => '<sha256(username . "\n" . passwort)>'],
];
```
`bootstrap.php` liest `settings.schema_version`. Liegt sie unter der höchsten Datei in `migrations/`, laufen die fehlenden
Migrationen (mit `GET_LOCK`, damit sie nicht doppelt laufen). Danach: Weicht `settings.admin_fp` von `config.admin.fp` ab,
wird der Admin angelegt bzw. sein Passwort auf `password_hash` gesetzt, `role = admin`, `status = active`,
`must_change_pw = 0`, alle seine Sitzungen beendet, `admin_fp` gespeichert. Das ist eine einzige Abfrage pro Request, solange
nichts zu tun ist.

## 7. Frontend

### 7.1 Module und Schnittstellen (verbindlich)

**`js/config.js`**
```js
export const PAGE = { p: { w: 2100, h: 2970 }, l: { w: 2970, h: 2100 } };      // 0,1 mm
export const PAPERS = ['blank', 'lined', 'grid', 'dotted'];
export const PEN_COLORS = ['#1a1a1a', '#1f3a93', '#c0392b', '#1e8449', '#e67e22', '#7d3c98'];
export const PEN_WIDTHS = [4, 7, 12];                 // Grundbreite in 0,1 mm
export const HL_COLORS = ['#ffe600', '#7dff6b', '#ff7ad9'];
export const HL_WIDTH = 50; export const HL_ALPHA = 0.35;
export const PAPER_STYLE = { lineColor: '#b8c7dd', dotColor: '#9aa7b8', lined: 80, grid: 50, dotted: 50, margin: 250 };
```

**`js/api.js`**: `api.get(route, params?)`, `api.post(route, body?)` → `Promise<object>`. Wirft `ApiError {status, code, message}`,
Netzfehler als `ApiError {status: 0, code: 'network'}`. `api.setCsrf(token)`. Bei 401 löst er zusätzlich
`window.dispatchEvent(new CustomEvent('notizen:unauthorized'))` aus.

**`js/db.js`**: `openDb(userId) → Promise<Db>`, `deleteDb(userId)`. `Db`: `get(store, key)`, `put(store, obj)`, `del(store, key)`,
`all(store)`, `byIndex(store, index, value)`, `tx(stores, mode, fn(txStores))`, `close()`.

**`js/model.js`** (einzige Stelle, die lokale Daten schreibt; setzt `updated_at`, `dirty`, `lrev`, stößt Sync an)
```js
init(user) / close()
on(event, fn) / off(event, fn)        // 'change' {kind, id} · 'sync' SyncStatus
// Ordner
listFolders() → Folder[] (nicht gelöscht) · createFolder({name, parentId}) → Folder · renameFolder(id, name)
moveFolder(id, parentId)  // wirft bei Zyklus · deleteFolder(id) · restoreFolder(id)
// Notizen
listNotes(folderId|null) → Note[] · getNote(id) · createNote({title, folderId, paper, orient}) → Note (mit 1. Seite)
renameNote(id, title) · moveNote(id, folderId) · deleteNote(id) · restoreNote(id)
// Seiten
listPages(noteId) → Page[] (nach pos) · getPage(id) · addPage(noteId, afterPageId|null, {paper, orient}) → Page
deletePage(id) · setPaper(id, paper, orient) · saveStrokes(pageId, strokesString)
// Papierkorb, Suche
listTrash() → {folders, notes, pages: [{row, note_title}]} · restorePage(id) · purge(kind, id) · emptyTrash() · search(q) → {folders, notes, hits: Map(noteId → {pageId, text})} · copyShared(note, pages) → Notiz
syncStatus() → {state: 'idle'|'syncing'|'offline'|'auth'|'error', pending, lastSync, error?, failed?} · syncNow() · syncRetry() · listRejected()
saveDraft(pageId, strokes, texts) · getDraft(pageId) · applyDraft(pageId) · keepConflict(id)   // 18.3
```

**`js/ink/stroke.js`**: `Smoother` (Streaming-Glättung, live und final identisch), `smoothPoints(raw) → Int32Array`,
`penShapes(stroke, from?) → {circles: [x,y,r,…], quads: [x1,y1,…,x4,y4,…]}` (Stift = Vereinigung aus Kreisen und Vierecken,
nonzero-Füllung; robust an Spitzen), `penRadius(width, p255)`, `hitTest(stroke, x, y, r)`, `hitTestSegment(…)`, `bbox(stroke)`.
Textmarker = Mittellinie `pts` mit fester Breite `HL_WIDTH`.

**`js/ink/paper.js`**: `paperGeometry(paper, orient) → {lines: Float32Array /* x1,y1,x2,y2,… */, dots: Float32Array /* x,y,… */, margin: [x1,y1,x2,y2]|null}`.

**`js/ink/render.js`**: `drawPaper(ctx, page, scale)`, `drawStroke(ctx, stroke, scale)`, `drawPage(ctx, page, strokes, scale)`
(Papier → alle Textmarker → alle Stifte).

**`js/ink/surface.js`**
```js
createSurface(container, { readOnly = false, fingerDraw = false }) → Surface
Surface: setPages(pages /* Page[] inkl. strokes-String */, {keepView}) · updatePage(page) · flush() · zoom() · setTool({kind: 'pen'|'pencil'|'highlighter'|'eraser'|'lasso', color, width})
         undo() · redo() · canUndo() · canRedo() · scrollToPage(id) · currentPageId() · setFingerDraw(bool) · destroy()
         setQuiz({side: 'right'|'left'} | null) · quizAll(reveal) · hasVocab()   (Vokabel-Abfrage, Abdeckungen als DOM-Ebene über dem Detail-Canvas)
Ereignisse (EventTarget): 'strokes' {pageId, strokes /* String */} · 'pagechange' {pageId} · 'history' {canUndo, canRedo}
```

**`js/export/pdf.js`**: `notePdf(note, pages) → Promise<Blob>` (nutzt `paper.js`, `stroke.js`, `codec.js`).
**`js/export/backup.js`**: `exportAll(model) → Promise<Blob>`, `importBackup(model, file) → Promise<{folders, notes, pages}>`.

### 7.2 Eingabe und Zeichnen (Kern von `surface.js`)
- Die Zeichenfläche hat `touch-action: none` und `user-select: none`. **Viewport selbst gebaut**: Ein Finger verschiebt
  (mit Trägheit), zwei Finger zoomen um den Mittelpunkt (100–400 %). Die Seiten liegen untereinander in einem Container,
  der per `transform` bewegt wird. Nativer Safari-Zoom ist per Viewport-Meta aus.
- Zeichnen nur bei `pointerType === 'pen'` (Ausnahme `fingerDraw`: dann `touch`/`mouse` mit einem Finger zeichnen, zwei Finger
  verschieben/zoomen). `touch`-Pointer während eines Stiftstrichs werden ignoriert (Handballen).
- Punkte aus `getCoalescedEvents()` (falls vorhanden), Druck `pressure` (Pencil 0–1; 0 oder 0,5 ohne Druck → 128).
- **Live-Ebene:** ein einzelnes Overlay-Canvas über der aktuellen Seite. Der laufende Strich wird pro Frame
  (`requestAnimationFrame`) inkrementell gezeichnet (nur neue Segmente), mit `getContext('2d', {desynchronized: true})`, wo verfügbar.
  Bei `pointerup` wird der Strich in die Seite übernommen (nur dieser Strich wird auf das Seiten-Canvas gezeichnet), und das Overlay wird geleert.
- **Seiten-Canvas:** eines pro **sichtbarer** Seite (plus eine davor und danach). Unsichtbare Seiten geben ihr Canvas frei
  (`width = height = 0`), weil iOS den gesamten Canvas-Speicher begrenzt. Auflösung = Anzeigegröße × `devicePixelRatio`,
  begrenzt auf 4096 px Kantenlänge. Während einer Zoom-Geste wird per CSS skaliert und nach der Geste scharf neu gezeichnet.
- **Radierer:** Treffertest gegen Striche der Seite (Gitter-Index pro Seite, Zellen 200 × 200), entfernte Striche → Seite neu zeichnen.
- **Undo/Redo:** Befehle `add {pageId, stroke}` / `erase {pageId, strokes[]}` pro geöffneter Notiz, maximal 100.
- **Speichern:** Nach jeder Änderung `'strokes'`-Ereignis, entprellt auf 400 ms pro Seite. Bei `visibilitychange`/`pagehide`
  sofort. `editor.js` ruft dann `model.saveStrokes`.

### 7.3 Service Worker
`sw.js`, Cache `notizen-v<N>` (`CACHE_NAME`), löscht beim Aktivieren nur Caches mit Präfix `notizen-`. Die App-Shell
(HTML, CSS, JS, Icons, Manifest) ist cache-first mit Hintergrund-Aktualisierung. `api.php` und `admin.html` gehen nie in den Cache.
Beim Start ruft die App `navigator.storage.persist()` auf.

Übernimmt ein neuer Service Worker eine offene App, zeigt `js/update.js` „Neue Version verfügbar“ mit „Neu laden“ (nie von selbst, nicht beim
ersten Besuch, im Editor erst nach dem Schließen der Notiz). Beim Zurückkehren in die App wird höchstens stündlich nach einer neuen Version gesehen.

### 7.4 Dunkle Oberfläche und Suche in Texten
- `js/theme.js` setzt vor dem ersten Bild `data-theme="dark"` an `<html>` (`localStorage 'notizen:theme'`, je Gerät) und bietet `window.nzTheme`
  (`isDark()`, `set(dunkel)`). Alle Farben der Oberfläche sind Variablen in `css/base.css`; Schrift auf Akzentflächen ist `--on-accent`. Neue
  Ansichten verwenden nur diese Variablen. Papier, Miniaturen und was auf dem Papier liegt (Lineal, Abdeckungen) bleiben hell.
- `model.search` liest `meta.title`, `meta.label` und `meta.texts` (ohne Art `c`) aller Seiten einmal per Cursor und behält sie bis zur nächsten
  Änderung an einer Seite (`pageTexts`). Je Notiz zählt die erste Fundstelle; die Kachel öffnet `#/n/<Notiz>/p/<Seite>`.
- `model.copyShared` holt zuerst alle Bilder der geteilten Notiz (`asset_get` mit `note`); fehlt eines, wird nichts angelegt. Danach entstehen
  Notiz und Seiten mit neuen ids auf der obersten Ebene. Lernstand und Korrekturen bleiben beim Original.

## 8. Deploy

- Eigenes Repo, eigener Workflow `.github/workflows/deploy.yml` (Muster: `deploy-backend.yml` im Repo `games`, lftp über FTPS):
  - Auslöser: Push auf `main` (ohne reine Doku-Änderungen) und `workflow_dispatch`.
  - Testschritt: `php -l` für alle PHP-Dateien, `php test/php/run.php` gegen einen MariaDB-Service-Container, `node --test test/js/*.test.mjs`.
  - Upload-Ordner `site/` = Repo ohne `.github/`, `.claude/`, `test/`, `docs/`, `*.md`, `package*.json`, `config.example.php`,
    hochgeladen nach `<FTP_DIR>` (FTP-Login startet im Web-Ordner `/notizen`). `config.php` wird aus den Secrets `NOTIZEN_DB_*` und
    `NOTIZEN_ADMIN_*` erzeugt; der bcrypt-Hash entsteht im Runner mit `php -r 'echo password_hash(getenv("P"), PASSWORD_DEFAULT);'`.
    Kein `--delete` beim Spiegeln, damit nichts auf dem Server verloren geht.
  - Live-Check: `https://phpexpert.de/notizen/api.php?r=ping` → 200.
- `test.yml`: dieselben Tests bei jedem Push/PR auf allen Branches.
- Repo `games`: nur eine Karte auf der Startseite (`index.html`) mit Link auf `https://phpexpert.de/notizen/` und eine
  Tabellenzeile im README („extern“, wie Frankfurtopoly). 
- Lokal entwickeln: MariaDB im Container, `config.php` aus `config.example.php`, `php -S localhost:8080` im Repo-Wurzelordner,
  App unter `http://localhost:8080/`. `cookie_secure = false` und `base_path = '/'` nur lokal.

## 9. Tests
- **PHP** (`test/php/run.php`, ohne Framework, eigene `assert_eq`-Helfer): Login/Bremse/Sperre, Sitzung und CSRF,
  Sync (neu, Update, Konflikt Ordner/Notiz, Konflikt Seite → Kopie, Löschen gegen Bearbeiten, Grabsteine, reset, Quota),
  **Isolation** (Benutzer B kann A's IDs weder lesen noch überschreiben), Teilen (Ordner rekursiv, Notiz, gesperrter Besitzer,
  gelöschte Elemente), Admin (Schutzregeln letzter Admin, Protokoll), Erst-Admin aus config.
- **JS** (`node --test`): codec (Rundreise), stroke (Glättung, Umriss, Treffertest), paper (Abstände), pdf (gültige Struktur:
  xref-Offsets, Seitenzahl), Sync-Zusammenführung als reine Funktion `mergePulled(local, row)` / `applyPushResult(local, sent, result)`.
- **E2E** (Playwright): Login → Ordner → Notiz → Pencil-Striche per `PointerEvent` mit `pointerType: 'pen'` → Neuladen → Striche da;
  Offline (Context offline) schreiben → online → auf zweitem Context sichtbar; Konflikt zweier Contexts → Kopie-Seite;
  Teilen nur lesen; Admin legt Benutzer an, Erstanmeldung erzwingt Passwortwechsel.

## 10. Runde 2: Lasso, Teil-Radierer, Seitenübersicht, Arbeitsblätter (verbindlich für P15–P20)

### 10.1 Bilder als Seitenhintergrund („Assets“)
- Ein Asset ist ein **JPEG** (alle Importe werden im Client in JPEG umgewandelt, längste Seite ≤ 2400 px, Qualität 0,85).
  `id` = SHA-256 (hex, 64 Zeichen) der JPEG-Bytes. Dazu `w`, `h` in Pixeln. Gleiche Datei = gleiche id (keine Doppel-Uploads).
- Seite: neues Feld **`bg`** = Asset-id oder `null`. Das Bild wird „contain“ (Seitenverhältnis bleibt, zentriert) auf die Seite gelegt:
  Reihenfolge Weiß → Bild → Papierlinien (Importseiten haben `paper = 'blank'`) → Textmarker → Stift.
  Geometrie: `imageRect(page, iw, ih) → [x, y, w, h]` in `js/ink/render.js` (auch für PDF-Export und Vorschaubilder).
- **MySQL** (Migration `003_assets.sql`): `pages.bg CHAR(64) CHARACTER SET ascii NULL`; Tabelle `assets`
  (`user_id` INT UNSIGNED, `id` CHAR(64) ascii, `mime` VARCHAR(40), `w` INT, `h` INT, `bytes` INT, `data` MEDIUMBLOB, `created_at` BIGINT;
  PRIMARY KEY (`user_id`, `id`), FK `user_id` → users ON DELETE CASCADE).
- **API** (`backend/assets.php`):
  - `asset_put` POST `{id, mime: 'image/jpeg', w, h, data: <base64>}` → prüft Base64, Größe ≤ 8 MB, JPEG-Signatur `FF D8 FF`,
    SHA-256 = id, 1 ≤ w,h ≤ 10000, Quota (`used_bytes + bytes ≤ quota_bytes`, sonst 507 `quota`). Schon vorhanden → ok ohne erneutes Zählen.
    Antwort `{asset: {id, bytes}}`. `used_bytes` zählt Assets mit.
  - `asset_get` GET `id`, optional `note` → **Binärantwort** (Content-Type = mime, `Cache-Control: private, max-age=31536000, immutable`).
    Erlaubt: eigenes Asset; oder `note` ist für den Aufrufer lesbar (`can_read_note`, fremder Besitzer) und hat eine nicht gelöschte Seite mit
    `bg = id`; oder Admin mit `note` (Asset des Notiz-Besitzers, wenn eine Seite der Notiz es nutzt). Sonst 404.
  - Binärantworten: Handler gibt `['__raw' => $bytes, '__type' => $mime, '__cache' => $header]` zurück; `api.php` schreibt sie roh.
- **Sync:** `bg` ist ein normales Seitenfeld (Push, Pull, Konfliktkopien übernehmen es). Push einer Seite mit `bg`, dessen Asset beim
  Benutzer nicht existiert → `rejected/missing_asset`. Der Client lädt Assets deshalb **vor** den Seiten hoch.
  Tägliche Bereinigung: Assets ohne Verweis von einer nicht endgültig gelöschten Seite und älter als 1 Tag werden gelöscht;
  `used_bytes` = Summe Seiten-Bytes + Summe Asset-Bytes.
- **Client:** IndexedDB Version 2, Store `assets` (keyPath `id`, Index `uploaded`): `{id, blob, mime, w, h, uploaded: 0|1, at}`.
  `model.js`: `addImagePages(noteId, afterPageId, images: [{blob, w, h}]) → Page[]` (hasht, speichert Asset mit uploaded 0, legt Seiten
  `paper 'blank'`, `orient` = 'l' wenn w > h, `bg` an), `getImage(id, {noteId}) → Promise<ImageBitmap|HTMLImageElement|null>`
  (lokal, sonst `api.blob('asset_get', {id, note})` und lokal speichern; Cache im Speicher), `movePage(pageId, beforePageId|null)`,
  `duplicatePage(pageId) → Page`. `sync.js` lädt vor dem Seiten-Push Assets mit `uploaded = 0` hoch; Seiten, deren Asset noch nicht
  hochgeladen ist, warten.
- **Surface:** Option `getImage(assetId) → Promise<CanvasImageSource|null>`; sobald ein Bild geladen ist, werden betroffene Seiten neu gezeichnet.
- **Import** (`js/import/importer.js`): `pickAndImport({model, noteId, afterPageId}) → Promise<Page[]>` – Dateiauswahl `image/*,application/pdf`
  (mehrere; auf dem iPad bietet das auch „Foto aufnehmen“). Bilder: dekodieren, verkleinern, JPEG. PDF: vendored pdf.js
  (`js/vendor/pdfjs/`, nur bei Bedarf geladen, `isEvalSupported: false`), jede PDF-Seite als JPEG, höchstens 50 Seiten, Fortschrittsanzeige.

### 10.2 Lasso
- Werkzeug `'lasso'` (Leiste: nach dem Radierer). Mit dem Stift (bzw. Zeichen-Zeiger) eine Schleife ziehen → ausgewählt sind die Striche
  der Seite, von deren Punkten mindestens die Hälfte im Polygon liegt.
- Auswahl: gestrichelter Rahmen + Griff unten rechts (gleichmäßig skalieren). Ziehen im Rahmen verschiebt (nur auf derselben Seite),
  Ziehen am Griff skaliert (Strichbreite bleibt). Antippen außerhalb hebt die Auswahl auf. Finger verschieben weiterhin die Ansicht.
- Aktionsleiste über der Auswahl: **Farbe** (Palette des Werkzeugs, beliebige Farbe über den System-Farbwähler, die 3 eigenen Farbslots des Werkzeugs), **Duplizieren** (versetzt eingefügt, neue Auswahl),
  **Löschen**. Undo/Redo als ein Schritt `{type: 'replace', pageId, before, after}`.

### 10.3 Teil-Radierer
- Radierer hat zwei Modi (Leiste bei aktivem Radierer): **„Ganze Striche“** (bisher) und **„Teilweise“** (Standard bleibt „Ganze Striche“).
- `stroke.js`: `eraseSplit(stroke, ax, ay, bx, by, r) → null | Stroke[]` – `null`, wenn der Strich nicht berührt wird; sonst die
  übrig bleibenden Teilstücke (neue ids, gleiche Farbe/Breite/Art; Stücke mit < 2 Punkten entfallen). Vorher wird der Strich so verdichtet,
  dass Punktabstände ≤ r/2 sind, damit auch dünn abgetastete Striche sauber geteilt werden.

### 10.4 Seitenübersicht
- `js/ui/pages.js`: `openPageOverview({model, noteId, currentPageId, getImage, onJump}) → Promise<void>` – Vollbild-Raster aller Seiten
  als Miniaturen (mit Papier, Hintergrundbild, Strichen), Antippen springt zur Seite, Umsortieren per Ziehen (langes Drücken) und alternativ
  Knöpfe ◀ ▶, Menü pro Seite: Duplizieren, Blatt löschen mit Nachfrage (einziges Blatt wird durch ein leeres ersetzt). Nutzt `model.movePage/duplicatePage/deletePage`.

## 11. Runde 3: Schul-Lineaturen, Vokabeltrainer, Favoriten, Formen, Datensicherung (verbindlich für P23–P30)

### 11.1 Schul-Lineaturen (neue Papiersorten)
`PAPERS` += `'lin1'`, `'lin2'`, `'lin3'`, `'lin4'`, `'math'`. Namen: Lineatur 1 … Lineatur 4, „Rechenkästchen mit Rand“.
Angelehnt an deutsche Schulhefte; alle Maße in `config.js` (`LINEATUR`), damit sie an echte Hefte angepasst werden können.
- Lineatur 1–3: wiederholte **Schreibzeilen** aus 4 Linien (Oberlinie, Mittellinie, Grundlinie, Unterlinie), dazwischen ein Zwischenraum.
  Bänder (0,1 mm): `lin1` je 50 (Ober-, Mittel-, Unterband), Abstand 40, Mittelband hellgrün getönt; `lin2` je 40, Abstand 35, getönt;
  `lin3` je 30, Abstand 30, nicht getönt. Erste Zeile ab y = 250, Rand links wie liniert (x = 250, Randfarbe).
- Lineatur 4: einfache Linien im Abstand 90 (9 mm) ab y = 250, Rand links.
- `math`: Karo 50 wie „Kariert“, dazu rote Randlinien links bei x = 150 und rechts bei w − 150.
- `paperGeometry` liefert zusätzlich `bands: Float32Array [x, y, w, h, …]` (getönte Flächen, Farbe `PAPER_STYLE.bandColor = '#e6f4e1'`);
  Canvas (`drawPaper`) und PDF füllen sie vor den Linien. Die Grundlinie jeder Schreibzeile ist etwas kräftiger: Linien, die in
  `strongLines` (Float32Array wie `lines`) stehen, werden mit 1,6-facher Breite gezeichnet.
- Server: `pages.paper` ENUM um die fünf Werte erweitern (Migration 004), `sync.php` Prüfliste ebenso.

### 11.2 Vokabeltrainer (Erweiterung der Abfrage)
- Eine Zeile gilt als **gekonnt**, wenn in ihrer Abhak-Zelle (x ∈ [w − vocabCheck, w], y ∈ Zeile) Tinte ist; als **belegt**, wenn in der
  Wort-Spalte (links) Tinte ist. Gekonnte Zeilen bleiben beim Abfragen unbedeckt (grün markiert) und werden übersprungen.
- Abfrageleiste zeigt „gekonnt: 18 von 30“ (belegte Zeilen aller Vokabel-Seiten der Notiz).
- **Zufällig**: Knopf „Nächste“ springt zu einer zufälligen belegten, nicht gekonnten, in dieser Runde noch nicht gefragten Zeile,
  scrollt dorthin und hebt sie kurz hervor; alle gefragt → Hinweis „Runde fertig“ und neue Runde.
- **Antworten:** Ist eine Zeile aufgedeckt, zeigt die Leiste „✓ Gewusst“ / „✗ Nicht gewusst“. Gewusst → die App schreibt einen grünen
  Haken (normaler Strich, `#1e8449`) in die Abhak-Zelle – gespeichert, abgeglichen, mit ↶ rückgängig; Nicht gewusst → Zeile wieder zu,
  bleibt im Pool. Danach automatisch „Nächste“. Rundenzähler „Runde: x ✓ · y ✗“ (nur Anzeige).
- Surface-API: `quizStats() → {known, filled}`, `quizNext() → bool` (false = Runde fertig), `quizAnswer(knew) → bool`,
  `quizCurrent() → {pageId, row} | null`. Event `quiz` {pageId, row, open}.

### 11.3 Favoriten und „Zuletzt geöffnet“
- `notes.pinned` TINYINT (Migration 004), normales Sync-Feld. `model.setPinned(noteId, bool)`, `model.listPinned() → Note[]`.
- „Zuletzt geöffnet“ nur auf dem Gerät: `localStorage['notizen:recent']` = `[{id, at}]` (max. 8, neueste zuerst); der Editor trägt beim Öffnen ein.
  `model.listRecent() → Note[]` (nur vorhandene, nicht gelöschte).
- Bibliothek: auf der obersten Ebene ohne Suche oben zwei Reihen „Favoriten“ und „Zuletzt geöffnet“ (horizontal scrollbar, Kacheln wie
  sonst). Kachelmenü „Zu Favoriten“ / „Aus Favoriten entfernen“; Favoriten-Kacheln mit kleinem ★.

### 11.4 Formen geraderücken
- `js/ink/shapes.js`: `recognizeShape(pts: Int32Array) → null | {kind: 'line'|'circle'|'ellipse'|'rect', pts: Int32Array}` (rein, testbar).
  Ergebnispunkte dicht (Abstand ≤ 20 Einheiten), Druck = Mittelwert des Originals, geschlossene Formen enden am Startpunkt.
- Surface: Bleibt der Stift beim Zeichnen ≥ 500 ms ruhig (Bewegung < 3 CSS-px) und erkennt `recognizeShape` eine Form, wird der laufende
  Strich sofort durch die Form ersetzt (Live-Ebene neu gezeichnet); beim Abheben wird die Form gespeichert. Nur Stift und Textmarker.

### 11.5 Datensicherung
- App (Konto-Seite): „Backup herunterladen“ (`backup.exportAll` → Datei `notizen-backup-JJJJ-MM-TT.notizen`) und „Backup einspielen“
  (`backup.importBackup`, landet im Ordner „Import <Datum>“).
- Admin: `admin_asset` GET `user`, `id` → Binär (wie asset_get). Sichern und Einspielen: Abschnitt 18.1.
- Admin-Bereich: „Gesamtsicherung herunterladen“ → Datei `notizen-sicherung-JJJJ-MM-TT.json.gz` (gzip, wenn verfügbar), Format siehe 18.1.

### 11.6 Tests im Repo und CI
- `test/e2e/*.e2e.mjs` (node:test + playwright): Login, Ordner/Notiz, Pencil-Striche + Neuladen, Offline + Sync zwischen zwei Kontexten,
  Lasso, Vokabel-Abfrage, Foto-Import, Teilen, Admin. Gestartet mit `npm run test:e2e` gegen `E2E_BASE` (Standard http://127.0.0.1:8080/).
- `test.yml`: zusätzlicher Job mit MySQL-Service, `php -S`, Playwright-Chromium, `npm run test:e2e`.

### 11.7 Gesten und Glättung (aus Zeichen-Apps übernommen)
- **Zwei Finger tippen = Rückgängig, drei Finger tippen = Wiederholen** (alle Finger < 350 ms, Bewegung < 12 px; ein dabei
  entstandener Mini-Zoom wird zurückgesetzt). Event `gesture` {action: 'undo'|'redo'} → kurzer Hinweis im Editor.
- **Pipette:** Ein Finger 500 ms ruhig auf einem Strich → Event `pickcolor` {type, color}; der Editor stellt Werkzeug und Farbe
  ein (Stift vor Textmarker; eine Hex-Farbe, die in keinem eigenen Farbslot steht, kommt in den zuletzt aktiven Slot).
- **Ganze Seite:** Schnelles Zusammenziehen (< 350 ms, Zoom sinkt um > 20 %) bei Zoom > 1 springt auf Zoom 1 (Seitenbreite).
- **Glättung:** `localStorage['notizen:prefs'].smoothing` = 'direct' | 'normal' | 'strong' (Konto-Seite) → `Smoother(k)` mit
  k = 0,85 / 0,55 / 0,3 (`SMOOTHING` in stroke.js); Surface-Option `smoothing`, `setSmoothing()`.

## 12. Bleistift (Schraffieren)

Werkzeug `'pencil'` (Name „Bleistift“, Taste **b**). Strich-Typ `"b"` im Format aus 3.3.
- **Farben und Stärken** wie der Stift (Stift-Palette, 3 eigene Farbslots, 3 Stärken). Standard: Schwarz, Stärke „Mittel“.
  Einstellungen in `localStorage['notizen:prefs'].tool.pencil` (ältere Daten ohne `pencil` gelten als Standard).
- **Punktwert:** Der dritte Wert jedes Punkts ist beim Bleistift der **Radius × 4** (`PENCIL_P_SCALE` in `stroke.js`), also höchstens
  ca. 6,4 mm. `radiusAt(stroke, p)` liefert ihn; `penShapes`, `maxRadius`, `bbox` und der Teil-Radierer rechnen damit. Beim Stift bleibt es bei `penRadius`.
- **Breite aus Druck und Neigung:** `altitudeOf(e)` nimmt `altitudeAngle`, sonst den Höhenwinkel aus `tiltX`/`tiltY`; Finger und Maus gelten als senkrecht (π/2).
  `pencilP(width, pressure, altitude)` liefert einen Wert 0–1, den der Smoother wie einen Druck speichert. Senkrecht gehalten liegt der
  Radius ungefähr beim Stift (gleiche Grundbreite, eigene Druckkurve); ab 50° Höhenwinkel wächst er bis 15° auf das 12-Fache. Mehr Druck macht den Strich zusätzlich breiter.
- **Darstellung:** `drawPencil` (Canvas) und die Live-Ebene mit Deckkraft `PENCIL_ALPHA` (`config.js`, 0,45). Übereinander gemalte Striche werden dunkler.
  Die Reihenfolge bleibt: Papier, Textmarker, dann Stifte und Bleistifte in Zeichenreihenfolge.
- **PDF:** Bleistift-Striche wie Stift-Striche gefüllt, mit ExtGState `/GS2` (`/CA` und `/ca` 0,45, `/BM /Normal`). Danach wechselt der Inhalt
  für deckende Stifte wieder auf `/GS0`.
- **Pipette:** `pickcolor` mit `type 'b'` stellt das Werkzeug Bleistift ein. Lasso-Farbwahl färbt Stift und Bleistift (`'p'`).
- **Glättung und Gesten** wie beim Stift (Abschnitt 11.7). Hinweis: Die Formen-Erkennung (11.4) greift beim Bleistift derzeit ebenfalls,
  obwohl 11.4 nur Stift und Textmarker nennt. Offene Entscheidung.

## 13. Seitenformate, Lineal, Titelblatt, PDF/A (Runde 4, Nov 2026)

### 13.1 Seitenformate
- `pages.size ENUM('a4','a5','a3') NOT NULL DEFAULT 'a4'` (Migration 005). Sync: `size` im Datensatz; fehlt es (ältere Clients),
  behält der Server das gespeicherte Format (neue Seite: A4). Ungültig → `rejected`/`invalid`.
- `config.js`: `PAGE_SIZES`, `SIZE_NAMES`, `pageDims(size, orient)` → `{w, h}` in 0,1 mm, `sizeOf(page)`. `PAGE` bleibt A4.
  Alle Stellen, die Seitenmaße brauchen (paper.js, render.js, surface.js, pdf.js, thumbs.js, pages.js, library.js), gehen über `pageDims`.
  `paperGeometry(paper, orient, size)` und `vocabLayout(orient, size)`: Muster in echten Millimetern.
- Surface: die breiteste Seite der Notiz füllt die Breite; gemischte Formate im echten Größenverhältnis.
- Model: `createNote({…, size})`, `addPage(…, {paper, orient, size})`, `setPaper(id, paper, orient, size)`; Duplikat und neue Seite übernehmen das Format.
  Backup und Admin-Export enthalten `size`.

### 13.2 Lineal (`js/ui/ruler.js`, `js/ui/ruler-geom.js`)
- Canvas `.ruler` im Surface-Container (`pointer-events: none`), Länge 300 mm × `10 · surface.viewScale()` px, Höhe 70 CSS-px.
  Surface-Schnittstellen: `viewScale()`, Event `'view'` (nach jeder Ansichtsänderung), `addGuide(guide)` / `removeGuide(guide)` mit guide = `{start(pt), project(pt, edge)}` (mehrere gleichzeitig, z. B. Lineal und Geodreieck; die erste passende gewinnt).
- Finger/Maus: Capture-Listener auf `.ed-body`, schluckt nur Zeiger auf dem Lineal; der Stift geht immer an die Surface.
- Stiftführung: `start` liefert Kante 0/1, wenn der Strich höchstens 24 px außerhalb einer Längskante beginnt; jeder Punkt des Strichs
  wird dann senkrecht auf die Kantengerade projiziert (Stift, Bleistift, Textmarker).
- Zustand `localStorage['notizen:ruler']` = `{x, y, angle, visible}`.

### 13.2a Geodreieck (`js/ui/geodreieck.js`, `js/ui/geodreieck-geom.js`)
- Lokale Form in mm: Hypotenuse u = −80 … 80 auf n = 0, Spitze (rechter Winkel) bei (0, −80). `state = {x, y, angle}` mit (x, y) = Nullpunkt
  (Mitte der Hypotenuse) = Drehpunkt. Aufdruck: Hypotenusen-Skala −70 … 70 mm, Winkelmesser Radius 52 mm (Zahlen erst ab 13 mm über der Kante),
  Parallelen alle 5 mm. Canvas `.geodreieck`, Zustand `localStorage['notizen:geodreieck']`.
- Stiftführung über `surface.addGuide`: Kante 0 = Hypotenuse, 1 = linke, 2 = rechte Kathete (`geoEdgeAt`, `geoProject`).

### 13.3 Titelblatt (`js/export/cover.js`, `js/ui/export-dialog.js`)
- `buildCover(template, fields, {size, orient}, renderText)` → Cover-Objekt `{size, orient, boxes, lines, texts}` (0,1 mm).
  Texte werden im Browser mit `canvasText` bei 300 dpi als Graustufenbild gerendert (keine Schriften im PDF, deshalb PDF/A-tauglich).
- `askPdfOptions(title, firstPage)` (Dialog) → `{pdfa, cover}` für `notePdf`. Letzte Wahl in `localStorage['notizen:export']`.

### 13.4 PDF (`js/export/pdf.js`)
- `notePdf(note, pages, {getAssetBytes, cover, pdfa})`, `buildPdf(pages, {title, images, cover, pdfa, date})`.
  Titelblatt = erste Seite: Flächen/Linien als Vektoren, Texte als `/DeviceGray`-Bilder (FlateDecode).
- PDF/A-2b: Kopf `%PDF-1.7`, XMP-Metadaten (`pdfaid:part 2`, `conformance B`, Titel/Datum/Producer wie im Info-Dictionary),
  OutputIntent `GTS_PDFA1` mit selbst erzeugtem sRGB-ICC-v2-Profil (`srgbIcc()`), `/ID` im Trailer. Transparenz (Textmarker, Bleistift)
  ist in PDF/A-2 erlaubt. CMYK-Hintergrundbilder werden im PDF/A weggelassen (der Import erzeugt nur RGB-JPEGs).

## 14. Runde 5: Zirkel, Lernen, Lesezeichen, Präsentation, Abgabe/Korrektur (Nov 2026)

### 14.1 Datenbank (Migration 006)
- `pages.paper` um `coord`, `mm`, `music`, `iso`; `pages.meta TEXT NULL` (JSON-Objekt ≤ 32 KB); `folders.color CHAR(7) NULL` (`#rrggbb`);
  `shares.review TINYINT` (darf korrigieren); Tabelle `corrections (page_id, reviewer_id) → owner_id, note_id, strokes, updated_at`.
- Sync: `color` (Ordner) und `meta` (Seite) wie `size`: fehlt das Feld (ältere Clients), bleibt der gespeicherte Wert (`NZ_KEEP`).
  Ungültige Werte → `rejected`/`invalid`.

### 14.2 Seiten-Metadaten `meta`
`{label?: string ≤ 80 (Lesezeichen), learn?: {v: 1, rows: {zeile: {b, t, n, k}}} (Lernkartei, ink/leitner.js), covers?: [[x, y, w, h], …] (Abdeckungen, 0,1 mm),
layers?: [{i, n, h?}, …] (Ebenen, Abschnitt 15)}`.
Model: `pageMeta(page)`, `setPageMeta(id, patch)` (null entfernt einen Schlüssel), `listBookmarks(noteId)`. Backup und Admin-Export enthalten `meta` und `color`.

### 14.3 Zeichenfläche
- Führungen: `addGuide/removeGuide` (mehrere: Lineal, Geodreieck, Zirkel); geführte Striche ohne Glättung. Optional `guide.measure(p0, p1, edge)`
  → Text; die Surface meldet Event `'measure'` `{text, x, y}` bzw. `null` am Strichende. Zirkel: `js/ui/compass.js` (+ `compass-geom.js`).
- Lasso: Modus `'rotate'` (Griff 25 px über der Auswahlmitte, Raster 15°), `copySelection()` → `{v, w, h, strokes}`, `paste(clip)` (sichtbarer
  Bereich der aktuellen Seite), `selectionBounds()`. Zwischenablage: `localStorage['notizen:clipboard']` (≤ 2 MB).
- Seitenzeilen in `setPages` dürfen tragen: `under`/`over` (Strich-Strings fremder Ebenen, nicht bearbeitbar), `covers`, `learn`.
- Abfragen: Abdeckungen (`.nz-cover-area`) auf jeder Seite; Lernkartei: `quizNext` wählt über `pickNext`, `quizAnswer` meldet `'learn'`
  `{pageId, learn}`; Häkchen erst bei Fach 5. `hasQuiz()` = Vokabelseiten oder Abdeckungen. `setReadOnly(on)`.

### 14.4 PDF
`notePdf/buildPdf` mit `outline` (Lesezeichen aus `page.label`, `/Outlines` + `/PageMode /UseOutlines`), `numberImage(text)` (Seitenzahl als
1-Bit-`/ImageMask`, unten mittig, nicht auf dem Titelblatt), `page.over` (Korrekturen über der Schrift). CI-Job `pdfa`: `test/pdfa/samples.mjs`
erzeugt Beispiele, veraPDF (Docker `verapdf/cli`) prüft PDF/A-2b.

### 14.5 Abgabe und Korrektur (`backend/review.php`)
- `share` nimmt `review` (bool) an und setzt es auch bei bestehenden Freigaben; `shares_of` liefert `review`; `shared_pages` liefert `can_review`.
- `can_read_note($uid, $note, $review = true)` zählt nur Freigaben mit `review = 1` (direkt oder über einen Ordner) und gibt dem Besitzer `null`.
- `correction_get?note` (Besitzer: alle Korrekturen mit Namen; Korrektor: nur eigene; reiner Leser: keine), `correction_save {note, page, strokes}`
  (nur Korrektor, lebende Seite der Notiz, ≤ 2 MB, `'[]'` löscht), `correction_clear {note, page?, reviewer_id?}` (nur Besitzer).
  Gelöschte Seiten blenden Korrekturen aus; Konto-Löschung entfernt sie (Fremdschlüssel). Nur online, kein Sync.
- UI: `share.js` (Häkchen „Korrigieren“ je Person), `shared.js` (Knopf „Korrigieren“: Fläche schreibbar, Seite als `under`), Editor (`over`,
  Menü „Korrekturen ausblenden/entfernen“).

### 14.6 Weitere Module
`js/ui/present.js` (Präsentation, Laser), `js/ink/leitner.js`, `js/export/cover.js` (`renderCoverImage`, `pageNumberImage`),
`js/ui/export-dialog.js` (`openCoverDialog`, Optionen `pageNumbers`, `outline`), `js/ink/shapes.js` (zusätzlich `arrow`, `triangle`, `polygon`),
Ordnerfarben in `js/ui/library.js`. Werkzeugleiste: ein Knopf „Messwerkzeuge“ (Menü), Seitenmenü mit Untermenü „Papier und Format…“.
**Eigene Farbslots** (`js/ui/toolbar.js`, reine Logik in `js/ui/color-slots.js`): nach der Palette 3 Slots je Farb-Werkzeug (Stift,
Bleistift, Textmarker getrennt), gespeichert in `notizen:prefs` unter `tool.<kind>.customs` (`['#rrggbb', ×3]`) und `tool.<kind>.slot`
(zuletzt aktiv); ältere Daten mit `tool.<kind>.custom` → Slot 1, fehlende Slots aus `DEFAULT_CUSTOM_COLORS`/`DEFAULT_CUSTOM_HL_COLORS`
(`config.js`). Jeder Slot ist ein `<label>` mit einem echten, unsichtbar darübergelegten `<input type="color">` (direkt angetippt, kein
`showPicker()`); Antippen wählt den Slot, `input`/`change` setzen seine Farbe. Die Leiste baut die Farbknöpfe nur beim Werkzeugwechsel
neu auf, damit das Input bei offenem Farbwähler im DOM bleibt. Die Werkzeugfarbe bleibt Paletten-Index oder `"#rrggbb"` (Strichformat
unverändert). `toolbar.getCustomColors(kind)` liefert die Slotfarben (Lasso-Farbdialog).

## 15. Ebenen (Nov 2026)

Pro Seite bis zu 8 Ebenen (`MAX_LAYERS`), ohne Server- oder Datenbankänderung.

- **Speicherung:** `meta.layers = [{i: "<id>", n: "<Name ≤ 40>", h?: 1}]` von unten nach oben (`h: 1` = ausgeblendet); jeder Strich trägt
  `"l": "<id>"` (Abschnitt 3.3). Seiten ohne `meta.layers` verhalten sich wie bisher (eine unsichtbare Ebene). Beim ersten Ebenen-Befehl
  legt die Fläche „Ebene 1“ an und ordnet ihr alle vorhandenen Striche zu. Striche und `meta.layers` werden zusammen gespeichert:
  Event `'strokes'` `{pageId, strokes, layers}` → `model.saveStrokes(pageId, strokes, layers)` (eine Zeilen-Schreiboperation).
  `duplicatePage` kopiert `meta.layers` mit. Welche Ebene aktiv ist, merkt sich nur die Fläche (pro Seite, nicht synchronisiert;
  Standard: oberste).
- **Logik:** `js/ink/layers.js` (rein, getestet): `cleanLayers`, `serializeLayers`, `layerIndex`, `visibleStrokes(strokes, layers)`
  (ausgeblendete fehlen, Reihenfolge nach Ebene), `layersOfMeta(meta)`, `pageStrokes(page)` (für Miniatur, Seitenübersicht, Präsentation,
  PDF – ausgeblendete Ebenen werden nicht gedruckt). Textmarker bleiben wie bisher unter der Schrift (über alle Ebenen).
- **Fläche:** `setPages` nimmt `layers` (Speicherform) oder liest `meta` (Admin, Geteilt). `layerInfo()` → `{pageId, active, max, layers:
  [{id, name, hidden, count, active}]}`, `setActiveLayer(index)`, `layerAction('add' | 'duplicate' | 'remove' | 'toggle' | 'rename' | 'up' |
  'down', index, value)`; Event `'layers'` `{pageId, shown?}`. Neue Striche, Einfügen und Häkchen landen auf der aktiven Ebene; Radierer
  und Lasso wirken nur auf die aktive, sichtbare Ebene; die Pipette nur auf sichtbare Striche. Schreiben auf eine ausgeblendete Ebene
  blendet sie ein. Alles außer Ein-/Ausblenden ist rückgängig machbar (Undo-Eintrag `'layers'` mit Strichen, Ebenen und aktiver Ebene).
- **Oberfläche:** Knopf „Ebenen“ in der Werkzeugleiste (Zahl = Ebenen der Seite, wenn mehr als eine) öffnet `js/ui/layers-panel.js`:
  Liste (oben = vorne), Auge zum Ein-/Ausblenden, Antippen = aktive Ebene, Neu, Duplizieren, Umbenennen, Entfernen (Nachfrage, wenn
  die Ebene Striche hat), nach vorne/hinten. Geteilte Ansicht: Leser sehen nur sichtbare Ebenen; beim Korrigieren liegt die sichtbare
  Schrift als `under` darunter.

## 16. Gitarre: Tabs und Akkorde antippen (Dez 2026)

Für das Handy (Pixel 8a, Finger, ohne Stift) gebaut; ohne neue Datenstruktur.

- **Papier:** `tab` (Gitarrentabs: Systeme aus 6 Saiten, Saitenabstand 4 mm, Saitennamen e B G D A E links, A4 hoch 7 Systeme, quer 4)
  und `chord` (Akkorde: leere Griffbretter, 5 Bünde, A4 hoch 3 × 4, quer 4 × 2). Migration 007, `sync.php`, `PAPERS`. Maße und
  Geometrie in `js/ink/guitar.js` (`tabLayout`, `chordLayout`, `tabPaper`, `chordPaper`), eingebunden in `paperGeometry`.
- **Schrift:** `js/ink/glyphs.js` – Einlinien-Schrift (Ziffern, A–Z, a–z, Umlaute, ß, Satz- und Gitarrenzeichen) als Polylinien;
  `textPolylines(text, x, y, cap, {align, valign})`. Auch die Saitennamen des Tab-Papiers kommen daher.
- **Setzen = Striche:** Bundzahlen, Taktstriche, Akkordbilder (Name, x/o, Griffpunkte als Spiralen, Barré), Akkordnamen und Text sind
  gewöhnliche Stiftstriche (Typ `p`, Stiftfarbe). Eine Zahl auf einer Saite bekommt davor einen weißen Strich (`#ffffff`), der die
  Papierlinie unterbricht. Damit gehen Radierer, Lasso, Rückgängig, Ebenen, PDF, Vorschau, Präsentation und Teilen ohne Sonderfall.
  Reine, getestete Funktionen: `tabCursorAt`, `chordCursorAt`, `cursorRect`, `cursorPoint`, `placeTabKey`, `placeChord`, `placeText`.
- **Fläche:** Werkzeug `music` = Tipp-Werkzeug: kein Zeichnen, Ziehen scrollt/zoomt, ein kurzes Antippen (Finger, Stift oder Maus)
  meldet `'tap'` `{pageId, x, y, page}`. `addStrokes(pageId, strokes)` (aktive Ebene, ein Undo-Schritt), `setMarker({pageId, rect})`
  (blaue Cursor-Markierung), `ensureVisible(pageId, rect, margin)`, `scrollBy(dy)` (Auto-Scroll).
- **Oberfläche:** Werkzeug „Gitarre“ (Taste M) öffnet `js/ui/guitar-panel.js` unten: Reiter Tabs (0–15, x h p / \ b ~, Taktstrich,
  Lücke, Saitenwahl, ← →, weiter → oder ↓), Akkorde (24 Griffe, „Griffbild“ oder „Nur Name“), Text (16.4); ⌫ = Rückgängig mit
  Cursor zurück. Einstellungen in `localStorage 'notizen:gitarre'`. „▶ Spielen“ bzw. Seitenmenü „Mitspielen“: Leiste mit Pause, Tempo
  (`'notizen:mitspielen'`), Seitenanfang; die Ansicht scrollt langsam. Solange gespielt wird oder das Panel offen ist, hält
  `navigator.wakeLock` den Bildschirm an.
- **Titel und Löschen:** Tab-Papier hat eine Titelzeile (y 22,5 mm). „Titel…“ im Panel oder Antippen der Titelzeile fragt den Titel
  (vorbelegt aus `meta.title`), ersetzt die Striche ganz in der Titelzeile (`titleZone`, `inTitleZone`, `titleStrokes`; Akkord-Papier:
  oberer Rand) und speichert `meta.title`; ist kein anderes Lesezeichen gesetzt, wird der Titel auch `meta.label` (Sprungliste der
  Lieder). „Löschen“ entfernt, was am Cursor steht (`cursorHit`: Zahl samt Unterbrechung, Taktstrich, Akkord im Kästchen, Name);
  eine Zahl auf einer belegten Tab-Stelle ersetzt die alte. Fläche: `changeStrokes(pageId, remove, add)` – Entfernen (nur aktive,
  sichtbare Ebene) und Hinzufügen in einem Undo-Schritt.
- **Vorlage:** Konto → Vorlagen → „Musik › Gitarre anlegen“ (`js/ink/gitarre-vorlage.js`): Ordner „Musik“ (vorhandener oben wird
  benutzt), Notiz „Gitarre“ mit einer Tab-Seite (Jingle Bells Teil 1, Happy Birthday) und einer Akkord-Seite (E, Em, A, Am, C, G, D, Dm).
- **Tests:** `test/js/guitar.test.mjs`, `test/php/sync_test.php` (`test_sync_guitar_papers`), E2E `test/e2e/guitar.e2e.mjs` (Pixel 7).

### 16.4 Gesetzte Texte als Objekte (`js/ink/texts.js`, `meta.texts`)
- Text bleibt ein Bild aus gewöhnlichen Strichen. Zusätzlich merkt sich die Seite je Text `{i, t: Text, k: Art, c: Schrifthöhe, n: [Strich-ids]}`
  (`k`: `s` Abschnitt, `c` Akkordname, `f` frei, `t` Titel). Ein Eintrag gilt nur, solange seine Striche vollständig sind und noch wie der
  Text aussehen (verschoben und gleichmäßig vergrößert zählt); sonst bleiben gewöhnliche Striche übrig. Striche gehen beim Platzlimit vor.
- **Bedienung:** Reiter „Text“: Antippen wählt einen Text als Ganzes → im Eingabefeld ändern, ziehen (das ausgewählte), „Löschen“.
  Abschnittsnamen (Intro, Strophe n, Refrain …) rasten links über dem getippten System ein; „Strophe“ zählt über die Blätter eines Liedes weiter.
  „Capo …“ steht unter dem Titel. Der Titel kommt aus denselben Einträgen, `meta.title` folgt beim Rückgängig.
- **Ein Verlauf:** ⌫ im Panel und ↶ in der Leiste sind dasselbe; der Cursor springt mit zurück.
- Kopieren, Einfügen, Duplizieren und die Ausgabe in PDF, Vorschau und Teilen brauchen keinen Sonderfall. Texte von vor v34 sind Striche und
  müssen zum Bearbeiten einmal neu gesetzt werden (alte Titel werden erkannt).
- **Tests:** `test/js/texts.test.mjs`, E2E `test/e2e/guitar-text.e2e.mjs`.

### 16.5 Metronom (`js/ui/metronome.js`)
- Knopf „Metronom“ in der Mitspielen-Leiste. `createBeat` rechnet die Schläge (reine Logik, getestet), alle 25 ms werden die Klicks der
  nächsten 120 ms in die Uhr des `AudioContext` gelegt; die Punkte leuchten zur selben Zeit. Nach einer Unterbrechung (Gerät schlief) geht
  es mit dem nächsten Schlag weiter. Der `AudioContext` entsteht erst beim Antippen (Vorgabe von iOS) und endet mit „Fertig“.
- Einstellung in `localStorage 'notizen:metronom'`. Auf iPhone und iPad ist der Klick bei Stummschaltung nicht zu hören, die Punkte laufen weiter.
- **Tests:** `test/js/metronome.test.mjs`, E2E `extras.e2e.mjs`.

## 17. Schriftlich rechnen (Dez 2026)

Lernhilfe für Klasse 5 und 6, ohne KI: die Aufgabe wird getippt (nicht erkannt), der Lösungsweg ist ausgerechnet.

- **Rechenkern:** `js/ink/rechnen.js` (rein, ohne DOM). `parseTask(text)` liest eine Rechenart je Aufgabe (`+` bis 5 Zahlen, sonst
  genau 2; `x * ×` → `·`, `/ ÷` → `:`, `-` → `−`, Punkt = Komma), Grenzen in `LIMITS` (9 Stellen vor, 4 nach dem Komma, Teiler höchstens
  4 Ziffern, nichts Negatives, nicht durch 0). `solve(task, {divMode})` → `{items, lines, steps, rows, cols, result, answer, rest}`:
  ein Kästchen-Raster (`items` = Zeichen in Zeile/Spalte, `small` = Übertrag, `edge` = Komma auf der Kästchenkante; `lines` = Striche
  unter einer Zeile), jedes Element gehört zu einem Schritt, `steps` sind die Erklärtexte (Schritt 0 = Aufgabe). Verfahren wie im
  Schulbuch: Addition mit Übertragszeile, Subtraktion im Ergänzungsverfahren mit Übertrag, Multiplikation zeilenweise ab der ersten
  Ziffer des zweiten Faktors (Kommas am Schluss abzählen, Zeile „= …“), Division mit Herunterholen (Teiler mit Komma: Komma
  verschieben; ganze Zahlen „mit Rest“ oder „mit Komma“ bis höchstens 4 Nachkommastellen, dann „…“). Zahlen als Ziffernfolgen/BigInt.
  `layoutStrokes(sol, {x0, y0, cell, from, upto, colorOf})` setzt das Raster mit der Strich-Schrift (`glyphs.js`) als Stiftstriche.
  `randomTask(op, level)`: Klasse 5 ganze Zahlen, Klasse 6 Kommazahlen; Teilaufgaben der Klasse 6 gehen auf.
- **Oberfläche:** Werkzeug `calc` „Rechnen“ (Taste K) ist wie `music` ein Tipp-Werkzeug; `js/ui/rechnen-panel.js` unten: Tastenfeld
  (0–9 , + − · : ⌫ C, Eingabefeld mit `inputmode=none`, echte Tastatur geht auch), Würfel je Rechenart, Klasse 5/6, „: mit Rest/mit
  Komma“. Antippen wählt die Stelle (blaue Markierung, ins 5-mm-Raster gerastet, innerhalb der Ränder von „Rechenkästchen mit Rand“);
  „Aufs Blatt“ schreibt nur die Aufgabe (darunter rechnet man selbst), der Cursor rückt unter den Platz der Lösung. „Lösungsweg“ öffnet
  ein Blatt über dem Panel: Raster als Canvas (frühere Schritte blau, aktueller rot), Text, ◀ Zurück / Weiter ▶ / Alles, „Lösung aufs
  Blatt“ (grün unter die zuletzt geschriebene Aufgabe, sonst samt Aufgabe an den Cursor; ein Undo-Schritt über `changeStrokes`).
  Jede Aufgabe auf dem Blatt steht in `meta.rechnen` der Seite (`[{x, y, t, d}]`, höchstens 80); Antippen einer Aufgabe wählt sie aus
  (`taskAt`: Aufgabenzeile mit etwas Spiel) – Eingabefeld, Teilmodus und „Lösungsweg“ gehören dann zu genau dieser Aufgabe, „Lösung
  aufs Blatt“ schreibt darunter. Seiten der Vorlage aus v24 ohne `meta.rechnen` bekommen die Aufgaben über den Seitentitel
  (`vorlageAufgaben`). Einstellungen in `localStorage 'notizen:rechnen'`. Gitarren- und Rechen-Panel teilen sich die Cursor-Markierung (`syncGuitar`
  schließt erst, dann öffnet).
- **Vorlage:** Konto → Vorlagen → „Mathe › Schriftlich rechnen anlegen“ (`js/ink/rechnen-vorlage.js`): Ordner „Mathe“, Notiz
  „Schriftlich rechnen“ mit drei Seiten „Rechenkästchen mit Rand“ (Übungsaufgaben Klasse 5, Klasse 6, leere Seite).
- **Tests:** `test/js/rechnen.test.mjs` (Einlesen, Beispiele, je 150 Zufallsaufgaben pro Rechenart und Klasse gegen BigInt, keine
  doppelt belegten Kästchen, Breite), E2E `test/e2e/rechnen.e2e.mjs` (Pixel 7).

## 18. Datensicherheit: Sichern, Wiederherstellen, nichts verlieren (Dez 2026)

### 18.1 Gesamtsicherung und Wiederherstellung (`backend/backup.php`, `js/admin/backup.js`, `js/export/backup-format.js`)
- **Ein Format** für App und Admin, beschrieben am Kopf von `backup-format.js`: `notizen-backup` (ein Benutzer, Version 3) und
  `notizen-admin-backup` (alle, Version 2; je Benutzer `{user, backup, shares, corrections}`). Ältere Versionen bleiben lesbar.
- **Enthalten:** Ordner, Notizen, Seiten mit Strichen und `meta`, Bilder, Papierkorb, Anheftung, Zeiten, Rolle, Speicherlimit,
  Freigaben, Korrekturen. **Nicht enthalten:** Passwörter (auch keine Hashes), Sitzungen, Protokoll, endgültig Gelöschtes.
- **Sichern:** `admin_backup_index` (alles außer Strichen) → `admin_backup_pages` (Striche in Stücken, ~4 MB je Antwort) →
  `admin_asset` → `admin_backup_done` (Zeitpunkt in `settings.last_backup_at`; nach 30 Tagen erinnert der Admin-Bereich). Scheitert ein
  Benutzer, laufen die anderen weiter, und die Meldung nennt ihn; der Zeitpunkt wird dann nicht gesetzt.
- **Einspielen:** Der Browser liest die Datei und schickt sie in Stücken, damit kleine PHP-Grenzen reichen. Reihenfolge:
  `admin_restore_plan` (Vorschau je Benutzer) → fehlende Konten mit `admin_user_create` und der alten `id` → `admin_restore_asset` →
  `admin_restore_items` (Ordner, Notizen, Seiten) → `admin_restore_finish` → `admin_restore_links` (Freigaben, Korrekturen, zuletzt).
  - `mode add`: Vorhandenes bleibt unverändert, Fehlendes kommt dazu. `mode reset`: Vorhandenes bekommt den Stand der Sicherung, was
    nicht in ihr steht, kommt in den Papierkorb. Zweimal einspielen ändert nichts.
  - Geschrieben wird nur in das gewählte Konto; eine id, die einem anderen gehört, bleibt unberührt. Reicht das Speicherlimit
    nicht, sagt es die Vorschau, und das Einspielen für dieses Konto hält an (Limit erhöhen, dieselbe Datei noch einmal einspielen).
  - Neue Konten bekommen ein Einmal-Passwort. Mit der alten `id` passt die lokale Datenbank der Geräte (`notizen-u<id>`) weiter.

### 18.2 Datenstand-Kennung (zurückgespielte Datenbank)
- `settings.epoch` ist eine Zufallskennung des Datenstands. `sync_pull` bekommt `epoch` mit und antwortet immer mit `epoch` und `owner`.
- Weicht die Kennung ab oder ist der `cursor` des Geräts größer als `users.seq` (Datenbank älter als das Gerät), antwortet der Server mit
  `restored: true`. Das Gerät vergleicht dann **alles** (`mergeRestored`): Neueres vom Gerät wird hochgeladen, ebenso alles, was der Server
  nicht mehr kennt, samt Bildern. Der Cursor wird erst am Ende gespeichert; ein Abbruch beginnt von vorn.
- „Geräte neu abgleichen“ (`admin_renew_epoch`) löst das von Hand aus, z. B. nach dem Zurückspielen eines Datenbank-Backups beim Hoster.
- Clients ohne `epoch` (vor v34) verhalten sich wie bisher. Beim gewöhnlichen `reset` (5.3) wird nichts erneut hochgeladen.
- Nebenwirkung: Endgültig Gelöschtes kann zurückkommen, wenn ein Gerät es noch hat. Lieber etwas zu viel als etwas verloren.

### 18.3 Entwürfe, Abgelehntes, Konflikte
- **Entwürfe:** Striche auf einer Seite, deren Inhalt noch nicht geladen ist, liegen als `meta 'draft:<Seite>'` in der IndexedDB
  (`saveDraft`, `getDraft`, `applyDraft`) und werden mit den Strichen vom Server vereint, sobald diese da sind, auch nach einem Neustart.
- **Veraltete Striche:** Solange `need = 1` ist, bleibt `rev` die Version der vorhandenen Striche. Wer darauf weiterschreibt, bekommt einen
  Konflikt mit beiden Fassungen, statt die neuere zu überschreiben.
- **Abgelehnt** (`dirty = 2`): erneuter Versuch beim App-Start, nach endgültigem Löschen, von Hand und alle 15 Minuten (dabei ohne Fehler,
  die Warten nicht behebt, siehe `HOPELESS` in `sync.js`). Das Statussymbol zeigt „!“; Antippen nennt Element und Grund.
- **Konfliktseite** (`conflict = 1`): Leiste im Editor mit „Ansehen“, „Beide behalten“ (`keepConflict`) und „Diese löschen“.

### 18.4 Einzelne Blätter im Papierkorb
`listTrash()` liefert auch `pages: [{row, note_title}]`: gelöschte Blätter mit Inhalt, deren Notiz noch da ist. `restorePage` setzt das Blatt
an seine alte Stelle (`pos` bleibt). Leere Blätter erscheinen nicht.

### 18.5 Automatische Sicherung auf dem Server (`backend/autobackup.php`)
- Einmal pro Woche, die letzten 4 Stände bleiben. **Ohne Cronjob:** Nach der Antwort auf `sync_pull` (und `admin_auto_backups`) arbeitet `api.php`
  höchstens etwa 1,2 s daran weiter, bis die Datei fertig ist. `GET_LOCK` sorgt dafür, dass nur eine Anfrage arbeitet. Der Zwischenstand
  steht in `settings.auto_backup`. Fällig ist sie auch, wenn gar keine da ist (neuer Webspace).
- **Inhalt** wie 18.1 (`notizen-admin-backup` 2); „Einspielen“ benutzt denselben Weg wie eine Datei. Änderungen während des Laufs können je
  nach Zeitpunkt enthalten sein oder nicht. Eine Notiz ohne ihren später angelegten Ordner landet beim Einspielen oben.
- **Ablage:** `backups/sicherung-<Zeit>-<Zufall>.php` neben `backend/` (anders per `backup_dir` in config). Die Datei beginnt mit PHP-Code, der sofort
  mit 403 endet (`__halt_compiler`), dahinter Stücke aus Länge und zlib. So bleibt der Inhalt auch ohne wirksames `.htaccess` geschützt.
  Der Deploy löscht nichts auf dem Server, die Sicherungen überstehen ihn.
- **Fehler:** Bricht derselbe Schritt fünfmal ab oder lässt sich nichts schreiben, endet der Lauf, der Admin-Bereich zeigt den Grund, und am
  nächsten Tag beginnt ein neuer. Vorhandene Sicherungen bleiben. Der 30-Tage-Hinweis (18.1) gilt weiter, bis eine Datei heruntergeladen ist.

### 18.6 Sicherung per Mail (`backend/backupmail.php`)
- Wird eine Sicherung aus 18.5 fertig, merkt sich `settings.auto_backup.mail` den Dateinamen; der nächste Arbeitsschritt verschickt sie mit PHP
  `mail()`. Ausgelöst durch „Jetzt sichern und mailen“ (`now`, `mail_now`) oder wöchentlich (`weekly`). Je Tag bleibt nur der neueste Stand.
- **Schlüssel:** Der Browser leitet ihn aus dem Passwort ab (`makeKey`, PBKDF2-SHA-256, 600 000 Runden) und schickt nur Schlüssel, Salt und Runden;
  sie stehen in `settings.backup_mail`. Der Schlüssel verlässt den Server nicht, `admin_auto_backups` nennt ihn nicht.
- **Anhang:** `NOTIZENC`, Version 1, Runden (4), Salt (16), IV (12), dann AES-256-GCM über das gzip samt Prüfwert; der Kopf (41 Bytes) ist mit
  gesichert. „Gesamtsicherung einspielen“ erkennt die Datei und fragt nach dem Passwort (`decryptBackup`).
- **Grenze:** 15 MB oder ein Achtel von `memory_limit`; darüber geht nur ein Hinweis raus. Fehler stehen im Admin-Bereich, es gibt keinen
  automatischen zweiten Versand (höchstens zwei Versuche, wenn PHP hart abbricht). „Verschickt“ heißt: vom Mailserver des Hosters angenommen.
- Der 30-Tage-Hinweis (18.1) bleibt an das Herunterladen gebunden, weil der Server nicht weiß, ob eine Mail ankam.

**Tests:** `test/php/backupmail_test.php`, `test/php/autobackup_test.php`, `test/php/backup_test.php`, `test/js/backup-format.test.mjs`, `test/js/sync.test.mjs`, `test/js/update.test.mjs`,
E2E `backup.e2e.mjs`, `safety.e2e.mjs`.
