<?php
if (!defined('NZ_ENTRY')) { http_response_code(403); exit; }
// Automatische Gesamtsicherung auf dem Server, einmal pro Woche (docs/ARCHITEKTUR.md 18.5).
//
// Ohne Cronjob: api.php ruft nach der Antwort auf sync_pull auto_backup_tick() auf. Ist eine Sicherung fällig, entsteht sie in
// kurzen Schritten (NZ_AUTO_STEP_MS), verteilt auf viele Anfragen. Zwischenstand: settings.auto_backup =
//   {next: ms, error: string|null, job: null | {file, size, tries, users: [id], ui, phase, last, n},
//    now: gleich beginnen, mail_now: danach verschicken, mail: null | {name, tries} (backupmail.php)}
//
// Inhalt ist genau die Datei, die auch der Admin-Bereich herunterlädt (js/export/backup-format.js, notizen-admin-backup 2).
// Auf der Platte: eine PHP-Datei, die nichts verrät (Kopf endet mit __halt_compiler), dahinter Stücke [Länge (4 Byte)][zlib].
// So ist der Inhalt auch dann nicht abrufbar, wenn .htaccess auf dem Webspace nicht greift.

const NZ_AUTO_EVERY_MS = 604800000;      // 7 Tage
const NZ_AUTO_RETRY_MS = 86400000;       // nach einem Fehler am nächsten Tag
const NZ_AUTO_KEEP = 4;                  // so viele Stände bleiben
const NZ_AUTO_STEP_MS = 1200;            // Arbeitszeit je Anfrage
const NZ_AUTO_TRIES = 5;                 // so oft darf derselbe Schritt abbrechen (Zeit- oder Speichergrenze)
const NZ_AUTO_CHUNK = 1048576;           // Text je Stück
const NZ_AUTO_HEAD = "<?php http_response_code(403); exit; __halt_compiler();\n";
const NZ_AUTO_NAME = '/^sicherung-(\d{8}-\d{6})-[0-9a-f]{16}\.php$/';

function auto_backup_dir()
{
    $d = cfg('backup_dir');
    return $d ? rtrim($d, '/') : dirname(__DIR__) . '/backups';
}

function auto_backup_state()
{
    $s = json_decode((string)val("SELECT v FROM {settings} WHERE k = 'auto_backup'"), true);
    return (is_array($s) ? $s : []) + ['next' => 0, 'error' => null, 'job' => null, 'now' => false, 'mail_now' => false, 'mail' => null];
}

function auto_backup_save(array $s)
{
    set_setting('auto_backup', json_encode($s));
}

/** Fertige Sicherungen, neueste zuerst: [{name, at, bytes}]. */
function auto_backup_list()
{
    $out = [];
    foreach (glob(auto_backup_dir() . '/sicherung-*.php') ?: [] as $f) {
        if (!preg_match(NZ_AUTO_NAME, basename($f), $m)) continue;
        $out[] = ['name' => basename($f), 'at' => strtotime(str_replace('-', 'T', $m[1]) . 'Z') * 1000, 'bytes' => (int)filesize($f)];
    }
    usort($out, function ($a, $b) { return strcmp($b['name'], $a['name']); });
    return $out;
}

/** Eine Sicherung ist fällig: sie läuft, ist bestellt, die Woche ist um, oder es liegt gar keine da (neuer Webspace, Ordner gelöscht). */
function auto_backup_wanted(array $s)
{
    return $s['job'] !== null || $s['now'] || now_ms() >= $s['next'] || ($s['error'] === null && !auto_backup_list());
}

/** Gibt es etwas zu tun, sichern oder verschicken? */
function auto_backup_due()
{
    $s = auto_backup_state();
    return $s['mail'] !== null || auto_backup_wanted($s);
}

/** $fn allein ausführen, höchstens $wait Sekunden auf eine andere Anfrage warten. */
function auto_backup_locked($wait, callable $fn)
{
    $lock = 'nz_auto_' . md5(cfg('db')['name'] . '|' . cfg('db')['prefix']);
    if ((int)val('SELECT GET_LOCK(?, ?)', [$lock, $wait]) !== 1) fail(409, 'busy', 'Es läuft gerade eine Sicherung. Bitte gleich noch einmal versuchen.');
    try { return $fn(); } finally { val('SELECT RELEASE_LOCK(?)', [$lock]); }
}

/** Ein Arbeitsschritt. Mehrere Anfragen gleichzeitig: nur eine arbeitet. → true, wenn etwas getan wurde. */
function auto_backup_tick($ms = NZ_AUTO_STEP_MS)
{
    try {
        return auto_backup_locked(0, function () use ($ms) {
            if (!auto_backup_due()) return false;
            $s = auto_backup_state();
            if ($s['mail'] !== null) {
                $s = backup_mail_step($s);
            } else {
                try {
                    $s = auto_backup_step($s, $ms);
                } catch (Throwable $e) {
                    error_log('notizen auto_backup: ' . $e->getMessage());
                    $s = auto_backup_give_up($s, $e instanceof HttpError ? $e->getMessage() : 'Unerwarteter Fehler, siehe Fehlerprotokoll des Servers.');
                }
            }
            auto_backup_save($s);
            return true;
        });
    } catch (HttpError $e) {
        if ($e->errCode === 'busy') return false;
        throw $e;
    }
}

function auto_backup_give_up(array $s, $message)
{
    if ($s['job']) @unlink(auto_backup_dir() . '/' . $s['job']['file']);
    return ['next' => now_ms() + NZ_AUTO_RETRY_MS, 'error' => $message, 'job' => null, 'now' => false, 'mail_now' => false] + $s;
}

function auto_backup_step(array $s, $ms)
{
    $dir = auto_backup_dir();
    $job = $s['job'];
    if ($job && !is_file($dir . '/' . $job['file'])) $job = null;       // Datenbank oder Webspace umgezogen: neu beginnen
    if ($job && $job['tries'] >= NZ_AUTO_TRIES) return auto_backup_give_up(['job' => $job] + $s, 'Die Sicherung ist mehrmals abgebrochen (Zeit- oder Speichergrenze des Servers).');
    if (!$job) {
        if (!is_dir($dir) && !@mkdir($dir, 0700, true)) fail(500, 'backup_dir', 'Der Ordner „backups“ lässt sich auf dem Server nicht anlegen (Schreibrechte).');
        foreach (glob($dir . '/teil-*.php') ?: [] as $f) @unlink($f);   // Reste eines abgebrochenen Laufs
        $job = ['file' => 'teil-' . bin2hex(random_bytes(8)) . '.php', 'size' => strlen(NZ_AUTO_HEAD), 'tries' => 0,
            'users' => array_map('intval', array_column(all('SELECT id FROM {users} ORDER BY id'), 'id')), 'ui' => 0, 'phase' => 'start', 'last' => '', 'n' => 0];
        if (@file_put_contents($dir . '/' . $job['file'], NZ_AUTO_HEAD) !== strlen(NZ_AUTO_HEAD)) fail(500, 'backup_dir', 'Im Ordner „backups“ lässt sich auf dem Server nichts speichern.');
    }
    // Vor der Arbeit vermerken: bricht PHP hart ab, zählt der Versuch trotzdem
    $job['tries']++;
    $s = ['job' => $job, 'now' => false] + $s;
    auto_backup_save($s);

    $path = $dir . '/' . $job['file'];
    $fh = @fopen($path, 'r+b');
    if (!$fh) fail(500, 'backup_dir', 'Die Sicherungsdatei lässt sich nicht öffnen.');
    ftruncate($fh, $job['size']);                                       // halb Geschriebenes verwerfen
    fseek($fh, 0, SEEK_END);
    $buf = '';
    $flush = function () use (&$buf, &$job, $fh) {
        if ($buf === '') return;
        $z = gzcompress($buf, 6);
        $frame = pack('N', strlen($z)) . $z;
        if (fwrite($fh, $frame) !== strlen($frame)) fail(507, 'disk_full', 'Der Speicherplatz auf dem Webspace reicht für die Sicherung nicht.');
        $job['size'] += strlen($frame);
        $buf = '';
    };
    $end = microtime(true) + $ms / 1000;
    try {
        while ($job['phase'] !== 'done') {
            $buf .= auto_backup_next($job);
            if (strlen($buf) >= NZ_AUTO_CHUNK) $flush();
            if (microtime(true) >= $end) break;
        }
        $flush();
        if (!fflush($fh)) fail(507, 'disk_full', 'Der Speicherplatz auf dem Webspace reicht für die Sicherung nicht.');
    } finally {
        fclose($fh);
    }
    $job['tries'] = 0;
    if ($job['phase'] !== 'done') return ['job' => $job] + $s;

    $day = gmdate('Ymd', intdiv(now_ms(), 1000));
    $name = 'sicherung-' . gmdate('Ymd-His', intdiv(now_ms(), 1000)) . '-' . bin2hex(random_bytes(8)) . '.php';
    if (!rename($path, $dir . '/' . $name)) {
        fail(500, 'backup_dir', 'Die fertige Sicherung lässt sich nicht umbenennen.');
    }
    // Je Tag zählt nur die neueste, sonst verdrängt mehrfaches „Jetzt sichern“ die älteren Stände
    foreach (auto_backup_list() as $old) if ($old['name'] !== $name && strpos($old['name'], 'sicherung-' . $day) === 0) @unlink($dir . '/' . $old['name']);
    foreach (array_slice(auto_backup_list(), NZ_AUTO_KEEP) as $old) @unlink($dir . '/' . $old['name']);
    $m = backup_mail_cfg();
    $mail = $m !== null && ($s['mail_now'] || $m['weekly']) ? ['name' => $name, 'tries' => 0] : null;
    return ['next' => now_ms() + NZ_AUTO_EVERY_MS, 'error' => null, 'job' => null, 'mail_now' => false, 'mail' => $mail] + $s;
}

function auto_json($v)
{
    return json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
}

/** Nur diese Felder, in dieser Reihenfolge (wie userBackup in backup-format.js). */
function auto_pick(array $row, array $keys)
{
    $o = [];
    foreach ($keys as $k) $o[$k] = $row[$k];
    return $o;
}

/** Das nächste Stück JSON-Text; rückt $job weiter. Je Benutzer: head → pages → assets → corr. */
function auto_backup_next(array &$job)
{
    $time = ['created_at', 'updated_at', 'deleted_at'];
    $now = gmdate('Y-m-d\TH:i:s\Z', intdiv(now_ms(), 1000));
    $to = function ($phase) use (&$job) { $job['phase'] = $phase; $job['last'] = ''; $job['n'] = 0; };
    $comma = function () use (&$job) { return $job['n']++ ? ',' : ''; };
    $uid = isset($job['users'][$job['ui']]) ? $job['users'][$job['ui']] : 0;

    switch ($job['phase']) {
        case 'start':
            $job['phase'] = 'head';
            return '{"format":"notizen-admin-backup","version":2,"exported_at":' . auto_json($now) . ',"errors":[],"users":[';

        case 'head':
            if (!$uid) { $job['phase'] = 'done'; return ']}'; }
            $ix = backup_index($uid);
            if ($ix === null) { $job['ui']++; return ''; }              // inzwischen gelöscht
            $first = empty($job['any']);
            $job['any'] = 1;
            $folders = array_map(function ($r) use ($time) { return auto_pick($r, array_merge(['id', 'parent_id', 'name', 'color'], $time)); }, $ix['folders']);
            $notes = array_map(function ($r) use ($time) { return auto_pick($r, array_merge(['id', 'folder_id', 'title', 'pinned'], $time)); }, $ix['notes']);
            $to('pages');
            return ($first ? '' : ',') . '{"user":' . auto_json($ix['user']) . ',"shares":' . auto_json($ix['shares'])
                . ',"backup":{"format":"notizen-backup","version":3,"exported_at":' . auto_json($now)
                . ',"folders":' . auto_json($folders) . ',"notes":' . auto_json($notes) . ',"pages":[';

        case 'pages':
            $r = one('SELECT * FROM {pages} WHERE user_id = ? AND purged = 0 AND id > ? ORDER BY id LIMIT 1', [$uid, $job['last']]);
            if ($r === null) { $to('assets'); return '],"assets":['; }
            $job['last'] = $r['id'];
            $p = auto_pick(sync_row_out('page', $r, true), array_merge(['id', 'note_id', 'pos', 'paper', 'orient', 'size', 'meta', 'strokes', 'bg', 'conflict'], $time));
            if ($p['bg'] !== null && one('SELECT 1 FROM {assets} WHERE user_id = ? AND id = ?', [$uid, $p['bg']]) === null) $p['bg'] = null;
            return $comma() . auto_json($p);

        case 'assets':
            $a = one('SELECT id, mime, w, h, data FROM {assets} WHERE user_id = ? AND id > ? ORDER BY id LIMIT 1', [$uid, $job['last']]);
            if ($a === null) { $to('corr'); return ']},"corrections":['; }
            $job['last'] = $a['id'];
            return $comma() . auto_json(['id' => $a['id'], 'mime' => $a['mime'], 'w' => (int)$a['w'], 'h' => (int)$a['h'], 'data' => base64_encode($a['data'])]);

        case 'corr':
            $c = one('SELECT c.page_id, c.reviewer_id, c.strokes, c.updated_at, u.username FROM {corrections} c JOIN {users} u ON u.id = c.reviewer_id
                WHERE c.owner_id = ? AND CONCAT(c.page_id, LPAD(c.reviewer_id, 10, \'0\')) > ? ORDER BY c.page_id, c.reviewer_id LIMIT 1', [$uid, $job['last']]);
            if ($c === null) { $to('head'); $job['ui']++; return ']}'; }
            $job['last'] = $c['page_id'] . str_pad((string)$c['reviewer_id'], 10, '0', STR_PAD_LEFT);
            return $comma() . auto_json(['page_id' => $c['page_id'], 'reviewer' => $c['username'], 'strokes' => $c['strokes'], 'updated_at' => (int)$c['updated_at']]);
    }
    throw new RuntimeException('Unbekannte Phase ' . $job['phase']);
}

/** Den JSON-Text einer Sicherung stückweise an $write geben (wenig Speicher). */
function auto_backup_read($path, callable $write)
{
    $fh = fopen($path, 'rb');
    if (!$fh) throw new RuntimeException('Sicherung nicht lesbar');
    fseek($fh, strlen(NZ_AUTO_HEAD));
    while (($head = fread($fh, 4)) !== false && strlen($head) === 4) {
        $len = unpack('N', $head)[1];
        $z = '';
        while (strlen($z) < $len && !feof($fh)) $z .= fread($fh, $len - strlen($z));
        $text = gzuncompress($z);
        if ($text === false) throw new RuntimeException('Sicherung beschädigt');
        $write($text);
    }
    fclose($fh);
}

function route_admin_auto_backups($admin)
{
    $s = auto_backup_state();
    $host = preg_replace('/^www\.|:\d+$/', '', strtolower(header_in('Host')));
    return ['backups' => auto_backup_list(), 'running' => auto_backup_wanted($s), 'next' => $s['next'], 'error' => $s['error'],
        'mail' => backup_mail_public(), 'mailing' => $s['mail'] !== null, 'mail_from' => preg_match('/^[a-z0-9-]+(\.[a-z0-9-]+)+$/D', $host) ? 'notizen@' . $host : ''];
}

function route_admin_auto_backup_file($admin)
{
    $name = param('name', '');
    $path = auto_backup_dir() . '/' . $name;
    if (!preg_match(NZ_AUTO_NAME, $name) || !is_file($path)) fail(404, 'not_found', 'Diese Sicherung gibt es nicht mehr.');
    admin_log($admin['id'], 'backup', null, 'auto=' . $name);
    return ['__stream' => function ($write) use ($path) { auto_backup_read($path, $write); }];
}

route('admin_auto_backups', 'GET', 'route_admin_auto_backups', 'admin');
route('admin_auto_backup_file', 'GET', 'route_admin_auto_backup_file', 'admin');
