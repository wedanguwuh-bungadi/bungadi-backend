-- Schema Database PostgreSQL — Wedanguwuh BUNGADI (Capstone A26-CS104)
-- Diselaraskan dengan dataset DS (daftar_menu & detail_transaksi) serta alur FE/Midtrans.

-- Helper trigger untuk memperbarui kolom updated_at otomatis setiap ada UPDATE
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 1. Akun staf (admin, kasir, dapur) — tanpa registrasi publik
CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username      VARCHAR(50) NOT NULL UNIQUE,
  name          VARCHAR(100) NOT NULL,
  password_hash TEXT NOT NULL,
  role          VARCHAR(20) NOT NULL CHECK (role IN ('admin', 'kasir', 'dapur')),
  is_active     BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Daftar meja fisik untuk QR Code (M01 s.d. M18)
CREATE TABLE IF NOT EXISTS tables (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code       VARCHAR(20) NOT NULL UNIQUE,
  name       VARCHAR(100) NOT NULL,
  is_active  BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Master menu (68 menu dari DS + atribut rekomendasi AI)
CREATE TABLE IF NOT EXISTS menus (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  menu_code            VARCHAR(20) UNIQUE,
  slug                 VARCHAR(120) NOT NULL UNIQUE,
  name                 VARCHAR(120) NOT NULL,
  category             VARCHAR(50) NOT NULL CHECK (
    category IN ('Makanan', 'Minuman', 'Wedang/Minuman', 'Snack', 'Kopi', 'Tambahan')
  ),
  price                INTEGER NOT NULL CHECK (price > 0),
  description          TEXT NOT NULL DEFAULT '',
  image_url            TEXT,
  variants             JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_available         BOOLEAN NOT NULL DEFAULT true,
  portions             INTEGER NOT NULL DEFAULT 1 CHECK (portions > 0),
  spicy_level          VARCHAR(20) NOT NULL DEFAULT 'Tidak pedas' CHECK (
    spicy_level IN ('Tidak pedas', 'Sedang', 'Pedas')
  ),
  portion_weight       VARCHAR(20) NOT NULL DEFAULT 'Ringan' CHECK (
    portion_weight IN ('Berat', 'Ringan')
  ),
  is_group_friendly    BOOLEAN NOT NULL DEFAULT false,
  is_addon             BOOLEAN NOT NULL DEFAULT false,
  reference_sold_count INTEGER NOT NULL DEFAULT 0 CHECK (reference_sold_count >= 0),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Pesanan pelanggan (menampung order live maupun histori sintetis DS)
CREATE TABLE IF NOT EXISTS orders (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_code     VARCHAR(30) NOT NULL UNIQUE,
  table_id       UUID REFERENCES tables(id) ON DELETE SET NULL,
  order_type     VARCHAR(20) NOT NULL DEFAULT 'meja' CHECK (order_type IN ('meja', 'bungkus')),
  customer_name  VARCHAR(100) NOT NULL DEFAULT '',
  guest_count    INTEGER NOT NULL DEFAULT 1 CHECK (guest_count > 0),
  note           TEXT NOT NULL DEFAULT '',
  packaging_type VARCHAR(100),
  payment_method VARCHAR(20) NOT NULL CHECK (
    payment_method IN ('midtrans', 'qris', 'kasir', 'tunai')
  ),
  payment_status VARCHAR(30) NOT NULL DEFAULT 'belum_bayar' CHECK (
    payment_status IN ('belum_bayar', 'menunggu_verifikasi', 'lunas', 'gagal', 'kedaluwarsa')
  ),
  order_status   VARCHAR(30) NOT NULL DEFAULT 'menunggu_pembayaran' CHECK (
    order_status IN ('menunggu_pembayaran', 'diterima', 'diproses', 'siap_diantar', 'selesai', 'dibatalkan')
  ),
  total_amount   INTEGER NOT NULL CHECK (total_amount >= 0),
  cash_received  INTEGER CHECK (cash_received >= 0),
  cash_change    INTEGER CHECK (cash_change >= 0),
  cashier_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  status_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  data_source    VARCHAR(20) NOT NULL DEFAULT 'live' CHECK (data_source IN ('live', 'sintetis')),
  season         VARCHAR(20) CHECK (season IN ('Hujan', 'Kemarau')),
  paid_at        TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Rincian item pesanan (menyimpan snapshot nama & harga satuan saat pesan)
CREATE TABLE IF NOT EXISTS order_items (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id     UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  menu_id      UUID REFERENCES menus(id) ON DELETE SET NULL,
  menu_name    VARCHAR(120) NOT NULL,
  variant_name VARCHAR(60),
  unit_price   INTEGER NOT NULL CHECK (unit_price >= 0),
  quantity     INTEGER NOT NULL CHECK (quantity > 0),
  subtotal     INTEGER NOT NULL CHECK (subtotal >= 0 AND subtotal = unit_price * quantity),
  note         TEXT NOT NULL DEFAULT '',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Log transaksi pembayaran & webhook Midtrans (mendukung retry & idempotency)
CREATE TABLE IF NOT EXISTS payments (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id                UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  method                  VARCHAR(20) NOT NULL CHECK (
    method IN ('midtrans', 'qris', 'kasir', 'tunai')
  ),
  status                  VARCHAR(30) NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'settlement', 'capture', 'expire', 'cancel', 'deny', 'paid')
  ),
  amount                  INTEGER NOT NULL CHECK (amount >= 0),
  midtrans_order_id       VARCHAR(100) UNIQUE,
  midtrans_transaction_id VARCHAR(100),
  snap_token              TEXT,
  redirect_url            TEXT,
  qris_url                TEXT,
  raw_notification        JSONB,
  verified_by             UUID REFERENCES users(id) ON DELETE SET NULL,
  paid_at                 TIMESTAMPTZ,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Riwayat permintaan & rekomendasi Asisten Menu AI (beserta status fallback)
CREATE TABLE IF NOT EXISTS assistant_history (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  table_id          UUID REFERENCES tables(id) ON DELETE SET NULL,
  prompt            TEXT NOT NULL,
  people            INTEGER CHECK (people > 0),
  budget            INTEGER CHECK (budget >= 0),
  preferences       JSONB NOT NULL DEFAULT '[]'::jsonb,
  excluded          JSONB NOT NULL DEFAULT '[]'::jsonb,
  reply             TEXT NOT NULL,
  recommended_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  estimated_total   INTEGER NOT NULL DEFAULT 0 CHECK (estimated_total >= 0),
  is_fallback       BOOLEAN NOT NULL DEFAULT false,
  is_off_topic      BOOLEAN NOT NULL DEFAULT false,
  latency_ms        INTEGER CHECK (latency_ms >= 0),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Sesi Group Order berbasis link undangan (draft sebelum checkout host menjadi 1 order resmi)
CREATE TABLE IF NOT EXISTS group_orders (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_code     VARCHAR(30) NOT NULL UNIQUE,
  table_id       UUID NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  host_member_id UUID,
  status         VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (
    status IN ('open', 'checked_out', 'cancelled', 'expired')
  ),
  order_id       UUID REFERENCES orders(id) ON DELETE SET NULL,
  expires_at     TIMESTAMPTZ NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Anggota yang bergabung dalam sebuah sesi Group Order
CREATE TABLE IF NOT EXISTS group_order_members (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_order_id UUID NOT NULL REFERENCES group_orders(id) ON DELETE CASCADE,
  name           VARCHAR(100) NOT NULL,
  member_token   VARCHAR(64) NOT NULL UNIQUE,
  is_host        BOOLEAN NOT NULL DEFAULT false,
  is_ready       BOOLEAN NOT NULL DEFAULT false,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Item menu pilihan tiap anggota dalam sesi Group Order (belum masuk dapur sebelum checkout)
CREATE TABLE IF NOT EXISTS group_order_items (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_order_id UUID NOT NULL REFERENCES group_orders(id) ON DELETE CASCADE,
  member_id      UUID NOT NULL REFERENCES group_order_members(id) ON DELETE CASCADE,
  menu_id        UUID NOT NULL REFERENCES menus(id) ON DELETE CASCADE,
  variant_name   VARCHAR(60),
  quantity       INTEGER NOT NULL CHECK (quantity > 0),
  note           TEXT NOT NULL DEFAULT '',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Pembersihan kolom eksperimen sebelumnya agar skema database konsisten
ALTER TABLE orders DROP COLUMN IF EXISTS pay_separately;
ALTER TABLE payments DROP COLUMN IF EXISTS group_order_ids;

-- Trigger updated_at untuk tabel yang datanya sering berubah
DROP TRIGGER IF EXISTS trg_users_updated_at ON users;
CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_tables_updated_at ON tables;
CREATE TRIGGER trg_tables_updated_at
  BEFORE UPDATE ON tables FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_menus_updated_at ON menus;
CREATE TRIGGER trg_menus_updated_at
  BEFORE UPDATE ON menus FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_orders_updated_at ON orders;
CREATE TRIGGER trg_orders_updated_at
  BEFORE UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_payments_updated_at ON payments;
CREATE TRIGGER trg_payments_updated_at
  BEFORE UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_group_orders_updated_at ON group_orders;
CREATE TRIGGER trg_group_orders_updated_at
  BEFORE UPDATE ON group_orders FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_group_order_members_updated_at ON group_order_members;
CREATE TRIGGER trg_group_order_members_updated_at
  BEFORE UPDATE ON group_order_members FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_group_order_items_updated_at ON group_order_items;
CREATE TRIGGER trg_group_order_items_updated_at
  BEFORE UPDATE ON group_order_items FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Index untuk query antrean dapur, filter periode analytics, relasi item, & group order
CREATE INDEX IF NOT EXISTS idx_menus_category_available ON menus (category, is_available);
CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders (order_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_source_created ON orders (data_source, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_table_id ON orders (table_id);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items (order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_menu_id ON order_items (menu_id);
CREATE INDEX IF NOT EXISTS idx_payments_order_id ON payments (order_id);
CREATE INDEX IF NOT EXISTS idx_assistant_history_created ON assistant_history (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_group_orders_table_status ON group_orders (table_id, status);
CREATE INDEX IF NOT EXISTS idx_group_order_members_group ON group_order_members (group_order_id);
CREATE INDEX IF NOT EXISTS idx_group_order_items_group_member ON group_order_items (group_order_id, member_id);
