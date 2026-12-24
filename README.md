# Notizen

Minimale Handschrift-Notizen für das iPad mit Apple Pencil: Web-App (PWA) mit PHP/MySQL-Backend,
Benutzerverwaltung und Admin-Bereich. Ordner und Unterordner, Seiten in DIN A4, A5 oder A3 mit vielen Papiersorten, Lineal, offline schreiben mit Sync,
nur lesend teilen, PDF-Export (mit Titelblatt, auch PDF/A) und Backup. Für Gitarre: Papier für Tabs und Akkorde, Bundzahlen und
Akkorde per Antippen setzen (auch mit dem Finger auf dem Handy), Strophennamen und Texte setzen und bearbeiten, Mitspielen mit Auto-Scroll. Für Mathe (Klasse 5/6): schriftlich
addieren, subtrahieren, multiplizieren und dividieren – Aufgabe eintippen, aufs Blatt schreiben, Lösungsweg Schritt für Schritt.

- **App:** https://phpexpert.de/notizen/ (auf dem iPad in Safari öffnen → Teilen → „Zum Home-Bildschirm“)
- **Admin:** https://phpexpert.de/notizen/admin.html
- **Schreib-Labor** (Stift ohne Konto ausprobieren): https://phpexpert.de/notizen/labor.html

Dokumente: [PRD.md](PRD.md) (Anforderungen) · [docs/ARCHITEKTUR.md](docs/ARCHITEKTUR.md) (Technik) · [PLAN.md](PLAN.md) (Arbeitspakete, Stand) · [docs/SICHERHEIT.md](docs/SICHERHEIT.md) (Sicherheits-Review)

## Aufbau

| Teil | Ort |
|---|---|
| Oberfläche (Vanilla JS, ES-Module, kein Build) | `index.html`, `js/`, `css/`, `sw.js`, `manifest.json` |
| Admin-Bereich | `admin.html`, `js/admin/` |
| API (PHP 7.4+, ohne Framework) | `api.php` → `backend/*.php` |
| Datenbank-Schema | `migrations/*.sql` (laufen automatisch beim ersten Aufruf nach einem Deploy) |
| Tests | `test/php/` (gegen MySQL/MariaDB), `test/js/` (`node --test`) |

## Deploy

Jeder Push auf `main` testet (PHP 7.4/8.3 gegen MySQL 8, Node) und lädt per FTP nach `phpexpert.de/notizen/`
(`.github/workflows/deploy.yml`). Repository-Secrets:

| Secret | Inhalt |
|---|---|
| `FTP_SERVER`, `FTP_USER`, `FTP_PASSWORD` | FTP-Zugang; der Login startet im Web-Ordner `/notizen` |
| `NOTIZEN_DB_HOST`, `NOTIZEN_DB_PORT`, `NOTIZEN_DB_NAME`, `NOTIZEN_DB_USER`, `NOTIZEN_DB_PASSWORD` | MySQL-Zugang |
| `NOTIZEN_ADMIN_USER`, `NOTIZEN_ADMIN_PASSWORD` | Erst-Admin. Ein **geändertes** Passwort-Secret setzt beim nächsten Deploy das Admin-Passwort zurück (Notfallzugang). |

Release der Oberfläche: `CACHE_NAME` in `sw.js` und `APP_VERSION` in `js/config.js` erhöhen, damit installierte Apps die neue Version laden.

## Sichern und Wiederherstellen

Admin-Bereich → „Gesamtsicherung herunterladen“ sichert alle Benutzer in eine Datei (ohne Passwörter, unverschlüsselt: sicher aufbewahren).
„Gesamtsicherung einspielen“ zeigt erst eine Vorschau und ergänzt dann Fehlendes oder setzt auf den Stand der Datei zurück.
Zusätzlich sichert der Server jede Woche von allein und behält vier Stände (Ordner `backups/` auf dem Webspace, Liste im Admin-Bereich).
Dort lässt sich auch der Versand per Mail einrichten, auf Knopfdruck und jede Woche. Der Anhang ist mit einem eigenen Passwort verschlüsselt: Ohne
dieses Passwort ist er nicht lesbar, also gut aufheben.
Neu angelegte Konten bekommen ein Einmal-Passwort. Für einen Umzug: neuen Webspace mit leerer Datenbank deployen, als Admin anmelden, einspielen.
Wurde stattdessen beim Hoster ein Datenbank-Backup zurückgespielt: danach „Geräte neu abgleichen“ antippen.

## Lokal entwickeln und testen
```sh
# MariaDB/MySQL mit Datenbanken notizen und notizen_test, dann:
cp config.example.php config.php                              # Zugang + Admin eintragen (Anleitung in der Datei)
php -d sendmail_path="sh -c 'cat > /tmp/nz-mail.eml'" -S 127.0.0.1:8080 -t .   # Mails landen in der Datei; App: http://127.0.0.1:8080/
NZ_TEST_DB_USER=nz NZ_TEST_DB_PASS=nz php test/php/run.php    # PHP-Tests (Tabellenpräfix test_)
npm test                                                      # JS-Tests
npm run test:e2e                                              # Browser-Tests (Playwright) gegen http://127.0.0.1:8080/
```
