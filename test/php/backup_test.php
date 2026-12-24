<?php
// Tests: Gesamtsicherung und Wiederherstellung (backend/backup.php), Datenstand-Kennung (sync_pull epoch).

/** Sicherung wie im Admin-Bereich zusammenstellen: Verzeichnis, Striche in Stücken, Bilder als Base64. */
function backup_take($admin, $uid)
{
    $ix = $admin->get('admin_backup_index', ['user' => (string)$uid]);
    assert_status(200, $ix);
    $b = $ix['json'];
    $strokes = [];
    $corr = [];
    $ids = array_column($b['pages'], 'id');
    while ($ids) {
        $r = $admin->post('admin_backup_pages', ['user' => $uid, 'ids' => array_slice($ids, 0, 2)]);
        assert_status(200, $r);
        assert_true($r['json']['pages'] || $r['json']['gone'], 'Fortschritt');
        foreach ($r['json']['pages'] as $p) {
            $strokes[$p['id']] = $p['strokes'];
            foreach ($p['corrections'] as $c) $corr[] = $c + ['page_id' => $p['id']];
        }
        $ids = array_values(array_diff($ids, array_column($r['json']['pages'], 'id'), $r['json']['gone']));
    }
    foreach ($b['pages'] as $i => $p) $b['pages'][$i]['strokes'] = $strokes[$p['id']];
    $b['corrections'] = $corr;
    foreach ($b['assets'] as $i => $a) {
        $b['assets'][$i]['data'] = base64_encode($admin->get('admin_asset', ['user' => (string)$uid, 'id' => $a['id']])['json']['__raw']);
    }
    return $b;
}

/** Einspielen wie im Admin-Bereich. Liefert [Zähler, trashed]. */
function backup_put($admin, $uid, array $b, $mode = 'add')
{
    foreach ($b['assets'] as $a) assert_status(200, $admin->post('admin_restore_asset', ['user' => $uid] + $a));
    $items = [];
    foreach (['folder' => 'folders', 'note' => 'notes', 'page' => 'pages'] as $k => $t) foreach ($b[$t] as $row) $items[] = ['kind' => $k, 'data' => $row];
    $sum = ['new' => 0, 'changed' => 0, 'same' => 0, 'foreign' => 0, 'orphan' => 0, 'invalid' => 0];
    foreach (array_chunk($items, 3) as $chunk) {
        $r = $admin->post('admin_restore_items', ['user' => $uid, 'mode' => $mode, 'items' => $chunk]);
        assert_status(200, $r);
        foreach ($r['json']['result'] as $k => $n) $sum[$k] += $n;
    }
    $f = $admin->post('admin_restore_finish', ['user' => $uid, 'mode' => $mode,
        'keep' => array_merge(array_column($b['folders'], 'id'), array_column($b['notes'], 'id'), array_column($b['pages'], 'id'))]);
    assert_status(200, $f);
    return [$sum, $f['json']['trashed']];
}

function backup_rows($uid)
{
    $out = [];
    foreach (['folders', 'notes', 'pages'] as $t) $out[$t] = all('SELECT * FROM {' . $t . '} WHERE user_id = ? ORDER BY id', [$uid]);
    $out['assets'] = all('SELECT id, w, h, bytes FROM {assets} WHERE user_id = ? ORDER BY id', [$uid]);
    return $out;
}

/** Vergleichbarer Inhalt: ohne Zähler; Papierkorb nur ja/nein. */
function backup_plain($uid)
{
    $o = backup_rows($uid);
    foreach (['folders', 'notes', 'pages'] as $t) {
        foreach ($o[$t] as $i => $r) {
            $r['deleted_at'] = $r['deleted_at'] !== null;
            unset($r['rev'], $r['seq'], $r['user_id']);
            $o[$t][$i] = $r;
        }
    }
    return $o;
}

function backup_used_ok($uid)
{
    $sum = (int)val('SELECT COALESCE(SUM(bytes),0) FROM {pages} WHERE user_id = ? AND purged = 0', [$uid]) + (int)val('SELECT COALESCE(SUM(bytes),0) FROM {assets} WHERE user_id = ?', [$uid]);
    assert_eq($sum, (int)val('SELECT used_bytes FROM {users} WHERE id = ?', [$uid]), 'used_bytes stimmt');
}

/** Anna mit Ordnern, Notizen, Seiten, Bild, Papierkorb. */
function backup_fixture($anna)
{
    $asset = asset_test_put($anna, asset_test_bytes('-sicherung'));
    push($anna, [
        ch('folder', uid_(1), f_data('Schule', null, 1000, ['color' => '#112233'])),
        ch('folder', uid_(2), f_data('Mathe', uid_(1), 1000)),
        ch('note', uid_(3), n_data('Heft', uid_(2), 1100, ['pinned' => 1])),
        ch('page', uid_(4), p_data(uid_(3), '[{"i":"a"}]', 1200, ['bg' => $asset, 'pos' => 1.5, 'size' => 'a5', 'meta' => '{"label":"x"}'])),
        ch('page', uid_(5), p_data(uid_(3), '[{"i":"b"}]', 1300, ['pos' => 2])),
        ch('note', uid_(6), n_data('Papierkorb', null, 1000, ['deleted_at' => 1500])),
        ch('page', uid_(7), p_data(uid_(6), '[{"i":"c"}]', 1000)),
        ch('note', uid_(8), n_data('Weg')),
    ]);
    push($anna, [ch('note', uid_(8), n_data('', null, 2000, ['deleted_at' => 2000, 'purged' => 1]), 1)]);
    return $asset;
}

function test_backup_roundtrip_into_new_account()
{
    $admin = admin_test_client();
    $anna = user_client('anna');
    $id = admin_test_id('anna');
    $asset = backup_fixture($anna);
    q('UPDATE {users} SET quota_bytes = 777000000 WHERE id = ?', [$id]);
    $b = backup_take($admin, $id);
    assert_eq(777000000, $b['user']['quota_bytes']);
    assert_true(strpos(json_encode($b), 'password') === false && strpos(json_encode($b), '$2y$') === false, 'kein Passwort-Hash');
    assert_eq([uid_(3), uid_(6)], array_column($b['notes'], 'id'), 'mit Papierkorb, ohne endgültig Gelöschtes');
    $log = $admin->get('admin_log')['json']['entries'][0];
    assert_eq(['backup', $id, 'username=anna'], [$log['action'], $log['target_user_id'], $log['details']]);

    $before = backup_plain($id);
    // Konto weg, neu anlegen: alte Nummer, neues Einmal-Passwort
    assert_status(200, $admin->post('admin_user_delete', ['id' => $id, 'confirm_username' => 'anna']));
    make_user('zwischen'); // belegt die nächste freie Nummer
    $r = $admin->post('admin_user_create', ['username' => 'anna', 'display_name' => 'Anna', 'role' => 'user', 'quota_mb' => 742, 'id' => $id]);
    assert_status(200, $r);
    assert_eq($id, $r['json']['user']['id'], 'gleiche Nummer');
    assert_true(strlen($r['json']['temp_password']) > 8);

    list($n, ) = backup_put($admin, $id, $b);
    assert_eq(['new' => 7, 'changed' => 0, 'same' => 0, 'foreign' => 0, 'orphan' => 0, 'invalid' => 0], $n);
    unset($before['notes'][2]); // Grabstein ist nicht in der Sicherung
    assert_eq($before, backup_plain($id), 'Inhalt, Zeiten, Anheftung, Format und Bild wie vorher');
    backup_used_ok($id);

    // Noch einmal: ändert nichts, auch keine Zähler
    $rows = backup_rows($id);
    $seq = val('SELECT seq FROM {users} WHERE id = ?', [$id]);
    foreach (['add', 'reset'] as $mode) {
        list($n, $trashed) = backup_put($admin, $id, $b, $mode);
        assert_eq([7, 0], [$n['same'], $trashed], $mode);
        assert_eq($rows, backup_rows($id), $mode . ' ändert nichts');
    }
    assert_eq($seq, val('SELECT seq FROM {users} WHERE id = ?', [$id]));

    // Nummer schon belegt: neues Konto bekommt eine freie
    $r = $admin->post('admin_user_create', ['username' => 'karl', 'role' => 'user', 'id' => $id]);
    assert_true($r['json']['user']['id'] !== $id);
}

function test_backup_add_keeps_reset_restores()
{
    $admin = admin_test_client();
    $anna = user_client('anna');
    $id = admin_test_id('anna');
    backup_fixture($anna);
    $b = backup_take($admin, $id);
    $before = backup_plain($id);
    // Danach: Notiz umbenannt, Seite überschrieben, eine Seite endgültig gelöscht, neue Notiz, Papierkorb-Notiz zurückgeholt
    push($anna, [
        ch('note', uid_(3), n_data('Neuer Name', null, 5000), 1),
        ch('page', uid_(4), p_data(uid_(3), '[{"i":"neu"}]', 5000), 1),
        ch('page', uid_(5), p_data(uid_(3), '[]', 5000, ['purged' => 1, 'deleted_at' => 5000]), 1),
        ch('note', uid_(6), n_data('Papierkorb', null, 5000), 1),
        ch('note', uid_(20), n_data('Neu danach')),
        ch('page', uid_(21), p_data(uid_(20), '[{"i":"z"}]')),
        ch('page', uid_(22), p_data(uid_(3), '[{"i":"y"}]')),
    ]);
    $cursor = pull_all($anna)[1];

    $plan = $admin->post('admin_restore_plan', ['user' => $id,
        'folders' => [[uid_(1), 0], [uid_(2), 0]], 'notes' => [[uid_(3), 0], [uid_(6), 0]],
        'pages' => [[uid_(4), 11], [uid_(5), 11], [uid_(7), 11]], 'assets' => []]);
    assert_status(200, $plan);
    assert_eq(['new' => 1, 'have' => 2, 'foreign' => 0], $plan['json']['pages']);
    assert_eq([11, 1], [$plan['json']['need'], $plan['json']['extra']]);

    list($n, $trashed) = backup_put($admin, $id, $b, 'add');
    assert_eq([1, 0, 6, 0], [$n['new'], $n['changed'], $n['same'], $trashed]);
    assert_eq('Neuer Name', val('SELECT title FROM {notes} WHERE id = ?', [uid_(3)]), 'Vorhandenes bleibt');
    assert_eq('[{"i":"neu"}]', val('SELECT strokes FROM {pages} WHERE id = ?', [uid_(4)]));
    assert_eq('[{"i":"b"}]', val('SELECT strokes FROM {pages} WHERE id = ? AND purged = 0', [uid_(5)]), 'endgültig Gelöschtes ist zurück');
    $items = pull_all($anna, $cursor)[0];
    assert_eq([uid_(5)], array_keys($items), 'Geräte bekommen genau die zurückgeholte Seite');

    list($n, $trashed) = backup_put($admin, $id, $b, 'reset');
    assert_eq([0, 3, 4, 2], [$n['new'], $n['changed'], $n['same'], $trashed], 'Notiz 3, Seite 4, Notiz 6 zurück; Notiz 20 und Seite 22 in den Papierkorb');
    foreach ([['notes', uid_(20)], ['pages', uid_(22)]] as $x) {
        $row = one('SELECT deleted_at, purged FROM {' . $x[0] . '} WHERE id = ?', [$x[1]]);
        assert_true($row['deleted_at'] !== null && !$row['purged'], 'nur im Papierkorb');
    }
    $now = backup_plain($id);
    foreach (['folders', 'notes', 'pages'] as $t) {
        $byId = array_column($now[$t], null, 'id');
        foreach ($before[$t] as $row) if (!$row['purged']) assert_eq($row, $byId[$row['id']], $t);
    }
    backup_used_ok($id);
    $log = $admin->get('admin_log')['json']['entries'][0];
    assert_eq(['restore', 'username=anna, mode=reset'], [$log['action'], $log['details']]);
}

function test_backup_restore_never_touches_other_accounts()
{
    $admin = admin_test_client();
    $anna = user_client('anna');
    $ben = user_client('ben');
    $a = admin_test_id('anna');
    $b = admin_test_id('ben');
    backup_fixture($anna);
    $doc = backup_take($admin, $a);
    $before = backup_rows($a);
    // Annas Sicherung in Bens Konto: alles fremd; eine neue Notiz in Annas Ordner landet oben, eine Seite an Annas Notiz nicht
    $doc['notes'][] = ['id' => uid_(30), 'folder_id' => uid_(1), 'title' => 'Bens', 'created_at' => 1, 'updated_at' => 1];
    $doc['pages'][] = ['id' => uid_(31), 'note_id' => uid_(3), 'strokes' => '[]'] + $doc['pages'][0];
    list($n, ) = backup_put($admin, $b, $doc, 'reset');
    assert_eq([1, 7, 1], [$n['new'], $n['foreign'], $n['orphan']]);
    assert_eq($before, backup_rows($a), 'Annas Konto unverändert');
    assert_eq(null, val('SELECT folder_id FROM {notes} WHERE id = ?', [uid_(30)]));
    $plan = $admin->post('admin_restore_plan', ['user' => $b, 'notes' => [[uid_(3), 0]]]);
    assert_eq(1, $plan['json']['notes']['foreign']);
}

function test_backup_restore_bad_items_and_quota()
{
    $admin = admin_test_client();
    user_client('anna');
    $id = admin_test_id('anna');
    $note = ['kind' => 'note', 'data' => ['id' => uid_(1)] + n_data('N')];
    $page = function ($n, $strokes, array $x = []) { return ['kind' => 'page', 'data' => $x + ['id' => uid_($n)] + p_data(uid_(1), $strokes)]; };
    $r = $admin->post('admin_restore_items', ['user' => $id, 'mode' => 'add', 'items' => [
        $note, $page(2, 'kaputt'), $page(3, '[]', ['paper' => 'gibtsnicht']), 'quatsch', ['kind' => 'user', 'data' => []], ['kind' => 'page', 'data' => ['id' => 'x']],
        $page(4, '[{"i":"a"}]', ['bg' => str_repeat('a', 64)]),
        ['kind' => 'folder', 'data' => ['id' => uid_(9)] + f_data('Schleife', uid_(9))],
    ]]);
    assert_status(200, $r);
    assert_eq([3, 5], [$r['json']['result']['new'], $r['json']['result']['invalid']], 'Kaputtes hält den Rest nicht auf');
    assert_eq(null, val('SELECT bg FROM {pages} WHERE id = ?', [uid_(4)]), 'ohne Bild, aber mit Strichen');
    assert_eq(null, val('SELECT parent_id FROM {folders} WHERE id = ?', [uid_(9)]));

    q('UPDATE {users} SET quota_bytes = used_bytes + 5 WHERE id = ?', [$id]);
    $rows = backup_rows($id);
    assert_status(507, $admin->post('admin_restore_items', ['user' => $id, 'mode' => 'add', 'items' => [$page(5, '[{"i":"zu groß"}]')]]), 'quota');
    assert_eq($rows, backup_rows($id), 'Stück ganz oder gar nicht');
    $bytes = asset_test_bytes('-gross');
    $asset = ['user' => $id, 'id' => hash('sha256', $bytes), 'mime' => 'image/jpeg', 'w' => 1, 'h' => 1, 'data' => base64_encode($bytes)];
    assert_status(507, $admin->post('admin_restore_asset', $asset), 'quota');
    assert_status(400, $admin->post('admin_restore_asset', ['id' => str_repeat('b', 64)] + $asset), 'invalid');

    assert_status(400, $admin->post('admin_restore_items', ['user' => $id, 'mode' => 'alles', 'items' => []]), 'invalid');
    assert_status(400, $admin->post('admin_restore_items', ['user' => $id, 'mode' => 'add', 'items' => array_fill(0, 101, $note)]), 'invalid');
    assert_status(404, $admin->post('admin_restore_items', ['user' => 99999, 'mode' => 'add', 'items' => []]), 'not_found');
}

function test_backup_shares_and_corrections()
{
    $admin = admin_test_client();
    $anna = user_client('anna');
    $papa = user_client('papa');
    $id = admin_test_id('anna');
    $papaId = admin_test_id('papa');
    backup_fixture($anna);
    assert_status(200, $anna->post('share', ['kind' => 'folder', 'id' => uid_(1), 'target_ids' => [$papaId], 'review' => true]));
    assert_status(200, $papa->post('correction_save', ['note' => uid_(3), 'page' => uid_(5), 'strokes' => '[{"i":"rot"}]']));
    $doc = backup_take($admin, $id);
    assert_eq([['target' => 'papa', 'kind' => 'folder', 'item_id' => uid_(1), 'review' => 1]], $doc['shares']);
    assert_eq('papa', $doc['corrections'][0]['reviewer']);

    assert_status(200, $admin->post('admin_user_delete', ['id' => $id, 'confirm_username' => 'anna']));
    $neu = $admin->post('admin_user_create', ['username' => 'anna', 'role' => 'user'])['json']['user']['id'];
    backup_put($admin, $neu, $doc);
    $links = ['user' => $neu, 'shares' => array_merge($doc['shares'], [
        ['target' => 'niemand', 'kind' => 'folder', 'item_id' => uid_(1), 'review' => 0], ['target' => 'anna', 'kind' => 'folder', 'item_id' => uid_(1)],
        ['target' => 'papa', 'kind' => 'note', 'item_id' => uid_(99)], 'quatsch',
    ]), 'corrections' => array_merge($doc['corrections'], [['reviewer' => 'papa', 'page_id' => uid_(99), 'strokes' => '[]']])];
    $r = $admin->post('admin_restore_links', $links);
    assert_status(200, $r);
    assert_eq(['new' => 2, 'skipped' => 5], $r['json']['result']);
    $c = $papa->get('correction_get', ['note' => uid_(3)]);
    assert_eq([true, '[{"i":"rot"}]'], [$c['json']['can_review'], $c['json']['corrections'][0]['strokes']]);
    assert_eq(0, $admin->post('admin_restore_links', $links)['json']['result']['new'], 'zweites Mal ändert nichts');
}

function test_backup_pages_are_split()
{
    $admin = admin_test_client();
    $anna = user_client('anna');
    $id = admin_test_id('anna');
    $big = '["' . str_repeat('x', 3000000) . '"]';
    push($anna, [ch('note', uid_(1), n_data('Groß')), ch('page', uid_(2), p_data(uid_(1), $big))]);
    push($anna, [ch('page', uid_(3), p_data(uid_(1), $big))]);
    $r = $admin->post('admin_backup_pages', ['user' => $id, 'ids' => [uid_(2), uid_(3), uid_(77)]]);
    assert_eq([uid_(2)], array_column($r['json']['pages'], 'id'), 'höchstens rund 4 MB je Antwort');
    $r = $admin->post('admin_backup_pages', ['user' => $id, 'ids' => [uid_(77), uid_(3)]]);
    assert_eq([[uid_(3)], [uid_(77)]], [array_column($r['json']['pages'], 'id'), $r['json']['gone']]);
    $other = make_user('ben');
    $r = $admin->post('admin_backup_pages', ['user' => $other, 'ids' => [uid_(2)]]);
    assert_eq([], $r['json']['pages'], 'nur Seiten des angegebenen Kontos');
}

function test_backup_rights_and_csrf()
{
    $admin = admin_test_client();
    $bob = user_client('bob');
    $id = admin_test_id('bob');
    $posts = ['admin_backup_pages', 'admin_backup_done', 'admin_restore_plan', 'admin_restore_asset', 'admin_restore_items', 'admin_restore_finish', 'admin_restore_links', 'admin_renew_epoch'];
    assert_status(403, $bob->get('admin_backup_index', ['user' => (string)$id]), 'forbidden');
    assert_status(401, (new Client())->get('admin_backup_index', ['user' => (string)$id]));
    foreach ($posts as $r) {
        assert_status(403, $bob->post($r, ['user' => $id, 'mode' => 'add']), 'forbidden');
        assert_status(403, $admin->post($r, ['user' => $id, 'mode' => 'add'], ['X-CSRF-Token' => 'falsch']), 'bad_csrf');
        assert_status(405, $admin->get($r));
    }
    foreach ([[], ['user' => '0'], ['user' => 'abc']] as $q) assert_status(400, $admin->get('admin_backup_index', $q), 'invalid');
    assert_status(404, $admin->get('admin_backup_index', ['user' => '99999']), 'not_found');
    assert_eq(0, (int)val("SELECT COUNT(*) FROM {admin_log} WHERE action IN ('backup', 'restore', 'renew_epoch')"));
    assert_eq(null, $admin->get('admin_users')['json']['last_backup_at']);
    assert_status(200, $admin->post('admin_backup_done'));
    assert_true($admin->get('admin_users')['json']['last_backup_at'] > 0);
}

function test_sync_epoch_detects_restored_database()
{
    $admin = admin_test_client();
    $anna = user_client('anna');
    $ben = user_client('ben');
    push($anna, [ch('note', uid_(1), n_data('A'))]);
    $p = $anna->get('sync_pull', ['since' => '0', 'epoch' => ''])['json'];
    assert_true($p['epoch'] !== '' && !isset($p['restored']));
    assert_eq(['anna', 1], [$p['owner'], count($p['items'])]);
    $e = $p['epoch'];
    assert_eq($e, $ben->get('sync_pull', ['since' => '0', 'epoch' => ''])['json']['epoch']);

    // Gerät kennt Nummer 9, Server steht bei 1: Datenbank ist älter → neue Kennung, genau einmal
    $r = $anna->get('sync_pull', ['since' => '9', 'epoch' => $e])['json'];
    assert_true($r['restored'] && $r['epoch'] !== $e && $r['items'] === []);
    $r2 = $ben->get('sync_pull', ['since' => '7', 'epoch' => $e])['json'];
    assert_true($r2['restored'] && $r2['epoch'] === $r['epoch'], 'zweites Gerät erneuert nicht noch einmal');
    $ok = $anna->get('sync_pull', ['since' => '0', 'epoch' => $r['epoch']])['json'];
    assert_true(!isset($ok['restored']) && count($ok['items']) === 1);
    $r3 = $anna->get('sync_pull', ['since' => '9', 'epoch' => ''])['json'];
    assert_true($r3['restored'] && $r3['epoch'] === $r['epoch'], 'Gerät ohne Kennung');
    // Client vor v34: wie bisher
    $old = $anna->get('sync_pull', ['since' => '9'])['json'];
    assert_true(!isset($old['restored']) && $old['reset'] === false);

    assert_status(200, $admin->post('admin_renew_epoch'));
    assert_true($anna->get('sync_pull', ['since' => '1', 'epoch' => $r['epoch']])['json']['restored']);
}
