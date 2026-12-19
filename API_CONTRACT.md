# API Contract v1 & Event Socket.io — Wedanguwuh BUNGADI

Dokumen perjanjian kontrak antara **Backend (`bungadi-backend`)**, **Frontend (React Vite)**, dan **AI Engine (FastAPI)** untuk aplikasi pemesanan mandiri berbasis QR Wedanguwuh BUNGADI (Capstone A26-CS104).

> **Status Dokumen:** Final Draft v1 — Siap Disepakati Tim FE & AE (`[API-Contract]` Selesai)
> **Acuan Utama:** Project Plan, Flowchart Alur Utama, dan `db/schema.sql`

---

## 1. Konvensi Global

### 1.1 Base URL & Versioning

- **Prefix wajib semua REST endpoint:** `/api/v1`
- **Contoh Base URL Lokal:** `http://localhost:3000/api/v1`
- **Contoh Base URL Production:** `https://<domain-backend>/api/v1`
- **Socket.io Server:** Menggunakan HTTP server & origin yang sama dengan REST API (`http://localhost:3000` / `https://<domain-backend>`).

### 1.2 Standar Format Data

- **Content-Type Request & Response:** `application/json` (kecuali jika ada endpoint upload/file gambar khusus).
- **Penamaan Field JSON:** Menggunakan **`snake_case`** secara konsisten di seluruh request body, query params, dan response JSON agar selaras dengan kolom PostgreSQL (`db/schema.sql`) dan layanan FastAPI (Python).
- **Format Tanggal & Waktu:** Menggunakan standar **ISO 8601 UTC** (contoh: `"2026-12-17T13:30:00.000Z"`). Frontend bertanggung jawab memformat tampilan ke waktu lokal warung **WIB (`Asia/Jakarta`, UTC+7)**.
- **Nominal Uang:** Menggunakan tipe **`integer`** dalam satuan **Rupiah** tanpa pemisah ribuan maupun simbol `"Rp"` (contoh: `15000`).
- **Identifier:**
  - Primary key resource internal menggunakan **UUID v4** (contoh: `"550e8400-e29b-41d4-a716-446655440000"`).
  - Kode publik ramah-pengguna digunakan untuk lookup QR/tracking: `table_code` (`M01`–`M18`), `menu_code` (`MNU001` dst.), dan `order_code` (contoh: `ORD-20261217-0001`).

### 1.3 Format Response (Envelope)

Semua response REST API menggunakan struktur envelope yang seragam:

#### A. Response Sukses (`200`, `201`)

```json
{
  "status": "success",
  "message": "Daftar menu berhasil diambil.",
  "data": {}
}
```

#### B. Response Gagal dari Sisi Klien / Validasi (`4xx`)

```json
{
  "status": "fail",
  "message": "Validasi input gagal.",
  "errors": [
    {
      "field": "price",
      "message": "Harga menu harus lebih besar dari 0."
    }
  ]
}
```

> Catatan: Field `errors` bersifat opsional (wajib disertakan saat terjadi error validasi input per-field dari `Joi`, boleh dihilangkan atau berupa array kosong pada error `401`/`403`/`404`).

#### C. Response Error Server / Layanan Eksternal (`5xx`)

```json
{
  "status": "error",
  "message": "Terjadi kesalahan pada server. Silakan coba beberapa saat lagi."
}
```

> Aturan keamanan: Response `5xx` tidak boleh membocorkan *stack trace*, detail query SQL, ataupun kredensial `.env`.

### 1.4 Autentikasi & Hak Akses (RBAC)

Sistem memisahkan akses menjadi dua kelompok:

1. **Publik (Guest / Pelanggan — Tanpa Login):**
   - Pelanggan memindai QR meja (`M01`–`M18`) atau memilih mode `bungkus` tanpa registrasi maupun login.
   - Akses dibatasi pada validasi meja, lihat menu, buat pesanan, pelacakan status pesanan miliknya (berdasarkan `order_code` / `table_code`), pembayaran Midtrans, dan konsultasi Asisten Menu AI.

2. **Staf Internal (Wajib Login — JWT + RBAC):**
   - Tidak ada endpoint registrasi publik; akun staf dibuat/dikelola oleh `admin`.
   - Wajib mengirimkan header:
     ```http
     Authorization: Bearer <jwt_token>
     ```
   - Role staf pada tabel `users`:
     - **`admin`**: Akses penuh (kelola menu, meja & QR, akun staf, analytics, prediksi AI, serta akses operasional kasir/dapur jika dibutuhkan).
     - **`kasir`**: Lihat antrean pesanan/pembayaran, konfirmasi pembayaran tunai/kasir menjadi lunas, batalkan pesanan yang belum dibayar.
     - **`dapur`**: Lihat antrean pesanan yang **sudah lunas** dan perbarui status pengerjaan dapur (`diterima` → `diproses` → `siap_diantar` → `selesai`).

### 1.5 Kode Status HTTP

| Status Code | Arti | Kapan Digunakan |
| :--- | :--- | :--- |
| `200 OK` | Sukses | Ambil data (`GET`), update data (`PATCH`/`PUT`), login, aksi konfirmasi berhasil. |
| `201 Created` | Resource dibuat | Berhasil membuat pesanan baru, menu baru, meja baru, atau akun staf baru (`POST`). |
| `400 Bad Request` | Request bermasalah | Format JSON rusak, parameter query tidak valid, atau signature webhook tidak valid. |
| `401 Unauthorized` | Belum autentikasi | Token JWT tidak ada, tidak valid, atau sudah kedaluwarsa; atau login username/password salah. |
| `403 Forbidden` | Tidak punya izin | Role staf tidak berhak mengakses endpoint (mis. `kasir`/`dapur` mengakses endpoint `admin`). |
| `404 Not Found` | Tidak ditemukan | Meja, menu, order, atau user tidak ditemukan (termasuk kode meja QR tidak terdaftar). |
| `409 Conflict` | Konflik data/state | Duplikasi kode unik (`menu_code`, `code`, `username`), atau transisi status pesanan tidak valid (mis. order sudah dibatalkan/lunas). |
| `422 Unprocessable Entity` | Gagal validasi bisnis/Joi | Field wajib kosong, `price <= 0`, item pesanan kosong, atau menu sedang habis (`is_available = false`). |
| `500 Internal Server Error` | Error server internal | Kegagalan tak terduga di server atau database PostgreSQL. |
| `502 Bad Gateway` / `503 Service Unavailable` | Layanan eksternal bermasalah | Kegagalan komunikasi dengan Midtrans atau FastAPI (jika tanpa fallback). |

---

## 2. Endpoint Publik & Pemesanan Pelanggan

Seluruh endpoint pada bagian ini **tidak memerlukan token JWT** (akses tamu/pelanggan via QR meja atau mode bungkus).

### 2.1 Health Check

#### `GET /api/v1/health`

Mengecek status server Express dan konektivitas PostgreSQL (digunakan untuk monitoring dan *health check* Render).

- **Response `200 OK`:**
  ```json
  {
    "status": "success",
    "message": "Server dan database berjalan normal.",
    "data": {
      "service": "bungadi-backend",
      "database": "connected",
      "uptime_seconds": 124.5,
      "timestamp": "2026-12-17T13:55:00.000Z"
    }
  }
  ```
- **Response `503 Service Unavailable`** (jika koneksi PostgreSQL bermasalah):
  ```json
  {
    "status": "error",
    "message": "Koneksi database terputus."
  }
  ```

---

### 2.2 Meja & Validasi QR Pelanggan

#### `GET /api/v1/tables/:code`

Memvalidasi kode meja dari hasil scan QR (contoh: `M01` s.d. `M18`) sebelum pelanggan masuk ke halaman pemesanan. Lookup bersifat *case-insensitive* (`m01` dinormalkan ke `M01`).

- **Path Param:** `code` (`string`, contoh `M01`)
- **Response `200 OK`:**
  ```json
  {
    "status": "success",
    "message": "Meja valid dan aktif.",
    "data": {
      "id": "550e8400-e29b-41d4-a716-446655440001",
      "code": "M01",
      "name": "Meja 1",
      "is_active": true
    }
  }
  ```
- **Error:**
  - `404 Not Found`: Kode meja tidak terdaftar (`"Meja dengan kode tersebut tidak ditemukan."`).
  - `400 Bad Request`: Meja terdaftar tetapi `is_active = false` (`"Meja sedang tidak aktif dan tidak dapat menerima pesanan."`).

#### `GET /api/v1/tables/:code/orders`

Menampilkan daftar pesanan **live yang masih aktif** pada meja tertentu agar beberapa orang/HP di meja yang sama dapat melihat pesanan bersama tanpa perlu bertanya ulang.

> **Aturan Keamanan & Filter Backend:**
> - Hanya mengembalikan order dengan `data_source = 'live'`.
> - Default hanya menampilkan order aktif sesi berjalan (`order_status NOT IN ('selesai', 'dibatalkan')` atau yang selesai hari ini sesuai filter).
> - Tidak menyertakan field sensitif/internal (`cash_received`, `cash_change`, `cashier_id`, `raw_notification`).

- **Path Param:** `code` (`string`, contoh `M01`)
- **Query Params (Opsional):**
  - `include_completed` (`boolean`, default `false`) — jika `true`, ikut menampilkan pesanan yang sudah `selesai` hari ini pada meja tersebut.
- **Response `200 OK`:**
  ```json
  {
    "status": "success",
    "message": "Daftar pesanan aktif meja M01 berhasil diambil.",
    "data": {
      "table": {
        "id": "550e8400-e29b-41d4-a716-446655440001",
        "code": "M01",
        "name": "Meja 1"
      },
      "orders": [
        {
          "id": "770e8400-e29b-41d4-a716-446655440010",
          "order_code": "ORD-20261217-0001",
          "customer_name": "Budi",
          "guest_count": 4,
          "payment_method": "kasir",
          "payment_status": "lunas",
          "order_status": "diproses",
          "total_amount": 45000,
          "items": [
            {
              "menu_id": "660e8400-e29b-41d4-a716-446655440001",
              "menu_name": "Wedang Uwuh BuNgadi",
              "variant_name": null,
              "unit_price": 15000,
              "quantity": 2,
              "subtotal": 30000,
              "note": "Gula dipisah"
            },
            {
              "menu_id": "660e8400-e29b-41d4-a716-446655440002",
              "menu_name": "Soto Ayam Kampung",
              "variant_name": null,
              "unit_price": 15000,
              "quantity": 1,
              "subtotal": 15000,
              "note": ""
            }
          ],
          "created_at": "2026-12-17T13:45:00.000Z"
        }
      ]
    }
  }
  ```

---

### 2.3 Daftar Menu Publik & Label Terlaris

#### `GET /api/v1/menus`

Mengambil seluruh daftar menu beserta filter tab grup utama (`makanan`, `minuman`, `snack`), sub-filter kategori resmi DB, serta label **menu terlaris** (`is_best_seller` untuk **Top 5 terlaris**).

- **Tab Grup UI ↔ Kategori Resmi Database (`menus.category`):**
  - Tab **`makanan`**: `Makanan`, `Tambahan` (lauk/nasi add-on)
  - Tab **`minuman`**: `Minuman`, `Wedang/Minuman`, `Kopi` (dengan sub-filter di tab Minuman)
  - Tab **`snack`**: `Snack`
- **Query Params (Opsional):**
  - `group` (`string`) — filter tab utama (`makanan` | `minuman` | `snack`).
  - `category` (`string`) — sub-filter berdasarkan 6 kategori resmi (`Makanan`, `Minuman`, `Wedang/Minuman`, `Snack`, `Kopi`, `Tambahan`; mendukung multi-koma, mis. `?category=Minuman,Wedang/Minuman`).
  - `search` (`string`) — pencarian nama/deskripsi menu (*case-insensitive*).
  - `is_available` (`boolean`) — filter ketersediaan (`true` / `false`).
  - `best_seller_only` (`boolean`) — jika `true`, hanya mengembalikan menu dengan `is_best_seller = true`.
- **Response `200 OK`:**
  ```json
  {
    "status": "success",
    "message": "Daftar menu berhasil diambil.",
    "data": {
      "groups": {
        "makanan": ["Makanan", "Tambahan"],
        "minuman": ["Minuman", "Wedang/Minuman", "Kopi"],
        "snack": ["Snack"]
      },
      "categories": [
        "Makanan",
        "Minuman",
        "Wedang/Minuman",
        "Snack",
        "Kopi",
        "Tambahan"
      ],
      "menus": [
        {
          "id": "660e8400-e29b-41d4-a716-446655440001",
          "menu_code": "MNU024",
          "slug": "wedang-uwuh-bungadi",
          "name": "Wedang Uwuh BuNgadi",
          "category": "Wedang/Minuman",
          "price": 15000,
          "description": "Wedang rempah khas Imogiri racikan spesial BuNgadi.",
          "image_url": null,
          "variants": [],
          "is_available": true,
          "portions": 1,
          "spicy_level": "Tidak pedas",
          "portion_weight": "Ringan",
          "is_group_friendly": false,
          "is_addon": false,
          "sold_count": 312,
          "is_best_seller": true,
          "best_seller_rank": 1
        }
      ]
    }
  }
  ```

> **Catatan perhitungan `sold_count` & `is_best_seller`:**
> Dihitung langsung dari database (agregasi transaksi selesai + `reference_sold_count`), dan peringkat `is_best_seller = true` diberikan kepada **Top 5 terlaris per grup tab (`makanan`, `minuman`, `snack`)** maupun saat difilter per sub-kategori.

#### `GET /api/v1/menus/:id`

Mengambil detail satu menu berdasarkan UUID `id` atau `slug`.

- **Response `200 OK`:** Objek menu tunggal dengan struktur sama seperti item pada `GET /api/v1/menus`.
- **Response `404 Not Found`:** Menu tidak ditemukan.

---

### 2.4 Pemesanan Pelanggan & Pelacakan Status

#### `POST /api/v1/orders`

Membuat pesanan baru dari pelanggan (makan di meja atau bungkus).

> **Aturan Validasi & Keamanan Backend (`Joi` + Server-Side Calculation):**
> - Frontend **tidak mengirim** `unit_price` maupun `total_amount`. Backend wajib membaca harga resmi dari `menus`, memastikan `is_available = true`, dan menghitung `subtotal` serta `total_amount` di server.
> - Jika `order_type = 'meja'`, `table_id` (UUID) **wajib diisi**, harus terdaftar (`404` jika tidak ada), dan berstatus `is_active = true` (`400` jika meja nonaktif).
> - Jika `order_type = 'bungkus'`, `table_id` diabaikan / disimpan `NULL`.
> - Jika menu memiliki `variants` tidak kosong (contoh `Indomie`: `["Rebus", "Goreng"]`), `variant_name` wajib termasuk dalam daftar varian menu tersebut.
> - **Pemisahan Alur Pembayaran:**
>   - `payment_method = 'kasir'` → order langsung muncul di **Dashboard Kasir** dengan status `menunggu_pembayaran`, tetapi **belum masuk antrean dapur** sebelum kasir menandai lunas.
>   - `payment_method = 'midtrans'` → order disimpan dengan status `menunggu_pembayaran`, pelanggan lanjut ke `POST /api/v1/payments/midtrans`, dan **baru masuk kasir/dapur setelah lunas**.

- **Request Body:**
  ```json
  {
    "order_type": "meja",
    "table_id": "550e8400-e29b-41d4-a716-446655440001",
    "customer_name": "Arya",
    "guest_count": 4,
    "note": "Mohon antar minuman dulu",
    "packaging_type": null,
    "payment_method": "midtrans",
    "items": [
      {
        "menu_id": "660e8400-e29b-41d4-a716-446655440003",
        "variant_name": "Goreng",
        "quantity": 2,
        "note": "Agak pedas"
      }
    ]
  }
  ```
  - Field opsional: `customer_name` (default `""`), `guest_count` (default `1`), `note` (default `""`), `packaging_type` (khusus `bungkus`, opsional), `items[].variant_name` (`null` jika menu tanpa varian), `items[].note` (default `""`).
  - Nilai `payment_method` yang diterima dari pelanggan: `"midtrans"` | `"kasir"`.

- **Response `201 Created`:**
  ```json
  {
    "status": "success",
    "message": "Pesanan berhasil dibuat.",
    "data": {
      "id": "770e8400-e29b-41d4-a716-446655440011",
      "order_code": "ORD-20261217-0002",
      "order_type": "meja",
      "table_id": "550e8400-e29b-41d4-a716-446655440001",
      "table": {
        "id": "550e8400-e29b-41d4-a716-446655440001",
        "code": "M01",
        "name": "Meja 1"
      },
      "customer_name": "Arya",
      "guest_count": 4,
      "note": "Mohon antar minuman dulu",
      "packaging_type": null,
      "payment_method": "midtrans",
      "payment_status": "belum_bayar",
      "order_status": "menunggu_pembayaran",
      "total_amount": 26000,
      "items": [
        {
          "id": "880e8400-e29b-41d4-a716-446655440001",
          "menu_id": "660e8400-e29b-41d4-a716-446655440003",
          "menu_name": "Indomie",
          "variant_name": "Goreng",
          "unit_price": 13000,
          "quantity": 2,
          "subtotal": 26000,
          "note": "Agak pedas"
        }
      ],
      "status_history": [
        {
          "status": "menunggu_pembayaran",
          "at": "2026-12-17T13:55:00.000Z"
        }
      ],
      "created_at": "2026-12-17T13:55:00.000Z"
    }
  }
  ```
- **Error:**
  - `400 Bad Request`: Meja terdaftar tetapi `is_active = false`.
  - `404 Not Found`: `table_id` atau salah satu `menu_id` tidak ditemukan.
  - `422 Unprocessable Entity`: Input `Joi` tidak valid (item kosong, `quantity <= 0`, `order_type` tidak sesuai), menu sedang habis (`is_available = false`), atau `variant_name` tidak valid.

#### `GET /api/v1/orders/:order_code`

Melacak detail dan status terkini suatu pesanan berdasarkan `order_code` (atau UUID `id` order).

- **Path Param:** `order_code` (`string`, contoh `ORD-20261217-0002`)
- **Response `200 OK`:** Struktur objek order lengkap seperti response `POST /api/v1/orders` (disertai `paid_at` dan info transaksi pembayaran ringkas jika ada).
- **Response `404 Not Found`:** Pesanan tidak ditemukan.

---

### 2.5 Group Order per Meja via Link Undangan (`/group-orders/*`) *(Publik)*

Alur pemesanan rombongan berbasis **link undangan terisolasi**:
- Pelanggan yang scan QR meja sendiri **tidak** otomatis masuk ke group order siapa pun.
- Satu orang (host) membuat sesi group order dan membagikan `share_url` (`${FRONTEND_URL}/menu?table=<table_code>&group=<group_code>`).
- Anggota yang membuka link tersebut bergabung, memilih menu (terlihat langsung oleh seluruh anggota grup), lalu menandai dirinya selesai memilih (`is_ready = true`).
- Tombol lanjut pembayaran hanya aktif (`can_checkout = true`) jika **seluruh anggota grup berstatus `is_ready = true`** dan minimal ada 1 menu terpilih; **hanya host** yang dapat mengeluarkan anggota lain atau melanjutkan checkout menjadi **1 pesanan resmi** (`orders` + `order_items`).
- Operasi anggota/host wajib mengirim header **`X-Group-Member-Token: <member_token>`** yang diperoleh saat membuat atau bergabung ke group order.

#### `POST /api/v1/group-orders` *(Membuat Sesi Group Order — Host)*

- **Request Body:** `{ "table_code": "M01", "host_name": "Arya" }` *(mendukung `table_id` UUID atau `table_code`)*.
- **Response `201 Created`:** Mengembalikan `{ group_order, member, member_token }` (berisi `group_code`, `share_url`, `can_checkout`, daftar `members`, `expires_at`).

#### `GET /api/v1/group-orders/:group_code` *(Detail Sesi Group Order)*

- **Header Opsional:** `X-Group-Member-Token` untuk menyertakan `current_member`.
- **Response `200 OK`:** Snapshot lengkap `group_order` (`status`, `table`, `can_checkout`, `all_members_ready`, `ready_count`, `member_count`, `total_items`, `total_amount`, `members[].items`, `order` jika sudah checkout).

#### `POST /api/v1/group-orders/:group_code/join` *(Gabung via Link)*

- **Request Body:** `{ "name": "Budi" }` *(idempoten jika membawa header `X-Group-Member-Token` yang sudah terdaftar pada grup ini)*.
- **Response `201 Created`:** `{ group_order, member, member_token }`. Emit Socket.io `group_order:updated`.

#### Kelola Menu & Status Siap Anggota *(Wajib Header `X-Group-Member-Token`)*

- **`POST /api/v1/group-orders/:group_code/items`** — Tambah 1 item (`{ menu_id, variant_name, quantity, note, is_ready? }`). Response `201 Created` (`group_order` terbaru).
- **`PUT /api/v1/group-orders/:group_code/my-items`** — Simpan/ganti seluruh item milik anggota dalam satu kali kirim (`{ items: [...], is_ready? }`, default `is_ready = true` jika `items` tidak kosong). Response `200 OK`.
- **`PATCH /api/v1/group-orders/:group_code/items/:item_id`** — Ubah `variant_name`, `quantity`, atau `note` item milik sendiri (`403` jika milik anggota lain).
- **`DELETE /api/v1/group-orders/:group_code/items/:item_id`** — Hapus item milik sendiri (`403` jika milik anggota lain).
- **`PATCH /api/v1/group-orders/:group_code/ready`** — Ubah status selesai memilih (`{ "is_ready": true | false }`).
- Seluruh aksi di atas memancarkan `group_order:updated` ke room `group:<group_code>`.

#### Kontrol Host & Checkout ke Pembayaran *(Khusus `is_host = true` via `X-Group-Member-Token`)*

- **`DELETE /api/v1/group-orders/:group_code/members/:member_id`** — Mengeluarkan anggota dari grup (ikut menghapus itemnya; `403` jika bukan host; `400` jika mencoba mengeluarkan diri sendiri). Emit `group_order:member_removed` & `group_order:updated`.
- **`POST /api/v1/group-orders/:group_code/cancel`** — Membatalkan sesi group order (`open` → `cancelled`).
- **`POST /api/v1/group-orders/:group_code/checkout`** — Mengubah seluruh item grup menjadi **1 order resmi** (`POST /orders` internal) lalu siap dibayar lewat Midtrans atau Kasir:
  - **Request Body:** `{ "payment_method": "midtrans" | "kasir", "customer_name"?: "...", "note"?: "..." }`
  - **Aturan Wajib:** `403` jika bukan host, `409` jika masih ada anggota dengan `is_ready = false`, `422` jika total item kosong atau ada menu habis.
  - **Response `201 Created`:** `{ group_order, order }`, serta memancarkan `order:created` dan `group_order:checked_out`.

---

## 3. Auth Staf, Pembayaran (Midtrans + Kasir), & Operasional Staf

### 3.1 Autentikasi & Manajemen Akun Staf (`/auth/*`, `/users/*`)

> Tidak ada registrasi publik. Akun `admin`, `kasir`, dan `dapur` dibuat oleh `admin`.

#### `POST /api/v1/auth/login` *(Publik)*

Login staf untuk mendapatkan token JWT.

- **Request Body:**
  ```json
  {
    "username": "kasir1",
    "password": "PasswordRahasia123"
  }
  ```
- **Response `200 OK`:**
  ```json
  {
    "status": "success",
    "message": "Login berhasil.",
    "data": {
      "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
      "token_type": "Bearer",
      "expires_in": "1d",
      "user": {
        "id": "110e8400-e29b-41d4-a716-446655440001",
        "username": "kasir1",
        "name": "Sari (Kasir)",
        "role": "kasir",
        "is_active": true
      }
    }
  }
  ```
- **Error:** `401` (kredensial salah), `403` (akun nonaktif), `422` (validasi input kosong).

#### `GET /api/v1/auth/me` *(JWT: `admin`, `kasir`, `dapur`)*

Mengambil profil staf yang sedang login dari JWT token.

- **Response `200 OK`:** Objek `user` (tanpa `password_hash`).

#### Manajemen User oleh Admin *(JWT: `admin` saja)*

- **`GET /api/v1/users`** — Daftar seluruh akun staf (tanpa `password_hash`).
- **`POST /api/v1/users`** — Buat akun staf baru:
  ```json
  {
    "username": "dapur1",
    "name": "Pak Joko (Dapur)",
    "password": "PasswordAman123",
    "role": "dapur"
  }
  ```
  - `role`: `"admin"` | `"kasir"` | `"dapur"`.
  - Response `201 Created` (atau `409 Conflict` jika `username` sudah dipakai).
- **`PATCH /api/v1/users/:id`** — Update `name`, `role`, `is_active`, atau reset `password`.

---

### 3.2 Pembayaran Midtrans & Kasir (`/payments/*`, `/orders/:order_code/payment-method`)

#### `PATCH /api/v1/orders/:order_code/payment-method` *(Publik)*

Mengubah metode bayar pesanan yang **belum lunas** (misalnya pelanggan batal bayar via Midtrans saat countdown 5 menit masih berjalan atau sudah kedaluwarsa, lalu beralih bayar di kasir).

- **Aturan Bisnis:**
  - Hanya diizinkan jika `order_status = 'menunggu_pembayaran'` dan `payment_status != 'lunas'`.
  - Jika diubah ke `"kasir"`, backend langsung memancarkan event Socket.io agar pesanan tampil di **Dashboard Kasir**.
- **Request Body:**
  ```json
  {
    "payment_method": "kasir"
  }
  ```
  - Nilai valid: `"midtrans"` | `"kasir"`.
- **Response `200 OK`:** Objek order terbaru.
- **Error:** `404` (order tidak ada), `409` (order sudah `lunas` atau `dibatalkan`), `422` (metode tidak valid).

#### `POST /api/v1/payments/midtrans` *(Publik)*

Membuat transaksi pembayaran Midtrans Sandbox (Snap / QRIS) dengan **batas waktu bayar (countdown) 5 menit**.

- **Aturan Retry:**
  - Setiap percobaan pembayaran baru (termasuk setelah gagal/kedaluwarsa) membuat `midtrans_order_id` unik dengan suffix percobaan (contoh: `ORD-20261217-0002-1`, `-2`) agar tidak ditolak Midtrans karena duplikat ID.
  - Menyertakan konfigurasi expiry Midtrans **5 menit** (`custom_expiry: { expiry_duration: 5, unit: "minute" }`).
- **Request Body:**
  ```json
  {
    "order_code": "ORD-20261217-0002"
  }
  ```
- **Response `201 Created`:**
  ```json
  {
    "status": "success",
    "message": "Transaksi Midtrans berhasil dibuat.",
    "data": {
      "payment_id": "990e8400-e29b-41d4-a716-446655440001",
      "order_code": "ORD-20261217-0002",
      "midtrans_order_id": "ORD-20261217-0002-1",
      "amount": 26000,
      "status": "pending",
      "snap_token": "66e4fa55-fdac-4ef9-91b5-733b97d1b86c",
      "redirect_url": "https://app.sandbox.midtrans.com/snap/v2/vtweb/66e4fa55-fdac-4ef9-91b5-733b97d1b86c",
      "expires_at": "2026-12-17T14:00:00.000Z"
    }
  }
  ```
- **Error:** `404` (order tidak ada), `409` (order sudah `lunas` atau `dibatalkan`), `502` (Midtrans sandbox gagal).

#### `POST /api/v1/payments/midtrans/webhook` *(Publik — Khusus Server Midtrans)*

Menerima HTTP notification dari server Midtrans saat status transaksi berubah.

- **Keamanan & Idempotensi (Wajib):**
  1. Verifikasi `signature_key` dari body Midtrans:
     `SHA512(order_id + status_code + gross_amount + MIDTRANS_SERVER_KEY)`. Jika tidak cocok → tolak `401 Unauthorized`.
  2. **Idempoten:** Jika order sudah berstatus `lunas`, webhook duplikat tidak boleh memicu transisi ulang atau error (cukup balas `200 OK`).
  3. Webhook kedaluwarsa/gagal dari attempt lama tidak boleh menurunkan status order yang sudah `lunas` di attempt baru.
- **Mapping Status Midtrans → Database:**
  - `settlement` atau `capture` (`fraud_status = "accept"`) → `payments.status = "settlement"|"capture"`, `orders.payment_status = "lunas"`, `orders.order_status = "diterima"`, `paid_at = NOW()`, lalu **emit Socket.io** ke kasir, dapur, & pelanggan.
  - `pending` → `payments.status = "pending"`, `orders.payment_status = "menunggu_verifikasi"`.
  - `expire` → `payments.status = "expire"`, `orders.payment_status = "kedaluwarsa"` (selama belum `lunas`).
  - `cancel` / `deny` → `payments.status = "cancel"|"deny"`, `orders.payment_status = "gagal"` (selama belum `lunas`).
- **Response `200 OK`:**
  ```json
  {
    "status": "success",
    "message": "Notifikasi webhook Midtrans berhasil diproses.",
    "data": {
      "order_code": "ORD-20261217-0002",
      "payment_status": "lunas",
      "order_status": "diterima"
    }
  }
  ```

#### `GET /api/v1/payments/midtrans/:order_code/status` *(Publik)*

Mengecek ulang status transaksi terakhir langsung ke Midtrans Status API (fallback jika webhook tertunda) lalu menyinkronkan ke database.

- **Response `200 OK`:**
  ```json
  {
    "status": "success",
    "message": "Status pembayaran berhasil disinkronkan.",
    "data": {
      "order_code": "ORD-20261217-0002",
      "midtrans_order_id": "ORD-20261217-0002-1",
      "transaction_status": "settlement",
      "payment_status": "lunas",
      "order_status": "diterima"
    }
  }
  ```

#### `POST /api/v1/payments/cashier/:order_code/confirm` *(JWT: `kasir`, `admin`)*

Kasir menandai pesanan `bayar di kasir` sebagai **Lunas** dan langsung mengirimnya ke antrean **Dapur** (`order_status = 'diterima'`).

- **Request Body:**
  ```json
  {
    "cash_received": 50000
  }
  ```
  - `cash_received` wajib bilangan bulat `>= total_amount` (backend menghitung `cash_change = cash_received - total_amount`).
- **Response `200 OK`:**
  ```json
  {
    "status": "success",
    "message": "Pembayaran kasir berhasil dikonfirmasi.",
    "data": {
      "order_code": "ORD-20261217-0001",
      "payment_status": "lunas",
      "order_status": "diterima",
      "total_amount": 45000,
      "cash_received": 50000,
      "cash_change": 5000,
      "paid_at": "2026-12-17T14:02:00.000Z"
    }
  }
  ```
- **Error:** `404` (order tidak ada), `409` (order sudah `lunas` atau `dibatalkan`), `422` (`cash_received < total_amount`).

#### `POST /api/v1/payments/cashier/table/:code/confirm` *(JWT: `kasir`, `admin`)*

Melunaskan seluruh pesanan aktif berstatus `menunggu_pembayaran` pada satu meja sekaligus (pembayaran gabungan di kasir).

- **Request Body (Opsional):** `{ "cash_received": 150000 }` (jika diisi, wajib `>= total_combined_amount`).
- **Response `200 OK`:** Daftar `order_code` yang dilunaskan, `total_amount`, `cash_received`, dan `cash_change`.

---

### 3.3 Operasional Antrean Pesanan Staf (`/orders/*`)

#### `GET /api/v1/orders` *(JWT: `admin`, `kasir`, `dapur`)*

Mengambil daftar pesanan untuk dashboard staf (default `data_source=live` hari ini; khusus `admin` dapat memilih `data_source=sintetis` atau `all` untuk menampilkan histori transaksi dataset DS).

- **Query Params (Opsional):**
  - `data_source` (`string`) — `live` *(default)* | `sintetis` | `all` *(nilai `sintetis`/`all` khusus `admin`; ditolak `403` untuk `kasir`/`dapur`)*.
  - `order_status` (`string`) — dukung multi-koma, mis. `?order_status=diterima,diproses,siap_diantar`.
  - `payment_status` (`string`) — mis. `belum_bayar` | `lunas`.
  - `payment_method` (`string`) — mis. `kasir` | `midtrans` | `tunai` | `qris`.
  - `table_id` (`uuid`) — filter per meja.
  - `date` (`YYYY-MM-DD`, zona WIB) — default hari ini untuk `data_source=live`; kirim `all` untuk semua tanggal. *(Jika `data_source=sintetis`/`all` tanpa `date`/`start_date`/`end_date`, menampilkan seluruh tanggal dengan pagination).*
  - `start_date` & `end_date` (`YYYY-MM-DD`, zona WIB) — rentang tanggal kustom (menimpa `date`).
  - `page` (`integer`, min `1`, default `1` saat paginated) & `limit` (`integer`, `1`–`200`, default `50` saat `data_source` `sintetis`/`all`).
  - `sort` (`asc` | `desc`) — default `asc` untuk antrean `live`, `desc` untuk `sintetis`/`all`.
  - `search` (`string`) — cari berdasarkan `order_code` atau `customer_name`.
- **Response `200 OK`:** `{ "orders": [...], "pagination": { "page": 1, "limit": 50, "total": 10000, "total_pages": 200 } }` *(field `pagination` disertakan bila memakai `page`/`limit` atau `data_source` `sintetis`/`all`)*.
- **Aturan Visibilitas Dapur:**
  - Role `dapur` hanya melihat pesanan `live` yang **sudah lunas** (`payment_status = 'lunas'` / status `diterima`, `diproses`, `siap_diantar`, `selesai`).

#### `PATCH /api/v1/orders/:id/status` *(JWT: `admin`, `kasir`, `dapur`)*

Memperbarui `order_status` secara berurutan dan menambahkan log ke `status_history`.

- **Matriks Transisi & Izin Role (Ketat):**

  | Dari Status | Ke Status | Syarat & Role Diizinkan |
  | :--- | :--- | :--- |
  | `menunggu_pembayaran` | `diterima` | **Tidak lewat endpoint ini** (hanya lewat webhook Midtrans atau `/payments/cashier/.../confirm`) |
  | `menunggu_pembayaran` | `dibatalkan` | `kasir`, `admin` (`dapur` ditolak `403`) |
  | `diterima` | `diproses` | `dapur`, `kasir`, `admin` (wajib `payment_status = 'lunas'`) |
  | `diproses` | `siap_diantar` | `dapur`, `kasir`, `admin` |
  | `siap_diantar` | `selesai` | **`kasir`, `admin` saja** (`dapur` hanya sampai `siap_diantar`, ditolak `403` jika mencoba ke `selesai`) |

- **Request Body:**
  ```json
  {
    "order_status": "diproses"
  }
  ```
- **Response `200 OK`:** Objek order terbaru beserta `status_history` terupdate.
- **Error:** `403` (role tidak berhak untuk transisi tersebut), `404` (order tidak ada), `409` (transisi status tidak valid / lompat / order belum lunas).

---

### 3.4 Manajemen Menu & Meja/QR *(Admin)*

#### CRUD Menu *(JWT: `admin` saja)*

- **`POST /api/v1/menus`** — Tambah menu baru (`name`, `category` dari 6 kategori resmi, `price > 0`, opsional `description`, `image_url`, `variants`, `portions`, `spicy_level`, `portion_weight`, `is_group_friendly`, `is_addon`, `is_available`). `slug` & `menu_code` dibuat otomatis jika tidak dikirim. Response `201 Created`.
- **`PATCH /api/v1/menus/:id`** — Update data menu (validasi `Joi`, `404` jika tidak ditemukan).
- **`PATCH /api/v1/menus/:id/availability`** — Toggle ketersediaan menu (`{ "is_available": false }`).
- **`DELETE /api/v1/menus/:id`** — Hapus menu (`order_items.menu_id` tetap aman dengan `ON DELETE SET NULL` karena snapshot `menu_name` & `unit_price` tersimpan).

#### Manajemen Meja & QR Code

- **`GET /api/v1/tables`** *(JWT: `admin`, `kasir`)* — Daftar seluruh meja beserta status aktif.
- **`POST /api/v1/tables`** *(JWT: `admin` saja)* — Tambah meja baru (`{ "code": "M19", "name": "Meja 19" }`). Response `201 Created` (`409` jika `code` duplikat).
- **`PATCH /api/v1/tables/:id`** *(JWT: `admin` saja)* — Ubah `name` atau `is_active`.
- **`GET /api/v1/tables/:id/qr`** *(JWT: `admin` saja)* — Generate QR Code meja menuju URL halaman menu pelanggan (`${FRONTEND_URL}/menu?table=${code}`).
  - Query param opsional: `format=json` (default, mengembalikan `target_url` + `qr_data_url` base64 PNG) atau `format=png` (mengembalikan file gambar `image/png`).

---

## 4. Analitik Admin & AI Proxy (FastAPI)

### 4.1 Analitik Penjualan & Pola Jam Ramai (`/analytics/*`) *(JWT: `admin` saja)*

> **Aturan Perhitungan Wajib:**
> - **Omzet & transaksi valid** hanya menghitung pesanan dengan `order_status = 'selesai'` (`dibatalkan` dihitung terpisah agar tidak menggelembungkan omzet).
> - **Zona waktu grafik jam/hari ramai:** Seluruh pengelompokan waktu wajib dikonversi dari UTC ke **`Asia/Jakarta` (WIB)** (`AT TIME ZONE 'Asia/Jakarta'`).
> - **Pemisahan data:** Gunakan `data_source` untuk membedakan order `'live'` vs `'sintetis'` (10.000 histori DS rentang `2025-11-01` s.d. `2026-10-31`).

**Query Params Bersama (berlaku di semua endpoint `/analytics/*`):**
- `period`: `week` (7 hari terakhir) | `month` (30 hari terakhir) | `year` (365 hari terakhir) | `all` *(default: `all` agar seluruh histori DS dan transaksi live langsung tampil)*.
- `start_date` & `end_date` (`YYYY-MM-DD`, WIB) — rentang kustom (menimpa `period` bila diisi).
- `data_source`: `all` *(default)* | `live` | `sintetis`.

#### `GET /api/v1/analytics/summary`

Ringkasan performa penjualan sekaligus deret waktu (*trend*) untuk grafik dashboard admin.

- **Query Tambahan:**
  - `granularity`: `day` | `week` | `month` | `year` *(opsional; default menyesuaikan `period`, mis. `day` untuk `week`/`month`, `month` untuk `year`/`all`)*.
- **Response `200 OK`:**
  ```json
  {
    "status": "success",
    "message": "Ringkasan penjualan berhasil diambil.",
    "data": {
      "filter": {
        "period": "year",
        "start_date": "2025-11-01",
        "end_date": "2026-10-31",
        "data_source": "all",
        "granularity": "month"
      },
      "summary": {
        "total_revenue": 485250000,
        "completed_orders": 9700,
        "cancelled_orders": 300,
        "average_order_value": 50026,
        "total_items_sold": 13810
      },
      "payment_breakdown": [
        { "payment_method": "kasir", "orders": 5800, "revenue": 290000000 },
        { "payment_method": "midtrans", "orders": 3900, "revenue": 195250000 }
      ],
      "trend": [
        { "bucket": "2025-11", "completed_orders": 810, "revenue": 40500000 },
        { "bucket": "2025-12", "completed_orders": 920, "revenue": 46000000 }
      ]
    }
  }
  ```

#### `GET /api/v1/analytics/top-menus`

Daftar menu terlaris berdasarkan jumlah porsi terjual dan pendapatan.

- **Query Tambahan:**
  - `category` (`string`, opsional) — filter 6 kategori resmi DB.
  - `limit` (`integer`, default `10`, maks `50`).
- **Response `200 OK`:**
  ```json
  {
    "status": "success",
    "message": "Menu terlaris berhasil diambil.",
    "data": {
      "items": [
        {
          "menu_id": "660e8400-e29b-41d4-a716-446655440001",
          "menu_code": "MNU024",
          "menu_name": "Wedang Uwuh BuNgadi",
          "category": "Wedang/Minuman",
          "qty_sold": 1250,
          "revenue": 18750000
        }
      ]
    }
  }
  ```

#### `GET /api/v1/analytics/busy-hours`

Pola distribusi jam ramai (00–23 WIB) dan hari ramai (Senin–Minggu) untuk grafik operasional warung.

- **Response `200 OK`:**
  ```json
  {
    "status": "success",
    "message": "Analisis jam ramai berhasil diambil.",
    "data": {
      "peak_hour": { "hour": 19, "label": "19:00", "orders": 1420 },
      "peak_day": { "day_of_week": 0, "day_name": "Minggu", "orders": 2150 },
      "hourly": [
        { "hour": 10, "label": "10:00", "orders": 240, "revenue": 11200000 },
        { "hour": 11, "label": "11:00", "orders": 510, "revenue": 24800000 }
      ],
      "daily": [
        { "day_of_week": 1, "day_name": "Senin", "orders": 980, "revenue": 47500000 },
        { "day_of_week": 0, "day_name": "Minggu", "orders": 2150, "revenue": 108400000 }
      ]
    }
  }
  ```

---

### 4.2 AI Proxy — Integrasi FastAPI (`/ai/*`)

> **Arsitektur & Guardrail:**
> - Frontend **tidak** memanggil layanan FastAPI secara langsung; seluruh request melewati Express (`AI_SERVICE_URL`, timeout `AI_TIMEOUT_MS=5000`).
> - Backend wajib memvalidasi item rekomendasi AI terhadap tabel `menus` (`is_available = true`) dan menghitung ulang harga/estimasi total berdasarkan harga DB.
> - **Graceful Degradation (Bukan Silent Failure):** Jika FastAPI lambat, offline, atau kuota habis, backend tetap mengembalikan `200 OK` agar halaman pemesanan pelanggan tidak *crash*, **disertai pesan `reply` yang jujur** bahwa Asisten AI sedang sibuk, flag `is_fallback: true`, `fallback_reason`, serta paket rekomendasi cadangan dari menu terlaris DB.
> - **Kontrak Internal Express ↔ FastAPI (Selaras dengan OpenAPI `bungadi-ai-service`):**
>   - Seluruh request menyertakan header `X-API-Key` dari `AI_SERVICE_API_KEY`.
>   - `POST ${AI_SERVICE_URL}/internal/ai/assistant`:
>     - Express mengirim `{ menus, prompt, people, budget, table_id, preferences, excluded }` (daftar menu `is_available = true` langsung dari DB dengan schema `id`, `name`, `category`, `price`, `is_available`, `portions`, `sold_count`, `is_addon`, `spicy_level`, `description`, `portion_weight`, `tags`).
>     - FastAPI mengembalikan `{ reply, recommended_items, estimated_total?, is_off_topic, is_fallback?, fallback_reason? }`.
>   - `POST ${AI_SERVICE_URL}/internal/ai/predictions/top-menus?horizon=1m|3m&limit=10`:
>     - Express mengirim body `{ menus }` (katalog menu DB); FastAPI mengembalikan `{ horizon, note?, is_fallback?, predictions: [{ menu_id, menu_name, category, predicted_qty, confidence }] }`.
>   - `GET ${AI_SERVICE_URL}/internal/ai/predictions/busy-hours?horizon=1m|3m`:
>     - FastAPI mengembalikan `{ horizon, note?, is_fallback?, predictions_hourly: [{ hour, label?, predicted_orders, crowd_level }], predictions_daily: [{ day_of_week, day_name, predicted_orders, crowd_level }] }`.

#### `POST /api/v1/ai/assistant` *(Publik — dengan rate limit ringan)*

Asisten Menu AI (Gemini) untuk membantu pelanggan memilih paket menu sesuai jumlah orang, anggaran, dan preferensi. Setiap permintaan disimpan ke tabel `assistant_history`.

- **Request Body:**
  ```json
  {
    "table_id": "550e8400-e29b-41d4-a716-446655440001",
    "prompt": "Rekomendasi makan siang dan wedang hangat untuk 4 orang budget 100 ribu, tidak pedas",
    "people": 4,
    "budget": 100000,
    "preferences": ["hangat", "mengenyangkan"],
    "excluded": ["pedas"]
  }
  ```
  - Wajib: `prompt` (`string`, min 3 karakter). Lainnya opsional.
- **Response `200 OK` (Normal maupun Fallback):**
  ```json
  {
    "status": "success",
    "message": "Rekomendasi menu berhasil dibuat.",
    "data": {
      "history_id": "aa0e8400-e29b-41d4-a716-446655440001",
      "reply": "Untuk 4 orang dengan anggaran Rp100.000 tanpa pedas, kami rekomendasikan paket berikut...",
      "recommended_items": [
        {
          "menu_id": "660e8400-e29b-41d4-a716-446655440002",
          "menu_name": "Soto Ayam Kampung",
          "category": "Makanan",
          "unit_price": 15000,
          "quantity": 4,
          "subtotal": 60000,
          "reason": "Menu utama favorit yang tidak pedas"
        }
      ],
      "estimated_total": 96000,
      "is_fallback": false,
      "fallback_reason": null,
      "is_off_topic": false,
      "latency_ms": 1180
    }
  }
  ```
  - Saat mode fallback aktif: `is_fallback: true`, `fallback_reason: "ai_unavailable" | "ai_timeout" | "rate_limited"`, dan `reply` secara eksplisit menjelaskan bahwa layanan AI sedang sibuk dan menampilkan rekomendasi menu terlaris yang tersedia.
- **Error:** `422` (validasi input, mis. `prompt` kosong / `budget < 0`), `429` (rate limit request publik terlampaui), `500` (kegagalan internal server/database).

#### `GET /api/v1/ai/predictions/top-menus` *(Publik & Admin)*

Prediksi menu paling laris untuk periode 1 bulan atau 3 bulan ke depan (dari FastAPI, fallback dari menu terlaris DB bila FastAPI bermasalah).

- **Query Params:**
  - `horizon`: `1m` *(default)* | `3m`
  - `limit`: `integer` *(default `10`)*
- **Response `200 OK`:**
  ```json
  {
    "status": "success",
    "message": "Prediksi menu laris berhasil diambil.",
    "data": {
      "horizon": "1m",
      "note": "Prediksi berdasarkan data simulasi",
      "is_fallback": false,
      "fallback_reason": null,
      "predictions": [
        {
          "menu_id": "660e8400-e29b-41d4-a716-446655440001",
          "menu_name": "Wedang Uwuh BuNgadi",
          "category": "Wedang/Minuman",
          "predicted_qty": 420,
          "confidence": 0.86
        }
      ]
    }
  }
  ```

#### `GET /api/v1/ai/predictions/busy-hours` *(JWT: `admin` saja)*

Prediksi jam & hari ramai ke depan untuk perencanaan staf & stok warung oleh admin.

- **Query Params:**
  - `horizon`: `1m` *(default)* | `3m`
- **Response `200 OK`:**
  ```json
  {
    "status": "success",
    "message": "Prediksi jam ramai berhasil diambil.",
    "data": {
      "horizon": "1m",
      "note": "Prediksi berdasarkan data simulasi",
      "is_fallback": false,
      "fallback_reason": null,
      "predictions_hourly": [
        { "hour": 19, "label": "19:00", "predicted_orders": 52, "crowd_level": "ramai" }
      ],
      "predictions_daily": [
        { "day_of_week": 0, "day_name": "Minggu", "predicted_orders": 185, "crowd_level": "ramai" }
      ]
    }
  }
  ```

#### `GET /api/v1/ai/assistant/history` *(JWT: `admin` saja)*

Melihat log riwayat permintaan & tingkat fallback Asisten Menu AI dari tabel `assistant_history`.

- **Query Params:** `page` (default `1`), `limit` (default `20`), `is_fallback` (`true` | `false`, opsional).
- **Response `200 OK`:**
  ```json
  {
    "status": "success",
    "message": "Riwayat Asisten Menu AI berhasil diambil.",
    "data": {
      "summary": {
        "total_requests": 25,
        "fallback_count": 3,
        "fallback_rate": 0.12
      },
      "items": [
        {
          "id": "aa0e8400-e29b-41d4-a716-446655440001",
          "table_id": "550e8400-e29b-41d4-a716-446655440001",
          "table_code": "M01",
          "table_name": "Meja 1",
          "prompt": "Rekomendasi makan siang untuk 4 orang",
          "people": 4,
          "budget": 100000,
          "preferences": ["hangat"],
          "excluded": ["pedas"],
          "reply": "...",
          "recommended_items": [],
          "estimated_total": 96000,
          "is_fallback": false,
          "is_off_topic": false,
          "latency_ms": 1180,
          "created_at": "2026-12-18T14:00:00.000Z"
        }
      ],
      "pagination": {
        "page": 1,
        "limit": 20,
        "total": 25,
        "total_pages": 2
      }
    }
  }
  ```

---

## 5. Event Real-time (`Socket.io`)

Target latensi pembaruan antar perangkat adalah **≤ 2 detik**.

### 5.1 Koneksi, Autentikasi, & Pembagian Room

Socket.io berjalan pada server HTTP yang sama dengan REST API. Untuk menjaga privasi meja dan memisahkan antrean kasir vs dapur, seluruh event disalurkan melalui **Room**:

1. **Room Staf (Wajib Token JWT via Handshake):**
   Klien dashboard kasir/dapur/admin menghubungkan socket dengan menyertakan token JWT:
   ```javascript
   const socket = io(BASE_URL, {
     auth: { token: "<jwt_token>" }
   });
   ```
   Backend memverifikasi JWT saat koneksi masuk dan memasukkan socket secara otomatis:
   - Role `kasir` atau `admin` → otomatis join room **`cashier`**.
   - Role `dapur` atau `admin` → otomatis join room **`kitchen`**.

2. **Room Pelanggan (Publik — Tanpa JWT):**
   Setelah membuka halaman meja, detail pesanan, atau link group order, Frontend mengirim event join:
   - **Client → Server:** `join:table` dengan payload `{ "table_code": "M01" }` → masuk room **`table:M01`**.
   - **Client → Server:** `join:order` dengan payload `{ "order_code": "ORD-20261217-0002" }` → masuk room **`order:ORD-20261217-0002`**.
   - **Client → Server:** `join:group` dengan payload `{ "group_code": "GRP-7K9M2P" }` → masuk room **`group:GRP-7K9M2P`**.
   - *(Opsional keluar room: `leave:table` / `leave:order` / `leave:group` dengan payload yang sama.)*

---

### 5.2 Daftar Event Server → Client

#### 1. `order:created`

Dipancarkan saat pesanan baru berhasil dibuat melalui `POST /api/v1/orders`.

- **Target Room:**
  - `cashier` *(hanya jika `payment_method = 'kasir'`)*
  - `table:<table_code>` *(jika `order_type = 'meja'`, agar teman satu meja langsung melihat pesanan masuk)*
  > **Catatan:** Pesanan **belum** dikirim ke room `kitchen` sebelum berstatus **Lunas**.
- **Payload:**
  ```json
  {
    "id": "770e8400-e29b-41d4-a716-446655440011",
    "order_code": "ORD-20261217-0002",
    "order_type": "meja",
    "table": { "id": "550e8400-...", "code": "M01", "name": "Meja 1" },
    "customer_name": "Arya",
    "guest_count": 4,
    "payment_method": "kasir",
    "payment_status": "belum_bayar",
    "order_status": "menunggu_pembayaran",
    "total_amount": 26000,
    "items": [
      { "menu_name": "Indomie", "variant_name": "Goreng", "quantity": 2, "subtotal": 26000 }
    ],
    "created_at": "2026-12-17T13:55:00.000Z"
  }
  ```

#### 2. `order:paid`

Dipancarkan tepat ketika pembayaran dinyatakan **Lunas** (baik lewat webhook/cek status Midtrans maupun konfirmasi kasir), sehingga `order_status` berubah menjadi `"diterima"` dan **resmi masuk antrean Dapur**.

- **Target Room:** `kitchen`, `cashier`, `table:<table_code>`, `order:<order_code>`
- **Payload:**
  ```json
  {
    "id": "770e8400-e29b-41d4-a716-446655440011",
    "order_code": "ORD-20261217-0002",
    "order_type": "meja",
    "table": { "id": "550e8400-...", "code": "M01", "name": "Meja 1" },
    "customer_name": "Arya",
    "guest_count": 4,
    "payment_method": "midtrans",
    "payment_status": "lunas",
    "order_status": "diterima",
    "total_amount": 26000,
    "items": [
      { "menu_name": "Indomie", "variant_name": "Goreng", "quantity": 2, "note": "Agak pedas" }
    ],
    "paid_at": "2026-12-17T13:57:10.000Z"
  }
  ```

#### 3. `order:status_updated`

Dipancarkan setiap kali status pesanan berubah oleh staf (`diterima` → `diproses` → `siap_diantar` → `selesai`, atau `menunggu_pembayaran` → `dibatalkan`).

- **Target Room:** `cashier`, `kitchen`, `table:<table_code>`, `order:<order_code>`
- **Payload:**
  ```json
  {
    "id": "770e8400-e29b-41d4-a716-446655440011",
    "order_code": "ORD-20261217-0002",
    "table": { "id": "550e8400-...", "code": "M01", "name": "Meja 1" },
    "payment_status": "lunas",
    "order_status": "diproses",
    "status_history": [
      { "status": "menunggu_pembayaran", "at": "2026-12-17T13:55:00.000Z" },
      { "status": "diterima", "at": "2026-12-17T13:57:10.000Z" },
      { "status": "diproses", "at": "2026-12-17T13:58:00.000Z" }
    ],
    "updated_at": "2026-12-17T13:58:00.000Z"
  }
  ```

#### 4. `payment:status_updated`

Dipancarkan saat status pembayaran non-lunas diperbarui (mis. Midtrans `pending`, `expire`, `cancel`, `deny`) atau saat pelanggan mengganti metode pembayaran (mis. `midtrans` → `kasir` di tengah countdown 5 menit).

- **Target Room:** `order:<order_code>`, `table:<table_code>`, dan `cashier` *(wajib bila `payment_method` berubah ke `"kasir"` atau pembatalan)*
- **Payload:**
  ```json
  {
    "order_id": "770e8400-e29b-41d4-a716-446655440011",
    "order_code": "ORD-20261217-0002",
    "table": { "id": "550e8400-...", "code": "M01", "name": "Meja 1" },
    "payment_method": "kasir",
    "payment_status": "belum_bayar",
    "order_status": "menunggu_pembayaran",
    "updated_at": "2026-12-17T13:59:00.000Z"
  }
  ```

#### 5. `menu:availability_updated`

Dipancarkan global (`io.emit`) saat admin mengubah status ketersediaan menu (`is_available`), agar pelanggan tidak telanjur memesan menu yang baru habis.

- **Target Room:** Seluruh klien terhubung
- **Payload:**
  ```json
  {
    "menu_id": "660e8400-e29b-41d4-a716-446655440001",
    "menu_code": "MNU024",
    "name": "Wedang Uwuh BuNgadi",
    "is_available": false,
    "updated_at": "2026-12-17T14:10:00.000Z"
  }
  ```

#### 6. `group_order:updated`

Dipancarkan ke seluruh anggota di room `group:<group_code>` setiap kali ada anggota bergabung, menambah/mengubah/menghapus item, mengubah status `is_ready`, dikeluarkan host, atau sesi dibatalkan.

- **Target Room:** `group:<group_code>`
- **Payload:** Objek `group_order` terbaru lengkap (termasuk `can_checkout`, `all_members_ready`, dan `members[].items`).

#### 7. `group_order:member_removed`

Dipancarkan ketika host mengeluarkan seorang anggota melalui `DELETE /api/v1/group-orders/:group_code/members/:member_id`.

- **Target Room:** `group:<group_code>`
- **Payload:** `{ "group_code": "GRP-7K9M2P", "removed_member_id": "..." }`

#### 8. `group_order:checked_out`

Dipancarkan ketika host menyelesaikan pemilihan grup dan menekan lanjut ke pembayaran (`POST /api/v1/group-orders/:group_code/checkout`), agar seluruh anggota di halaman grup berpindah ke status pelacakan/pembayaran order resmi.

- **Target Room:** `group:<group_code>`
- **Payload:** `{ "group_code": "GRP-7K9M2P", "status": "checked_out", "order": { ... }, "group_order": { ... } }`

### 5.3 Rencana Cadangan Koneksi Putus

Jika koneksi Socket.io terputus sementara di HP pelanggan atau dashboard staf, Frontend menyediakan tombol refresh manual dan/atau polling berkala ke `GET /api/v1/orders/:order_code`, `GET /api/v1/tables/:code/orders`, atau `GET /api/v1/orders`.

---

## 6. Checklist Sinkronisasi Tim

- **Frontend (Nafal):**
  - Gunakan format `snake_case`, ISO 8601 UTC (format ke WIB di UI), dan nominal `integer` Rupiah.
  - Format URL QR meja: `${FRONTEND_URL}/menu?table=<table_code>`.
  - Tab menu utama `makanan` / `minuman` / `snack` dengan sub-filter 6 kategori resmi DB; tombol aksi status mengikuti aturan `payment_status === 'lunas'`.
  - Terapkan koneksi `Socket.io` (JWT handshake untuk `kasir`/`dapur`/`admin`, `join:table` / `join:order` untuk pelanggan) + fallback polling.
- **AI Engine (Destra & Waldi):**
  - Endpoint internal `/internal/ai/*` sudah selaras dengan FastAPI (`bungadi-ai-service`); pastikan model Gemini pada `/health` aktif (tidak `api_error_404` dari model usang) dan rantai sertifikat SSL server mengirimkan `fullchain`.
