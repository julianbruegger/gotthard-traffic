<?php

declare(strict_types=1);

/** Run endpoint fixtures without a shell. Windows escapeshellarg loses quotes and newlines. */
function runPhp(string $code): string
{
    $process = proc_open([PHP_BINARY, '-d', 'display_errors=1', '-r', $code], [
        1 => ['pipe', 'w'], 2 => ['redirect', 1],
    ], $pipes);
    if (!is_resource($process)) {
        throw new RuntimeException('Failed to start PHP');
    }
    $out = stream_get_contents($pipes[1]);
    fclose($pipes[1]);
    if (proc_close($process) !== 0) {
        throw new RuntimeException("PHP fixture failed: $out");
    }
    return (string) $out;
}
