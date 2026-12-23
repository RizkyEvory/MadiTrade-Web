# MadiTrade Web

**Terminal Analisa Pasar Multi-Strategi · Obsidian Gold Edition**  
Dikembangkan oleh **M4DI~UciH4** · GitHub: [github.com/RizkyEvory](https://github.com/RizkyEvory)

---

MadiTrade Web adalah aplikasi terminal analisa pasar berbasis web **tanpa langkah build** (JavaScript ES modules murni + CSS + PHP 8.3 opsional) yang dirancang agar ringan, aman, dan dapat langsung diunggah ke shared hosting seperti **InfinityFree** maupun dijalankan di server lokal.

> **Pemberitahuan Penting (Wajib Dibaca):**  
> MadiTrade Web dibuat khusus untuk **analisa teknikal, riset, dan edukasi penggunaan pribadi** — bukan nasihat keuangan. Aplikasi ini **tidak memiliki fitur eksekusi order**, tidak melakukan auto-trading, dan tidak terhubung untuk membuka, mengubah, atau menutup posisi broker. Skor 0–100 adalah **daftar periksa berbasis aturan**, bukan probabilitas keuntungan. Trading forex, CFD, komoditas, dan kripto dengan leverage berisiko sangat tinggi; selalu uji strategi di akun demo.

---

## Fitur Utama

- **Chart Canvas 2D Buatan Sendiri (Tanpa Library Eksternal / Tanpa CDN)**  
  Candlestick, Heikin-Ashi, Line, Area · skala Linear/Log · volume · sub-panel (RSI, MACD, ADX, ATR) · tata letak 1, 2, atau 4 chart tersinkron · alat gambar (garis tren, horizontal, vertikal, persegi, Fibonacci, penggaris pips/%/waktu, teks) dengan magnet OHLC · ekspor PNG.
- **8 Strategi Bawaan Deterministik (Hanya Candle Tertutup, Tanpa Repaint)**
  1. **S1 — Smart Money Concept (SMC):** Fractal swing, BOS/CHoCH berbasis close, Order Block, FVG + CE, likuiditas EQH/EQL/PDH/PDL/sesi, sapuan, Premium/Discount, Model 1 (Sweep + CHoCH + POI), Model 2 (BOS searah bias), Model 3 (Silver Bullet, eksperimental bawaan mati).
  2. **S2 — Trend Pullback (EMA20/50/200 + ADX)**
  3. **S3 — Breakout (Donchian + Kompresi BB/ATR)**
  4. **S4 — Mean Reversion (Bollinger + RSI khusus rezim range)**
  5. **S5 — Supply & Demand (zona segar)**
  6. **S6 — Price Action di Level Kunci (Pin Bar, Engulfing, Inside Bar False-Break)**
  7. **S7 — Fibonacci Golden Pocket (0.618–0.65 / OTE 0.786 SL)**
  8. **S8 — VWAP & Sesi (±1σ / ±2σ)**
- **Pembuat Strategi Tanpa Kode (JSON Aman)**  
  Interpreter JSON terstruktur dengan validator ketat (tanpa `eval` / `new Function`) + 3 preset bawaan.
- **Detektor Rezim Pasar & Konfluensi Berbobot**  
  Memetakan ADX, persentil ATR, lebar Bollinger, dan kemiringan EMA50 ke rezim (`Trending Naik/Turun`, `Range`, `Kompresi`, `Ekspansi`).
- **Backtest, Optimasi IS/OOS, Monte Carlo & Replay**  
  Berjalan di **Web Worker** tanpa look-ahead, aturan konservatif SL-first pada candle ambigu, interval kepercayaan Wilson 95%, peringatan sampel `< 30`, peta panas stabilitas parameter IS/OOS + peringatan overfitting, simulasi Monte Carlo, dan latihan Replay candle demi candle.
- **Koneksi Baca-Saja MetaTrader 5 (Jembatan Lokal)**  
  Terhubung langsung ke `maditrade_mt5_bridge.py` (`GET` + `Authorization: Bearer`) dengan dukungan `targetAddressSpace` Chrome 142+, streaming NDJSON, pembacaan saldo/ekuitas/posisi baca-saja, dan garis posisi di chart.
- **Berita, Kalender Ekonomi, Makro & Korelasi**  
  Aliran gabungan Finnhub + RSS + GDELT (aman XSS dengan `textContent`), kalender ekonomi Forex Factory dengan blackout berita High otomatis, 8 seri makro AS dari FRED, matriks korelasi lokal, serta Fear & Greed / Funding Rate kripto opsional.
- **Keamanan & Brankas Kunci WebCrypto**  
  Kunci API dan token MT5 disimpan hanya di browser (dienkripsi **PBKDF2-SHA256 310.000 iterasi + AES-GCM**), tidak pernah masuk log, URL, backup JSON, maupun sinkronisasi.
- **Tema & Responsivitas**  
  3 tema: **Obsidian Gold** (bawaan), **Midnight Blue**, dan **Ivory** (terang) + mode ramah buta warna (biru/oranye). Bahasa Indonesia & English.

---

## Ringkasan Sumber Data & Kebutuhan API Key

| Sumber | Fungsi | Perlu API Key? | Akses | Batas Gratis & Catatan |
|---|---|---|---|---|
| **Binance Public Data** | Chart & harga kripto realtime (REST + WebSocket) | **Tidak** | Langsung dari browser | Gratis tanpa akun; fallback `data-api.binance.vision` |
| **MT5 Bridge Lokal** | Forex, emas, indeks harga & spread asli broker (baca-saja) | **Token lokal** (buatan sendiri) | Langsung ke `127.0.0.1` / IP LAN | Tidak lewat server situs |
| **Twelve Data** | Forex, logam, saham/ETF AS (cadangan bila MT5 mati) | **Ya** | Langsung dari browser | 8 kredit/menit, 800/hari · penggunaan pribadi |
| **Finnhub** | Berita pasar umum / forex / kripto | **Ya** | Langsung dari browser | 60 panggilan/menit · penggunaan pribadi |
| **FRED** | Data makro AS (Fed Funds, CPI, VIX, Yield, DXY, dll.) | **Ya** | Lewat `api/proxy.php` | Gratis · cache 6 jam |
| **Forex Factory Feed** | Kalender ekonomi pekan berjalan | **Tidak** | Lewat `api/proxy.php` | Feed publik tidak resmi, tanpa nilai aktual |
| **RSS Federal Reserve** | Pengumuman resmi bank sentral | **Tidak** | Lewat `api/proxy.php` | Gratis · cache 5 menit |
| **GDELT DOC 2.0** | Berita global hampir realtime | **Tidak** | Langsung dari browser | Maks 1 permintaan / 5 detik |
| **Alternative.me & Binance Futures** | Fear & Greed + Funding Rate BTC (opsional) | **Tidak** | Langsung dari browser | Disembunyikan otomatis bila diblokir |

---

## Panduan Detail Mendapatkan Setiap API Key

Semua API key di bawah ini **gratis** untuk penggunaan pribadi dan dimasukkan langsung di dalam aplikasi pada menu **Pengaturan → Brankas Kunci API** (disimpan terenkripsi di browser Anda, **jangan pernah menaruh API key di kode atau mengunggahnya ke GitHub**).

### 1. Twelve Data API Key (Forex, Emas/Perak, Saham/ETF Cadangan)
Dipakai untuk menampilkan pair seperti `EUR/USD`, `GBP/USD`, `USD/JPY`, `XAU/USD`, dan ETF (`SPY`) saat jembatan MT5 sedang tidak aktif.

1. Buka situs resmi: **[https://twelvedata.com/](https://twelvedata.com/)**
2. Klik tombol **Get Free API Key** atau **Sign Up** di pojok kanan atas.
3. Daftar menggunakan email Anda atau akun Google/GitHub, lalu verifikasi email jika diminta.
4. Setelah login, buka menu **Dashboard** → **API Keys** (`https://twelvedata.com/account/api-keys`).
5. Salin string kunci yang muncul (biasanya kombinasi huruf/angka 32 karakter).
6. Buka **MadiTrade Web** → **Pengaturan** → buat/buka **Brankas Kunci API**:
   - **Penyedia:** pilih `Twelve Data`
   - **Label:** misalnya `Utama`
   - **Kunci:** tempel API key Anda
   - Klik **Tambah Kunci**, lalu klik tombol **Uji** untuk memastikan kunci aktif.

> **Catatan Paket Basic Gratis:** Batas **8 kredit/menit** dan **800 kredit/hari**. Hanya untuk penggunaan pribadi/evaluasi. Indeks (seperti SPX/NDX) umumnya tidak tersedia di paket gratis — gunakan proksi ETF seperti `SPY`, `QQQ`, atau `DIA`.

---

### 2. Finnhub API Key (Aliran Berita Pasar Terbaru)
Dipakai untuk menarik berita terbaru kategori `general`, `forex`, dan `crypto`.

1. Buka situs resmi: **[https://finnhub.io/](https://finnhub.io/)**
2. Klik **Get free API key** di halaman utama.
3. Isi formulir pendaftaran (nama, email, kata sandi) dan verifikasi email Anda.
4. Setelah masuk ke dashboard (`https://finnhub.io/dashboard`), Anda akan langsung melihat kotak **API Key**.
5. Klik ikon salin di samping kunci tersebut.
6. Buka **MadiTrade Web** → **Pengaturan** → **Brankas Kunci API**:
   - **Penyedia:** pilih `Finnhub`
   - **Label:** misalnya `Finnhub Gratis`
   - **Kunci:** tempel API key Anda
   - Klik **Tambah Kunci**, lalu klik **Uji**.

> **Catatan:** Batas gratis **60 panggilan/menit** untuk penggunaan pribadi. Endpoint berita bekerja pada paket gratis; jika ada endpoint berbayar yang mengembalikan HTTP `403`, aplikasi otomatis menanganinya tanpa error.

---

### 3. FRED API Key (Data Makro Ekonomi AS)
Dipakai untuk menampilkan indikator makro AS: `FEDFUNDS`, `CPIAUCSL` (dihitung YoY), `UNRATE`, `DGS10`, `DGS2`, `T10Y2Y`, `VIXCLS`, dan `DTWEXBGS`.

1. Buka situs resmi Federal Reserve Bank of St. Louis: **[https://fred.stlouisfed.org/](https://fred.stlouisfed.org/)**
2. Buat akun gratis dengan mengklik **My Account** → **Create an Account** (`https://fredaccount.stlouisfed.org/login/secure/`), lalu verifikasi email Anda.
3. Setelah login, buka halaman API Keys: **[https://fredaccount.stlouisfed.org/apikeys](https://fredaccount.stlouisfed.org/apikeys)**.
4. Klik **Request API Key**.
5. Isi deskripsi singkat penggunaan pribadi, misalnya: *"Personal macroeconomic dashboard for educational market research"*.
6. Centang persetujuan ketentuan layanan, lalu kirim formulir — API key (32 karakter alfanumerik huruf kecil) akan langsung tampil.
7. Buka **MadiTrade Web** → **Pengaturan** → **Brankas Kunci API**:
   - **Penyedia:** pilih `FRED`
   - **Label:** misalnya `FRED Makro`
   - **Kunci:** tempel API key Anda
   - Klik **Tambah Kunci**.
8. Karena FRED biasanya membatasi CORS browser, pastikan **Token Proxy PHP (`X-MT-Token`)** juga sudah diisi (lihat bagian berikutnya).

---

### 4. Token Proxy PHP (`X-MT-Token`) — Wajib untuk Kalender, RSS & FRED
Token ini **bukan** dari pihak ketiga — Anda membuatnya sendiri untuk melindungi `api/proxy.php` agar tidak disalahgunakan orang lain.

1. Buat string acak minimal 32 karakter (contoh lewat terminal/PowerShell/Linux):
   ```bash
   # Linux / macOS / Git Bash
   openssl rand -hex 24
   ```
   atau di browser DevTools Console:
   ```js
   Array.from(crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2, '0')).join('')
   ```
2. Di server/hosting, salin `api/config.sample.php` menjadi **`api/config.php`**.
3. Masukkan token acak tersebut ke baris `'proxy_token' => 'TOKEN_ACAK_ANDA'`.
4. Masukkan token yang **sama persis** di **MadiTrade Web** → **Pengaturan** → **Brankas Kunci API** → kolom **Token Proxy PHP (`X-MT-Token`)** → klik **Simpan Token Proxy**.

---

### 5. Token Jembatan MetaTrader 5 Lokal (Opsional)
Jika Anda memakai jembatan Python lokal `maditrade_mt5_bridge.py` di Windows:
1. Gunakan token Bearer yang dikonfigurasi pada jembatan Python lokal Anda.
2. Di **MadiTrade Web** → **Pengaturan** → **Jembatan Lokal MetaTrader 5**:
   - **Alamat Jembatan:** `http://127.0.0.1:8765` (atau IP lokal PC jika dibuka dari HP satu Wi-Fi).
   - **Token Bearer:** masukkan token jembatan Anda.
3. Klik tombol **Hubungkan MT5**. Jika Chrome 142+ meminta izin **"Akses jaringan lokal"**, klik **Izinkan**.
4. Token jembatan disimpan hanya di brankas browser dan tidak pernah dikirim ke server hosting.

---

### 6. Sumber Tanpa API Key (Langsung Jalan)
Anda **tidak perlu mendaftar** untuk fitur berikut:
- **Binance Public REST & WebSocket** (`BTCUSDT`, `ETHUSDT`, `SOLUSDT`, `BNBUSDT`, `XRPUSDT`, dan pair kripto kustom lainnya).
- **GDELT DOC 2.0** (berita global hampir realtime).
- **Fear & Greed Index** (`alternative.me`) & **Binance Funding Rate** (opsional).
- **Kalender Forex Factory** & **RSS Federal Reserve** (hanya butuh Token Proxy PHP saat dijalankan di hosting PHP).

---

## Struktur Folder

```text
.
├── index.html
├── manifest.webmanifest
├── sw.js
├── .htaccess
├── README.md
├── README-DEPLOY.md
├── assets/
│   ├── maditrade-icon.svg
│   ├── maditrade-logo.svg
│   ├── favicon.ico, favicon-16.png, favicon-32.png, favicon-48.png
│   ├── apple-touch-icon.png, icon-192.png, icon-512.png, icon-maskable-512.png
│   └── og-image.png
├── css/
│   ├── tokens.css  base.css  components.css  chart.css  layouts.css
├── js/
│   ├── app.js  constants.js  i18n.js  router.js  state.js
│   ├── chart/      engine.js  drawings.js  equity.js
│   ├── data/       binance.js  calendar.js  demo.js  finnhub.js  fred.js
│   │               keys.js  mt5.js  news.js  scheduler.js  twelvedata.js
│   ├── engine/     backtest.js  ensemble.js  indicators.js  lifecycle.js
│   │               modes.js  optimize.js  regime.js  scoring.js  smc.js  worker.js
│   │               strategies/ (s1_smc .. s8_vwap, custom.js, index.js)
│   ├── store/      db.js
│   ├── ui/         components.js  icons.js  view-pages.js  view-terminal.js
│   └── util/       dom.js  format.js  notify.js  risk.js  stats.js  time.js
├── api/
│   ├── proxy.php  sync.php  selftest.php  config.sample.php  schema.sql  .htaccess
└── tests/
    ├── index.html
    └── runner.js
```

---

## Cara Menjalankan Secara Lokal

Karena seluruh kode berupa ES modules murni, Anda bisa menjalankannya dengan web server statis apa pun (jangan dibuka langsung lewat `file://` agar Web Worker dan ES module berjalan normal):

```bash
# Dengan Python 3
python -m http.server 8080

# Atau dengan PHP (sekaligus mengaktifkan api/proxy.php)
php -S 127.0.0.1:8080
```

Lalu buka `http://127.0.0.1:8080` di browser.

Untuk deploy ke **InfinityFree**, ikuti panduan lengkap di [`README-DEPLOY.md`](./README-DEPLOY.md).

---

## Pengujian Bawaan Browser

Buka `./tests/index.html` di browser untuk menjalankan uji otomatis tanpa framework:
- Akurasi indikator (SMA, EMA, Wilder RSI/ATR/ADX, Bollinger populasi, Session VWAP)
- Struktur SMC (swing fraktal, FVG, BOS/CHoCH, likuiditas & sapuan)
- **Uji Tanpa-Repaint** (hasil prefiks harus identik dengan hitungan penuh hingga titik K)
- Siklus hidup sinyal (SL didahulukan bila ambigu, kedaluwarsa) & blackout berita High
- Parser kline Binance, `time_series` Twelve Data, kalender Forex Factory, RSS/Finnhub/GDELT, dan NDJSON MT5 terpotong antar chunk
- Token bucket, rotasi kunci, resampling waktu, kalkulator risiko, interval Wilson 95%
- Validator keamanan JSON Pembuat Strategi (menolak pola `eval`/`Function`/`__proto__`)

---

## Pintasan Keyboard

| Pintasan | Fungsi |
|---|---|
| `Ctrl + K` / `Cmd + K` | Buka Palet Perintah (cari simbol, interval, mode, halaman) |
| `1` / `2` / `3` | Ganti mode Scalping / Intraday / Swing |
| `Esc` | Tutup modal / dialog |

---

## Lisensi & Atribusi

Proyek pribadi oleh **M4DI~UciH4** ([github.com/RizkyEvory](https://github.com/RizkyEvory)).  
Data pasar dan berita berasal dari masing-masing penyedia (Binance, Twelve Data, Finnhub, FRED, Forex Factory publik tidak resmi, Federal Reserve RSS, GDELT). Patuhi ketentuan layanan dan lisensi tiap penyedia sebelum memublikasikan atau memodifikasi aplikasi.
