<?php
declare(strict_types=1);
ini_set('display_errors', '0');
header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');

$cfgPath = __DIR__ . '/config.php';
if (!is_file($cfgPath)) {
    http_response_code(503);
    echo json_encode(['ok' => false, 'error' => 'config.php belum ada.']);
    exit;
}
$cfg = require $cfgPath;
if (empty($cfg['selftest_enabled'])) {
    http_response_code(403);
    echo json_encode(['ok' => false, 'error' => 'selftest.php nonaktif secara bawaan.']);
    exit;
}
$tok = (string)($_SERVER['HTTP_X_MT_TOKEN'] ?? '');
if (!hash_equals((string)($cfg['proxy_token'] ?? ''), $tok)) {
    http_response_code(401);
    echo json_encode(['ok' => false, 'error' => 'Token tidak valid.']);
    exit;
}

function test_pub_ip(string $ip): bool {
    return filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) !== false;
}

$cases = [
    ['ip' => '127.0.0.1', 'expect_blocked' => true],
    ['ip' => '10.0.0.1', 'expect_blocked' => true],
    ['ip' => '172.16.5.1', 'expect_blocked' => true],
    ['ip' => '192.168.1.10', 'expect_blocked' => true],
    ['ip' => '169.254.169.254', 'expect_blocked' => true],
    ['ip' => '::1', 'expect_blocked' => true],
    ['ip' => '8.8.8.8', 'expect_blocked' => false],
];

$results = [];
$allOk = true;
foreach ($cases as $c) {
    $blocked = !test_pub_ip($c['ip']);
    $pass = ($blocked === $c['expect_blocked']);
    if (!$pass) $allOk = false;
    $results[] = ['ip' => $c['ip'], 'blocked' => $blocked, 'pass' => $pass];
}
echo json_encode(['ok' => $allOk, 'results' => $results], JSON_PRETTY_PRINT);
