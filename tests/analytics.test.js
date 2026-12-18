const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

process.env.CORS_ORIGIN = 'http://localhost:5173';
process.env.JWT_SECRET =
    process.env.JWT_SECRET || 'test-jwt-secret-untuk-unit-test-bungadi-32chars';
process.env.JWT_EXPIRES_IN = '1d';

const pool = require('../src/config/db');
const app = require('../src/app');
const { signAccessToken } = require('../src/utils/jwt');
const { resolveAnalyticsFilter } = require('../src/services/analytics-service');

const SAMPLE_USERS = [
    {
        id: '110e8400-e29b-41d4-a716-446655440001',
        username: 'admin',
        name: 'Admin BUNGADI',
        role: 'admin',
        is_active: true,
    },
    {
        id: '110e8400-e29b-41d4-a716-446655440002',
        username: 'kasir1',
        name: 'Sari (Kasir)',
        role: 'kasir',
        is_active: true,
    },
    {
        id: '110e8400-e29b-41d4-a716-446655440003',
        username: 'dapur1',
        name: 'Pak Joko (Dapur)',
        role: 'dapur',
        is_active: true,
    },
];

const SAMPLE_MENUS = [
    {
        id: '660e8400-e29b-41d4-a716-446655440001',
        menu_code: 'MNU024',
        name: 'Wedang Uwuh BuNgadi',
        category: 'Wedang/Minuman',
    },
    {
        id: '660e8400-e29b-41d4-a716-446655440002',
        menu_code: 'MNU001',
        name: 'Soto Ayam Kampung',
        category: 'Makanan',
    },
    {
        id: '660e8400-e29b-41d4-a716-446655440003',
        menu_code: 'MNU031',
        name: 'Kopi BuNgadi',
        category: 'Kopi',
    },
    {
        id: '660e8400-e29b-41d4-a716-446655440004',
        menu_code: 'MNU041',
        name: 'Tempe Mendoan',
        category: 'Snack',
    },
];

function buildSampleDataset() {
    // Sengaja memakai timestamp UTC lintas batas tengah malam WIB untuk verifikasi konversi Asia/Jakarta
    const orders = [
        // 1) Sintetis selesai: 2025-11-02 19:15 WIB (Minggu, 2025-11-02T12:15:00Z), tunai
        {
            id: '990e8400-e29b-41d4-a716-446655440001',
            order_status: 'selesai',
            payment_method: 'tunai',
            data_source: 'sintetis',
            total_amount: 45000,
            created_at: '2025-11-02T12:15:00.000Z',
        },
        // 2) Sintetis selesai: 2025-11-02 19:45 WIB (Minggu), qris
        {
            id: '990e8400-e29b-41d4-a716-446655440002',
            order_status: 'selesai',
            payment_method: 'qris',
            data_source: 'sintetis',
            total_amount: 30000,
            created_at: '2025-11-02T12:45:00.000Z',
        },
        // 3) Sintetis dibatalkan: 2025-11-02 15:00 WIB -> TIDAK boleh masuk omzet/top-menus/busy-hours
        {
            id: '990e8400-e29b-41d4-a716-446655440003',
            order_status: 'dibatalkan',
            payment_method: 'tunai',
            data_source: 'sintetis',
            total_amount: 99000,
            created_at: '2025-11-02T08:00:00.000Z',
        },
        // 4) Live selesai: 2026-12-17 23:30 WIB (Kamis, 2026-12-17T16:30:00Z), kasir
        {
            id: '990e8400-e29b-41d4-a716-446655440004',
            order_status: 'selesai',
            payment_method: 'kasir',
            data_source: 'live',
            total_amount: 24000,
            created_at: '2026-12-17T16:30:00.000Z',
        },
        // 5) Live selesai: 2026-12-18 00:30 WIB (Jumat, 2026-12-17T17:30:00Z - masih tgl 17 di UTC!), midtrans
        {
            id: '990e8400-e29b-41d4-a716-446655440005',
            order_status: 'selesai',
            payment_method: 'midtrans',
            data_source: 'live',
            total_amount: 55000,
            created_at: '2026-12-17T17:30:00.000Z',
        },
        // 6) Live aktif (diproses): tidak boleh masuk omzet selesai maupun cancelled_orders
        {
            id: '990e8400-e29b-41d4-a716-446655440006',
            order_status: 'diproses',
            payment_method: 'midtrans',
            data_source: 'live',
            total_amount: 40000,
            created_at: '2026-12-18T10:00:00.000Z',
        },
        // 7) Live dibatalkan: 2026-12-18 11:00 WIB
        {
            id: '990e8400-e29b-41d4-a716-446655440007',
            order_status: 'dibatalkan',
            payment_method: 'kasir',
            data_source: 'live',
            total_amount: 15000,
            created_at: '2026-12-18T04:00:00.000Z',
        },
    ];

    const orderItems = [
        // Order 1 (selesai)
        {
            order_id: '990e8400-e29b-41d4-a716-446655440001',
            menu_id: '660e8400-e29b-41d4-a716-446655440001',
            menu_name: 'Wedang Uwuh BuNgadi',
            quantity: 3,
            subtotal: 30000,
        },
        {
            order_id: '990e8400-e29b-41d4-a716-446655440001',
            menu_id: '660e8400-e29b-41d4-a716-446655440002',
            menu_name: 'Soto Ayam Kampung',
            quantity: 1,
            subtotal: 15000,
        },
        // Order 2 (selesai)
        {
            order_id: '990e8400-e29b-41d4-a716-446655440002',
            menu_id: '660e8400-e29b-41d4-a716-446655440002',
            menu_name: 'Soto Ayam Kampung',
            quantity: 2,
            subtotal: 30000,
        },
        // Order 3 (dibatalkan - tidak boleh dihitung)
        {
            order_id: '990e8400-e29b-41d4-a716-446655440003',
            menu_id: '660e8400-e29b-41d4-a716-446655440004',
            menu_name: 'Tempe Mendoan',
            quantity: 10,
            subtotal: 99000,
        },
        // Order 4 (selesai, 2026-12-17 23:30 WIB)
        {
            order_id: '990e8400-e29b-41d4-a716-446655440004',
            menu_id: '660e8400-e29b-41d4-a716-446655440003',
            menu_name: 'Kopi BuNgadi',
            quantity: 2,
            subtotal: 24000,
        },
        // Order 5 (selesai, 2026-12-18 00:30 WIB; mencakup 1 item menu yang sudah dihapus)
        {
            order_id: '990e8400-e29b-41d4-a716-446655440005',
            menu_id: '660e8400-e29b-41d4-a716-446655440001',
            menu_name: 'Wedang Uwuh BuNgadi',
            quantity: 2,
            subtotal: 20000,
        },
        {
            order_id: '990e8400-e29b-41d4-a716-446655440005',
            menu_id: '660e8400-e29b-41d4-a716-446655440004',
            menu_name: 'Tempe Mendoan',
            quantity: 3,
            subtotal: 24000,
        },
        {
            order_id: '990e8400-e29b-41d4-a716-446655440005',
            menu_id: null,
            menu_name: 'Menu Musiman Terhapus',
            quantity: 1,
            subtotal: 11000,
        },
        // Order 6 (diproses - tidak boleh dihitung)
        {
            order_id: '990e8400-e29b-41d4-a716-446655440006',
            menu_id: '660e8400-e29b-41d4-a716-446655440003',
            menu_name: 'Kopi BuNgadi',
            quantity: 4,
            subtotal: 40000,
        },
    ];

    return { orders, orderItems };
}

function getWibParts(isoTimestamp) {
    const wibMs = Date.parse(isoTimestamp) + 7 * 3600000;
    const d = new Date(wibMs);
    const year = d.getUTCFullYear();
    const month = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    const hour = d.getUTCHours();
    const dayOfWeek = d.getUTCDay();

    // Hitung ISO week (IYYY-WIW) di kalender WIB
    const tmp = new Date(Date.UTC(year, d.getUTCMonth(), d.getUTCDate()));
    const isoDay = tmp.getUTCDay() || 7;
    tmp.setUTCDate(tmp.getUTCDate() + 4 - isoDay);
    const isoYear = tmp.getUTCFullYear();
    const yearStart = new Date(Date.UTC(isoYear, 0, 1));
    const weekNo = Math.ceil(((tmp - yearStart) / 86400000 + 1) / 7);

    return {
        day: `${year}-${month}-${day}`,
        date: `${year}-${month}-${day}`,
        month: `${year}-${month}`,
        year: `${year}`,
        week: `${isoYear}-W${String(weekNo).padStart(2, '0')}`,
        hour,
        dayOfWeek,
    };
}

function extractFiltersFromSql(sql, params) {
    const conditions = [];
    const statusMatch = sql.match(/o\.order_status = \$(\d+)/);
    if (statusMatch) conditions.push({ type: 'order_status', val: params[Number(statusMatch[1]) - 1] });

    const sourceMatch = sql.match(/o\.data_source = \$(\d+)/);
    if (sourceMatch) conditions.push({ type: 'data_source', val: params[Number(sourceMatch[1]) - 1] });

    const startMatch = sql.match(/o\.created_at >= \(\$?(\d+)::date/);
    if (startMatch) conditions.push({ type: 'start_date', val: params[Number(startMatch[1]) - 1] });

    const endMatch = sql.match(/o\.created_at < \(\(\$(\d+)::date/);
    if (endMatch) conditions.push({ type: 'end_date', val: params[Number(endMatch[1]) - 1] });

    const catMatch = sql.match(/m\.category = ANY\(\$(\d+)::text\[\]\)/);
    if (catMatch) conditions.push({ type: 'categories', val: params[Number(catMatch[1]) - 1] });

    const limitMatch = sql.match(/LIMIT \$(\d+)/);
    const limit = limitMatch ? params[Number(limitMatch[1]) - 1] : null;

    return { conditions, limit };
}

function filterOrders(orders, conditions) {
    return orders.filter((order) => {
        const wib = getWibParts(order.created_at);
        for (const cond of conditions) {
            if (cond.type === 'order_status' && order.order_status !== cond.val) return false;
            if (cond.type === 'data_source' && order.data_source !== cond.val) return false;
            if (cond.type === 'start_date' && wib.date < cond.val) return false;
            if (cond.type === 'end_date' && wib.date > cond.val) return false;
        }
        return true;
    });
}

function createAnalyticsMockPool(dataset, recordedSql = []) {
    const menuById = new Map(SAMPLE_MENUS.map((m) => [m.id, m]));

    return async (sql, params = []) => {
        recordedSql.push(sql);

        if (sql.includes('FROM users WHERE id = $1')) {
            const user = SAMPLE_USERS.find((u) => u.id === params[0]);
            return { rows: user ? [user] : [] };
        }

        const { conditions, limit } = extractFiltersFromSql(sql, params);
        const matchedOrders = filterOrders(dataset.orders, conditions);
        const matchedOrderIds = new Set(matchedOrders.map((o) => o.id));

        if (sql.includes('AS total_revenue') && sql.includes('AS completed_orders')) {
            const completed = matchedOrders.filter((o) => o.order_status === 'selesai');
            const cancelled = matchedOrders.filter((o) => o.order_status === 'dibatalkan');
            const totalRevenue = completed.reduce((sum, o) => sum + o.total_amount, 0);
            return {
                rows: [
                    {
                        total_revenue: String(totalRevenue),
                        completed_orders: completed.length,
                        cancelled_orders: cancelled.length,
                    },
                ],
            };
        }

        if (sql.includes('AS total_items_sold')) {
            const qty = dataset.orderItems
                .filter((it) => matchedOrderIds.has(it.order_id))
                .reduce((sum, it) => sum + it.quantity, 0);
            return { rows: [{ total_items_sold: qty }] };
        }

        if (sql.includes('AS payment_method') && sql.includes('FROM orders o')) {
            const map = new Map();
            for (const o of matchedOrders) {
                let method = o.payment_method;
                if (method === 'tunai') method = 'kasir';
                if (method === 'qris') method = 'midtrans';
                const prev = map.get(method) || { payment_method: method, orders: 0, revenue: 0 };
                prev.orders += 1;
                prev.revenue += o.total_amount;
                map.set(method, prev);
            }
            const rows = [...map.values()]
                .sort((a, b) => b.revenue - a.revenue || a.payment_method.localeCompare(b.payment_method))
                .map((r) => ({ ...r, revenue: String(r.revenue) }));
            return { rows };
        }

        if (sql.includes('AS bucket') && sql.includes('FROM orders o')) {
            assert.ok(sql.includes("AT TIME ZONE 'Asia/Jakarta'"), 'Trend query wajib memakai WIB');
            let mode = 'month';
            if (sql.includes("'YYYY-MM-DD'")) mode = 'day';
            else if (sql.includes("'IYYY-\"W\"IW'")) mode = 'week';
            else if (sql.includes("'YYYY'")) mode = 'year';

            const map = new Map();
            for (const o of matchedOrders) {
                const bucket = getWibParts(o.created_at)[mode];
                const prev = map.get(bucket) || { bucket, completed_orders: 0, revenue: 0 };
                prev.completed_orders += 1;
                prev.revenue += o.total_amount;
                map.set(bucket, prev);
            }
            const rows = [...map.values()]
                .sort((a, b) => a.bucket.localeCompare(b.bucket))
                .map((r) => ({ ...r, revenue: String(r.revenue) }));
            return { rows };
        }

        if (sql.includes('AS qty_sold') && sql.includes('FROM order_items oi')) {
            const catCond = conditions.find((c) => c.type === 'categories');
            const map = new Map();

            for (const it of dataset.orderItems) {
                if (!matchedOrderIds.has(it.order_id)) continue;
                const menu = it.menu_id ? menuById.get(it.menu_id) : null;
                const category = menu?.category ?? null;
                if (catCond && !catCond.val.includes(category)) continue;

                const menuName = menu?.name ?? it.menu_name;
                const key = `${it.menu_id || 'null'}::${menuName}`;
                const prev = map.get(key) || {
                    menu_id: it.menu_id,
                    menu_code: menu?.menu_code ?? null,
                    menu_name: menuName,
                    category,
                    qty_sold: 0,
                    revenue: 0,
                };
                prev.qty_sold += it.quantity;
                prev.revenue += it.subtotal;
                map.set(key, prev);
            }

            const rows = [...map.values()]
                .sort(
                    (a, b) =>
                        b.qty_sold - a.qty_sold ||
                        b.revenue - a.revenue ||
                        a.menu_name.localeCompare(b.menu_name),
                )
                .slice(0, limit ?? 10)
                .map((r) => ({ ...r, revenue: String(r.revenue) }));

            return { rows };
        }

        if (sql.includes('EXTRACT(HOUR FROM') && sql.includes('AS hour')) {
            assert.ok(sql.includes("AT TIME ZONE 'Asia/Jakarta'"), 'Hourly query wajib memakai WIB');
            const map = new Map();
            for (const o of matchedOrders) {
                const hour = getWibParts(o.created_at).hour;
                const prev = map.get(hour) || { hour, orders: 0, revenue: 0 };
                prev.orders += 1;
                prev.revenue += o.total_amount;
                map.set(hour, prev);
            }
            const rows = [...map.values()]
                .sort((a, b) => a.hour - b.hour)
                .map((r) => ({ ...r, revenue: String(r.revenue) }));
            return { rows };
        }

        if (sql.includes('EXTRACT(DOW FROM') && sql.includes('AS day_of_week')) {
            assert.ok(sql.includes("AT TIME ZONE 'Asia/Jakarta'"), 'Daily query wajib memakai WIB');
            const map = new Map();
            for (const o of matchedOrders) {
                const dow = getWibParts(o.created_at).dayOfWeek;
                const prev = map.get(dow) || { day_of_week: dow, orders: 0, revenue: 0 };
                prev.orders += 1;
                prev.revenue += o.total_amount;
                map.set(dow, prev);
            }
            const rows = [...map.values()]
                .sort((a, b) => a.day_of_week - b.day_of_week)
                .map((r) => ({ ...r, revenue: String(r.revenue) }));
            return { rows };
        }

        throw new Error(`Query mock tidak dikenali: ${sql}`);
    };
}

function startTestServer() {
    return new Promise((resolve) => {
        const server = http.createServer(app);
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
        });
    });
}

function stopTestServer(server) {
    return new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
    });
}

test('Milestone [Analytics] filter resolver, RBAC admin, validasi Joi, agregasi WIB, top-menus, dan busy-hours', async (t) => {
    const { server, baseUrl } = await startTestServer();
    const originalQuery = pool.query.bind(pool);

    const adminToken = signAccessToken(SAMPLE_USERS[0]).token;
    const kasirToken = signAccessToken(SAMPLE_USERS[1]).token;
    const dapurToken = signAccessToken(SAMPLE_USERS[2]).token;

    t.after(async () => {
        pool.query = originalQuery;
        await stopTestServer(server);
        await pool.end();
    });

    await t.test('resolveAnalyticsFilter menghitung rentang WIB, custom date override, dan granularity otomatis', () => {
        const fixedNow = new Date('2026-12-18T17:30:00.000Z'); // 2026-12-19 00:30 WIB

        const allDefault = resolveAnalyticsFilter({}, fixedNow);
        assert.deepEqual(allDefault, {
            period: 'all',
            start_date: null,
            end_date: null,
            data_source: 'all',
            granularity: 'month',
        });

        const weekFilter = resolveAnalyticsFilter({ period: 'week', data_source: 'live' }, fixedNow);
        assert.deepEqual(weekFilter, {
            period: 'week',
            start_date: '2026-12-13',
            end_date: '2026-12-19',
            data_source: 'live',
            granularity: 'day',
        });

        const monthFilter = resolveAnalyticsFilter({ period: 'month' }, fixedNow);
        assert.equal(monthFilter.start_date, '2026-11-20');
        assert.equal(monthFilter.end_date, '2026-12-19');
        assert.equal(monthFilter.granularity, 'day');

        const yearFilter = resolveAnalyticsFilter({ period: 'year' }, fixedNow);
        assert.equal(yearFilter.start_date, '2025-12-20');
        assert.equal(yearFilter.end_date, '2026-12-19');
        assert.equal(yearFilter.granularity, 'month');

        const customShort = resolveAnalyticsFilter(
            { period: 'year', start_date: '2026-12-01', end_date: '2026-12-18' },
            fixedNow,
        );
        assert.deepEqual(customShort, {
            period: 'custom',
            start_date: '2026-12-01',
            end_date: '2026-12-18',
            data_source: 'all',
            granularity: 'day',
        });

        const customLong = resolveAnalyticsFilter(
            { start_date: '2025-11-01', end_date: '2026-10-31', granularity: 'week' },
            fixedNow,
        );
        assert.equal(customLong.period, 'custom');
        assert.equal(customLong.granularity, 'week');
    });

    await t.test('Proteksi RBAC endpoint /analytics/* menolak tanpa token (401) dan role kasir/dapur (403)', async () => {
        const dataset = buildSampleDataset();
        pool.query = createAnalyticsMockPool(dataset);

        for (const path of ['/summary', '/top-menus', '/busy-hours']) {
            const noAuth = await fetch(`${baseUrl}/api/v1/analytics${path}`);
            assert.equal(noAuth.status, 401);

            const kasirRes = await fetch(`${baseUrl}/api/v1/analytics${path}`, {
                headers: { Authorization: `Bearer ${kasirToken}` },
            });
            assert.equal(kasirRes.status, 403);

            const dapurRes = await fetch(`${baseUrl}/api/v1/analytics${path}`, {
                headers: { Authorization: `Bearer ${dapurToken}` },
            });
            assert.equal(dapurRes.status, 403);
        }
    });

    await t.test('Validasi Joi menolak parameter query analytics yang tidak valid dengan 400', async () => {
        const dataset = buildSampleDataset();
        pool.query = createAnalyticsMockPool(dataset);

        const invalidCases = [
            '/summary?period=quarter',
            '/summary?data_source=dummy',
            '/summary?granularity=hour',
            '/summary?start_date=2026-02-30',
            '/summary?start_date=18-12-2026',
            '/summary?start_date=2026-12-10&end_date=2026-12-01',
            '/top-menus?category=Minuman%20Keras',
            '/top-menus?limit=0',
            '/top-menus?limit=51',
            '/busy-hours?end_date=2026-13-01',
        ];

        for (const queryPath of invalidCases) {
            const res = await fetch(`${baseUrl}/api/v1/analytics${queryPath}`, {
                headers: { Authorization: `Bearer ${adminToken}` },
            });
            const body = await res.json();
            assert.equal(res.status, 400, `Harusnya 400 untuk ${queryPath}`);
            assert.equal(body.status, 'fail');
            assert.ok(Array.isArray(body.errors) && body.errors.length > 0);
        }
    });

    await t.test('GET /api/v1/analytics/summary menghitung omzet selesai, cancelled terpisah, normalisasi metode bayar, dan trend WIB', async () => {
        const dataset = buildSampleDataset();
        const recordedSql = [];
        pool.query = createAnalyticsMockPool(dataset, recordedSql);

        // 1) All data (sintetis + live)
        const allRes = await fetch(`${baseUrl}/api/v1/analytics/summary`, {
            headers: { Authorization: `Bearer ${adminToken}` },
        });
        const allBody = await allRes.json();
        assert.equal(allRes.status, 200);
        assert.equal(allBody.status, 'success');
        assert.deepEqual(allBody.data.filter, {
            period: 'all',
            start_date: null,
            end_date: null,
            data_source: 'all',
            granularity: 'month',
        });
        // Order selesai: 45000 + 30000 + 24000 + 55000 = 154000 (4 orders); dibatalkan: 2 orders; diproses diabaikan
        assert.deepEqual(allBody.data.summary, {
            total_revenue: 154000,
            completed_orders: 4,
            cancelled_orders: 2,
            average_order_value: 38500,
            total_items_sold: 14,
        });
        // tunai+kasir = 45000+24000 = 69000; qris+midtrans = 30000+55000 = 85000
        assert.deepEqual(allBody.data.payment_breakdown, [
            { payment_method: 'midtrans', orders: 2, revenue: 85000 },
            { payment_method: 'kasir', orders: 2, revenue: 69000 },
        ]);
        assert.deepEqual(allBody.data.trend, [
            { bucket: '2025-11', completed_orders: 2, revenue: 75000 },
            { bucket: '2026-12', completed_orders: 2, revenue: 79000 },
        ]);

        // 2) Filter batas tanggal WIB: 2026-12-18 s.d. 2026-12-18 harus menangkap order 2026-12-17T17:30Z (00:30 WIB), bukan 2026-12-17T16:30Z (23:30 WIB)
        const wibRes = await fetch(
            `${baseUrl}/api/v1/analytics/summary?start_date=2026-12-18&end_date=2026-12-18&data_source=live`,
            { headers: { Authorization: `Bearer ${adminToken}` } },
        );
        const wibBody = await wibRes.json();
        assert.equal(wibRes.status, 200);
        assert.deepEqual(wibBody.data.filter, {
            period: 'custom',
            start_date: '2026-12-18',
            end_date: '2026-12-18',
            data_source: 'live',
            granularity: 'day',
        });
        assert.deepEqual(wibBody.data.summary, {
            total_revenue: 55000,
            completed_orders: 1,
            cancelled_orders: 1,
            average_order_value: 55000,
            total_items_sold: 6,
        });
        assert.deepEqual(wibBody.data.trend, [
            { bucket: '2026-12-18', completed_orders: 1, revenue: 55000 },
        ]);

        // 3) Granularity week & year
        const weekGranRes = await fetch(
            `${baseUrl}/api/v1/analytics/summary?granularity=week`,
            { headers: { Authorization: `Bearer ${adminToken}` } },
        );
        const weekGranBody = await weekGranRes.json();
        assert.equal(weekGranRes.status, 200);
        assert.deepEqual(weekGranBody.data.trend, [
            { bucket: '2025-W44', completed_orders: 2, revenue: 75000 },
            { bucket: '2026-W51', completed_orders: 2, revenue: 79000 },
        ]);

        const yearGranRes = await fetch(
            `${baseUrl}/api/v1/analytics/summary?granularity=year`,
            { headers: { Authorization: `Bearer ${adminToken}` } },
        );
        const yearGranBody = await yearGranRes.json();
        assert.equal(yearGranRes.status, 200);
        assert.deepEqual(yearGranBody.data.trend, [
            { bucket: '2025', completed_orders: 2, revenue: 75000 },
            { bucket: '2026', completed_orders: 2, revenue: 79000 },
        ]);

        // 4) Rentang kosong -> average_order_value 0, array kosong
        const emptyRes = await fetch(
            `${baseUrl}/api/v1/analytics/summary?start_date=2024-01-01&end_date=2024-01-31&granularity=week`,
            { headers: { Authorization: `Bearer ${adminToken}` } },
        );
        const emptyBody = await emptyRes.json();
        assert.equal(emptyRes.status, 200);
        assert.equal(emptyBody.data.summary.average_order_value, 0);
        assert.deepEqual(emptyBody.data.payment_breakdown, []);
        assert.deepEqual(emptyBody.data.trend, []);
        assert.ok(recordedSql.some((q) => q.includes("AT TIME ZONE 'Asia/Jakarta'")));
    });

    await t.test('GET /api/v1/analytics/top-menus mengurutkan porsi terjual dari order selesai serta mendukung limit & category', async () => {
        const dataset = buildSampleDataset();
        pool.query = createAnalyticsMockPool(dataset);

        const topRes = await fetch(`${baseUrl}/api/v1/analytics/top-menus?limit=3`, {
            headers: { Authorization: `Bearer ${adminToken}` },
        });
        const topBody = await topRes.json();
        assert.equal(topRes.status, 200);
        assert.deepEqual(topBody.data.items, [
            {
                menu_id: '660e8400-e29b-41d4-a716-446655440001',
                menu_code: 'MNU024',
                menu_name: 'Wedang Uwuh BuNgadi',
                category: 'Wedang/Minuman',
                qty_sold: 5,
                revenue: 50000,
            },
            {
                menu_id: '660e8400-e29b-41d4-a716-446655440002',
                menu_code: 'MNU001',
                menu_name: 'Soto Ayam Kampung',
                category: 'Makanan',
                qty_sold: 3,
                revenue: 45000,
            },
            {
                menu_id: '660e8400-e29b-41d4-a716-446655440004',
                menu_code: 'MNU041',
                menu_name: 'Tempe Mendoan',
                category: 'Snack',
                qty_sold: 3,
                revenue: 24000,
            },
        ]);

        // Filter category case-insensitive
        const catRes = await fetch(`${baseUrl}/api/v1/analytics/top-menus?category=kopi&data_source=live`, {
            headers: { Authorization: `Bearer ${adminToken}` },
        });
        const catBody = await catRes.json();
        assert.equal(catRes.status, 200);
        assert.deepEqual(catBody.data.items, [
            {
                menu_id: '660e8400-e29b-41d4-a716-446655440003',
                menu_code: 'MNU031',
                menu_name: 'Kopi BuNgadi',
                category: 'Kopi',
                qty_sold: 2,
                revenue: 24000,
            },
        ]);

        // Menu terhapus tetap terbaca via fallback oi.menu_name saat tanpa filter category
        const deletedMenuRes = await fetch(
            `${baseUrl}/api/v1/analytics/top-menus?start_date=2026-12-18&end_date=2026-12-18`,
            { headers: { Authorization: `Bearer ${adminToken}` } },
        );
        const deletedMenuBody = await deletedMenuRes.json();
        assert.equal(deletedMenuRes.status, 200);
        assert.equal(deletedMenuBody.data.items[2].menu_id, null);
        assert.equal(deletedMenuBody.data.items[2].menu_name, 'Menu Musiman Terhapus');
    });

    await t.test('GET /api/v1/analytics/busy-hours mengembalikan 24 jam WIB, 7 hari Senin-Minggu, dan puncak ramai akurat', async () => {
        const dataset = buildSampleDataset();
        pool.query = createAnalyticsMockPool(dataset);

        const res = await fetch(`${baseUrl}/api/v1/analytics/busy-hours`, {
            headers: { Authorization: `Bearer ${adminToken}` },
        });
        const body = await res.json();
        assert.equal(res.status, 200);
        assert.equal(body.data.hourly.length, 24);
        assert.equal(body.data.daily.length, 7);
        assert.deepEqual(
            body.data.daily.map((d) => d.day_name),
            ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'],
        );

        assert.deepEqual(body.data.peak_hour, {
            hour: 19,
            label: '19:00',
            orders: 2,
        });
        assert.deepEqual(body.data.peak_day, {
            day_of_week: 0,
            day_name: 'Minggu',
            orders: 2,
        });

        // Order 2026-12-17T17:30Z masuk jam 00:00 WIB hari Jumat (bukan jam 17 hari Kamis!)
        assert.deepEqual(body.data.hourly[0], {
            hour: 0,
            label: '00:00',
            orders: 1,
            revenue: 55000,
        });
        assert.deepEqual(body.data.hourly[23], {
            hour: 23,
            label: '23:00',
            orders: 1,
            revenue: 24000,
        });
        assert.equal(body.data.daily[3].day_name, 'Kamis');
        assert.equal(body.data.daily[3].orders, 1);
        assert.equal(body.data.daily[4].day_name, 'Jumat');
        assert.equal(body.data.daily[4].orders, 1);

        // Rentang kosong mengembalikan peak_hour & peak_day null
        const emptyRes = await fetch(
            `${baseUrl}/api/v1/analytics/busy-hours?start_date=2024-01-01&end_date=2024-01-31`,
            { headers: { Authorization: `Bearer ${adminToken}` } },
        );
        const emptyBody = await emptyRes.json();
        assert.equal(emptyRes.status, 200);
        assert.equal(emptyBody.data.peak_hour, null);
        assert.equal(emptyBody.data.peak_day, null);
        assert.equal(emptyBody.data.hourly.length, 24);
        assert.equal(emptyBody.data.daily.length, 7);
    });
});
