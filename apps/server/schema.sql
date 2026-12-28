-- EasyEvents MySQL 8.x Schema (InnoDB, utf8mb4, UTC DATETIME(3))
-- Physical venue/show seat snapshots are separated from ticketing and price bands.

-- 1. 场馆母图（仅保留画布几何布局快照）
CREATE TABLE IF NOT EXISTS workspaces (
  plan_id VARCHAR(128) NOT NULL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  layout_json JSON NOT NULL,
  revision INT NOT NULL DEFAULT 1,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. 母图物理座位/站区表（无价格、无票务字段）
CREATE TABLE IF NOT EXISTS venue_places (
  plan_id VARCHAR(128) NOT NULL,
  place_id VARCHAR(191) NOT NULL,
  kind ENUM('seat', 'standing') NOT NULL,
  floor_id VARCHAR(128) NOT NULL,
  entity_id VARCHAR(128) NOT NULL,
  name VARCHAR(255) NULL,
  row_label VARCHAR(64) NULL,
  seat_label VARCHAR(64) NULL,
  row_index INT NULL,
  column_index INT NULL,
  aisle_before TINYINT(1) NOT NULL DEFAULT 0,
  `accessible` TINYINT(1) NOT NULL DEFAULT 0,
  companion TINYINT(1) NOT NULL DEFAULT 0,
  capacity INT NOT NULL DEFAULT 1,
  PRIMARY KEY (plan_id, place_id),
  KEY idx_venue_places_floor_entity (plan_id, floor_id, entity_id),
  CONSTRAINT fk_vp_workspace FOREIGN KEY (plan_id) REFERENCES workspaces(plan_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2b. 巡演/系列项目（可选上层聚合，不同城市可绑定不同场馆母图 plan_id）
CREATE TABLE IF NOT EXISTS series (
  series_id VARCHAR(128) NOT NULL PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  subtitle VARCHAR(255) NULL,
  cover_url VARCHAR(512) NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. 场次元信息（移除 show_json，仅保留结构化规则与独立几何快照 layout_json）
CREATE TABLE IF NOT EXISTS shows (
  show_id VARCHAR(128) NOT NULL PRIMARY KEY,
  plan_id VARCHAR(128) NOT NULL,
  series_id VARCHAR(128) NULL,
  city VARCHAR(128) NULL,
  venue_id VARCHAR(128) NULL,
  venue_name VARCHAR(255) NULL,
  name VARCHAR(255) NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'CNY',
  time_zone VARCHAR(64) NOT NULL DEFAULT 'Asia/Shanghai',
  starts_at DATETIME(3) NULL,
  allow_move TINYINT(1) NOT NULL DEFAULT 0,
  scene_mode VARCHAR(32) NULL,
  format_tag VARCHAR(64) NULL,
  duration_minutes INT NULL,
  require_real_name TINYINT(1) NOT NULL DEFAULT 0,
  order_limit INT NULL,
  prevent_singles TINYINT(1) NOT NULL DEFAULT 0,
  extra_name VARCHAR(255) NULL,
  extra_price_cents INT NULL,
  sale_groups_json JSON NULL,
  revision INT NOT NULL,
  layout_json JSON NOT NULL,
  stock_version INT NOT NULL DEFAULT 1,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY idx_shows_plan_starts (plan_id, starts_at),
  KEY idx_shows_series_starts (series_id, city, starts_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. 场次物理座位/站区独立快照（保留每场独立编辑座位图能力）
CREATE TABLE IF NOT EXISTS show_places (
  show_id VARCHAR(128) NOT NULL,
  place_id VARCHAR(191) NOT NULL,
  kind ENUM('seat', 'standing') NOT NULL,
  floor_id VARCHAR(128) NOT NULL,
  entity_id VARCHAR(128) NOT NULL,
  name VARCHAR(255) NULL,
  row_label VARCHAR(64) NULL,
  seat_label VARCHAR(64) NULL,
  row_index INT NULL,
  column_index INT NULL,
  aisle_before TINYINT(1) NOT NULL DEFAULT 0,
  `accessible` TINYINT(1) NOT NULL DEFAULT 0,
  companion TINYINT(1) NOT NULL DEFAULT 0,
  capacity INT NOT NULL DEFAULT 1,
  PRIMARY KEY (show_id, place_id),
  KEY idx_show_places_floor_entity (show_id, floor_id, entity_id),
  CONSTRAINT fk_sp_show FOREIGN KEY (show_id) REFERENCES shows(show_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. 场次价位区字典
CREATE TABLE IF NOT EXISTS show_price_bands (
  show_id VARCHAR(128) NOT NULL,
  band_id VARCHAR(128) NOT NULL,
  name VARCHAR(255) NOT NULL,
  color VARCHAR(32) NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  PRIMARY KEY (show_id, band_id),
  CONSTRAINT fk_spb_show FOREIGN KEY (show_id) REFERENCES shows(show_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. 场次座位/站区 → 价位区关联表（彻底与座位表解耦）
CREATE TABLE IF NOT EXISTS show_place_bands (
  show_id VARCHAR(128) NOT NULL,
  place_id VARCHAR(191) NOT NULL,
  band_id VARCHAR(128) NOT NULL,
  PRIMARY KEY (show_id, place_id),
  KEY idx_spband_band (show_id, band_id),
  CONSTRAINT fk_spband_place FOREIGN KEY (show_id, place_id) REFERENCES show_places(show_id, place_id) ON DELETE CASCADE,
  CONSTRAINT fk_spband_band FOREIGN KEY (show_id, band_id) REFERENCES show_price_bands(show_id, band_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. 场次票种表
CREATE TABLE IF NOT EXISTS show_tickets (
  show_id VARCHAR(128) NOT NULL,
  ticket_id VARCHAR(128) NOT NULL,
  name VARCHAR(255) NOT NULL,
  description TEXT NULL,
  price_cents INT NOT NULL,
  per_order INT NULL,
  min_per_order INT NULL,
  quota INT NULL,
  sale_start_at DATETIME(3) NULL,
  sale_end_at DATETIME(3) NULL,
  sort_order INT NOT NULL DEFAULT 0,
  PRIMARY KEY (show_id, ticket_id),
  CONSTRAINT fk_st_show FOREIGN KEY (show_id) REFERENCES shows(show_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. 价位区 × 票种定价关联表（price_cents IS NULL 表示继承票种原价，0 表示免费）
CREATE TABLE IF NOT EXISTS show_band_ticket_links (
  show_id VARCHAR(128) NOT NULL,
  band_id VARCHAR(128) NOT NULL,
  ticket_id VARCHAR(128) NOT NULL,
  price_cents INT NULL,
  PRIMARY KEY (show_id, band_id, ticket_id),
  CONSTRAINT fk_sbtl_band FOREIGN KEY (show_id, band_id) REFERENCES show_price_bands(show_id, band_id) ON DELETE CASCADE,
  CONSTRAINT fk_sbtl_ticket FOREIGN KEY (show_id, ticket_id) REFERENCES show_tickets(show_id, ticket_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. 场次库存表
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

-- 10. 临时锁座表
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

-- 11. 订单表
CREATE TABLE IF NOT EXISTS orders (
  order_id VARCHAR(128) NOT NULL PRIMARY KEY,
  show_id VARCHAR(128) NOT NULL,
  lock_id VARCHAR(128) NOT NULL,
  owner_id VARCHAR(128) NOT NULL,
  revision INT NOT NULL,
  version INT NOT NULL DEFAULT 1,
  items_json JSON NOT NULL,
  attendees_json JSON NULL,
  extra_qty INT NOT NULL DEFAULT 0,
  extra_cents INT NOT NULL DEFAULT 0,
  total_cents INT NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uk_orders_lock (lock_id),
  KEY idx_orders_owner (owner_id, created_at),
  CONSTRAINT fk_orders_show FOREIGN KEY (show_id) REFERENCES shows(show_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 12. 幂等键表
CREATE TABLE IF NOT EXISTS idempotency_keys (
  scope_key VARCHAR(255) NOT NULL PRIMARY KEY,
  payload_hash CHAR(64) NOT NULL,
  status INT NOT NULL,
  response_json JSON NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
