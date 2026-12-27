<?php

declare(strict_types=1);

require_once __DIR__ . '/ObservedDays.php';

/** Daily samples of the deployed forecast-days.json, taken under the collector's lock. */
final class ForecastHistory
{
    /**
     * The callback reads the last three days of snapshots only on the first run
     * of a Swiss day. Include yesterday's cleaned observations before retention
     * can thin the source. Neither raw database rows nor request data are saved.
     *
     * @param callable(): iterable $readRows
     */
    public static function capture(
        string $tableFile,
        string $directory,
        DateTimeImmutable $now,
        callable $readRows
    ): bool {
        $local = $now->setTimezone(new DateTimeZone('Europe/Zurich'));
        $today = $local->format('Y-m-d');
        $file = $directory . '/' . $today . '.json';
        if (is_file($file) || !is_file($tableFile)) {
            return false;
        }

        $table = json_decode((string) file_get_contents($tableFile), true, 32, JSON_THROW_ON_ERROR);
        $generated = $table['generated'] ?? '';
        if (($table['timezone'] ?? '') !== 'Europe/Zurich' || !is_array($table['days'] ?? null)
            || !is_string($generated) || !preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/D', $generated)
            || new DateTimeImmutable($generated) > $now || !empty(DateTimeImmutable::getLastErrors()['warning_count'])) {
            throw new RuntimeException('Invalid forecast build metadata');
        }

        $forecasts = [];
        foreach ($table['days'] as $row) {
            $date = $row['date'] ?? '';
            if (!is_string($date) || !preg_match('/^(\d{4})-(\d\d)-(\d\d)$/D', $date, $m)
                || !checkdate((int) $m[2], (int) $m[3], (int) $m[1]) || isset($forecasts[$date])) {
                throw new RuntimeException('Invalid or duplicate target date');
            }
            if ($date <= $today) {
                continue;
            }
            $forecasts[$date] = [
                'date' => $date,
                'north' => self::peak($row['north']),
                'south' => self::peak($row['south']),
                'holiday' => $row['holiday']['en'] ?? null,
                'schoolHoliday' => $row['schoolHoliday'] ?? null,
                'confidence' => $row['confidence'] ?? null,
            ];
        }
        if (!$forecasts) {
            return false; // Allow a later deploy to supply a fresh table today.
        }

        $observed = null;
        $yesterday = $local->modify('-1 day')->format('Y-m-d');
        foreach (ObservedDays::build($readRows())['days'] as $day) {
            if ($day['d'] === $yesterday) {
                $observed = $day;
            }
        }
        $json = json_encode([
            'schema' => 1,
            'capturedAt' => $now->format(DateTimeInterface::RFC3339_EXTENDED),
            'generated' => $generated,
            'modelVersion' => $table['modelVersion'] ?? 'unversioned',
            'days' => array_values($forecasts),
            'observed' => $observed,
        ], JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);

        if (!is_dir($directory) && !mkdir($directory, 0700, true) && !is_dir($directory)) {
            throw new RuntimeException('Unable to create forecast archive');
        }
        // Atomic publication under fetch-traffic.php's exclusive lock.
        $tmp = $file . '.tmp';
        try {
            if (file_put_contents($tmp, $json) !== strlen($json) || !rename($tmp, $file)) {
                throw new RuntimeException('Unable to save forecast archive');
            }
        } finally {
            if (is_file($tmp)) {
                unlink($tmp);
            }
        }
        return true;
    }

    private static function peak(array $portal): array
    {
        $peak = $portal['peakMin'] ?? null;
        $busy = $portal['busyMin'] ?? null;
        $hour = $portal['peakHour'] ?? null;
        if (!is_int($peak) || $peak < 0 || !is_int($busy) || $busy < $peak
            || ($hour !== null && (!is_int($hour) || $hour < 0 || $hour > 23))) {
            throw new RuntimeException('Invalid forecast peak');
        }
        return ['peakMin' => $peak, 'peakHour' => $hour, 'busyMin' => $busy];
    }
}
