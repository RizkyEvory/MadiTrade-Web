<?php
/**
 * Salin file ini menjadi api/config.php dan isi token acak yang kuat.
 * JANGAN unggah token contoh ke produksi dan jangan commit config.php ke repositori publik.
 */
return [
    // Token rahasia wajib dikirim di header X-MT-Token (buat 32+ karakter acak)
    'proxy_token' => 'GANTI_DENGAN_TOKEN_ACAK_MIN_32_KARAKTER',

    // Aktifkan api/selftest.php hanya saat pengujian awal (matikan kembali setelah selesai)
    'selftest_enabled' => false,

    // Daftar host + jalur yang diizinkan (ketat — tolak selain ini)
    'allowlist' => [
        'calendar' => [
            'url' => 'https://nfs.faireconomy.media/ff_calendar_thisweek.json',
            'ttl' => 1800,
            'mime' => ['application/json', 'text/plain'],
        ],
        'fred_hosts' => [
            'api.stlouisfed.org' => ['/fred/series/observations'],
        ],
        'fred_ttl' => 21600,
        'rss_hosts' => [
            'www.federalreserve.gov' => ['/feeds/'],
            // Tambahkan host & prefix jalur RSS tepercaya Anda di sini:
            // 'www.ecb.europa.eu' => ['/rss/'],
        ],
        'rss_ttl' => 300,
        'gdelt_ttl' => 60,
    ],

    // Batas laju per IP per menit
    'rate_limit_per_min' => 60,

    // Sinkronisasi MySQL opsional (bawaan NONAKTIF)
    'sync_enabled' => false,
    // Hash SHA-256 hex dari token acak 32 byte (jangan simpan token mentah di sini)
    'sync_token_sha256' => '',
    'db' => [
        'dsn' => 'mysql:host=sqlXXX.infinityfree.com;dbname=if0_XXXXXX_maditrade;charset=utf8mb4',
        'user' => 'if0_XXXXXX',
        'pass' => '',
    ],
];
