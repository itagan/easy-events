-- EasyEvents MySQL 8.x Schema (InnoDB, utf8mb4, UTC DATETIME(3))
CREATE TABLE IF NOT EXISTS workspaces (
  plan_id VARCHAR(128) NOT NULL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  plan_json JSON NOT NULL,
  revision INT NOT NULL DEFAULT 1,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS shows (
  show_id VARCHAR(128) NOT NULL PRIMARY KEY,
  plan_id VARCHAR(128) NOT NULL,
  name VARCHAR(255) NOT NULL,
  time_zone VARCHAR(64) NOT NULL DEFAULT 'Asia/Shanghai',
  starts_at DATETIME(3) NULL,
  revision INT NOT NULL,
  map_json JSON NOT NULL,
  show_json JSON NOT NULL,
  stock_version INT NOT NULL DEFAULT 1,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY idx_shows_plan_starts (plan_id, starts_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS inventory_places (
  show_id VARCHAR(128) NOT NULL,
  place_id VARCHAR(191) NOT NULL,
  kind ENUM('seat', 'standing') NOT NULL,
  capacity INT NOT NULL DEFAULT 1,
  held INT NOT NULL DEFAULT 0,
  locked INT NOT NULL DEFAULT 0,
  sold INT NOT NULL DEFAULT 0,
  hold_reason VARCHAR(255) NULL,
  PRIMARY KEY (show_id, place_id),
  CONSTRAINT fk_inv_show FOREIGN KEY (show_id) REFERENCES shows(show_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS locks (
  lock_id VARCHAR(128) NOT NULL PRIMARY KEY,
  show_id VARCHAR(128) NOT NULL,
  owner_id VARCHAR(128) NOT NULL,
  revision INT NOT NULL,
  items_json JSON NOT NULL,
  subtotal_cents INT NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  consumed TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_locks_show_exp (show_id, consumed, expires_at),
  CONSTRAINT fk_locks_show FOREIGN KEY (show_id) REFERENCES shows(show_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS orders (
  order_id VARCHAR(128) NOT NULL PRIMARY KEY,
  show_id VARCHAR(128) NOT NULL,
  lock_id VARCHAR(128) NOT NULL,
  owner_id VARCHAR(128) NOT NULL,
  revision INT NOT NULL,
  version INT NOT NULL DEFAULT 1,
  items_json JSON NOT NULL,
  extra_qty INT NOT NULL DEFAULT 0,
  extra_cents INT NOT NULL DEFAULT 0,
  total_cents INT NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uk_orders_lock (lock_id),
  KEY idx_orders_owner (owner_id, created_at),
  CONSTRAINT fk_orders_show FOREIGN KEY (show_id) REFERENCES shows(show_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS idempotency_keys (
  scope_key VARCHAR(255) NOT NULL PRIMARY KEY,
  payload_hash CHAR(64) NOT NULL,
  status INT NOT NULL,
  response_json JSON NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
