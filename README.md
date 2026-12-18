# bungadi-backend

Backend REST API dan layanan real-time untuk aplikasi pemesanan mandiri berbasis QR code per meja **Wedanguwuh BUNGADI** (Capstone Tim **A26-CS104**).

Dibangun menggunakan **Node.js**, **Express 5**, **PostgreSQL**, dan **Socket.io** untuk menangani alur pemesanan pelanggan dari meja/bungkus, pembayaran kasir & Midtrans Sandbox, antrean dapur real-time, analitik penjualan Admin, serta integrasi layanan AI FastAPI (Asisten Menu & Prediksi).

---

## Fitur Utama

- **Pemesanan QR Per Meja & Bungkus:** Validasi kode meja (`M01`–`M18`), kalkulasi harga di server (*snapshot* `unit_price`), dan generator `order_code` (`ORD-YYYYMMDD-XXXX`) aman-konkuren menggunakan `pg_advisory_xact_lock`.
- **Pembayaran Kasir & Midtrans Sandbox:**
  - Konfirmasi pembayaran tunai/kasir satuan maupun gabungan per meja (rombongan).
  - Integrasi Midtrans Snap Sandbox dengan verifikasi `signature_key` SHA-512 (*timing-safe*), webhook idempoten, anti-downgrade *retry* attempt, dan endpoint sinkronisasi status.
- **Antrean Dapur Real-time (`Socket.io`):** Update instan (`order:created`, `order:paid`, `order:status_updated`, `payment:status_updated`, `menu:availability_updated`) ke room `cashier`, `kitchen`, `table:<code>`, dan `order:<order_code>`.
- **Autentikasi & RBAC Staf:** Login berbasis JWT + `bcrypt` tanpa registrasi publik dengan pembatasan akses peran (`admin`, `kasir`, `dapur`).
- **Manajemen Menu & QR Generator:** CRUD menu, label Top 5 *best seller*, toggle ketersediaan real-time, serta generator QR code meja (JSON data URL maupun PNG).
- **Analitik Penjualan (WIB):** Ringkasan omzet, menu terlaris, dan pola jam/hari ramai `Asia/Jakarta` dengan filter periode dan `data_source` (`live` / `sintetis`).
- **AI Proxy & Guardrail:** Gateway ke layanan FastAPI untuk Asisten Menu dan prediksi jam ramai/menu laris, lengkap dengan validasi harga/stok terhadap PostgreSQL, penyimpanan riwayat (`assistant_history`), rate limiter, dan *fallback* otomatis berbasis data DB.

---

## Tech Stack

- **Runtime & Web Framework:** Node.js (v22+ disarankan), Express 5
- **Database:** PostgreSQL (`pg`)
- **Validasi Input:** `joi`
- **Auth & Security:** `jsonwebtoken`, `bcrypt`, `cors`, `dotenv`
- **Real-time:** `socket.io`
- **Pembayaran & QR:** `midtrans-client`, `qrcode`
- **Testing:** `node --test` (unit/integrasi) & skrip uji live E2E (`tests/e2e-live.js`)

---

## Struktur Proyek

```text
bungadi-backend/
├── db/
│   ├── data/
│   │   ├── historical-orders.json.gz   # Dataset historis sintetis untuk analytics
│   │   └── menus.json                  # 68 master menu resmi BUNGADI
│   ├── migrate.js                      # Runner schema.sql idempoten
│   ├── schema.sql                      # Definisi tabel, constraint, & trigger PostgreSQL
│   ├── seed.js                         # Seeder akun staf, 18 meja, & 68 menu
│   └── seed-history.js                 # Seeder histori pesanan untuk analytics/prediksi
├── src/
│   ├── config/                         # DB pool, CORS, Midtrans gateway, & AI client
│   ├── constants/                      # Enum role, status order, kategori menu, AI, analytics
│   ├── controllers/                    # Handler request/response & pemancar Socket.io
│   ├── middlewares/                    # JWT auth/RBAC, validasi Joi, rate limit, error handler
│   ├── routes/                         # Definisi routing /api/v1/*
│   ├── services/                       # Logika bisnis & transaksi PostgreSQL
│   ├── socket/                         # Setup Socket.io & room event emitters
│   ├── utils/                          # AppError, JWT, transaction helper, format response & WIB
│   ├── validators/                     # Skema validasi Joi (body, query, params)
│   ├── app.js                          # Konfigurasi Express app
│   └── server.js                       # HTTP server + Socket.io entrypoint
├── tests/
│   ├── *.test.js                       # 47 unit/integration tests (mock DB + HTTP/WS nyata)
│   └── e2e-live.js                     # Uji live 20 pesanan simultan, real-time, & input invalid
├── API_CONTRACT.md                     # Spesifikasi lengkap REST API v1 & event Socket.io
├── docker-compose.yml                  # PostgreSQL 15 container untuk development lokal
├── .env.example                        # Template environment variables
└── package.json
```

---

## Setup & Menjalankan Secara Lokal

### 1. Prasyarat

- **Node.js** v22 atau lebih baru (menggunakan `fetch` dan `WebSocket` bawaan)
- **npm**
- **PostgreSQL 15+** (bisa via Docker Compose yang tersedia atau database cloud seperti Neon/Supabase)

### 2. Instalasi & Konfigurasi Environment

```bash
git clone https://github.com/wedanguwuh-bungadi/bungadi-backend.git
cd bungadi-backend
npm install
cp .env.example .env
```

Isi variabel pada `.env` (jangan pernah commit `.env` ke repository):

| Variabel | Keterangan | Contoh / Default |
| :--- | :--- | :--- |
| `PORT` | Port HTTP server Express & Socket.io | `3000` |
| `NODE_ENV` | Mode runtime (`development` / `production`) | `development` |
| `CORS_ORIGIN` | Daftar origin frontend yang diizinkan (pisahkan dengan koma) | `http://localhost:5173` |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_PORT` | Kredensial container PostgreSQL lokal (`docker-compose.yml`) | `bungadi` / `bungadi` / `bungadi_dev` / `5432` |
| `DATABASE_URL` | Connection string PostgreSQL target (Docker lokal atau Neon/Supabase) | `postgresql://bungadi:bungadi_dev@localhost:5432/bungadi` |
| `DATABASE_SSL` | Aktifkan SSL koneksi PostgreSQL (`true` untuk Neon/cloud, `false` untuk Docker lokal) | `false` |
| `JWT_SECRET` | Secret acak panjang untuk menandatangani token JWT | *(isi string acak >= 32 karakter)* |
| `JWT_EXPIRES_IN` | Masa berlaku token JWT staf | `1d` |
| `SEED_ADMIN_*`, `SEED_KASIR_*`, `SEED_DAPUR_*` | Username, nama, & password awal untuk `npm run db:seed` | `admin` / `kasir1` / `dapur1` |
| `MIDTRANS_SERVER_KEY`, `MIDTRANS_CLIENT_KEY`, `MIDTRANS_IS_PRODUCTION` | Kredensial Midtrans Sandbox (opsional jika menggunakan pembayaran kasir) | `MIDTRANS_IS_PRODUCTION=false` |
| `AI_SERVICE_URL`, `AI_TIMEOUT_MS`, `AI_SERVICE_API_KEY` | URL base FastAPI AE, timeout request (ms), dan API key opsional | `http://localhost:8000`, `5000` |
| `FRONTEND_URL` | Base URL frontend untuk tautan di dalam QR Code meja | `http://localhost:5173` |

### 3. Menjalankan Database, Migrasi, & Seeder

Jika menggunakan PostgreSQL Docker lokal:

```bash
docker compose up -d
```

Lalu jalankan migrasi skema dan seeder data awal (staf, 18 meja `M01`–`M18`, dan 68 menu):

```bash
npm run db:migrate
npm run db:seed
```

*(Opsional)* Isi data historis sintetis untuk keperluan analitik admin dan prediksi:

```bash
npm run db:seed:history
```

### 4. Menjalankan Server

- Mode development (auto-reload dengan `nodemon`):
  ```bash
  npm run dev
  ```
- Mode production:
  ```bash
  npm start
  ```

Cek kesiapan server dan koneksi database di `GET http://localhost:3000/api/v1/health`.

---

## Pengujian (`Testing`)

### 1. Unit & Integration Test (`npm test`)

Menjalankan seluruh **47 skenario uji** (`tests/*.test.js`) berbasis `node --test` dengan mock DB in-memory serta koneksi HTTP dan WebSocket nyata:

```bash
npm test
```

### 2. Live End-to-End, Simultan, & Invalid Input Test (`npm run test:e2e`)

Skrip [`tests/e2e-live.js`](tests/e2e-live.js) menguji sistem secara *end-to-end* ke server Express & database PostgreSQL live:

- **20 Pesanan Simultan (4 Meja × 5 Pesanan):** Mengirim 20 request `POST /api/v1/orders` secara paralel (`Promise.all`) ke meja `M01`–`M04`, memverifikasi waktu eksekusi `< 1 menit`, urutan `order_code` (`ORD-YYYYMMDD-XXXX`) unik & berurutan tanpa tertukar meja, konfirmasi kasir satuan & gabungan meja, aliran antrean dapur, serta penerimaan event Socket.io (`order:created`, `order:paid`, `order:status_updated`) dalam `<= 2 detik`.
- **29 Skenario Input Invalid, RBAC, & Negative Flows:** Menguji body JSON rusak (`400`), QR meja tidak terdaftar (`404`), validasi Joi pesanan/menu/AI/analytics (`400`/`422`), menu berstatus habis (`422`), auth tanpa/token salah (`401`), pembatasan role `admin`/`kasir`/`dapur` (`403`), transisi status ilegal (`409`), webhook Midtrans tidak lengkap (`400`), serta *fallback* Asisten Menu AI.
- **Auto-Cleanup Aman:** Seluruh data uji memakai tag `[E2E-TEST-...]` dan otomatis dibersihkan di akhir proses pada target lokal (gunakan `E2E_SKIP_CLEANUP=true` jika ingin membiarkan data uji).

Jalankan dengan server aktif atau langsung secara standalone (menggunakan konfigurasi DB & kredensial `SEED_*` dari `.env`):

```bash
npm run test:e2e
```

Atau arahkan ke server yang sudah di-deploy (misalnya Render):

```bash
E2E_BASE_URL=https://<domain-backend> npm run test:e2e
```

---

## Ringkasan API (`/api/v1`) & Real-time Events

Dokumentasi payload, query parameter, contoh response, dan kontrak internal FastAPI tersedia lengkap di [API_CONTRACT.md](API_CONTRACT.md).

### Endpoint REST Utama

| Kelompok | Endpoint | Akses | Ringkasan |
| :--- | :--- | :--- | :--- |
| **Health** | `GET /api/v1/health` | Publik | Cek status server & koneksi PostgreSQL |
| **Auth** | `POST /api/v1/auth/login` | Publik | Login staf & dapatkan JWT |
| | `GET /api/v1/auth/me` | Staf (`admin`/`kasir`/`dapur`) | Ambil profil user yang sedang login |
| **Users** | `GET`, `POST /api/v1/users`, `PATCH /api/v1/users/:id` | `admin` | Kelola akun staf |
| **Tables** | `GET /api/v1/tables/:code` | Publik | Validasi kode meja hasil scan QR |
| | `GET /api/v1/tables/:code/orders` | Publik | Daftar pesanan aktif bersama per meja |
| | `GET /api/v1/tables` | `admin`, `kasir` | Daftar seluruh meja |
| | `POST /api/v1/tables`, `PATCH /api/v1/tables/:id`, `GET /api/v1/tables/:id/qr` | `admin` | Kelola meja & generate QR (JSON/PNG) |
| **Menus** | `GET /api/v1/menus`, `GET /api/v1/menus/:id` | Publik | Daftar menu + Top 5 *best seller* & detail menu |
| | `POST`, `PATCH`, `DELETE /api/v1/menus/:id`, `PATCH /api/v1/menus/:id/availability` | `admin` | CRUD menu & toggle ketersediaan |
| **Orders** | `POST /api/v1/orders` | Publik | Buat pesanan baru (`meja` / `bungkus`) |
| | `GET /api/v1/orders/:order_code` | Publik | Lacak detail & status pesanan |
| | `PATCH /api/v1/orders/:order_code/payment-method` | Publik | Ubah metode bayar (`midtrans` ↔ `kasir`) sebelum lunas |
| | `GET /api/v1/orders` | `admin`, `kasir`, `dapur` | Antrean pesanan staf (`dapur` hanya lihat `lunas`) |
| | `PATCH /api/v1/orders/:id/status` | `admin`, `kasir`, `dapur` | Update status sesuai matriks transisi & role |
| **Payments** | `POST /api/v1/payments/midtrans` | Publik | Buat transaksi Midtrans Snap Sandbox |
| | `POST /api/v1/payments/midtrans/webhook` | Midtrans Server | Webhook notifikasi terverifikasi SHA-512 & idempoten |
| | `GET /api/v1/payments/midtrans/:order_code/status` | Publik | Sinkronisasi ulang status transaksi Midtrans |
| | `POST /api/v1/payments/cashier/:order_code/confirm` | `kasir`, `admin` | Konfirmasi pembayaran kasir satuan |
| | `POST /api/v1/payments/cashier/table/:code/confirm` | `kasir`, `admin` | Pelunasan gabungan seluruh pesanan pending per meja |
| **Analytics** | `GET /api/v1/analytics/summary`, `top-menus`, `busy-hours` | `admin` | Ringkasan penjualan, menu laris, & pola jam ramai WIB |
| **AI Proxy** | `POST /api/v1/ai/assistant` | Publik *(rate-limited)* | Rekomendasi paket menu AI + fallback DB |
| | `GET /api/v1/ai/predictions/top-menus` | Publik / Admin | Prediksi menu laris (`1m` / `3m`) + fallback DB |
| | `GET /api/v1/ai/predictions/busy-hours`, `GET /api/v1/ai/assistant/history` | `admin` | Prediksi jam ramai & log penggunaan Asisten AI |

### Event Socket.io (Server → Client)

- **Room Staf (Handshake JWT):** `cashier` (`kasir`/`admin`), `kitchen` (`dapur`/`admin`)
- **Room Pelanggan:** `table:<CODE>` (via event `join:table` / `leave:table`) dan `order:<ORDER_CODE>` (via `join:order` / `leave:order`)
- **Event yang dipancarkan:** `order:created`, `order:paid`, `order:status_updated`, `payment:status_updated`, `menu:availability_updated`

---

## Panduan Deployment (Render + PostgreSQL Neon)

1. Siapkan database PostgreSQL di **Neon** (atau Supabase), lalu jalankan migrasi dan seeder awal dari lokal dengan `DATABASE_URL` target dan `DATABASE_SSL=true`:
   ```bash
   npm run db:migrate
   npm run db:seed
   npm run db:seed:history
   ```
2. Buat **Web Service** baru di **Render** yang terhubung ke repository ini:
   - **Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/v1/health`
3. Konfigurasikan **Environment Variables** di dashboard Render (`NODE_ENV=production`, `DATABASE_URL`, `DATABASE_SSL=true`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `CORS_ORIGIN`, `FRONTEND_URL`, serta `MIDTRANS_*` dan `AI_SERVICE_*` sesuai layanan aktif).
4. Setelah service aktif, verifikasi dengan `GET https://<domain-render>/api/v1/health` lalu jalankan uji E2E jarak jauh bila diperlukan (`E2E_BASE_URL=https://<domain-render> npm run test:e2e`).
