<?php
declare(strict_types=1);
ini_set('display_errors', '0');
error_reporting(0);

header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');

function json_error(int $status, string $message): never {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['ok' => false, 'error' => $message], JSON_UNESCAPED_UNICODE);
    exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') {
    json_error(405, 'Hanya metode GET yang diizinkan.');
}

$cfgPath = __DIR__ . '/config.php';
if (!is_file($cfgPath)) {
    json_error(503, 'api/config.php belum dikonfigurasi (salin dari config.sample.php).');
}
$cfg = require $cfgPath;
$expectedToken = (string)($cfg['proxy_token'] ?? '');
$providedToken = (string)($_SERVER['HTTP_X_MT_TOKEN'] ?? '');
if ($expectedToken === '' || $expectedToken === 'GANTI_DENGAN_TOKEN_ACAK_MIN_32_KARAKTER' || !hash_equals($expectedToken, $providedToken)) {
    json_error(401, 'Token proxy tidak valid.');
}

// Periksa IP publik (blokir privat, loopback, link-local, reserved)
function is_public_ip(string $ip): bool {
    return filter_var(
        $ip,
        FILTER_VALIDATE_IP,
        FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE
    ) !== false;
}

function validate_https_public_url(string $url): array {
    $parts = parse_url($url);
    if (!$parts || strtolower((string)($parts['scheme'] ?? '')) !== 'https') {
        return ['ok' => false, 'error' => 'Hanya protokol HTTPS yang diizinkan.'];
    }
    $host = strtolower((string)($parts['host'] ?? ''));
    if ($host === '' || $host === 'localhost') {
        return ['ok' => false, 'error' => 'Host tidak diizinkan.'];
    }
    if (filter_var($host, FILTER_VALIDATE_IP)) {
        if (!is_public_ip($host)) return ['ok' => false, 'error' => 'Alamat IP privat/lokal ditolak.'];
    } else {
        $records = @dns_get_record($host, DNS_A + DNS_AAAA);
        if (!$records || count($records) === 0) {
            return ['ok' => false, 'error' => 'Resolusi DNS gagal.'];
        }
        foreach ($records as $r) {
            $ip = $r['ip'] ?? ($r['ipv6'] ?? '');
            if ($ip !== '' && !is_public_ip($ip)) {
                return ['ok' => false, 'error' => 'Host mengarah ke IP privat/lokal/terlarang.'];
            }
        }
    }
    return ['ok' => true, 'host' => $host, 'path' => (string)($parts['path'] ?? '/')];
}

// Batas laju per IP
$cacheDir = __DIR__ . '/cache';
if (!is_dir($cacheDir)) @mkdir($cacheDir, 0755, true);

$clientIp = preg_replace('/[^a-fA-F0-9:.]/', '', (string)($_SERVER['REMOTE_ADDR'] ?? '0.0.0.0'));
$rateFile = $cacheDir . '/rl_' . sha1($clientIp) . '.json';
$now = time();
$limitPerMin = (int)($cfg['rate_limit_per_min'] ?? 60);
$hits = [];
if (is_file($rateFile)) {
    $raw = @file_get_contents($rateFile);
    $decoded = $raw ? json_decode($raw, true) : [];
    if (is_array($decoded)) {
        $hits = array_values(array_filter($decoded, fn($t) => is_int($t) && ($now - $t) < 60));
    }
}
if (count($hits) >= $limitPerMin) {
    json_error(429, 'Batas laju proxy tercapai. Coba lagi sebentar.');
}
$hits[] = $now;
@file_put_contents($rateFile, json_encode($hits), LOCK_EX);

// Tentukan target URL dari allowlist ketat
$source = (string)($_GET['source'] ?? '');
$allow = $cfg['allowlist'] ?? [];
$targetUrl = '';
$ttl = 300;
$acceptMime = ['application/json', 'application/xml', 'text/xml', 'application/rss+xml', 'application/atom+xml', 'text/plain'];

if ($source === 'calendar') {
    $targetUrl = (string)($allow['calendar']['url'] ?? '');
    $ttl = (int)($allow['calendar']['ttl'] ?? 1800);
    $acceptMime = $allow['calendar']['mime'] ?? ['application/json'];
} elseif ($source === 'rss') {
    $reqUrl = (string)($_GET['url'] ?? '');
    $chk = validate_https_public_url($reqUrl);
    if (!$chk['ok']) json_error(403, $chk['error']);
    $rssHosts = $allow['rss_hosts'] ?? [];
    $prefixes = $rssHosts[$chk['host']] ?? null;
    if (!is_array($prefixes)) json_error(403, 'Host RSS tidak terdaftar di allowlist.');
    $okPath = false;
    foreach ($prefixes as $pf) {
        if (str_starts_with($chk['path'], $pf)) { $okPath = true; break; }
    }
    if (!$okPath) json_error(403, 'Jalur RSS tidak diizinkan.');
    $targetUrl = $reqUrl;
    $ttl = (int)($allow['rss_ttl'] ?? 300);
} elseif ($source === 'fred') {
    $seriesId = (string)($_GET['series_id'] ?? '');
    if (!preg_match('/^[A-Z0-9_]{2,24}$/', $seriesId)) {
        json_error(400, 'ID seri FRED tidak valid.');
    }
    $upKey = trim((string)($_SERVER['HTTP_X_UPSTREAM_KEY'] ?? ''));
    if ($upKey === '' || !preg_match('/^[A-Za-z0-9]{16,64}$/', $upKey)) {
        json_error(400, 'Header X-Upstream-Key FRED diperlukan.');
    }
    $targetUrl = 'https://api.stlouisfed.org/fred/series/observations?series_id=' . rawurlencode($seriesId)
        . '&file_type=json&sort_order=desc&limit=24&api_key=' . rawurlencode($upKey);
    $ttl = (int)($allow['fred_ttl'] ?? 21600);
    $acceptMime = ['application/json'];
} else {
    json_error(400, 'Parameter source tidak dikenal.');
}

if ($targetUrl === '') json_error(400, 'Target URL kosong.');

$urlCheck = validate_https_public_url($targetUrl);
if (!$urlCheck['ok']) json_error(403, $urlCheck['error']);

// Cache kunci aman (jangan masukkan kunci API FRED ke nama file mentah — hash SHA-256)
$cacheKey = sha1($source . '|' . preg_replace('/api_key=[^&]+/', 'api_key=REDACTED', $targetUrl));
$cacheFile = $cacheDir . '/c_' . $cacheKey . '.cache';
$metaFile = $cacheFile . '.meta';

if (is_file($cacheFile) && is_file($metaFile) && ($now - filemtime($cacheFile)) < $ttl) {
    $meta = json_decode((string)@file_get_contents($metaFile), true);
    header('Content-Type: ' . ($meta['ct'] ?? 'application/json; charset=utf-8'));
    header('X-MT-Cache: HIT');
    readfile($cacheFile);
    exit;
}

// Pembersihan ringan berkas cache lama (> 2 hari)
if (mt_rand(1, 20) === 1) {
    foreach (glob($cacheDir . '/*') ?: [] as $f) {
        if (is_file($f) && ($now - filemtime($f)) > 172800) @unlink($f);
    }
}

$maxBytes = 1572864; // 1.5 MB
$ch = curl_init($targetUrl);
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_FOLLOWLOCATION => false, // Jangan ikuti redirect (cegah SSRF bypass)
    CURLOPT_TIMEOUT => 8,
    CURLOPT_CONNECTTIMEOUT => 5,
    CURLOPT_SSL_VERIFYPEER => true,
    CURLOPT_SSL_VERIFYHOST => 2,
    CURLOPT_USERAGENT => 'MadiTradeWebProxy/1.0',
    CURLOPT_WRITEFUNCTION => function ($ch, $chunk) use (&$body, $maxBytes) {
        if (strlen($body ?? '') + strlen($chunk) > $maxBytes) return 0;
        $body = ($body ?? '') . $chunk;
        return strlen($chunk);
    },
]);

$body = '';
$ok = curl_exec($ch);
$httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
$contentType = strtolower((string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE));
curl_close($ch);

if ($ok === false || $httpCode < 200 || $httpCode >= 300) {
    json_error(502, 'Sumber hulu gagal merespons (HTTP ' . $httpCode . ').');
}

$mimeOk = false;
foreach ($acceptMime as $m) {
    if (str_contains($contentType, $m)) { $mimeOk = true; break; }
}
if (!$mimeOk) {
    json_error(502, 'Tipe konten dari sumber hulu tidak diizinkan.');
}

$outCt = $contentType !== '' ? $contentType : 'application/json; charset=utf-8';
@file_put_contents($cacheFile, $body, LOCK_EX);
@file_put_contents($metaFile, json_encode(['ct' => $outCt, 'ts' => $now]), LOCK_EX);

header('Content-Type: ' . $outCt);
header('X-MT-Cache: MISS');
echo $body;
