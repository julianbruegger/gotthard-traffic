<?php

declare(strict_types=1);

/**
 * Per-day hourly queue aggregate that the site's forecast model learns from.
 *
 * PHP port of site/scripts/build-observed-days.mjs: it condenses the raw
 * gotthard_snapshots rows (one reading every ~3 min) into the mean queue
 * length (km) per Swiss-local hour for every recorded day, after cleaning:
 *
 *  1. Stale reports: a <= 1 km reading that has not changed for more than
 *     STALE_AFTER_SEC is zeroed (ASTRA leaves such messages active overnight).
 *  2. Incident closures (anything but planned "Baustelle" roadworks) are
 *     excluded; their queues are real but random.
 *  3. Correct isolated queue spikes using nearby readings on both sides.
 *
 * Each reading is assigned to the NEAREST full hour (hour h covers
 * h-0:30 .. h+0:29), matching how forecast.ts samples its hourly profiles.
 */
final class ObservedDays
{
    private const STALE_AFTER_SEC = 120 * 60;
    private const STALE_MAX_KM    = 1.0;
    private const MAX_GAP_SEC     = 30 * 60;
    private const NEIGHBOUR_SEC   = 10 * 60;
    private const MIN_READINGS_PER_HOUR = 5;
    private const MIN_HOURS_PER_DAY     = 18;

    /** Keep only the raw neighbours. A correction must never influence the next reading. */
    private static function windows(iterable $rows): Generator
    {
        $utc = new DateTimeZone('UTC');
        $prev = $current = null;
        foreach ($rows as $r) {
            $next = [
                't'      => (new DateTimeImmutable((string) $r['fetched_at'], $utc))->getTimestamp(),
                'status' => $r['tunnel_status'] ?? null,
                'reason' => (string) ($r['closure_reason'] ?? ''),
                'N'      => (float) ($r['north_queue_km'] ?? 0),
                'S'      => (float) ($r['south_queue_km'] ?? 0),
            ];
            if ($current !== null) {
                yield [$prev, $current, $next];
            }
            $prev = $current;
            $current = $next;
        }
        if ($current !== null) {
            yield [$prev, $current, null];
        }
    }

    /**
     * @param iterable<array<string, mixed>> $rows UTC snapshots. Streams must be oldest first.
     * @return array{meta: array<string, mixed>, days: array<int, array<string, mixed>>}
     */
    public static function build(iterable $rows): array
    {
        if (is_array($rows)) {
            usort($rows, static fn (array $a, array $b): int => $a['fetched_at'] <=> $b['fetched_at']);
        }
        $zurich = new DateTimeZone('Europe/Zurich');
        $cursor = new DateTime('@0');
        $cursor->setTimezone($zurich);

        $acc = [];
        $incidentExcluded = $staleZeroed = $spikes = $count = 0;
        $first = $last = null;
        $since = [];
        foreach (self::windows($rows) as [$prev, $r, $next]) {
            $count++;
            $first ??= $r['t'];
            $last = $r['t'];
            foreach (['N', 'S'] as $dir) {
                if (!$prev || $prev[$dir] !== $r[$dir] || $r['t'] - $prev['t'] > self::MAX_GAP_SEC) {
                    $since[$dir] = $r['t'];
                }
                if ($r[$dir] <= 0) {
                    continue;
                }
                if ($r[$dir] <= self::STALE_MAX_KM && $r['t'] - $since[$dir] > self::STALE_AFTER_SEC) {
                    $r[$dir] = 0.0;
                    $staleZeroed++;
                } elseif ($prev && $next && $r['t'] - $prev['t'] <= self::NEIGHBOUR_SEC
                    && $next['t'] - $r['t'] <= self::NEIGHBOUR_SEC) {
                    $adjacent = max($prev[$dir], $next[$dir]);
                    if ($adjacent === 0.0 || $r[$dir] - $adjacent >= 10) {
                        $r[$dir] = $adjacent;
                        $spikes++;
                    }
                }
            }
            $isIncident = $r['status'] === 'closed' && $r['reason'] !== '' && stripos($r['reason'], 'baustelle') === false;
            if ($isIncident) {
                $incidentExcluded++;
                continue;
            }
            $cursor->setTimestamp($r['t'] + 1800);
            [$day, $hour] = explode(' ', $cursor->format('Y-m-d G'));
            $hour = (int) $hour;
            if (!isset($acc[$day])) {
                $acc[$day] = ['N' => array_fill(0, 24, 0.0), 'S' => array_fill(0, 24, 0.0), 'n' => array_fill(0, 24, 0)];
            }
            $acc[$day]['N'][$hour] += $r['N'];
            $acc[$day]['S'][$hour] += $r['S'];
            $acc[$day]['n'][$hour]++;
        }
        ksort($acc);

        // The latest bucket is still open. Do not train on a partial evening
        // just because the day has reached MIN_HOURS_PER_DAY.
        $openDay = $last !== null ? $cursor->setTimestamp($last + 1800)->format('Y-m-d') : null;
        $days = [];
        foreach ($acc as $day => $v) {
            if ($day === $openDay) {
                continue;
            }
            $hourly = static function (string $dir) use ($v): array {
                $out = [];
                foreach ($v['n'] as $h => $cnt) {
                    $out[] = $cnt >= self::MIN_READINGS_PER_HOUR ? round($v[$dir][$h] / $cnt, 2) : null;
                }
                return $out;
            };
            $n = $hourly('N');
            if (count(array_filter($n, static fn ($x): bool => $x !== null)) < self::MIN_HOURS_PER_DAY) {
                continue;
            }
            $days[] = ['d' => (string) $day, 'n' => $n, 's' => $hourly('S')];
        }

        return [
            'meta' => [
                'generatedAt'              => gmdate('c'),
                'source'                   => 'gotthard_snapshots (ASTRA DATEX II via opentransportdata.swiss), built live by api/observed.php',
                'firstReading'             => $count ? gmdate('c', $first) : null,
                'lastReading'              => $count ? gmdate('c', $last) : null,
                'readings'                 => $count,
                'staleReadingsZeroed'      => $staleZeroed,
                'spikesCorrected'          => $spikes,
                'incidentReadingsExcluded' => $incidentExcluded,
                'note'                     => 'Mean queue km per Swiss-local hour (nearest-hour buckets). n = Nordportal Göschenen (southbound), s = Südportal Airolo (northbound). null = too few readings.',
            ],
            'days' => $days,
        ];
    }
}
