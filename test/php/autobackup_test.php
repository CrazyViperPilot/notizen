<?php
// Tests: automatische Gesamtsicherung auf dem Server (backend/autobackup.php).

function auto_clean()
{
    foreach (glob(auto_backup_dir() . '/*') ?: [] as $f) unlink($f);
    if (is_dir(auto_backup_dir())) rmdir(auto_backup_dir());
}

/** Bis die laufende Sicherung fertig ist; $ms = 0: genau ein Stück je Schritt. Liefert die Anzahl der Schritte. */
function auto_run($ms = 0)
{
    for ($i = 1; $i < 500; $i++) {
        assert_true(auto_backup_tick($ms));
        if (auto_backup_state()['job'] === null) return $i;
    }
    throw new Exception('Sicherung wird nicht fertig');
}

/** Datei wie der Browser laden → [Rohtext, JSON]. */
function auto_load($admin, $name)
{
    $r = $admin->get('admin_auto_backup_file', ['name' => $name]);
    assert_status(200, $r);
    $text = '';
    $r['json']['__stream'](function ($t) use (&$text) { $text .= $t; });
    return [$text, json_decode($text, true)];
}

function test_auto_backup_content_and_restore()
{
    auto_clean();
    $admin = admin_test_client();
    $anna = user_client('anna');
    $ben = user_client('ben');
    $id = admin_test_id('anna');
    backup_fixture($anna);
    share_test_share($anna, 'note', uid_(3), [admin_test_id('ben')]);
    q('INSERT INTO {corrections} (page_id, reviewer_id, owner_id, note_id, strokes, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [uid_(4), admin_test_id('ben'), $id, uid_(3), '[{"i":"rot"}]', 5]);

    assert_true(auto_run() > 10, 'in vielen kleinen Schritten');
    $list = $admin->get('admin_auto_backups')['json'];
    assert_eq([1, false, null], [count($list['backups']), $list['running'], $list['error']]);
    list($text, $doc) = auto_load($admin, $list['backups'][0]['name']);
    assert_true(strpos($text, 'password') === false && strpos($text, '$2y$') === false, 'kein Passwort-Hash');
    assert_eq(['notizen-admin-backup', 2, []], [$doc['format'], $doc['version'], $doc['errors']]);
    assert_eq(['chef', 'anna', 'ben'], array_map(function ($u) { return $u['user']['username']; }, $doc['users']));
    $u = $doc['users'][1];
    assert_eq(['notizen-backup', 3], [$u['backup']['format'], $u['backup']['version']]);
    assert_eq([['target' => 'ben', 'kind' => 'note', 'item_id' => uid_(3), 'review' => 0]], $u['shares']);
    assert_eq([['page_id' => uid_(4), 'reviewer' => 'ben', 'strokes' => '[{"i":"rot"}]', 'updated_at' => 5]], $u['corrections']);

    // Einspielen in ein neues Konto: alles wie vorher
    $before = backup_plain($id);
    assert_status(200, $admin->post('admin_user_delete', ['id' => $id, 'confirm_username' => 'anna']));
    assert_status(200, $admin->post('admin_user_create', ['username' => 'anna', 'display_name' => 'Anna', 'role' => 'user', 'quota_mb' => 500, 'id' => $id]));
    list($n, ) = backup_put($admin, $id, $u['backup']);
    assert_eq([7, 0, 0], [$n['new'], $n['orphan'], $n['invalid']]);
    unset($before['notes'][2]);
    assert_eq($before, backup_plain($id));
    auto_clean();
}

function test_auto_backup_file_gives_nothing_away()
{
    auto_clean();
    admin_test_client();
    auto_run(1000);
    $f = auto_backup_dir() . '/' . auto_backup_list()[0]['name'];
    assert_eq('', (string)shell_exec(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg($f) . ' 2>&1'), 'direkt aufgerufen: leer');
    auto_clean();
}

function test_auto_backup_weekly_and_rotation()
{
    auto_clean();
    admin_test_client();
    $GLOBALS['NZ_NOW'] = 1800000000000;
    for ($i = 0; $i < 6; $i++) {
        auto_run(1000);
        assert_true(!auto_backup_due() && !auto_backup_tick(), 'erst nächste Woche wieder');
        $GLOBALS['NZ_NOW'] += NZ_AUTO_EVERY_MS;
    }
    $list = auto_backup_list();
    assert_eq(NZ_AUTO_KEEP, count($list), 'nur die letzten Stände');
    assert_eq(1800000000000 + 5 * NZ_AUTO_EVERY_MS, $list[0]['at'], 'neueste zuerst');
    // Ordner weg (Umzug auf anderen Webspace): gleich eine neue, nicht erst nächste Woche
    auto_run(1000);
    auto_clean();
    assert_true(auto_backup_due());
    unset($GLOBALS['NZ_NOW']);
    auto_clean();
}

function test_auto_backup_survives_crash_and_gives_up()
{
    auto_clean();
    $admin = admin_test_client();
    backup_fixture(user_client('anna'));
    for ($i = 0; $i < 5; $i++) auto_backup_tick(0);
    // Absturz mitten im Schreiben: halbes Stück am Ende
    $part = auto_backup_dir() . '/' . auto_backup_state()['job']['file'];
    file_put_contents($part, 'kaputt', FILE_APPEND);
    auto_run();
    list(, $doc) = auto_load($admin, auto_backup_list()[0]['name']);
    assert_eq(2, count($doc['users'][1]['backup']['notes']), 'Datei ist heil');

    // Derselbe Schritt bricht immer wieder ab: aufgeben, melden, morgen neu
    $GLOBALS['NZ_NOW'] = now_ms() + NZ_AUTO_EVERY_MS + 1000;
    auto_backup_tick(0);
    $s = auto_backup_state();
    $s['job']['tries'] = NZ_AUTO_TRIES;
    auto_backup_save($s);
    auto_backup_tick(0);
    $r = $admin->get('admin_auto_backups')['json'];
    assert_true(strpos($r['error'], 'abgebrochen') !== false && !$r['running']);
    assert_eq(1, count($r['backups']), 'die alte Sicherung bleibt');
    assert_eq([], glob(auto_backup_dir() . '/teil-*'));
    assert_eq(now_ms() + NZ_AUTO_RETRY_MS, $r['next']);
    unset($GLOBALS['NZ_NOW']);
    auto_clean();
}

function test_auto_backup_not_writable_and_rights()
{
    auto_clean();
    $admin = admin_test_client();
    file_put_contents(auto_backup_dir(), 'Datei statt Ordner');
    auto_backup_tick();
    $r = $admin->get('admin_auto_backups')['json'];
    assert_true(strpos($r['error'], 'backups') !== false, 'verständlicher Fehler');
    unlink(auto_backup_dir());

    $anna = user_client('anna');
    assert_status(403, $anna->get('admin_auto_backups'));
    assert_status(403, $anna->get('admin_auto_backup_file', ['name' => 'x']));
    foreach (['', '../config.php', 'teil-0011223344556677.php', 'sicherung-20260101-000000-0011223344556677.php'] as $n) {
        assert_status(404, $admin->get('admin_auto_backup_file', ['name' => $n]));
    }
}
