# Panduan Unggah & Deploy MadiTrade Web (InfinityFree)

MadiTrade Web adalah aplikasi **file statis murni + PHP 8.3** tanpa langkah build (tanpa `npm`, tanpa bundler, tanpa CDN). Seluruh path bersifat relatif sehingga bisa dipasang di root domain maupun di subfolder (mis. `domainanda.infinityfreeapp.com/maditrade/`).

## 1. Struktur Folder yang Diunggah ke `htdocs/`

Unggah seluruh berkas dan folder berikut ke `htdocs/` (atau subfolder pilihan Anda):

- `index.html`, `manifest.webmanifest`, `sw.js`, `.htaccess`
- `assets/` (ikon PNG/ICO/SVG & `og-image.png`)
- `css/` (`tokens.css`, `base.css`, `components.css`, `chart.css`, `layouts.css`)
- `js/` (seluruh ES modules, worker, strategi, chart, UI)
- `api/` (`proxy.php`, `sync.php`, `selftest.php`, `config.sample.php`, `schema.sql`, `.htaccess`)
- `tests/` (`index.html`, `runner.js`)

**Jangan** unggah `node_modules/`, `dist/`, `src/`, `package.json`, `vite.config.ts`, atau `tsconfig.json`.

> **Catatan Ikon:** Karena berkas ikon khusus belum dilampirkan saat pembuatan, folder `assets/` saat ini berisi ikon placeholder huruf **M** bergaya Obsidian Gold dengan nama berkas persis sesuai spesifikasi. Anda dapat menimpanya langsung dengan ikon final Anda kapan saja.

## 2. Konfigurasi Proxy PHP (`api/proxy.php`)

1. Di File Manager InfinityFree, salin `api/config.sample.php` menjadi `api/config.php`.
2. Ubah `'proxy_token'` menjadi string acak kuat (minimal 32 karakter).
3. Pastikan folder `api/cache/` dapat ditulis oleh PHP (`755`).
4. Di aplikasi web → menu **Pengaturan → Brankas Kunci**, masukkan token yang sama ke kolom **Token Proxy PHP (`X-MT-Token`)**.
5. Setelah diunggah, **periksa kembali bahwa file `.htaccess` di root dan `api/.htaccess` tidak terhapus otomatis oleh hosting**.

### Uji Filter Keamanan Proxy (Opsional)
1. Set `'selftest_enabled' => true` sementara di `api/config.php`.
2. Panggil `./api/selftest.php` dengan header `X-MT-Token: TOKEN_ANDA`.
3. Pastikan seluruh IP privat/loopback/link-local berstatus `blocked: true`.
4. Kembalikan `'selftest_enabled' => false` segera setelah selesai.

## 3. Sinkronisasi MySQL Opsional (`api/sync.php`)

Secara bawaan `sync.php` **nonaktif**. Untuk mengaktifkan:
1. Buat database MySQL di panel InfinityFree dan impor `api/schema.sql` lewat phpMyAdmin.
2. Buat token acak 32 byte, hitung hash SHA-256 hex-nya, simpan **hanya hash** di `sync_token_sha256`.
3. Isi kredensial PDO di `db` dan set `'sync_enabled' => true`.
4. Kunci API dan token MT5 **tidak pernah ikut disinkronkan**.

## 4. Koneksi Jembatan MT5 Lokal & CSP

- Jalankan `maditrade_mt5_bridge.py` di PC Windows Anda.
- Di halaman **Pengaturan → Jembatan Lokal MT5**, masukkan alamat (`http://127.0.0.1:8765`) dan token Bearer jembatan, lalu klik **Hubungkan MT5**.
- Chrome 142+ akan menampilkan izin **"Akses jaringan lokal"** — pilih Izinkan.
- **Untuk akses HP satu Wi-Fi:** ubah CSP di `.htaccess` bagian `connect-src` dengan menambahkan alamat IP persis PC jembatan (misalnya `http://192.168.1.10:8765`), karena CSP tidak mendukung wildcard di tengah IP.
- **Catatan Safari:** Safari dapat memblokir permintaan dari situs `https://` ke jembatan `http://` lokal.
- **Catatan InfinityFree:** jika sistem keamanan JavaScript hosting menyisipkan skrip sendiri, ganti sementara header `Content-Security-Policy` menjadi `Content-Security-Policy-Report-Only` untuk memeriksa konsol browser.

## 5. Catatan Anggaran Hit (50.000/hari)

- Data pasar (Binance, Twelve Data, MT5) diakses **langsung dari browser** (tidak memakan hit hosting).
- Aset statis memiliki header `Cache-Control` panjang.
- Panggilan ke server sendiri hanya untuk proxy: Kalender (cache 30 menit), RSS (cache 5 menit), FRED (cache 6 jam).
- Pantau estimasi hit harian di menu **Pengaturan → Status Data** (peringatan otomatis di 70%).

## 6. Pengujian Bawaan

Buka `./tests/index.html` di browser untuk menjalankan seluruh pengujian deterministik (indikator, SMC, uji tanpa-repaint, siklus hidup sinyal SL-first, parser NDJSON terpotong, token bucket, DST resampling, kalkulator risiko, dan validator JSON Pembuat Strategi).
