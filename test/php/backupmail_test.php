<?php
// Tests: Gesamtsicherung per Mail (backend/backupmail.php).

/** Mails abfangen statt verschicken; $ok = false: der Server lehnt ab. */
function mail_catch($ok = true)
{
    $GLOBALS['T_MAILS'] = [];
    $GLOBALS['NZ_MAIL'] = function ($to, $subject, $body, $head) use ($ok) {
        $GLOBALS['T_MAILS'][] = compact('to', 'subject', 'body', 'head');
        return $ok;
    };
}

function mail_done()
{
    unset($GLOBALS['NZ_MAIL'], $GLOBALS['NZ_MAIL_MAX'], $GLOBALS['NZ_NOW'], $GLOBALS['T_MAILS']);
    auto_clean();
}

/** Bis nichts mehr zu tun ist. */
function mail_run()
{
    for ($i = 0; $i < 500 && auto_backup_tick(1000); $i++);
    assert_true($i < 500, 'wird fertig');
}

function mail_setup($admin, array $extra = [])
{
    $r = $admin->post('admin_backup_mail', $extra + ['to' => 'chef@example.org', 'from' => 'notizen@example.org', 'weekly' => true,
        'key' => str_repeat('ab', 32), 'salt' => str_repeat('cd', 16), 'iter' => 600000]);
    assert_status(200, $r);
    return $r['json']['mail'];
}

/** Anhang aus der Mail holen und entschlüsseln → JSON. */
function mail_open(array $mail)
{
    assert_true((bool)preg_match('/boundary="([^"]+)"/', $mail['head'], $m));
    $part = explode('--' . $m[1], $mail['body'])[2];
    list($h, $b64) = preg_split('/\r?\n\r?\n/', ltrim($part), 2);
    assert_true(strpos($h, 'attachment; filename="notizen-sicherung-') !== false);
    $d = base64_decode($b64);
    assert_eq('NOTIZENC' . "\x01" . pack('N', 600000) . hex2bin(str_repeat('cd', 16)), substr($d, 0, 29));
    $json = openssl_decrypt(substr($d, 41, -16), 'aes-256-gcm', hex2bin(str_repeat('ab', 32)), OPENSSL_RAW_DATA, substr($d, 29, 12), substr($d, -16), substr($d, 0, 41));
    assert_true($json !== false, 'entschlüsselt');
    return json_decode(gzdecode($json), true);
}

function test_backup_mail_now_and_weekly()
{
    auto_clean();
    mail_catch();
    $GLOBALS['NZ_NOW'] = 1800000000000;
    $admin = admin_test_client();
    backup_fixture(user_client('anna'));
    assert_status(400, $admin->post('admin_backup_mail_now'));
    mail_run();
    assert_eq(0, count($GLOBALS['T_MAILS']), 'ohne Einrichtung keine Mail');

    $m = mail_setup($admin, ['weekly' => false]);
    assert_eq(['to', 'from', 'weekly', 'last', 'error'], array_keys($m), 'Schlüssel bleibt auf dem Server');
    assert_status(200, $admin->post('admin_backup_mail_now'));
    assert_eq(true, $admin->get('admin_auto_backups')['json']['running']);
    $GLOBALS['NZ_NOW'] += 60000;
    mail_run();
    assert_eq(1, count($GLOBALS['T_MAILS']));
    $mail = $GLOBALS['T_MAILS'][0];
    assert_eq(['chef@example.org', 'Notizen-Sicherung vom 15.01.2027'], [$mail['to'], $mail['subject']]);
    assert_true(strpos($mail['head'], 'From: Notizen <notizen@example.org>') === 0);
    $doc = mail_open($mail);
    assert_eq(['notizen-admin-backup', ['chef', 'anna']], [$doc['format'], array_map(function ($u) { return $u['user']['username']; }, $doc['users'])]);
    $r = $admin->get('admin_auto_backups')['json'];
    assert_eq([1, false, false, 'file', null], [count($r['backups']), $r['running'], $r['mailing'], $r['mail']['last']['sent'], $r['mail']['error']], 'je Tag nur ein Stand');

    // Ohne Haken keine wöchentliche Mail; mit Haken schon, und das Passwort bleibt
    $GLOBALS['NZ_NOW'] += NZ_AUTO_EVERY_MS;
    mail_run();
    assert_eq(1, count($GLOBALS['T_MAILS']));
    assert_status(200, $admin->post('admin_backup_mail', ['to' => 'neu@example.org', 'from' => 'notizen@example.org', 'weekly' => true]));
    $GLOBALS['NZ_NOW'] += NZ_AUTO_EVERY_MS;
    mail_run();
    assert_eq([2, 'neu@example.org'], [count($GLOBALS['T_MAILS']), $GLOBALS['T_MAILS'][1]['to']]);
    mail_open($GLOBALS['T_MAILS'][1]);

    assert_eq(null, $admin->post('admin_backup_mail', ['remove' => true])['json']['mail']);
    $GLOBALS['NZ_NOW'] += NZ_AUTO_EVERY_MS;
    mail_run();
    assert_eq(2, count($GLOBALS['T_MAILS']), 'abgeschaltet');
    mail_done();
}

function test_backup_mail_too_big_and_errors()
{
    auto_clean();
    mail_catch();
    $admin = admin_test_client();
    mail_setup($admin);
    $GLOBALS['NZ_MAIL_MAX'] = 100;
    mail_run();
    $mail = $GLOBALS['T_MAILS'][0];
    assert_true(strpos($mail['head'], 'multipart') === false && strpos(base64_decode($mail['body']), 'zu groß') !== false, 'nur ein Hinweis');
    assert_eq('hint', $admin->get('admin_auto_backups')['json']['mail']['last']['sent']);
    unset($GLOBALS['NZ_MAIL_MAX']);

    mail_catch(false);
    $admin->post('admin_backup_mail_now');
    mail_run();
    $r = $admin->get('admin_auto_backups')['json'];
    assert_true(strpos($r['mail']['error'], 'nicht angenommen') !== false && $r['error'] === null, 'Mailfehler, Sicherung in Ordnung');
    assert_eq([1, 1, false], [count($GLOBALS['T_MAILS']), count($r['backups']), $r['mailing']], 'ein Versuch, kein Dauerfeuer');

    // Der Versand bricht PHP hart ab: nach zwei Versuchen ist Schluss
    $s = auto_backup_state();
    auto_backup_save(['mail' => ['name' => $r['backups'][0]['name'], 'tries' => NZ_MAIL_TRIES]] + $s);
    mail_run();
    assert_eq(1, count($GLOBALS['T_MAILS']));
    assert_true(strpos($admin->get('admin_auto_backups')['json']['mail']['error'], 'abgebrochen') !== false);
    mail_done();
}

function test_backup_mail_input_and_rights()
{
    $admin = admin_test_client();
    $ok = ['to' => 'a@example.org', 'from' => 'b@example.org', 'weekly' => true, 'key' => str_repeat('ab', 32), 'salt' => str_repeat('cd', 16), 'iter' => 600000];
    foreach ([['to' => "a@example.org\nBcc: x@example.org"], ['to' => 'a'], ['from' => 'b@example.org -X/tmp/x'], ['from' => null], ['key' => 'kurz'], ['salt' => ''], ['iter' => 1], ['iter' => '600000']] as $bad) {
        assert_status(400, $admin->post('admin_backup_mail', $bad + $ok));
    }
    unset($ok['key']);
    assert_status(400, $admin->post('admin_backup_mail', $ok));                  // erstes Mal nur mit Passwort
    $anna = user_client('anna');
    assert_status(403, $anna->post('admin_backup_mail', $ok));
    assert_status(403, $anna->post('admin_backup_mail_now'));
    assert_eq(null, backup_mail_cfg());
}
