<?php

declare(strict_types=1);

/** Private, append-only forecast pairs and completed Swiss calendar weeks. */
final class ForecastShadow
{
    private const LEADS = [1, 3, 7, 14, 30];
    private const PORTALS = ['n' => 'southbound', 's' => 'northbound'];

    private static function check(bool $ok, string $message): void
    {
        if (!$ok) {
            throw new RuntimeException($message);
        }
    }

    private static function read(string $path): array
    {
        return json_decode((string) file_get_contents($path), true, 32, JSON_THROW_ON_ERROR);
    }

    private static function save(string $file, array $value): void
    {
        $json = json_encode($value, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION);
        $tmp = $file . '.tmp';
        try {
            self::check(file_put_contents($tmp, $json) === strlen($json) && rename($tmp, $file), 'Archive write failed');
        } finally {
            if (is_file($tmp)) {
                unlink($tmp);
            }
        }
    }

    private static function instant(string $stamp): DateTimeImmutable
    {
        self::check((bool) preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/D', $stamp),
            'Invalid timestamp');
        $instant = new DateTimeImmutable($stamp);
        self::check(empty(DateTimeImmutable::getLastErrors()['warning_count']), 'Invalid calendar timestamp');
        return $instant->setTimezone(new DateTimeZone('Europe/Zurich'));
    }

    private static function verifyPair(array $pair, DateTimeImmutable $date): void
    {
        $issued = self::instant($pair['issuedAt'] ?? '');
        self::check(($pair['schema'] ?? null) === 1 && $pair['baseline'] === 'holiday-v2'
            && $pair['candidate'] === 'astra-dated-v3' && $pair['date'] === $date->format('Y-m-d')
            && $issued->format('Y-m-d') === $pair['date'] && $pair['trainingDays'] >= 14
            && in_array($pair['trainingThrough'], [$date->modify('-1 day')->format('Y-m-d'),
                $date->modify('-2 days')->format('Y-m-d')], true)
            && array_column($pair['forecasts'], 'lead') === self::LEADS, 'Invalid forecast origin or leads');
        self::verifyObservation($pair['observed'], $date);
        foreach ($pair['forecasts'] as $row) {
            $factor = $row['factor'];
            self::check($row['date'] === $date->modify('+' . $row['lead'] . ' days')->format('Y-m-d')
                && is_numeric($factor) && $factor >= .85 && $factor <= 1.15
                && is_bool($row['school']) && is_bool($row['may1']) && is_bool($row['easter']), 'Invalid forecast target');
            foreach (self::PORTALS as $portal => $_) {
                $a = $row['v2'][$portal];
                $b = $row['v3'][$portal];
                self::check(array_is_list($a) && array_is_list($b) && count($a) === 24 && count($b) === 24, 'Missing hours');
                foreach ($a as $h => $v) {
                    self::check(is_int($v) && $v >= 0 && is_int($b[$h]) && $b[$h] >= 0
                        && abs($v * $factor - $b[$h]) <= .500000001, 'Invalid paired wait');
                }
            }
        }
    }

    /** The collector stores yesterday's outcomes in today's V2 snapshot. */
    private static function capture(string $root, DateTimeImmutable $date): ?array
    {
        $day = $date->format('Y-m-d');
        $path = "$root/forecast-history/$day.json";
        if (!is_file($path)) {
            return null;
        }
        $a = self::read($path);
        $captured = self::instant($a['capturedAt']);
        self::check($a['schema'] === 1 && $a['modelVersion'] === 'holiday-v2'
            && $captured->format('Y-m-d') === $day && self::instant($a['generated']) <= $captured
            && !empty($a['days']), 'Invalid V2 archive metadata for ' . $day);
        foreach ($a['days'] as $i => $row) {
            self::check($row['date'] === $date->modify('+' . ($i + 1) . ' days')->format('Y-m-d'),
                'Unexpected V2 target date');
            foreach (['north', 'south'] as $portal) {
                $v = $row[$portal];
                self::check(is_int($v['peakMin']) && $v['peakMin'] >= 0 && is_int($v['busyMin'])
                    && $v['busyMin'] >= $v['peakMin'] && ($v['peakHour'] === null ||
                        (is_int($v['peakHour']) && $v['peakHour'] >= 0 && $v['peakHour'] < 24)), 'Invalid V2 peak');
            }
        }
        self::verifyObservation($a['observed'], $date);
        return $a;
    }

    private static function verifyObservation(?array $obs, DateTimeImmutable $date): void
    {
        if ($obs !== null) {
            self::check($obs['d'] === $date->modify('-1 day')->format('Y-m-d'), 'Wrong observation date');
            foreach (self::PORTALS as $portal => $_) {
                self::check(array_is_list($obs[$portal]) && count($obs[$portal]) === 24, 'Invalid observation shape');
                foreach ($obs[$portal] as $km) {
                    self::check($km === null || ((is_float($km) || is_int($km)) && is_finite($km) && $km >= 0),
                        'Invalid queue length');
                }
            }
        }
    }

    public static function run(string $root, array $incoming, DateTimeImmutable $now): array
    {
        $today = $now->setTimezone(new DateTimeZone('Europe/Zurich'))->setTime(0, 0);
        $date = $today->format('Y-m-d');
        self::verifyPair($incoming, $today);
        self::check(self::instant($incoming['issuedAt']) <= $now->modify('+1 minute'), 'Future forecast issue time');
        foreach (['forecast-shadow', 'forecast-reports'] as $dir) {
            $path = "$root/$dir";
            self::check(is_dir($path) || mkdir($path, 0700, true) || is_dir($path), 'Cannot create archive');
        }
        $lock = fopen("$root/forecast-shadow/run.lock", 'c');
        self::check($lock !== false && flock($lock, LOCK_EX), 'Cannot lock shadow archive');
        try {
            $file = "$root/forecast-shadow/$date.json";
            $created = !is_file($file);
            if ($created) {
                self::save($file, $incoming);
            }
            $pair = self::read($file);
            self::verifyPair($pair, $today);
            $archive = self::capture($root, $today);
            // Missing collector data must be reported, without stopping the
            // independent daily pair or losing the weekly comparison.
            $status = [
                'date' => $date, 'created' => $created, 'issuedAt' => $pair['issuedAt'],
                'trainingThrough' => $pair['trainingThrough'], 'leads' => self::LEADS,
                'capturedAt' => $archive['capturedAt'] ?? null, 'build' => $archive['generated'] ?? null,
                'futurePeaks' => count($archive['days'] ?? []), 'observed' => $archive['observed']['d'] ?? null,
                'weeks' => [],
            ];
            // Catch up after a missed Monday. Repeated runs never issue or score a day twice.
            $files = glob("$root/forecast-shadow/????-??-??.json");
            $first = new DateTimeImmutable(basename($files[0], '.json'), $today->getTimezone());
            $week = $first->modify('monday this week');
            $current = $today->modify('monday this week');
            for (; $week < $current; $week = $week->modify('+7 days')) {
                $start = $week->format('Y-m-d');
                $report = "$root/forecast-reports/$start.json";
                if (!is_file($report)) {
                    $result = self::weekly($root, $week);
                    self::save($report, $result);
                    $status['weeks'][] = $result;
                } elseif ($week == $current->modify('-7 days') && $today == $current) {
                    $status['weeks'][] = self::read($report);
                }
            }
            $status['nextReport'] = $current->modify('+7 days')->format('Y-m-d');
            return $status;
        } finally {
            fclose($lock);
        }
    }

    private static function weekly(string $root, DateTimeImmutable $week): array
    {
        $rows = [];
        $coverage = [];
        $fallbackDays = 0;
        for ($i = 0; $i < 7; $i++) {
            $target = $week->modify("+$i days");
            $next = $target->modify('+1 day');
            $obs = self::capture($root, $next)['observed'] ?? null;
            $backup = "$root/forecast-shadow/" . $next->format('Y-m-d') . '.json';
            if ($obs === null && is_file($backup)) {
                $record = self::read($backup);
                self::verifyPair($record, $next);
                $obs = $record['observed'];
                if ($obs !== null) {
                    $fallbackDays++;
                }
            }
            foreach (self::LEADS as $j => $lead) {
                $key = 'd' . $lead;
                $coverage[$key] ??= ['noPair' => 0, 'noObservation' => 0, 'scored' => 0];
                $origin = $target->modify("-$lead days");
                $path = "$root/forecast-shadow/" . $origin->format('Y-m-d') . '.json';
                if (!is_file($path)) {
                    $coverage[$key]['noPair']++;
                    continue;
                }
                $pair = self::read($path);
                self::verifyPair($pair, $origin);
                $day = $pair['forecasts'][$j];
                $actual = [];
                foreach (self::PORTALS as $portal => $_) {
                    $actual[$portal] = array_filter($obs[$portal] ?? [], static fn ($x) => $x !== null);
                }
                if (min(count($actual['n']), count($actual['s'])) < 18) {
                    $coverage[$key]['noObservation']++;
                    continue;
                }
                $coverage[$key]['scored']++;
                $groups = ['all'];
                foreach (['school', 'easter', 'may1'] as $tag) {
                    if ($day[$tag]) {
                        $groups[] = $tag;
                    }
                }
                foreach ($groups as $group) {
                    foreach (self::PORTALS as $portal => $direction) {
                        foreach (['v2', 'v3'] as $model) {
                            $rows[$key][$group][$direction][$model][] = self::errors(
                                $actual[$portal], $day[$model][$portal]
                            );
                        }
                    }
                }
            }
        }
        $scores = [];
        foreach ($rows as $key => $groups) {
            foreach ($groups as $group => $directions) {
                foreach ($directions as $direction => $samples) {
                    $scores[$key][$group][$direction] = [
                        'v2' => self::stats($samples['v2']), 'v3' => self::stats($samples['v3']),
                    ];
                }
            }
        }
        return ['schema' => 1, 'start' => $week->format('Y-m-d'), 'end' => $week->modify('+6 days')->format('Y-m-d'),
            'coverage' => $coverage, 'fallbackDays' => $fallbackDays, 'scores' => $scores];
    }

    private static function errors(array $actual, array $forecast): array
    {
        // A missing hour is excluded from both forecasts and the measured peak.
        $peak = max($actual) * 10;
        $matched = array_intersect_key($forecast, $actual);
        $predicted = max($matched);
        $absolute = 0;
        foreach ($actual as $h => $km) {
            $absolute += abs($matched[$h] - $km * 10);
        }
        return [
            'hours' => count($actual), 'absolute' => $absolute, 'peak' => abs($predicted - $peak),
            'jam' => (int) ($peak >= 35), 'predicted' => (int) ($predicted >= 35),
            'hit' => (int) ($predicted >= 35 && $peak >= 35),
        ];
    }

    private static function stats(array $rows): array
    {
        $sum = static fn ($field) => array_sum(array_column($rows, $field));
        $hours = $sum('hours');
        $hits = $sum('hit');
        return [
            'days' => count($rows), 'hours' => $hours,
            'hourlyMaeMin' => round($sum('absolute') / $hours, 3),
            'peakMaeMin' => round($sum('peak') / count($rows), 3),
            'missedJams' => $sum('jam') - $hits, 'actualJams' => $sum('jam'),
            'precision' => $sum('predicted') ? round($hits / $sum('predicted'), 3) : null,
            'recall' => $sum('jam') ? round($hits / $sum('jam'), 3) : null,
        ];
    }
}
