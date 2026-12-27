<?php

declare(strict_types=1);

require __DIR__ . '/../lib/TrafficParser.php';
require __DIR__ . '/../../lib/SnapshotMapper.php';
require __DIR__ . '/../../lib/SnapshotStore.php';

function approachRecord(string $message, string $timing = ''): string
{
    return '<situationRecord>' . $timing . '<generalPublicComment><comment><value lang="de">'
        . htmlspecialchars($message, ENT_XML1) . '</value></comment></generalPublicComment></situationRecord>';
}

$parser = new TrafficParser([]);
$xml = '<feed>'
    . approachRecord('A4 Schwyz -> Altdorf zwischen Brunnen und Sisikon Sachlage: Stau Länge [km] 2,5')
    . approachRecord('A4 Flüelen -> Brunnen Axenstrasse Sachlage: Stau Länge [km] 1')
    . approachRecord('A2 Luzern -> Gotthard Tunnel Sonnenberg-Tunnel Sachlage: stockender Verkehr')
    . approachRecord('A2 Gotthard -> Luzern Tunnel Seelisberg-Tunnel Sachlage: Tunnel gesperrt Ursache: Unfall')
    . approachRecord('A2 Luzern -> Gotthard Seelisbergtunnel Sachlage: Stau Länge [km] 4')
    . '</feed>';
$result = $parser->parse($xml);
$reports = $result['approachReports'];
$ignored = $parser->parse('<feed>'
    . approachRecord('A2 Luzern -> Gotthard Seelisbergtunnel Sachlage: Baustelle Länge [km] 6')
    . approachRecord('A2 Sonnenberg Sachlage: Einfahrt gesperrt')
    . approachRecord('A2 Sonnenberg Sachlage: Tunnel gesperrt', '<overallStartTime>2099-01-01T00:00:00Z</overallStartTime>')
    . approachRecord('A4 Axenstrasse Sachlage: Strecke gesperrt', '<validityStatus>suspended</validityStatus>')
    . approachRecord('Aufgehoben: A4 Axenstrasse Sachlage: Stau Länge [km] 3')
    . approachRecord('A4 Brunnen -> Flüelen Sachlage: Stau Länge [km] 1', '<situationRecordVersionTime>2020-01-01T00:00:00Z</situationRecordVersionTime>')
    . approachRecord('A4 Zug -> Schwyz Sachlage: Stau Länge [km] 3 Zusatz 1: Umleitung via Axenstrasse')
    . approachRecord('A3 Sonnenberg Sachlage: Stau Länge [km] 4')
    . '</feed>');
$both = $parser->parse('<feed>'
    . approachRecord('A4 Brunnen -> Flüelen Sachlage: Strecke gesperrt')
    . approachRecord('A2 Luzern -> Gotthard zwischen Wassen und Göschenen Sachlage: Stau Länge [km] 7')
    . '</feed>');

$checks = [
    'A4 takes longest report without adding overlapping queues' => $reports['axen'] === ['status' => 'congested', 'queueKm' => 2.5],
    'A2 queue without a distance' => $reports['sonnenberg'] === ['status' => 'congested', 'queueKm' => null],
    'closure takes priority' => $reports['seelisberg']['status'] === 'closed',
    'no effect on Gotthard' => $result['tunnel']['status'] === 'open' && $result['tunnel']['north']['queueKm'] === null,
    'ignore unrelated, inactive and stale reports' => $ignored['approachReports'] === [],
    'Axen closure and Gotthard queue stay separate' => $both['approachReports']['axen']['status'] === 'closed'
        && $both['tunnel']['status'] === 'congested' && $both['tunnel']['north']['queueKm'] === 7.0,
];

if (in_array('sqlite', PDO::getAvailableDrivers(), true)) {
    $pdo = new PDO('sqlite::memory:');
    $pdo->exec('CREATE TABLE gotthard_snapshots (fetched_at, tunnel_status, closure_reason,
        north_queue_km, north_wait_min, north_cause, south_queue_km, south_wait_min, south_cause,
        pass_status, pass_note, planned_closures, pass_source)');
    $store = new SnapshotStore($pdo);
    $store->insert($result, '2026-12-01T00:00:00Z');
    $checks['pre-migration collector still works'] = $store->latest()['tunnel_status'] === 'open';
    $pdo->exec('ALTER TABLE gotthard_snapshots ADD COLUMN approach_reports TEXT');
    $store->insert($result, '2026-12-01T00:03:00Z');
    $checks['reports reach API and SSR'] = SnapshotMapper::fromRow($store->latest())['approachReports'] === $reports;
    $store->insert($ignored, '2026-12-01T00:06:00Z');
    $checks['cleared reports disappear'] = (array) SnapshotMapper::fromRow($store->latest())['approachReports'] === [];
}
foreach ($checks as $name => $ok) {
    echo ($ok ? 'PASS' : 'FAIL') . ": $name\n";
}
exit(in_array(false, $checks, true) ? 1 : 0);
