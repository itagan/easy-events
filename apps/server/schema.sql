-- EasyEvents MySQL 8.x Schema (InnoDB, utf8mb4, UTC DATETIME(3))
-- Three strictly decoupled bounded contexts:
--   1. Venue Designer (venue_plans, venue_plan_versions, venue_plan_places)
--   2. Show & Publishing (series, shows, show_places, show_price_bands, show_place_bands, show_tickets, show_band_ticket_links)
--   3. Inventory & Orders (inventory_places, locks, orders, order_items, idempotency_keys)

-- 1. 场馆设计草稿表（纯设计器工作区，与场次/交易零耦合）
CREATE TABLE IF NOT EXISTS venue_plans (
  plan_id VARCHAR(128) NOT NULL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  draft_layout_json JSON NOT NULL,
  draft_revision INT NOT NULL DEFAULT 1,
  latest_version_no INT NOT NULL DEFAULT 0,
  seat_count INT NOT NULL DEFAULT 0,
  standing_capacity INT NOT NULL DEFAULT 0,
  disabled_count INT NOT NULL DEFAULT 0,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. 不可变座位图版本表（只增不改，供场次显式绑定与版本升级比对）
CREATE TABLE IF NOT EXISTS venue_plan_versions (
  plan_id VARCHAR(128) NOT NULL,
  version_no INT NOT NULL,
  label VARCHAR(255) NULL,
  layout_json JSON NOT NULL,
  seat_count INT NOT NULL DEFAULT 0,
  standing_capacity INT NOT NULL DEFAULT 0,
  disabled_count INT NOT NULL DEFAULT 0,
  checksum CHAR(64) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (plan_id, version_no),
  CONSTRAINT fk_vpv_plan FOREIGN KEY (plan_id) REFERENCES venue_plans(plan_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. 设计草稿物理席位/站区检索表（无价格、无票务字段，含物理禁用与业务标签）
CREATE TABLE IF NOT EXISTS venue_plan_places (
  plan_id VARCHAR(128) NOT NULL,
  place_id VARCHAR(191) NOT NULL,
  kind ENUM('seat', 'standing') NOT NULL,
  floor_id VARCHAR(128) NOT NULL,
  floor_name VARCHAR(255) NOT NULL DEFAULT '',
  entity_id VARCHAR(128) NOT NULL,
  section_name VARCHAR(255) NULL,
  name VARCHAR(255) NULL,
  row_label VARCHAR(64) NULL,
  seat_label VARCHAR(64) NULL,
  row_index INT NULL,
  column_index INT NULL,
  aisle_before TINYINT(1) NOT NULL DEFAULT 0,
  `accessible` TINYINT(1) NOT NULL DEFAULT 0,
  companion TINYINT(1) NOT NULL DEFAULT 0,
  disabled TINYINT(1) NOT NULL DEFAULT 0,
  tags_json JSON NULL,
  capacity INT NOT NULL DEFAULT 1,
  PRIMARY KEY (plan_id, place_id),
  KEY idx_vpp_floor_entity (plan_id, floor_id, entity_id),
  CONSTRAINT fk_vpp_plan FOREIGN KEY (plan_id) REFERENCES venue_plans(plan_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. 巡演/系列项目（可选跨城聚合，不同场次可绑定不同场馆及图纸版本）
CREATE TABLE IF NOT EXISTS series (
  series_id VARCHAR(128) NOT NULL PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  subtitle VARCHAR(255) NULL,
  cover_url VARCHAR(512) NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. 场次元信息与图纸版本指针（显式绑定 venue_plan_versions，拥有独立 show_revision）
CREATE TABLE IF NOT EXISTS shows (
  show_id VARCHAR(128) NOT NULL PRIMARY KEY,
  plan_id VARCHAR(128) NOT NULL,
  plan_version INT NOT NULL,
  status ENUM('DRAFT', 'ON_SALE', 'PAUSED', 'CLOSED') NOT NULL DEFAULT 'ON_SALE',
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
  prevent_singles_mode ENUM('off', 'warn', 'block') NULL,
  extra_name VARCHAR(255) NULL,
  extra_price_cents INT NULL,
  office_json JSON NULL,
  sale_groups_json JSON NULL,
  show_revision INT NOT NULL DEFAULT 1,
  published_layout_json JSON NOT NULL,
  stock_version INT NOT NULL DEFAULT 1,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY idx_shows_plan_starts (plan_id, starts_at),
  KEY idx_shows_series_starts (series_id, city, starts_at),
  CONSTRAINT fk_shows_plan_version FOREIGN KEY (plan_id, plan_version) REFERENCES venue_plan_versions(plan_id, version_no) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. 场次交易生效席位快照（仅在场次创建或显式切换图纸版本时物化，固化 disabled 与 tags）
CREATE TABLE IF NOT EXISTS show_places (
  show_id VARCHAR(128) NOT NULL,
  place_id VARCHAR(191) NOT NULL,
  kind ENUM('seat', 'standing') NOT NULL,
  floor_id VARCHAR(128) NOT NULL,
  floor_name VARCHAR(255) NOT NULL DEFAULT '',
  entity_id VARCHAR(128) NOT NULL,
  section_name VARCHAR(255) NULL,
  name VARCHAR(255) NULL,
  row_label VARCHAR(64) NULL,
  seat_label VARCHAR(64) NULL,
  row_index INT NULL,
  column_index INT NULL,
  aisle_before TINYINT(1) NOT NULL DEFAULT 0,
  `accessible` TINYINT(1) NOT NULL DEFAULT 0,
  companion TINYINT(1) NOT NULL DEFAULT 0,
  disabled TINYINT(1) NOT NULL DEFAULT 0,
  tags_json JSON NULL,
  capacity INT NOT NULL DEFAULT 1,
  PRIMARY KEY (show_id, place_id),
  KEY idx_show_places_floor_entity (show_id, floor_id, entity_id),
  CONSTRAINT fk_sp_show FOREIGN KEY (show_id) REFERENCES shows(show_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. 场次价位区字典
CREATE TABLE IF NOT EXISTS show_price_bands (
  show_id VARCHAR(128) NOT NULL,
  band_id VARCHAR(128) NOT NULL,
  name VARCHAR(255) NOT NULL,
  color VARCHAR(32) NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  PRIMARY KEY (show_id, band_id),
  CONSTRAINT fk_spb_show FOREIGN KEY (show_id) REFERENCES shows(show_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. 场次席位 → 价位区关联表
CREATE TABLE IF NOT EXISTS show_place_bands (
  show_id VARCHAR(128) NOT NULL,
  place_id VARCHAR(191) NOT NULL,
  band_id VARCHAR(128) NOT NULL,
  PRIMARY KEY (show_id, place_id),
  KEY idx_spband_band (show_id, band_id),
  CONSTRAINT fk_spband_place FOREIGN KEY (show_id, place_id) REFERENCES show_places(show_id, place_id) ON DELETE CASCADE,
  CONSTRAINT fk_spband_band FOREIGN KEY (show_id, band_id) REFERENCES show_price_bands(show_id, band_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. 场次票种表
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

-- 10. 价位区 × 票种定价关联表（price_cents IS NULL 表示继承票种原价，0 表示免费）
CREATE TABLE IF NOT EXISTS show_band_ticket_links (
  show_id VARCHAR(128) NOT NULL,
  band_id VARCHAR(128) NOT NULL,
  ticket_id VARCHAR(128) NOT NULL,
  price_cents INT NULL,
  PRIMARY KEY (show_id, band_id, ticket_id),
  CONSTRAINT fk_sbtl_band FOREIGN KEY (show_id, band_id) REFERENCES show_price_bands(show_id, band_id) ON DELETE CASCADE,
  CONSTRAINT fk_sbtl_ticket FOREIGN KEY (show_id, ticket_id) REFERENCES show_tickets(show_id, ticket_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 11. 场次库存表（冗余同步发布快照的 disabled 标记，单表高速计算 remaining）
CREATE TABLE IF NOT EXISTS inventory_places (
  show_id VARCHAR(128) NOT NULL,
  place_id VARCHAR(191) NOT NULL,
  kind ENUM('seat', 'standing') NOT NULL,
  capacity INT NOT NULL DEFAULT 1,
  disabled TINYINT(1) NOT NULL DEFAULT 0,
  held INT NOT NULL DEFAULT 0,
  locked INT NOT NULL DEFAULT 0,
  sold INT NOT NULL DEFAULT 0,
  hold_reason VARCHAR(255) NULL,
  PRIMARY KEY (show_id, place_id),
  CONSTRAINT chk_inv_capacity CHECK (capacity >= 0),
  CONSTRAINT chk_inv_held CHECK (held >= 0),
  CONSTRAINT chk_inv_locked CHECK (locked >= 0),
  CONSTRAINT chk_inv_sold CHECK (sold >= 0),
  CONSTRAINT chk_inv_total CHECK (held + locked + sold <= capacity),
  CONSTRAINT fk_inv_show FOREIGN KEY (show_id) REFERENCES shows(show_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 12. 临时锁座表
CREATE TABLE IF NOT EXISTS locks (
  lock_id VARCHAR(128) NOT NULL PRIMARY KEY,
  show_id VARCHAR(128) NOT NULL,
  owner_id VARCHAR(128) NOT NULL,
  channel ENUM('BUYER', 'COUNTER') NOT NULL DEFAULT 'BUYER',
  show_revision INT NOT NULL,
  items_json JSON NOT NULL,
  subtotal_cents INT NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  consumed TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_locks_show_exp (show_id, consumed, expires_at),
  CONSTRAINT fk_locks_show FOREIGN KEY (show_id) REFERENCES shows(show_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 13. 订单主表
CREATE TABLE IF NOT EXISTS orders (
  order_id VARCHAR(128) NOT NULL PRIMARY KEY,
  show_id VARCHAR(128) NOT NULL,
  lock_id VARCHAR(128) NOT NULL,
  owner_id VARCHAR(128) NOT NULL,
  status ENUM('CONFIRMED', 'REFUNDED', 'CANCELLED') NOT NULL DEFAULT 'CONFIRMED',
  refund_reason VARCHAR(255) NULL,
  refunded_at DATETIME(3) NULL,
  plan_version INT NOT NULL,
  show_revision INT NOT NULL,
  version INT NOT NULL DEFAULT 1,
  attendees_json JSON NULL,
  counter_json JSON NULL,
  extra_name VARCHAR(255) NULL,
  extra_unit_cents INT NOT NULL DEFAULT 0,
  extra_qty INT NOT NULL DEFAULT 0,
  extra_cents INT NOT NULL DEFAULT 0,
  total_cents INT NOT NULL,
  stock_version INT NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uk_orders_lock (lock_id),
  KEY idx_orders_owner (owner_id, created_at),
  KEY idx_orders_show_status (show_id, status, created_at),
  CONSTRAINT fk_orders_show FOREIGN KEY (show_id) REFERENCES shows(show_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 14. 订单自包含成交明细表（固化成交时刻完整的席位标签与价格快照）
CREATE TABLE IF NOT EXISTS order_items (
  order_id VARCHAR(128) NOT NULL,
  line_no INT NOT NULL,
  show_id VARCHAR(128) NOT NULL,
  place_id VARCHAR(191) NOT NULL,
  kind ENUM('seat', 'standing') NOT NULL,
  floor_name VARCHAR(255) NOT NULL DEFAULT '',
  section_name VARCHAR(255) NULL,
  row_label VARCHAR(64) NULL,
  seat_label VARCHAR(64) NULL,
  label VARCHAR(255) NOT NULL,
  band_id VARCHAR(128) NOT NULL,
  band_name VARCHAR(255) NOT NULL DEFAULT '',
  ticket_id VARCHAR(128) NOT NULL,
  ticket_name VARCHAR(255) NOT NULL DEFAULT '',
  qty INT NOT NULL,
  unit_cents INT NOT NULL,
  line_cents INT NOT NULL,
  PRIMARY KEY (order_id, line_no),
  KEY idx_order_items_show_place (show_id, place_id),
  CONSTRAINT fk_oi_order FOREIGN KEY (order_id) REFERENCES orders(order_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 15. 幂等键表
CREATE TABLE IF NOT EXISTS idempotency_keys (
  scope_key VARCHAR(255) NOT NULL PRIMARY KEY,
  payload_hash CHAR(64) NOT NULL,
  status INT NOT NULL,
  response_json JSON NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
