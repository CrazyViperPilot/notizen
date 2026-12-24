# Notizen – Arbeitsplan

Verbindlich: [`PRD.md`](PRD.md) und [`docs/ARCHITEKTUR.md`](docs/ARCHITEKTUR.md).
**Regel:** Opus plant, prüft und übernimmt die schwierigen Pakete (Sicherheit, Sync, Pencil-Eingabe/Rendering, Deploy).
Die übrigen Pakete setzt der Implementer (Haiku, Effort *high*) um, jeweils mit einem Auftrag, der Dateien und Schnittstellen nennt.
Opus prüft jedes Haiku-Paket (Review + Tests), bevor das nächste darauf aufbaut.

Status: **P1–P59 umgesetzt und live unter https://phpexpert.de/notizen/ (Stand v34). Offen: Abnahme am iPad mit Pencil.**

## Reihenfolge und Abhängigkeiten

```
P1 Gerüst+Backend-Kern (Opus) ─┬─ P2 Admin-API (Haiku) ─────────────┐
                               ├─ P3 Sync-Backend (Opus) ─┐         │
                               └─ P4 Teilen-API (Haiku) ──┤         │
P5 Ink-Kern (Opus, parallel zu P2–P4) ─┐                  │         │
P6 Client-Daten+Sync (Opus) ◀──────────┼──────────────────┘         │
                                       ▼                            ▼
             P7 Login/Konto/Status (Haiku) · P8 Bibliothek (Haiku) · P9 Editor-UI (Haiku) · P12 Admin-UI (Haiku)
             P10 PDF+Backup (Haiku) · P11 Teilen-UI (Haiku)
                                       ▼
             P13 PWA + Deploy + Startseite (Opus) → P14 E2E, Sicherheits-Review, Feinschliff auf dem iPad (Opus)
```

## Pakete

### P1 – Gerüst und Backend-Kern (Opus) ✅
`api.php`, `backend/bootstrap.php`, `backend/http.php`, `backend/db.php`, `backend/migrate.php`, `backend/auth.php`, `backend/account.php`, `backend/util.php`,
`migrations/001_init.sql`, `config.example.php`, `.htaccess`, `test/php/run.php` (Testrahmen + Auth-Tests),
lokale MariaDB-Einrichtung. Routen: `ping`, `login`, `logout`, `me`, `password`, `logout_all`, `account`.
Liefert die PHP-Helfer, auf denen P2/P3/P4 aufbauen (`db()`, `t()`, `q()`, `one()`, `all()`, `tx()`, `json_out()`, `fail()`, `body()`,
`param()`, `require_user()`, `require_admin()`, `require_csrf()`, `user_public()`, `admin_log()`, `now_ms()`, `uuid_valid()`).

**Stand P1 (für P2–P4 verbindlich):**
- Routen registriert jedes Modul selbst: `route($name, 'GET'|'POST', $handler, 'none'|'user'|'user_any'|'admin')`. Handler bekommen
  die Benutzerzeile (`$u['id']`, `$u['role']`, …) und geben ein Array zurück (wird zu `{"ok":true, …}`). Fehler: `fail($status, $code, $message)`.
  CSRF/Origin prüft `dispatch()` automatisch für jedes `POST`. `backend/bootstrap.php` lädt `sync`, `tree`, `share`, `admin` automatisch, sobald die Datei existiert.
- SQL mit Tabellen-Platzhaltern: `one('SELECT * FROM {users} WHERE id = ?', [$id])`; weitere Helfer `val()`, `field($name)` (JSON-Body),
  `clean_text($v, $max, $label)`, `gen_temp_password()`, `password_problem($p)`, `validate_username($u)`, `hash_password($p)`,
  `end_sessions_for($userId)`.
- Tests: `test/php/<thema>_test.php` mit Funktionen `test_*`, Helfer `Client` (`->login()`, `->get()`, `->post()`), `make_user()`,
  `user_client()`, `assert_eq()`, `assert_true()`, `assert_status($status, $res, $code)`, Admin aus `T_ADMIN_USER`/`T_ADMIN_PASS`.
  Lauf: `NZ_TEST_DB_USER=nz NZ_TEST_DB_PASS=nz php test/php/run.php [filter]`.

### P2 – Admin-API (Haiku) ✅
`backend/admin.php` + Tests in `test/php/admin_test.php`. Routen `admin_users`, `admin_user_create`, `admin_user_update`,
`admin_user_reset`, `admin_user_lock`, `admin_user_logout`, `admin_user_delete`, `admin_log`. Schutzregeln letzter Admin.
`admin_tree`/`admin_pages` erst nach P4 (nutzen `backend/tree.php`).

### P3 – Sync-Backend (Opus) ✅
`backend/sync.php` + Tests: `sync_pull`, `sync_push`, Konflikte, Papierkorb/Purge, Bereinigung, Quota, Isolation.

### P4 – Teilen-API und Lesezugriff (Haiku) ✅
`backend/tree.php` (`owner_tree`, `note_with_pages`, `can_read_note`, Vorfahren-Prüfung inkl. gelöschter Vorfahren),
`backend/share.php` (`directory`, `shares_of`, `share`, `unshare`, `shared_tree`, `shared_pages`), danach `admin_tree`/`admin_pages`
in `backend/admin.php`. Tests inkl. Isolation.

### P5 – Ink-Kern (Opus) 🟡 umgesetzt, Abnahme auf dem iPad offen (`labor.html` bleibt dauerhaft als Spielwiese, siehe PRD 8a)
`js/config.js`, `js/ink/codec.js`, `js/ink/stroke.js`, `js/ink/paper.js`, `js/ink/render.js`, `js/ink/surface.js`,
Testseite `test/ink.html` (Fläche ohne Backend), Tests `test/js/{codec,stroke,paper}.test.mjs`.
Abnahme: auf dem iPad gegenprüfen (Latenz, Handballen, Zoom, Speicher bei 50 Seiten).

### P6 – Client-Daten und Sync (Opus) ✅
`js/api.js`, `js/db.js`, `js/model.js`, `js/sync.js`, reine Merge-Funktionen + `test/js/sync.test.mjs`.

### P7 – Login, Konto, Status, App-Rahmen (Haiku) ✅ (App-Rahmen js/app.js von Opus)
`index.html`, `css/app.css` (Grundlayout), `js/app.js` (Router, Login-Zustand, Offline-Start über `notizen:lastUser`),
`js/ui/dom.js`, `js/ui/login.js` (inkl. erzwungenem Passwortwechsel), `js/ui/account.js`, `js/ui/status.js`.

### P8 – Bibliothek (Haiku) ✅
`js/ui/library.js`, `js/ui/tree.js`, `js/ui/dialogs.js` (Neu/Umbenennen/Verschieben/Löschen, Neue Notiz mit Papierwahl),
`js/ui/trash.js`, Suche, Vorschaubilder (`thumbs`).

### P9 – Editor-UI (Haiku) ✅
`js/ui/editor.js`, `js/ui/toolbar.js`: Werkzeuge, Farben, Stärken, Undo/Redo, Seiten hinzufügen/löschen, Papier ändern,
Titel, Zurück, Verdrahtung `surface` ↔ `model`.

### P10 – PDF-Export und Backup (Haiku) ✅
`js/export/pdf.js` (Vektor-PDF nach Vorgabe in der Architektur), `js/export/backup.js`, Teilen über `navigator.share({files})`
mit Download als Ausweichlösung, `test/js/pdf.test.mjs`.

### P11 – Teilen-UI (Haiku) ✅
`js/ui/share.js` (Dialog), `js/ui/shared.js` („Mit mir geteilt“, Leseansicht mit `surface` `readOnly`, Offline-Zwischenspeicher `shared`).

### P12 – Admin-UI (Haiku) ✅
`admin.html`, `css/admin.css`, `js/admin/admin.js`: Liste, Anlegen (Einmal-Passwort einmalig anzeigen), Bearbeiten,
Reset, Sperren, Sitzungen beenden, Löschen mit Bestätigung, Notizen einsehen (Baum + `surface` `readOnly`), Protokoll.

### P13 – PWA, Deploy, Startseite (Opus) ✅ (Startseiten-Karte im Repo games auf Branch ccr-9bb127df-e4sz5r, Merge nach main offen)
`manifest.json`, `sw.js`, Icons, `.github/workflows/test.yml` (Tests bei jedem Push), `.github/workflows/deploy.yml`
(MariaDB-Service, Tests, Upload, config.php, Live-Check), `README.md`; im Repo `games`: Karte auf der Startseite + Tabellenzeile im README.

### P14 – E2E, Review, Feinschliff (Opus) ✅ (in Runde 3 als P29/P30 erledigt)
Playwright-Tests (`test/e2e/`), Sicherheits-Review, Leistungstest (2.000 Striche/Seite, 50 Seiten), Abgleich PRD ↔ Umsetzung.

## Voraussetzungen beim Betreiber (vor dem ersten Deploy)
1. Bei dogado eine MySQL/MariaDB-Datenbank anlegen.
2. Repository-Secrets in **diesem** Repo setzen: `FTP_SERVER`, `FTP_USER`, `FTP_PASSWORD` (FTP-Login startet im Web-Ordner `/notizen`), `NOTIZEN_DB_HOST`, `NOTIZEN_DB_PORT`, `NOTIZEN_DB_NAME`, `NOTIZEN_DB_USER`, `NOTIZEN_DB_PASSWORD`,
   `NOTIZEN_ADMIN_USER`, `NOTIZEN_ADMIN_PASSWORD`.


---

# Runde 2 (Nov 2026): Lasso, Teil-Radierer, Seitenübersicht, Arbeitsblätter
Verbindlich: ARCHITEKTUR Abschnitt 10. **Stand: P15–P22 erledigt (Nov 2026).** pdf.js-Dateien heißen `.js` statt `.mjs` (Webspace).

| Paket | Inhalt | Wer |
|---|---|---|
| P15 | Asset-Backend: Migration 003, `backend/assets.php`, `bg` im Sync, Binärantworten, Bereinigung, Tests | Haiku |
| P16 | `eraseSplit` in `js/ink/stroke.js` + Tests | Haiku |
| P17 | Client-Grundlage: IndexedDB v2, Assets in model/sync/api, `movePage`, `duplicatePage`, Surface `getImage` + Hintergrund-Rendering, Leiste/Editor-Anschlüsse | Opus |
| P18 | Lasso + Teil-Radierer in der Surface, Werkzeugleiste | Opus |
| P19 | Seitenübersicht `js/ui/pages.js` | Haiku |
| P20 | Import `js/import/importer.js` + pdf.js (vendored) | Haiku |
| P21 | Hintergrundbilder in PDF-Export, Vorschaubildern, Backup v2, geteilter Ansicht und Admin-Ansicht | Haiku |
| P22 | Integration, E2E, Review, Push | Opus |

---

# Runde 3 (Nov 2026): Lineaturen, Vokabeltrainer, Favoriten, Formen, Datensicherung, Tests
Verbindlich: ARCHITEKTUR Abschnitt 11. **Stand: P23–P30 erledigt (Nov 2026).** Sicherheits-Review: docs/SICHERHEIT.md. Damit ist auch P14 (E2E, Review) abgeschlossen.

| Paket | Inhalt | Wer |
|---|---|---|
| P23 | Backend: Migration 004 (Papiersorten, notes.pinned), Sync-Felder, `admin_export_user`, `admin_asset`, Tests | Haiku |
| P24 | Lineaturen: config, paper.js (bands, strongLines), render.js, pdf.js, Tests | Haiku |
| P25 | `js/ink/shapes.js` + Tests | Haiku |
| P26 | Favoriten/Zuletzt in der Bibliothek | Haiku |
| P27 | Backup-UI (Konto) + Gesamtsicherung (Admin) | Haiku |
| P28 | Surface: Vokabeltrainer (gekonnt, Zähler, Zufall), Formen-Halten; Editor; model (pinned, recent) | Opus |
| P29 | E2E-Suite im Repo + CI-Job | Haiku (Suite), Opus (CI) |
| P30 | Sicherheits-Review, Gesamttest, Release | Opus |

---

# Runde 4 (Nov 2026): Seitenformate, Lineal, Titelblatt, PDF/A
Verbindlich: ARCHITEKTUR Abschnitt 13. **Stand: P31–P36 erledigt.**

| Paket | Inhalt | Wer |
|---|---|---|
| P31 | Seitenformate A4/A5/A3: Migration 005, Sync, config/paper/render/surface/pdf, Model, Menüs, Backup, Tests | Opus |
| P32 | Lineal: `ruler-geom.js`, `ruler.js`, Toolbar-Knopf, Editor; Surface-Schnittstellen `viewScale`/`view`/`setGuide` (Opus) | Haiku |
| P33 | Titelblatt-Vorlagen `cover.js` + Export-Dialog | Haiku |
| P35 | Geodreieck: `geodreieck-geom.js`, `geodreieck.js`, Tests | Haiku |
| P36 | Surface: mehrere Führungen (`addGuide`), Knopf/Taste g, E2E `geodreieck.e2e.mjs`, Release v15 | Opus |
| P34 | PDF: Titelblatt-Seite, PDF/A-2b (XMP, ICC, ID), Verdrahtung, E2E `ruler-export.e2e.mjs`, Release v14 | Opus |

---

# Runde 5 (Nov 2026): Feature-Review umgesetzt
Verbindlich: ARCHITEKTUR Abschnitt 14. **Stand: P37–P49 erledigt.**

| Paket | Inhalt | Wer |
|---|---|---|
| P37 | Zirkel (`compass.js`, `compass-geom.js`) | Haiku |
| P38 | Papiersorten Koordinatensystem, Millimeter, Noten, Isometrie | Haiku |
| P39 | Formen: Pfeil, Dreieck, Vieleck | Haiku |
| P40 | Präsentationsmodus mit Laserpointer | Haiku |
| P41 | Ordnerfarben (Oberfläche) | Haiku |
| P42 | Lernkartei-Logik (`leitner.js`) | Haiku |
| P43 | Titelblatt als Seite, Export-Optionen Seitenzahlen/Lesezeichen | Haiku |
| P44 | Migration 006, Sync (color, meta, Papiere), Abgabe/Korrektur-Backend + Tests | Opus |
| P45 | Surface: Messanzeige, mehrere Führungen, Lasso drehen/kopieren/einfügen, Abdeckungen, Lernkartei, Ebenen | Opus |
| P46 | Model/Editor/Toolbar: Format mit Skalieren, Lesezeichen, Titelblatt-Seite, Lineal-Länge, Messwerkzeug-Menü | Opus |
| P47 | Korrektur-UI (Teilen-Dialog, geteilte Ansicht, Editor) | Opus |
| P48 | PDF: Lesezeichen, Seitenzahlen, Korrekturen; CI-Job veraPDF | Opus |
| P49 | E2E `features.e2e.mjs`, Anpassung bestehender E2E, Doku, Release v16 | Opus |

---

# Runde 6 (Nov 2026): Ebenen
Verbindlich: ARCHITEKTUR Abschnitt 15. **Stand: P50 erledigt.**

| Paket | Inhalt | Wer |
|---|---|---|
| P50 | Ebenen pro Seite (`ink/layers.js`, Surface, `ui/layers-panel.js`, Model, Miniatur/PDF/Präsentation/Geteilt), Tests `layers.test.mjs`, E2E `layers.e2e.mjs`, Release v18 | Claude Code |

---

# Runde 7 (Dez 2026): Gitarre
Verbindlich: ARCHITEKTUR Abschnitt 16. **Stand: P51, P52 erledigt.**

| Paket | Inhalt | Wer |
|---|---|---|
| P51 | Papiersorten Gitarrentabs/Akkorde (Migration 007), Strich-Schrift, Werkzeug „Gitarre“ (Antippen setzt Bundzahlen, Akkorde, Text), Mitspielen mit Auto-Scroll und Wake Lock, Vorlage „Musik › Gitarre“, Tests, Release v22 | Claude Code |
| P52 | Titel je Blatt (Titelzeile, meta.title + Lesezeichen), Note am Cursor löschen, Überschreiben, Release v23 | Claude Code |

---

# Runde 8 (Dez 2026): Schriftlich rechnen
Verbindlich: ARCHITEKTUR Abschnitt 17. **Stand: P53, P54 erledigt.**

| Paket | Inhalt | Wer |
|---|---|---|
| P53 | Rechenkern (`ink/rechnen.js`: + − · : mit Lösungsweg), Werkzeug „Rechnen“ mit Tastenfeld und Schritt-für-Schritt-Ansicht, Vorlage „Mathe › Schriftlich rechnen“, Tests, Release v24 | Claude Code |
| P54 | Aufgabe auf dem Blatt antippen wählt sie aus (`meta.rechnen`, auch für die Vorlage); Lösungsweg zur gewählten Aufgabe, Release v25 | Claude Code |

---

# Runde 9 (Dez 2026): Review umgesetzt
Verbindlich: ARCHITEKTUR 16.4, 7.3 und Abschnitt 18. **Stand: P55–P59 erledigt.**

| Paket | Inhalt | Wer |
|---|---|---|
| P55 | Gitarre: ein gemeinsamer Verlauf, abgeschnittene Texte, fehlende Zeichen, Titel beim Duplizieren | Claude Code |
| P56 | Gitarre: gesetzte Texte auswählen, ändern, ziehen, löschen; Abschnittsnamen, Capo (`ink/texts.js`) | Claude Code |
| P57 | Gesamtsicherung einspielen, Sichern in Stücken, Datenstand-Kennung (`backend/backup.php`, `admin/backup.js`, `export/backup-format.js`) | Claude Code |
| P58 | Entwürfe auf dem Gerät, Abgelehntes erneut versuchen, einzelne Blätter im Papierkorb, Konflikthinweis | Claude Code |
| P59 | Hinweis auf neue Versionen, Meldungen, Doku, Release v34 | Claude Code |

---

# Runde 10 (Dez 2026): Sicherung von allein, Suche in Texten, Metronom, dunkle Oberfläche
Verbindlich: ARCHITEKTUR 7.4, 16.5, 18.5. **Stand: P60–P64 erledigt.** Bewusst nicht gebaut: Transponieren, Setliste, frühere Fassungen.

| Paket | Inhalt | Wer |
|---|---|---|
| P60 | Wöchentliche Sicherung auf dem Server mit Liste, Herunterladen und Einspielen im Admin-Bereich | Claude Code |
| P61 | Suche in Blatt-Titeln, Lesezeichen und gesetzten Texten, öffnet das gefundene Blatt | Claude Code |
| P62 | Metronom beim Mitspielen | Claude Code |
| P63 | Dunkle Oberfläche mit Umschalter, Version im Konto | Claude Code |
| P64 | Geteilte Notiz als eigene Kopie, Tests, Doku, Release v35 | Claude Code |

---

# Runde 11 (Dez 2026): Sicherung per Mail
Verbindlich: ARCHITEKTUR 18.6. **Stand: P65 erledigt.**

| Paket | Inhalt | Wer |
|---|---|---|
| P65 | „Jetzt sichern und mailen“, wöchentlicher Versand, Anhang mit Passwort verschlüsselt, Tests, Doku, Release v36 | Claude Code |
