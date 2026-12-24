<?php
if (!defined('NZ_ENTRY')) { http_response_code(403); exit; }
// Gesamtsicherung und Wiederherstellung durch den Admin (docs/ARCHITEKTUR.md 18.1). Alle Routen: Zugriff 'admin'.
//
// Sichern:  admin_backup_index (alles außer Strichen) → admin_backup_pages (Striche in Stücken) → admin_asset → admin_backup_done
// Einspielen: admin_restore_plan (Vorschau) → admin_restore_asset → admin_restore_items (Ordner, Notizen, Seiten in Stücken)
//             → admin_restore_finish → admin_restore_links (Freigaben, Korrekturen; erst wenn alle Benutzer da sind)
//
// Regeln beim Einspielen:
// - Es wird nur in das Konto {user} geschrieben. Eine id, die einem anderen Konto gehört, bleibt unberührt ('foreign').
// - mode 'add': vorhandene Zeilen bleiben, wie sie sind. mode 'reset': vorhandene Zeilen bekommen den Stand der Sicherung,
//   was nicht in der Sicherung ist, kommt in den Papierkorb (nie endgültig weg).
// - Endgültig Gelöschtes (Grabstein) darf zurückkommen. Jede geschriebene Zeile bekommt eine neue seq (Abgleich der Geräte).
// - Zweimal einspielen ändert nichts.

const NZ_BACKUP_PAGES = 100;             // ids je admin_backup_pages
const NZ_RESTORE_ITEMS = 100;            // Einträge je admin_restore_items / admin_restore_links

/** Benutzer aus dem JSON-Feld `user` oder 404. */
function backup_user()
{
    $id = admin_int(field('user'), 1, 4294967295, 'Ungültige Benutzer-ID.');
    $u = one('SELECT * FROM {users} WHERE id = ?', [$id]);
    if ($u === null) fail(404, 'not_found', 'Benutzer nicht gefunden.');
    return $u;
}

/** Liste aus dem JSON-Body, höchstens $max Einträge. */
function backup_list($name, $max)
{
    $v = field($name, []);
    if (!is_array($v) || count($v) > $max) fail(400, 'invalid', $name . ' ungültig.');
    return array_values($v);
}

function route_admin_backup_index($admin)
{
    $uid = admin_query_user_id();
    $out = backup_index($uid);
    if ($out === null) fail(404, 'not_found', 'Benutzer nicht gefunden.');
    admin_log($admin['id'], 'backup', $uid, 'username=' . $out['user']['username']);
    return $out;
}

/** Alles zu einem Benutzer außer Strichen und Bilddaten; mit Papierkorb, ohne endgültig Gelöschtes. null = kein Benutzer. */
function backup_index($uid)
{
    return tx(function () use ($uid) {
        $u = one('SELECT * FROM {users} WHERE id = ?', [$uid]);
        if ($u === null) return null;
        $out = ['user' => admin_user_out($u), 'folders' => [], 'notes' => [], 'pages' => [], 'assets' => [], 'shares' => [], 'corrections' => []];
        foreach (sync_kinds() as $kind => $k) {
            $cols = $kind === 'page' ? 'id, note_id, pos, paper, orient, size, bg, meta, bytes, conflict, created_at, updated_at, deleted_at, purged, rev, seq' : '*';
            foreach (all("SELECT $cols FROM {" . $k['table'] . '} WHERE user_id = ? AND purged = 0 ORDER BY seq', [$uid]) as $r) {
                $out[$k['table']][] = sync_row_out($kind, $r, false);
            }
        }
        foreach (all('SELECT id, mime, w, h, bytes FROM {assets} WHERE user_id = ? ORDER BY created_at, id', [$uid]) as $a) {
            $out['assets'][] = ['id' => $a['id'], 'mime' => $a['mime'], 'w' => (int)$a['w'], 'h' => (int)$a['h'], 'bytes' => (int)$a['bytes']];
        }
        foreach (all('SELECT u.username, s.kind, s.item_id, s.review FROM {shares} s JOIN {users} u ON u.id = s.target_id WHERE s.owner_id = ? ORDER BY s.id', [$uid]) as $s) {
            $out['shares'][] = ['target' => $s['username'], 'kind' => $s['kind'], 'item_id' => $s['item_id'], 'review' => (int)$s['review']];
        }
        foreach (all('SELECT page_id, LENGTH(strokes) AS bytes FROM {corrections} WHERE owner_id = ?', [$uid]) as $c) {
            $out['corrections'][] = ['page_id' => $c['page_id'], 'bytes' => (int)$c['bytes']];
        }
        return $out;
    });
}

/** Striche der Seiten und Korrekturen dazu. Was nicht mehr in die Antwort passt, fehlt und wird erneut angefragt. */
function route_admin_backup_pages($admin)
{
    $u = backup_user();
    $ids = array_values(array_unique(array_filter(backup_list('ids', NZ_BACKUP_PAGES), 'uuid_valid')));
    $pages = [];
    $gone = [];
    $bytes = 0;
    foreach ($ids as $id) {
        $p = one('SELECT bytes FROM {pages} WHERE id = ? AND user_id = ? AND purged = 0', [$id, $u['id']]);
        if ($p === null) { $gone[] = $id; continue; }
        $corr = all('SELECT u.username AS reviewer, c.strokes, c.updated_at FROM {corrections} c JOIN {users} u ON u.id = c.reviewer_id WHERE c.page_id = ? AND c.owner_id = ?', [$id, $u['id']]);
        $size = (int)$p['bytes'];
        foreach ($corr as $c) $size += strlen($c['strokes']);
        if ($pages && $bytes + $size > NZ_PULL_MAX_BYTES) break;
        $bytes += $size;
        $row = sync_row_out('page', sync_get('page', $id), true);
        $row['corrections'] = array_map(function ($c) { return ['reviewer' => $c['reviewer'], 'strokes' => $c['strokes'], 'updated_at' => (int)$c['updated_at']]; }, $corr);
        $pages[] = $row;
    }
    return ['pages' => $pages, 'gone' => $gone];
}

/** Die Datei mit der Gesamtsicherung ist gespeichert: Zeitpunkt merken (Hinweis im Admin-Bereich). */
function route_admin_backup_done($admin)
{
    set_setting('last_backup_at', now_ms());
    return ['last_backup_at' => now_ms()];
}

/**
 * Vorschau ohne Änderung. Eingabe je Art Listen [id, bytes]. Ausgabe je Art {new, have, foreign}, `need` = Bytes, die beim
 * Ergänzen dazukommen, `extra` = sichtbare Notizen im Konto, die nicht in der Sicherung stehen.
 */
function route_admin_restore_plan($admin)
{
    $u = backup_user();
    $uid = (int)$u['id'];
    $out = ['need' => 0, 'free' => (int)$u['quota_bytes'] - (int)$u['used_bytes']];
    foreach (['folders', 'notes', 'pages', 'assets'] as $table) {
        $list = backup_list($table, 200000);
        $have = [];
        foreach (array_chunk($list, 500) as $chunk) {
            $ids = array_map(function ($x) { return is_array($x) && isset($x[0]) && is_string($x[0]) ? $x[0] : ''; }, $chunk);
            $ph = implode(',', array_fill(0, count($ids), '?'));
            $sql = $table === 'assets' ? "SELECT id, user_id, 0 AS purged FROM {assets} WHERE user_id = ? AND id IN ($ph)" : 'SELECT id, user_id, purged FROM {' . $table . "} WHERE 0 <> ? AND id IN ($ph)";
            foreach (all($sql, array_merge([$uid], $ids)) as $r) $have[$r['id']] = (int)$r['user_id'] !== $uid ? 'foreign' : ($r['purged'] ? 'new' : 'have');
        }
        $n = ['new' => 0, 'have' => 0, 'foreign' => 0];
        foreach ($list as $x) {
            $s = is_array($x) && isset($x[0], $have[$x[0]]) ? $have[$x[0]] : 'new';
            $n[$s]++;
            if ($s === 'new' && isset($x[1]) && is_int($x[1]) && $x[1] > 0) $out['need'] += $x[1];
        }
        $out[$table] = $n;
        if ($table === 'notes') {
            $inFile = array_flip(array_map(function ($x) { return is_array($x) && isset($x[0]) && is_string($x[0]) ? $x[0] : ''; }, $list));
            $out['extra'] = 0;
            foreach (all('SELECT id FROM {notes} WHERE user_id = ? AND purged = 0 AND deleted_at IS NULL', [$uid]) as $r) if (!isset($inFile[$r['id']])) $out['extra']++;
        }
    }
    return $out;
}

/** Ein Bild in das Konto legen (wie asset_put). */
function route_admin_restore_asset($admin)
{
    return asset_store((int)backup_user()['id']);
}

function restore_mode()
{
    $mode = field('mode');
    if ($mode !== 'add' && $mode !== 'reset') fail(400, 'invalid', 'Ungültige Art der Wiederherstellung.');
    return $mode;
}

/** Eine Zeile aus der Sicherung anwenden → 'new' | 'changed' | 'same' | 'foreign' | 'orphan'. */
function restore_item($kind, $id, $data, $mode, array &$st)
{
    $row = sync_get($kind, $id, true);
    if ($row && (int)$row['user_id'] !== $st['uid']) return 'foreign';
    if ($row && !$row['purged'] && $mode === 'add') return 'same';
    $cols = sync_clean($kind, $data);
    $cols['purged'] = 0;
    foreach (['color', 'meta'] as $f) if (array_key_exists($f, $cols) && $cols[$f] === NZ_KEEP) $cols[$f] = null;
    if ($kind === 'page' && $cols['size'] === null) $cols['size'] = 'a4';
    // Papierkorb: die 30 Tage laufen neu, sonst wäre Altes mit dem nächsten Aufräumen endgültig weg.
    if ($cols['deleted_at'] !== null) $cols['deleted_at'] = $row && $row['deleted_at'] !== null && !$row['purged'] ? (int)$row['deleted_at'] : now_ms();

    $key = sync_kinds()[$kind]['parent'];
    if ($cols[$key] !== null) {
        $p = sync_get($kind === 'page' ? 'note' : 'folder', $cols[$key]);
        $usable = $p && (int)$p['user_id'] === $st['uid'] && !$p['purged'];
        if (!$usable && $kind === 'page') return 'orphan';
        if (!$usable) $cols[$key] = null;
        else {
            try { $cols = sync_check_parent($kind, $id, $cols, $st); }
            catch (HttpError $e) { if ($e->errCode !== 'cycle') throw $e; $cols[$key] = null; }
        }
    }
    // Bild fehlt in der Sicherung: Seite trotzdem mit den Strichen zurückholen.
    if ($kind === 'page' && $cols['bg'] !== null && one('SELECT 1 FROM {assets} WHERE user_id = ? AND id = ?', [$st['uid'], $cols['bg']]) === null) $cols['bg'] = null;

    if ($row && !$row['purged']) {
        $same = true;
        foreach (row_cols($kind, $row) as $k => $v) {
            if ($k === 'created_at' || $k === 'updated_at') continue;
            if ($v === null || $cols[$k] === null ? $v !== $cols[$k] : (string)$v !== (string)$cols[$k]) { $same = false; break; }
        }
        if ($same) return 'same';
    }
    if ($kind === 'page') {
        $grow = $cols['bytes'] - ($row && !$row['purged'] ? (int)$row['bytes'] : 0);
        if ($grow > 0 && $st['used'] + $grow > $st['quota']) fail(507, 'quota', 'Das Speicherlimit dieses Kontos reicht nicht.');
    }
    sync_store($kind, $id, $cols, $st, $row);
    return $row && !$row['purged'] ? 'changed' : 'new';
}

/** Einträge [{kind, data}] der Reihe nach (Ordner von oben nach unten, dann Notizen, dann Seiten; sortiert der Client). */
function route_admin_restore_items($admin)
{
    $uid = (int)backup_user()['id'];
    $mode = restore_mode();
    $items = backup_list('items', NZ_RESTORE_ITEMS);
    return tx(function () use ($uid, $mode, $items) {
        $st = sync_state($uid);
        $n = ['new' => 0, 'changed' => 0, 'same' => 0, 'foreign' => 0, 'orphan' => 0, 'invalid' => 0];
        foreach ($items as $it) {
            $kind = is_array($it) && isset($it['kind']) && is_string($it['kind']) ? $it['kind'] : '';
            $data = isset($it['data']) && is_array($it['data']) ? $it['data'] : [];
            $id = isset($data['id']) ? $data['id'] : null;
            if (!isset(sync_kinds()[$kind]) || !uuid_valid($id)) { $n['invalid']++; continue; }
            try {
                $n[restore_item($kind, $id, $data, $mode, $st)]++;
            } catch (HttpError $e) {
                if ($e->errCode === 'quota') throw $e;
                $n['invalid']++;
            }
        }
        sync_state_save($st);
        return ['result' => $n];
    });
}

/** Abschluss je Benutzer. Bei 'reset' kommt in den Papierkorb, was nicht in der Sicherung steht (keep = alle ids der Datei). */
function route_admin_restore_finish($admin)
{
    $u = backup_user();
    $uid = (int)$u['id'];
    $mode = restore_mode();
    $keep = $mode === 'reset' ? array_flip(array_filter(backup_list('keep', 600000), 'uuid_valid')) : [];
    return tx(function () use ($admin, $u, $uid, $mode, $keep) {
        $trashed = 0;
        if ($mode === 'reset') {
            $st = sync_state($uid);
            $now = now_ms();
            foreach (sync_kinds() as $kind => $k) {
                foreach (array_column(all('SELECT id FROM {' . $k['table'] . '} WHERE user_id = ? AND purged = 0 AND deleted_at IS NULL', [$uid]), 'id') as $id) {
                    if (isset($keep[$id])) continue;
                    $row = sync_get($kind, $id, true);
                    if ($kind === 'page' && !isset($keep[$row['note_id']])) continue; // geht mit ihrer Notiz
                    sync_store($kind, $id, ['deleted_at' => $now, 'updated_at' => $now] + row_cols($kind, $row), $st, $row);
                    $trashed++;
                }
            }
            sync_state_save($st);
        }
        admin_log($admin['id'], 'restore', $uid, 'username=' . $u['username'] . ', mode=' . $mode);
        return ['trashed' => $trashed];
    });
}

/** Freigaben und Korrekturen; Benutzer über den Benutzernamen. Vorhandenes bleibt, Unbekanntes wird ausgelassen. */
function route_admin_restore_links($admin)
{
    $uid = (int)backup_user()['id'];
    $shares = backup_list('shares', NZ_RESTORE_ITEMS);
    $corrections = backup_list('corrections', NZ_RESTORE_ITEMS);
    $person = function ($name) use ($uid) {
        $id = is_string($name) ? (int)val('SELECT id FROM {users} WHERE username = ?', [strtolower($name)]) : 0;
        return $id > 0 && $id !== $uid ? $id : 0;
    };
    return tx(function () use ($uid, $shares, $corrections, $person) {
        $n = ['new' => 0, 'skipped' => 0];
        foreach ($shares as $s) {
            $s = is_array($s) ? $s + ['target' => null, 'kind' => null, 'item_id' => null] : [];
            $target = $s ? $person($s['target']) : 0;
            $table = $s && $s['kind'] === 'folder' ? 'folders' : ($s && $s['kind'] === 'note' ? 'notes' : null);
            if (!$target || !$table || !uuid_valid($s['item_id'])
                || one('SELECT 1 FROM {' . $table . '} WHERE id = ? AND user_id = ? AND purged = 0', [$s['item_id'], $uid]) === null) { $n['skipped']++; continue; }
            $n['new'] += q('INSERT IGNORE INTO {shares} (owner_id, target_id, kind, item_id, review, created_at) VALUES (?, ?, ?, ?, ?, ?)',
                [$uid, $target, $s['kind'], $s['item_id'], empty($s['review']) ? 0 : 1, now_ms()])->rowCount();
        }
        foreach ($corrections as $c) {
            $c = is_array($c) ? $c + ['reviewer' => null, 'page_id' => null, 'strokes' => null, 'updated_at' => null] : [];
            $reviewer = $c ? $person($c['reviewer']) : 0;
            $page = $reviewer && uuid_valid($c['page_id']) ? one('SELECT note_id FROM {pages} WHERE id = ? AND user_id = ? AND purged = 0', [$c['page_id'], $uid]) : null;
            if ($page === null || !is_string($c['strokes']) || strlen($c['strokes']) > NZ_CORR_MAX || !is_array(json_decode($c['strokes'], true, 8))) { $n['skipped']++; continue; }
            $at = is_int($c['updated_at']) && $c['updated_at'] >= 0 ? min($c['updated_at'], now_ms()) : now_ms();
            $n['new'] += q('INSERT IGNORE INTO {corrections} (page_id, reviewer_id, owner_id, note_id, strokes, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
                [$c['page_id'], $reviewer, $uid, $page['note_id'], $c['strokes'], $at])->rowCount();
        }
        return ['result' => $n];
    });
}

/** Neue Datenstand-Kennung: alle Geräte gleichen sich beim nächsten Kontakt vollständig ab (nach Rückspielen der Datenbank). */
function route_admin_renew_epoch($admin)
{
    renew_epoch();
    admin_log($admin['id'], 'renew_epoch');
    return [];
}

route('admin_backup_index', 'GET', 'route_admin_backup_index', 'admin');
route('admin_backup_pages', 'POST', 'route_admin_backup_pages', 'admin');
route('admin_backup_done', 'POST', 'route_admin_backup_done', 'admin');
route('admin_restore_plan', 'POST', 'route_admin_restore_plan', 'admin');
route('admin_restore_asset', 'POST', 'route_admin_restore_asset', 'admin');
route('admin_restore_items', 'POST', 'route_admin_restore_items', 'admin');
route('admin_restore_finish', 'POST', 'route_admin_restore_finish', 'admin');
route('admin_restore_links', 'POST', 'route_admin_restore_links', 'admin');
route('admin_renew_epoch', 'POST', 'route_admin_renew_epoch', 'admin');
