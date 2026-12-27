<?php

declare(strict_types=1);

require_once __DIR__ . '/../../lib/ForecastShadow.php';

function assertShadow(bool $ok, string $test): void
{
    if (!$ok) {
        throw new RuntimeException($test);
    }
}

function shadowFixture(DateTimeImmutable $today): array
{
    $n = array_fill(0, 24, 34);
    $n[2] = 200; // must not be scored when the corresponding observation is missing
    $s = array_fill(0, 24, 0);
    $forecasts = [];
    foreach ([1, 3, 7, 14, 30] as $lead) {
        $forecasts[] = [
            'lead' => $lead, 'date' => $today->modify("+$lead days")->format('Y-m-d'),
            'factor' => 1.1, 'school' => true, 'easter' => true, 'may1' => false,
            'v2' => ['n' => $n, 's' => $s],
            'v3' => ['n' => array_map(static fn ($x) => (int) round($x * 1.1), $n), 's' => $s],
        ];
    }
    $actual = array_fill(0, 24, 4);
    $actual[2] = null;
    $last = $today->modify('-1 day')->format('Y-m-d');
    return [
        'schema' => 1, 'issuedAt' => $today->format('c'), 'date' => $today->format('Y-m-d'),
        'trainingThrough' => $last, 'trainingDays' => 42, 'forecasts' => $forecasts,
        'baseline' => 'holiday-v2', 'candidate' => 'astra-dated-v3',
        'observed' => ['d' => $last, 'n' => $actual, 's' => $s],
    ];
}

$root = sys_get_temp_dir() . '/shadow-' . bin2hex(random_bytes(6));
mkdir("$root/forecast-history", 0700, true);
$start = new DateTimeImmutable('2027-03-22 06:15', new DateTimeZone('Europe/Zurich'));
try {
    $pair = shadowFixture($start);
    foreach ([
        ['trainingThrough' => $pair['date']],
        ['forecasts' => [0 => ['date' => $pair['date']]]],
        ['forecasts' => [1 => ['v3' => ['n' => [0 => 900]]]]],
        ['forecasts' => [4 => ['lead' => 7]]],
        ['observed' => ['d' => $pair['date']]],
    ] as $change) {
        try {
            ForecastShadow::run($root, array_replace_recursive($pair, $change), $start);
            throw new LogicException('Accepted invalid shadow forecast');
        } catch (RuntimeException $expected) {
            assertShadow(!is_file("$root/forecast-shadow/2027-03-22.json"), 'Invalid input must be retryable');
        }
    }
    for ($i = 0; $i <= 7; $i++) {
        $date = $start->modify("+$i days");
        $p = shadowFixture($date);
        $day = $p['date'];
        $peak = ['peakMin' => 3, 'busyMin' => 5, 'peakHour' => 3];
        if ($i === 3) {
            $p['observed']['n'] = array_merge(array_fill(0, 7, null), array_fill(0, 17, 4));
        }
        $capture = [
            'schema' => 1, 'capturedAt' => $date->format('c'), 'generated' => $start->format('c'),
            'modelVersion' => 'holiday-v2', 'observed' => $p['observed'],
            'days' => [['date' => $p['forecasts'][0]['date'], 'north' => $peak, 'south' => $peak]],
        ];
        if ($i !== 4) {
            file_put_contents("$root/forecast-history/$day.json", json_encode($capture));
        }
        $status = ForecastShadow::run($root, $p, $date);
        assertShadow($status['created'] && ($status['capturedAt'] === null) === ($i === 4), 'Daily archive check');
        if ($i < 7) {
            assertShadow(!$status['weeks'] && $status['nextReport'] === '2027-03-29', 'No partial week');
        }
        $later = $date->modify('+1 hour');
        $retry = ForecastShadow::run($root, shadowFixture($later), $later);
        assertShadow(!$retry['created'] && $retry['issuedAt'] === $p['issuedAt'], 'Immutable first issue');
    }
    $week = $status['weeks'][0];
    assertShadow($week === $retry['weeks'][0] && $week['end'] === '2027-03-28', 'One report across DST and retries');
    assertShadow($week['fallbackDays'] === 1, 'Collector gap uses the original API observation');
    assertShadow($week['coverage']['d1'] === ['noPair' => 1, 'noObservation' => 1, 'scored' => 5], 'Matched target days');
    assertShadow($week['coverage']['d3']['scored'] === 4 && $week['coverage']['d30']['scored'] === 0, 'Exact lead times');
    $south = $week['scores']['d1']['all']['southbound'];
    assertShadow($south['v2']['hours'] === 115 && $south['v2']['hourlyMaeMin'] == 6
        && $south['v3']['peakMaeMin'] == 3, 'Mask absent hours, including peaks');
    assertShadow($south['v2']['missedJams'] === 5 && $south['v3']['recall'] == 1, 'Queue detection');
    assertShadow($week['scores']['d1']['school']['northbound']['v2']['precision'] === null, 'Undefined precision');
    assertShadow($week['scores']['d1']['easter']['southbound'] === $south, 'Holiday slices');
    assertShadow(!isset($week['scores']['d1']['may1']), 'Absent event is not a zero');
    $late = $start->modify('+15 days');
    $catchup = ForecastShadow::run($root, shadowFixture($late), $late);
    assertShadow($catchup['weeks'][0]['start'] === '2027-03-29', 'Missed Monday catch-up');
    file_put_contents("$root/forecast-history/2027-04-06.json", json_encode($capture));
    try {
        ForecastShadow::run($root, shadowFixture($late), $late);
        throw new LogicException('Mismatched V2 snapshot accepted');
    } catch (RuntimeException $e) {
        assertShadow(str_contains($e->getMessage(), 'V2 archive'), 'Verify source capture date');
    }
    echo "Daily shadow archives and weekly paired evaluation passed.\n";
} finally {
    foreach (['forecast-history', 'forecast-shadow', 'forecast-reports'] as $dir) {
        foreach (glob("$root/$dir/*") as $file) {
            unlink($file);
        }
        if (is_dir("$root/$dir")) {
            rmdir("$root/$dir");
        }
    }
    rmdir($root);
}
