<?php
declare(strict_types=1);
ini_set('display_errors', '0');
error_reporting(0);

header('X-Content-Type-Options: nosniff');
header('Content-Type: application/json; charset=utf-8');

function sync_error(int $code, string $msg): never {
    http_response_code($code);
    echo json_encode(['ok' => false, 'error' => $msg], JSON_UNESCAPED_UNICODE);
    exit;
}

$cfgPath = __DIR__ . '/config.php';
if (!is_file($cfgPath)) sync_error(503, 'api/config.php belum ada.');
$cfg = require $cfgPath;

if (empty($cfg['sync_enabled'])) {
    sync_error(403, 'Sinkronisasi dinonaktifkan secara bawaan.');
}

$expectedHash = strtolower((string)($cfg['sync_token_sha256'] ?? ''));
$providedToken = (string)($_SERVER['HTTP_X_SYNC_TOKEN'] ?? '');
if (strlen($expectedHash) !== 64 || $providedToken === '' || !hash_equals($expectedHash, hash('sha256', $providedToken))) {
    sync_error(401, 'Token sinkronisasi tidak valid.');
}

$name = (string)($_GET['name'] ?? '');
$allowedNames = ['journal', 'signals', 'settings', 'watchlist', 'strategyProfiles'];
if (!in_array($name, $allowedNames, true)) {
    sync_error(400, 'Nama blob tidak diizinkan (kunci API/token MT5 tidak pernah disinkronkan).');
}

try {
    $pdo = new PDO(
        (string)$cfg['db']['dsn'],
        (string)$cfg['db']['user'],
        (string)$cfg['db']['pass'],
        [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]
    );
} catch (Throwable) {
    sync_error(500, 'Gagal terhubung ke database MySQL.');
}

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if ($method === 'GET') {
    $stmt = $pdo->prepare('SELECT name, body, updated_at FROM kv WHERE name = :n LIMIT 1');
    $stmt->execute([':n' => $name]);
    $row = $stmt->fetch();
    if (!$row) {
        echo json_encode(['ok' => true, 'found' => false, 'name' => $name]);
        exit;
    }
    echo json_encode([
        'ok' => true,
        'found' => true,
        'name' => $row['name'],
        'updated_at' => (int)$row['updated_at'],
        'body' => json_decode((string)$row['body'], true),
    ], JSON_UNESCAPED_UNICODE);
    exit;
}

if ($method === 'PUT') {
    $raw = file_get_contents('php://input');
    if ($raw === false || strlen($raw) > 1048576) {
        sync_error(413, 'Ukuran data melebihi batas 1 MB.');
    }
    $payload = json_decode($raw, true);
    if (!is_array($payload) || !isset($payload['body'], $payload['updated_at'])) {
        sync_error(400, 'Payload JSON harus memuat body dan updated_at.');
    }
    $clientTs = (int)$payload['updated_at'];
    $chk = $pdo->prepare('SELECT updated_at FROM kv WHERE name = :n LIMIT 1');
    $chk->execute([':n' => $name]);
    $existing = $chk->fetch();
    if ($existing && (int)$existing['updated_at'] > $clientTs) {
        echo json_encode(['ok' => false, 'conflict' => true, 'server_updated_at' => (int)$existing['updated_at']]);
        exit;
    }
    $jsonBody = json_encode($payload['body'], JSON_UNESCAPED_UNICODE);
    $stmt = $pdo->prepare(
        'INSERT INTO kv (name, body, updated_at) VALUES (:n, :b, :u)
         ON DUPLICATE KEY UPDATE body = VALUES(body), updated_at = VALUES(updated_at)'
    );
    $stmt->execute([':n' => $name, ':b' => $jsonBody, ':u' => $clientTs]);
    echo json_encode(['ok' => true, 'name' => $name, 'updated_at' => $clientTs]);
    exit;
}

sync_error(405, 'Metode tidak didukung.');
