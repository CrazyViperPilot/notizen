<?php
// Notizen API – single entry point: api.php?r=<route>. See docs/ARCHITEKTUR.md, section 4.

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');
header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'");

define('NZ_ENTRY', 1);
require __DIR__ . '/backend/bootstrap.php';

$configFile = __DIR__ . '/config.php';
if (!is_file($configFile)) {
    json_out(500, ['error' => ['code' => 'no_config', 'message' => 'config.php fehlt.']]);
    exit;
}
set_config(require $configFile);

try {
    set_request(request_from_globals());
    list($status, $payload) = dispatch();
} catch (HttpError $e) {
    $status = $e->status;
    $payload = ['error' => ['code' => $e->errCode, 'message' => $e->getMessage()]];
}

foreach ($GLOBALS['NZ_RES']['headers'] as $line) header($line);
foreach ($GLOBALS['NZ_RES']['cookies'] as $c) {
    setcookie($c['name'], $c['value'], [
        'expires' => $c['max_age'] > 0 ? time() + $c['max_age'] : 1,
        'path' => cfg('base_path'),
        'secure' => (bool)cfg('cookie_secure'),
        'httponly' => true,
        'samesite' => 'Strict',
    ]);
}
if (is_array($payload) && array_key_exists('__raw', $payload)) {
    // Binary response (asset): raw bytes, replaces the JSON no-store header set above.
    http_response_code($status);
    header('Content-Type: ' . $payload['__type']);
    header('Cache-Control: ' . $payload['__cache']);
    header('Content-Length: ' . strlen($payload['__raw']));
    echo $payload['__raw'];
} elseif (is_array($payload) && array_key_exists('__stream', $payload)) {
    // Long JSON text in pieces (backup file): never held in memory as a whole.
    header('Content-Type: application/octet-stream');
    @set_time_limit(0);
    while (ob_get_level()) ob_end_clean();
    $payload['__stream'](function ($text) { echo $text; flush(); });
} else {
    json_out($status, $payload);
}

// Weekly backup: works a little after the answer to a sync request (backend/autobackup.php).
if ($status === 200 && in_array(param('r'), ['sync_pull', 'admin_auto_backups', 'admin_backup_mail_now'], true)) {
    try {
        if (auto_backup_due()) {
            ignore_user_abort(true);
            if (function_exists('fastcgi_finish_request')) fastcgi_finish_request();
            else { while (ob_get_level()) ob_end_flush(); flush(); }
            auto_backup_tick();
        }
    } catch (Throwable $e) {
        error_log('notizen auto_backup: ' . $e->getMessage());
    }
}
