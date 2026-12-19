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

const USERS = {
    admin: {
        id: '110e8400-e29b-41d4-a716-446655440001',
        username: 'admin',
        name: 'Admin BUNGADI',
        role: 'admin',
        is_active: true,
    },
    kasir: {
        id: '110e8400-e29b-41d4-a716-446655440002',
        username: 'kasir1',
        name: 'Sari (Kasir)',
        role: 'kasir',
        is_active: true,
    },
    dapur: {
        id: '110e8400-e29b-41d4-a716-446655440003',
        username: 'dapur1',
        name: 'Pak Joko (Dapur)',
        role: 'dapur',
        is_active: true,
    },
};

const TABLES = [
    { id: '550e8400-e29b-41d4-a716-446655440001', code: 'M01', name: 'Meja 1' },
];

const ORDERS = [
    {
        id: '990e8400-e29b-41d4-a716-446655440001',
        order_code: 'DS-20251101-0001',
        table_id: '550e8400-e29b-41d4-a716-446655440001',
        order_type: 'meja',
        customer_name: '',
        guest_count: 2,
        note: '',
        packaging_type: null,
        payment_method: 'tunai',
        payment_status: 'lunas',
        order_status: 'selesai',
        total_amount: 35000,
        cash_received: null,
        cash_change: null,
        status_history: [{ status: 'selesai', at: '2025-11-01T05:00:00.000Z' }],
        data_source: 'sintetis',
        paid_at: '2025-11-01T05:00:00.000Z',
        created_at: '2025-11-01T05:00:00.000Z',
        updated_at: '2025-11-01T05:00:00.000Z',
    },
    {
        id: '990e8400-e29b-41d4-a716-446655440002',
        order_code: 'DS-20261031-0002',
        table_id: null,
        order_type: 'bungkus',
        customer_name: '',
        guest_count: 1,
        note: '',
        packaging_type: null,
        payment_method: 'qris',
        payment_status: 'lunas',
        order_status: 'selesai',
        total_amount: 25000,
        cash_received: null,
        cash_change: null,
        status_history: [{ status: 'selesai', at: '2026-10-31T12:30:00.000Z' }],
        data_source: 'sintetis',
        paid_at: '2026-10-31T12:30:00.000Z',
        created_at: '2026-10-31T12:30:00.000Z',
        updated_at: '2026-10-31T12:30:00.000Z',
    },
    {
        id: '990e8400-e29b-41d4-a716-446655440003',
        order_code: 'ORD-20261219-0001',
        table_id: '550e8400-e29b-41d4-a716-446655440001',
        order_type: 'meja',
        customer_name: 'Arya Uji',
        guest_count: 2,
        note: '',
        packaging_type: null,
        payment_method: 'kasir',
        payment_status: 'belum_bayar',
        order_status: 'menunggu_pembayaran',
        total_amount: 40000,
        cash_received: null,
        cash_change: null,
        status_history: [{ status: 'menunggu_pembayaran', at: '2026-12-19T12:00:00.000Z' }],
        data_source: 'live',
        paid_at: null,
        created_at: '2026-12-19T12:00:00.000Z',
        updated_at: '2026-12-19T12:00:00.000Z',
    },
];

const ORDER_ITEMS = [
    {
        id: '770e8400-e29b-41d4-a716-446655440001',
        order_id: '990e8400-e29b-41d4-a716-446655440001',
        menu_id: '660e8400-e29b-41d4-a716-446655440001',
        menu_name: 'Wedang Uwuh BuNgadi',
        variant_name: null,
        unit_price: 10000,
        quantity: 2,
        subtotal: 20000,
        note: '',
        created_at: '2025-11-01T05:00:00.000Z',
    },
];

function toWibDate(iso) {
    const ms = Date.parse(iso) + 7 * 3600000;
    return new Date(ms).toISOString().slice(0, 10);
}

function filterOrdersFromSql(normalizedSql, params) {
    let dataSource = null;
    if (normalizedSql.includes("o.data_source = 'live'")) {
        dataSource = 'live';
    }
    const dsMatch = normalizedSql.match(/o\.data_source = \$(\d+)/);
    if (dsMatch) {
        dataSource = params[Number(dsMatch[1]) - 1];
    }

    const startMatch = normalizedSql.match(/o\.created_at >= \(\$(\d+)::date/);
    const startDate = startMatch ? params[Number(startMatch[1]) - 1] : null;

    const endMatch = normalizedSql.match(/o\.created_at < \(\(\$(\d+)::date/);
    const endDate = endMatch ? params[Number(endMatch[1]) - 1] : null;

    const exactDateMatch = normalizedSql.match(/AT TIME ZONE 'Asia\/Jakarta'\)::date = \$(\d+)::date/);
    const exactDate = exactDateMatch ? params[Number(exactDateMatch[1]) - 1] : null;

    const methodMatch = normalizedSql.match(/o\.payment_method = \$(\d+)/);
    const paymentMethod = methodMatch ? params[Number(methodMatch[1]) - 1] : null;

    return ORDERS.filter((o) => {
        if (dataSource && o.data_source !== dataSource) return false;
        const wibDate = toWibDate(o.created_at);
        if (startDate && wibDate < startDate) return false;
        if (endDate && wibDate > endDate) return false;
        if (exactDate && wibDate !== exactDate) return false;
        if (paymentMethod && o.payment_method !== paymentMethod) return false;
        return true;
    });
}

function createMockDbQuery() {
    return async function query(sql, params = []) {
        const normalized = sql.replace(/\s+/g, ' ').trim();

        if (normalized.includes('FROM users WHERE id = $1')) {
            const user = Object.values(USERS).find((u) => u.id === params[0]);
            return { rows: user ? [{ ...user }] : [] };
        }

        if (normalized.includes('SELECT COUNT(*)::int AS total FROM orders o')) {
            const matched = filterOrdersFromSql(normalized, params);
            return { rows: [{ total: matched.length }] };
        }

        if (normalized.includes('FROM orders o LEFT JOIN tables t ON t.id = o.table_id')) {
            const matched = filterOrdersFromSql(normalized, params);
            const isDesc = normalized.includes('ORDER BY o.created_at DESC');
            const sorted = [...matched].sort((a, b) =>
                isDesc
                    ? Date.parse(b.created_at) - Date.parse(a.created_at)
                    : Date.parse(a.created_at) - Date.parse(b.created_at),
            );

            let rows = sorted;
            const limitMatch = normalized.match(/LIMIT \$(\d+) OFFSET \$(\d+)/);
            if (limitMatch) {
                const limit = params[Number(limitMatch[1]) - 1];
                const offset = params[Number(limitMatch[2]) - 1];
                rows = sorted.slice(offset, offset + limit);
            }

            return {
                rows: rows.map((o) => {
                    const table = TABLES.find((t) => t.id === o.table_id);
                    return {
                        ...o,
                        table_code: table?.code ?? null,
                        table_name: table?.name ?? null,
                    };
                }),
            };
        }

        if (normalized.includes('FROM order_items WHERE order_id = ANY($1::uuid[])')) {
            const ids = new Set(params[0] || []);
            return {
                rows: ORDER_ITEMS.filter((it) => ids.has(it.order_id)),
            };
        }

        throw new Error(`Unhandled SQL in orders-history test: ${normalized}`);
    };
}

test('GET /api/v1/orders mendukung data_source sintetis/all, start_date/end_date WIB, pagination, dan RBAC admin', async (t) => {
    const originalQuery = pool.query.bind(pool);
    pool.query = createMockDbQuery();

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    t.after(async () => {
        pool.query = originalQuery;
        await new Promise((resolve) => {
            server.close(resolve);
            server.closeAllConnections?.();
        });
    });

    const adminToken = signAccessToken(USERS.admin).token;
    const kasirToken = signAccessToken(USERS.kasir).token;
    const dapurToken = signAccessToken(USERS.dapur).token;

    // 1. Default tetap live saja dan non-admin ditolak (403) untuk data_source=sintetis|all
    const kasirDenied = await fetch(`${baseUrl}/api/v1/orders?data_source=all`, {
        headers: { Authorization: `Bearer ${kasirToken}` },
    });
    assert.equal(kasirDenied.status, 403);

    const dapurDenied = await fetch(`${baseUrl}/api/v1/orders?data_source=sintetis`, {
        headers: { Authorization: `Bearer ${dapurToken}` },
    });
    assert.equal(dapurDenied.status, 403);

    // 2. Admin mengambil data_source=sintetis tanpa kirim tanggal -> tampil semua histori DS dengan pagination
    const sintetisRes = await fetch(`${baseUrl}/api/v1/orders?data_source=sintetis&page=1&limit=1`, {
        headers: { Authorization: `Bearer ${adminToken}` },
    });
    const sintetisBody = await sintetisRes.json();
    assert.equal(sintetisRes.status, 200);
    assert.equal(sintetisBody.data.orders.length, 1);
    assert.equal(sintetisBody.data.orders[0].order_code, 'DS-20261031-0002');
    assert.equal(sintetisBody.data.orders[0].data_source, 'sintetis');
    assert.deepEqual(sintetisBody.data.pagination, {
        page: 1,
        limit: 1,
        total: 2,
        total_pages: 2,
    });

    // 3. Admin mengambil data_source=all dengan rentang start_date..end_date mencakup sintetis + live
    const allRangeRes = await fetch(
        `${baseUrl}/api/v1/orders?data_source=all&start_date=2025-11-01&end_date=2026-12-19&sort=asc`,
        { headers: { Authorization: `Bearer ${adminToken}` } },
    );
    const allRangeBody = await allRangeRes.json();
    assert.equal(allRangeRes.status, 200);
    assert.equal(allRangeBody.data.orders.length, 3);
    assert.equal(allRangeBody.data.orders[0].order_code, 'DS-20251101-0001');
    assert.equal(allRangeBody.data.orders[2].order_code, 'ORD-20261219-0001');
    assert.equal(allRangeBody.data.orders[2].data_source, 'live');

    // 4. Filter tanggal spesifik pada data_source=sintetis (termasuk filter tunai dataset DS)
    const dsDateRes = await fetch(
        `${baseUrl}/api/v1/orders?data_source=sintetis&date=2025-11-01&payment_method=tunai`,
        { headers: { Authorization: `Bearer ${adminToken}` } },
    );
    const dsDateBody = await dsDateRes.json();
    assert.equal(dsDateRes.status, 200);
    assert.equal(dsDateBody.data.orders.length, 1);
    assert.equal(dsDateBody.data.orders[0].items.length, 1);

    // 5. Validasi range invalid start_date > end_date -> 400
    const badRangeRes = await fetch(
        `${baseUrl}/api/v1/orders?data_source=all&start_date=2026-12-19&end_date=2025-11-01`,
        { headers: { Authorization: `Bearer ${adminToken}` } },
    );
    assert.equal(badRangeRes.status, 400);
});
