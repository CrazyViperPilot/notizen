<?php
if (!defined('NZ_ENTRY')) { http_response_code(403); exit; }
// Gesamtsicherung per Mail (docs/ARCHITEKTUR.md 18.6): fertige Sicherungen aus autobackup.php verschlüsselt verschicken.
//
// settings.backup_mail = {to, from, weekly, key, salt, iter, last: {at, sent: 'file'|'hint', bytes}|null, error}
// Das Passwort kennt der Server nie: Der Browser leitet daraus den Schlüssel ab (PBKDF2, js/export/backup-format.js) und schickt
// nur key (hex), salt (hex) und iter. Der Schlüssel schützt die Datei im Postfach, nicht vor jemandem mit Zugriff auf den Server.
//
// Anhang: "NOTIZENC" 0x01 iter(4) salt(16) iv(12) | AES-256-GCM(gzip des JSON-Texts) | tag(16), Kopf als Zusatzdaten.

const NZ_MAIL_MAX = 15728640;            // größter Anhang; Base64 macht daraus rund 20 MB
const NZ_MAIL_TRIES = 2;
const NZ_MAIL_RE = '/^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/D';

function backup_mail_cfg()
{
    $m = json_decode((string)val("SELECT v FROM {settings} WHERE k = 'backup_mail'"), true);
    return is_array($m) ? $m : null;
}

function backup_mail_save(array $m)
{
    set_setting('backup_mail', json_encode($m, JSON_UNESCAPED_UNICODE));
}

/** Für den Admin-Bereich: alles außer dem Schlüssel. */
function backup_mail_public()
{
    $m = backup_mail_cfg();
    if ($m === null) return null;
    return ['to' => $m['to'], 'from' => $m['from'], 'weekly' => (bool)$m['weekly'], 'last' => $m['last'], 'error' => $m['error']];
}

/** Größter Anhang, der auch in den Speicher von PHP passt (Verschlüsseln und Base64 brauchen ein Mehrfaches). */
function backup_mail_max()
{
    if (isset($GLOBALS['NZ_MAIL_MAX'])) return $GLOBALS['NZ_MAIL_MAX'];
    $v = trim((string)ini_get('memory_limit'));
    $n = (int)$v * ([ 'k' => 1024, 'm' => 1048576, 'g' => 1073741824 ][strtolower(substr($v, -1))] ?? 1);
    return $n > 0 ? min(NZ_MAIL_MAX, intdiv($n, 8)) : NZ_MAIL_MAX;
}

/** Sicherungsdatei → verschlüsselter Anhang, null = zu groß für eine Mail. */
function backup_mail_file($path, array $m)
{
    $max = backup_mail_max();
    if (filesize($path) > $max) return null;
    if (!function_exists('openssl_encrypt')) fail(500, 'mail', 'Auf dem Server fehlt die PHP-Erweiterung openssl.');
    $gz = '';
    $z = deflate_init(ZLIB_ENCODING_GZIP, ['level' => 6]);
    auto_backup_read($path, function ($text) use (&$gz, $z) { $gz .= deflate_add($z, $text, ZLIB_NO_FLUSH); });
    $gz .= deflate_add($z, '', ZLIB_FINISH);
    if (strlen($gz) > $max) return null;
    $iv = random_bytes(12);
    $head = 'NOTIZENC' . "\x01" . pack('N', $m['iter']) . hex2bin($m['salt']) . $iv;
    $tag = '';
    $enc = openssl_encrypt($gz, 'aes-256-gcm', hex2bin($m['key']), OPENSSL_RAW_DATA, $iv, $tag, $head, 16);
    if ($enc === false) fail(500, 'mail', 'Die Sicherung ließ sich nicht verschlüsseln.');
    return $head . $enc . $tag;
}

/** Verschickt eine fertige Sicherung. Liefert die Angaben für settings.backup_mail.last. */
function backup_mail_send($name, array $m)
{
    $path = auto_backup_dir() . '/' . $name;
    if (!preg_match(NZ_AUTO_NAME, $name, $x) || !is_file($path)) fail(404, 'mail', 'Die Sicherung ist nicht mehr da.');
    $t = new DateTime('@' . strtotime(str_replace('-', 'T', $x[1]) . 'Z'));
    $t->setTimezone(new DateTimeZone('Europe/Berlin'));
    $data = backup_mail_file($path, $m);
    $size = number_format(($data === null ? filesize($path) : strlen($data)) / 1048576, 1, ',', '.') . ' MB';
    $eol = PHP_VERSION_ID >= 80000 ? "\r\n" : PHP_EOL;                  // so erwartet es mail() je nach Version
    $text = 'Sicherung der Notizen vom ' . $t->format('d.m.Y, H:i') . " Uhr ($size).\n\n" . ($data === null
        ? "Die Datei ist zu groß für eine Mail. Sie liegt im Admin-Bereich unter „Automatisch auf dem Server“ bereit. Bitte dort herunterladen und woanders aufbewahren.\n"
        : "Der Anhang enthält alle Konten und ist mit deinem Sicherungs-Passwort verschlüsselt. Ohne dieses Passwort lässt er sich nicht öffnen.\n\nZum Wiederherstellen: Datei speichern, dann im Admin-Bereich „Gesamtsicherung einspielen“ wählen.\n");
    $textPart = 'Content-Type: text/plain; charset=utf-8' . $eol . 'Content-Transfer-Encoding: base64' . $eol . $eol . chunk_split(base64_encode($text), 76, $eol);
    $head = 'From: Notizen <' . $m['from'] . '>' . $eol . 'MIME-Version: 1.0' . $eol;
    if ($data === null) {
        list($h, $body) = explode($eol . $eol, $textPart, 2);
        $head .= $h;
    } else {
        $sep = 'nz-' . bin2hex(random_bytes(12));
        $file = 'notizen-sicherung-' . $t->format('Y-m-d') . '.verschluesselt';
        $bytes = strlen($data);
        $data = chunk_split(base64_encode($data), 76, $eol);
        $head .= 'Content-Type: multipart/mixed; boundary="' . $sep . '"';
        $body = '--' . $sep . $eol . $textPart . '--' . $sep . $eol
            . 'Content-Type: application/octet-stream; name="' . $file . '"' . $eol
            . 'Content-Transfer-Encoding: base64' . $eol
            . 'Content-Disposition: attachment; filename="' . $file . '"' . $eol . $eol
            . $data . '--' . $sep . '--' . $eol;
        unset($data);
    }
    if (!backup_mail_out($m['to'], 'Notizen-Sicherung vom ' . $t->format('d.m.Y'), $body, $head, $m['from'])) {
        fail(502, 'mail', 'Der Server hat die Mail nicht angenommen. Vielleicht erlaubt der Hoster nur eine Absenderadresse, für die es dort ein Postfach gibt.');
    }
    return ['at' => now_ms(), 'sent' => isset($bytes) ? 'file' : 'hint', 'bytes' => isset($bytes) ? $bytes : 0];
}

function backup_mail_out($to, $subject, $body, $head, $from)
{
    if (isset($GLOBALS['NZ_MAIL'])) return call_user_func($GLOBALS['NZ_MAIL'], $to, $subject, $body, $head);
    if (!function_exists('mail')) fail(500, 'mail', 'Auf diesem Webspace ist der Mailversand per PHP abgeschaltet.');
    // Absender auch im Umschlag, sonst landet die Mail eher im Spam. Manche Hoster verbieten das: dann ohne.
    return @mail($to, $subject, $body, $head, '-f' . $from) || @mail($to, $subject, $body, $head);
}

/** Arbeitsschritt aus auto_backup_tick: die anstehende Mail schicken. Liefert den neuen Zustand. */
function backup_mail_step(array $s)
{
    $m = backup_mail_cfg();
    $job = $s['mail'];
    $s['mail'] = null;
    if ($m === null) return $s;
    try {
        if ($job['tries'] >= NZ_MAIL_TRIES) fail(500, 'mail', 'Der Versand ist mehrmals abgebrochen (Zeit- oder Speichergrenze des Servers).');
        $job['tries']++;
        auto_backup_save(['mail' => $job] + $s);                        // bricht PHP hart ab, zählt der Versuch trotzdem
        @set_time_limit(120);
        $m['last'] = backup_mail_send($job['name'], $m);
        $m['error'] = null;
    } catch (Throwable $e) {
        error_log('notizen backup_mail: ' . $e->getMessage());
        $m['error'] = $e instanceof HttpError ? $e->getMessage() : 'Unerwarteter Fehler, siehe Fehlerprotokoll des Servers.';
    }
    backup_mail_save($m);
    return $s;
}

function backup_mail_address($v, $label)
{
    $v = is_string($v) ? trim($v) : '';
    if (strlen($v) > 200 || !preg_match(NZ_MAIL_RE, $v) || filter_var($v, FILTER_VALIDATE_EMAIL) === false) fail(400, 'invalid', $label . ' ist keine gültige Mailadresse.');
    return $v;
}

/** Einrichten, ändern (ohne key bleibt das Passwort) oder mit {remove: true} abschalten. */
function route_admin_backup_mail($admin)
{
    if (field('remove') === true) {
        auto_backup_locked(10, function () { q("DELETE FROM {settings} WHERE k = 'backup_mail'"); });
        admin_log($admin['id'], 'backup', null, 'mail=aus');
        return ['mail' => null];
    }
    $to = backup_mail_address(field('to'), 'Der Empfänger');
    $from = backup_mail_address(field('from'), 'Der Absender');
    $weekly = field('weekly') === true;
    $new = null;
    if (field('key') !== null) {
        $new = ['key' => field('key'), 'salt' => field('salt'), 'iter' => field('iter')];
        if (!is_string($new['key']) || !preg_match('/^[0-9a-f]{64}$/D', $new['key']) || !is_string($new['salt']) || !preg_match('/^[0-9a-f]{32}$/D', $new['salt'])
            || !is_int($new['iter']) || $new['iter'] < 100000 || $new['iter'] > 5000000) fail(400, 'invalid', 'Der Schlüssel ist ungültig.');
    }
    auto_backup_locked(10, function () use ($to, $from, $weekly, $new) {
        $m = backup_mail_cfg();
        if ($new === null && $m === null) fail(400, 'invalid', 'Bitte ein Passwort für die Sicherung festlegen.');
        backup_mail_save(['to' => $to, 'from' => $from, 'weekly' => $weekly, 'error' => null] + ($new ?: []) + ($m ?: ['last' => null]));
    });
    admin_log($admin['id'], 'backup', null, 'mail=' . $to . ', woechentlich=' . ($weekly ? 'ja' : 'nein') . ($new ? ', neues Passwort' : ''));
    return ['mail' => backup_mail_public()];
}

/** „Jetzt sichern und mailen“: neue Sicherung anstoßen, danach verschicken. Gearbeitet wird nach der Antwort (api.php). */
function route_admin_backup_mail_now($admin)
{
    if (backup_mail_cfg() === null) fail(400, 'invalid', 'Der Mailversand ist noch nicht eingerichtet.');
    auto_backup_locked(10, function () {
        $s = auto_backup_state();
        auto_backup_save(['now' => $s['job'] === null, 'mail_now' => true] + $s);
    });
    admin_log($admin['id'], 'backup', null, 'mail=jetzt');
    return [];
}

route('admin_backup_mail', 'POST', 'route_admin_backup_mail', 'admin');
route('admin_backup_mail_now', 'POST', 'route_admin_backup_mail_now', 'admin');
