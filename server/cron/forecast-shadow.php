<?php

declare(strict_types=1);

// Run only over the deployment channel. Never return forecasts or observations.
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require_once __DIR__ . '/../lib/ForecastShadow.php';

try {
    $pair = json_decode(stream_get_contents(STDIN, 65536), true, 32, JSON_THROW_ON_ERROR);
    $result = ForecastShadow::run(__DIR__ . '/../data', $pair, new DateTimeImmutable());
    echo json_encode($result, JSON_THROW_ON_ERROR), PHP_EOL;
} catch (Throwable $e) {
    fwrite(STDERR, 'Forecast comparison failed: ' . $e->getMessage() . PHP_EOL);
    exit(1);
}
