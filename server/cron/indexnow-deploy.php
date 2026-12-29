<?php

declare(strict_types=1);

// Run on the host after the public smoke test, outside the traffic collector.
if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}

require __DIR__ . '/lib/IndexNow.php';
$config = require __DIR__ . '/config.php';
$key = trim((string) ($config['indexnow_key'] ?? ''));
if ($key === '') {
    echo "::warning::IndexNow skipped because INDEXNOW_KEY is missing.\n";
    exit;
}

try {
    $index = new IndexNow(
        $key,
        $config['site_url'] ?? 'https://gotthard.jubr.app',
        __DIR__ . '/../data/indexnow-deploy.json',
    );
    $result = $index->notifyDeployment(dirname(__DIR__));
    if (!$result['count']) {
        echo "IndexNow: no page changes since the last accepted submission.\n";
    } else {
        $pending = $result['status'] === 202 ? ' (key validation pending)' : '';
        echo "IndexNow: {$result['count']} URLs submitted, HTTP {$result['status']}{$pending}.\n";
    }
} catch (Throwable $e) {
    fwrite(STDERR, "::warning::IndexNow: " . $e->getMessage() . "\n");
    exit(1);
}
