-- Skema MySQL opsional untuk api/sync.php (MadiTrade Web)
-- Tidak menyimpan kunci API atau token MT5.

CREATE TABLE IF NOT EXISTS kv (
  name VARCHAR(64) NOT NULL PRIMARY KEY,
  body MEDIUMTEXT NOT NULL,
  updated_at BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
