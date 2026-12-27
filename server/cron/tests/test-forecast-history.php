<?php

declare(strict_types=1);

require_once __DIR__ . '/../../lib/ForecastHistory.php';

function checkArchive(bool $condition, string $label): void
{
    if (!$condition) {
        throw new RuntimeException($label);
    }
}

$dir = sys_get_temp_dir() . '/forecast-history-' . bin2hex(random_bytes(6));
mkdir($dir, 0700);
$table = $dir . '/table.json';
$target = $dir . '/archive/2026-03-30.json';
// Zurich is already on 30 March. The previous day has only 23 local hours.
$now = new DateTimeImmutable('2026-03-29T22:01:00Z');
$readRows = static function () use ($now): Generator {
    for ($i = -24 * 20; $i <= 0; $i++) {
        yield [
            'fetched_at' => gmdate('Y-m-d H:i:s', $now->getTimestamp() + $i * 180),
            'north_queue_km' => 4, 'south_queue_km' => 0,
            'tunnel_status' => 'open', 'closure_reason' => 'private text',
        ];
    }
};
$day = [
    'date' => '2026-03-31',
    'north' => ['peakMin' => 60, 'peakHour' => 11, 'busyMin' => 70],
    'south' => ['peakMin' => 0, 'peakHour' => null, 'busyMin' => 15],
    'holiday' => ['en' => 'Easter holidays'], 'schoolHoliday' => true, 'confidence' => 'low',
];
$build = [
    'generated' => '2026-03-28T18:45:01.204Z', 'timezone' => 'Europe/Zurich', 'modelVersion' => 'fixture',
    'days' => [array_replace($day, ['date' => '2026-03-30']), $day],
];
$capture = static fn () => ForecastHistory::capture($table, $dir . '/archive', $now, $readRows);
try {
    checkArchive(!$capture(), 'Skip an absent deployment');
    file_put_contents($table, json_encode(array_replace($build, ['days' => [$build['days'][0]]])));
    checkArchive(!$capture(), 'No same-day forecasts');

    foreach ([
        ['generated' => '2026-03-29T22:02:00Z'], ['generated' => '2026-02-30T12:00:00Z'],
        ['days' => [$day, $day]], ['days' => [array_replace($day, ['date' => '2026-04-31'])]],
        ['days' => [array_replace_recursive($day, ['north' => ['peakHour' => 24]])]],
    ] as $invalid) {
        file_put_contents($table, json_encode(array_replace($build, $invalid)));
        try {
            $capture();
            throw new LogicException('Bad forecast accepted');
        } catch (RuntimeException $expected) {
            checkArchive(!file_exists($target), 'Bad input must allow a retry');
        }
    }
    file_put_contents($table, json_encode($build));
    checkArchive($capture(), 'Capture deployed table');
    $json = file_get_contents($target);
    $archive = json_decode($json, true, 32, JSON_THROW_ON_ERROR);
    checkArchive($archive['generated'] === $build['generated'] && $archive['modelVersion'] === 'fixture', 'Original build time and version');
    checkArchive(count($archive['days']) === 1 && $archive['days'][0]['date'] === '2026-03-31', 'Only future targets');
    checkArchive($archive['days'][0]['schoolHoliday'] && $archive['days'][0]['confidence'] === 'low', 'Forecast metadata');
    $actual = $archive['observed'];
    checkArchive($actual['d'] === '2026-03-29' && $actual['n'][2] === null && $actual['n'][3] === 4 && $actual['s'][3] === 0, 'Cleaned Swiss day across DST');
    checkArchive(!str_contains($json, 'private text') && !str_contains($json, 'fetched_at'), 'Exclude raw records');
    file_put_contents($table, 'invalid');
    checkArchive(!ForecastHistory::capture($table, $dir . '/archive', $now, static fn () => throw new LogicException('Repeated read')), 'Capture once per day');
    checkArchive(file_get_contents($target) === $json, 'Original snapshot unchanged');
    echo in_array('--fixture', $argv, true) ? $json : "Forecast history capture passed.\n";
} finally {
    foreach ([$table, $target] as $file) {
        if (is_file($file)) {
            unlink($file);
        }
    }
    if (is_dir($dir . '/archive')) {
        rmdir($dir . '/archive');
    }
    rmdir($dir);
}
