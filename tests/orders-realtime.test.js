const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');

process.env.CORS_ORIGIN = 'http://localhost:5173';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-untuk-unit-test-bungadi-32chars';
process.env.JWT_EXPIRES_IN = '1d';

const pool = require('../src/config/db');
const app = require('../src/app');
const { initSocket } = require('../src/socket');
const { signAccessToken } = require('../src/utils/jwt');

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
    {
        id: '110e8400-e29b-41d4-a716-446655440004',
        username: 'kasir_nonaktif',
        name: 'Kasir Nonaktif',
        role: 'kasir',
        is_active: false,
    },
];

const SAMPLE_TABLES = [
    {
        id: '550e8400-e29b-41d4-a716-446655440001',
        code: 'M01',
        name: 'Meja 1',
        is_active: true,
    },
    {
        id: '550e8400-e29b-41d4-a716-446655440002',
        code: 'M02',
        name: 'Meja 2',
        is_active: true,
    },
    {
        id: '550e8400-e29b-41d4-a716-446655440099',
        code: 'M99',
        name: 'Meja 99',
        is_active: false,
    },
];

const SAMPLE_MENUS = [
    {
        id: '660e8400-e29b-41d4-a716-446655440001',
        menu_code: 'MNU024',
        slug: 'wedang-uwuh-bungadi',
        name: 'Wedang Uwuh BuNgadi',
        category: 'Wedang/Minuman',
        price: 15000,
        variants: [],
        is_available: true,
    },
    {
        id: '660e8400-e29b-41d4-a716-446655440003',
        menu_code: 'MNU010',
        slug: 'indomie',
        name: 'Indomie',
        category: 'Makanan',
        price: 13000,
        variants: ['Rebus', 'Goreng'],
        is_available: true,
    },
    {
        id: '660e8400-e29b-41d4-a716-446655440004',
        menu_code: 'MNU099',
        slug: 'menu-habis',
        name: 'Bakmi Jawa Spesial',
        category: 'Makanan',
        price: 22000,
        variants: [],
        is_available: false,
    },
];

function getTodayWibDate() {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jakarta',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(new Date());
}

function getWibDateFromIso(iso) {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jakarta',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(new Date(iso));
}

function createInMemoryDb() {
    const state = {
        users: SAMPLE_USERS.map((u) => ({ ...u })),
        tables: SAMPLE_TABLES.map((t) => ({ ...t })),
        menus: SAMPLE_MENUS.map((m) => ({ ...m, variants: [...m.variants] })),
        orders: [],
        orderItems: [],
        payments: [],
    };

    let advisoryLockChain = Promise.resolve();

    async function runQuery(sql, params = []) {
        const normalized = sql.replace(/\s+/g, ' ').trim();

        if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK') {
            return { rows: [] };
        }

        if (normalized.includes('pg_advisory_xact_lock')) {
            const current = advisoryLockChain;
            let release;
            advisoryLockChain = new Promise((resolve) => {
                release = resolve;
            });
            await current;
            setImmediate(release);
            return { rows: [{ pg_advisory_xact_lock: '' }] };
        }

        if (normalized.includes('FROM users WHERE id = $1')) {
            const match = state.users.find((u) => u.id === params[0]);
            return { rows: match ? [match] : [] };
        }

        if (normalized.includes('FROM tables WHERE id = $1')) {
            const match = state.tables.find((t) => t.id === params[0]);
            return { rows: match ? [match] : [] };
        }

        if (normalized.includes('FROM tables WHERE UPPER(code) = $1')) {
            const match = state.tables.find((t) => t.code.toUpperCase() === String(params[0]).toUpperCase());
            return { rows: match ? [match] : [] };
        }

        if (normalized.includes('FROM menus WHERE id = ANY($1::uuid[])')) {
            const ids = new Set(params[0] || []);
            return { rows: state.menus.filter((m) => ids.has(m.id)) };
        }

        if (normalized.startsWith('UPDATE menus SET is_available = $1 WHERE id = $2')) {
            const menu = state.menus.find((m) => m.id === params[1]);
            if (!menu) return { rows: [] };
            menu.is_available = Boolean(params[0]);
            menu.updated_at = new Date().toISOString();
            return { rows: [menu] };
        }

        if (normalized.includes('FROM menus m') && normalized.includes('LEFT JOIN completed_sales')) {
            return {
                rows: state.menus.map((m) => ({
                    ...m,
                    description: '',
                    image_url: null,
                    portions: 1,
                    spicy_level: 'Tidak pedas',
                    portion_weight: 'Ringan',
                    is_group_friendly: false,
                    is_addon: false,
                    sold_count: 0,
                    created_at: '2026-12-18T00:00:00.000Z',
                    updated_at: m.updated_at || '2026-12-18T00:00:00.000Z',
                })),
            };
        }

        if (normalized.includes('MAX(SUBSTRING(order_code')) {
            const regex = new RegExp(params[0]);
            let maxSeq = 0;
            for (const order of state.orders) {
                if (regex.test(order.order_code)) {
                    const num = Number(order.order_code.split('-').pop());
                    if (num > maxSeq) maxSeq = num;
                }
            }
            return { rows: [{ max_seq: maxSeq }] };
        }

        if (normalized.startsWith('INSERT INTO orders')) {
            const now = params[12];
            const newOrder = {
                id: crypto.randomUUID(),
                order_code: params[0],
                table_id: params[1],
                order_type: params[2],
                customer_name: params[3],
                guest_count: params[4],
                note: params[5],
                packaging_type: params[6],
                payment_method: params[7],
                payment_status: params[8],
                order_status: params[9],
                total_amount: params[10],
                cash_received: null,
                cash_change: null,
                cashier_id: null,
                status_history: JSON.parse(params[11]),
                data_source: 'live',
                pay_separately: Boolean(params[13]),
                paid_at: null,
                created_at: now,
                updated_at: now,
            };
            state.orders.push(newOrder);
            return { rows: [{ ...newOrder }] };
        }

        if (normalized.startsWith('INSERT INTO order_items')) {
            const inserted = [];
            for (let i = 0; i < params.length; i += 8) {
                const item = {
                    id: crypto.randomUUID(),
                    order_id: params[i],
                    menu_id: params[i + 1],
                    menu_name: params[i + 2],
                    variant_name: params[i + 3],
                    unit_price: params[i + 4],
                    quantity: params[i + 5],
                    subtotal: params[i + 6],
                    note: params[i + 7],
                    created_at: new Date().toISOString(),
                };
                state.orderItems.push(item);
                inserted.push({ ...item });
            }
            return { rows: inserted };
        }

        if (normalized.includes('FROM order_items WHERE order_id = ANY($1::uuid[])')) {
            const ids = new Set(params[0] || []);
            return {
                rows: state.orderItems
                    .filter((item) => ids.has(item.order_id))
                    .map((item) => ({ ...item })),
            };
        }

        if (normalized.includes('FROM payments WHERE order_id = $1')) {
            const rows = state.payments
                .filter(
                    (p) =>
                        p.order_id === params[0] ||
                        (Array.isArray(p.group_order_ids) && p.group_order_ids.includes(params[0])),
                )
                .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
                .slice(0, 1);
            return { rows };
        }

        if (normalized.startsWith('INSERT INTO payments')) {
            const payment = {
                id: crypto.randomUUID(),
                order_id: params[0],
                method: params[1],
                status: 'paid',
                amount: params[2],
                midtrans_order_id: null,
                snap_token: null,
                redirect_url: null,
                qris_url: null,
                verified_by: params[3],
                paid_at: params[4],
                created_at: params[4],
            };
            state.payments.push(payment);
            return { rows: [payment] };
        }

        if (normalized.includes('FROM orders o LEFT JOIN tables t') && normalized.includes('LIMIT 1')) {
            const key = String(params[0]).trim();
            const isUuid = normalized.includes('o.id = $1');
            const match = state.orders.find((o) => {
                if (o.data_source !== 'live') return false;
                return isUuid ? o.id === key : o.order_code.toUpperCase() === key.toUpperCase();
            });
            if (!match) return { rows: [] };
            const table = state.tables.find((t) => t.id === match.table_id);
            return {
                rows: [
                    {
                        ...match,
                        table_code: table ? table.code : null,
                        table_name: table ? table.name : null,
                    },
                ],
            };
        }

        if (normalized.includes('FROM orders o WHERE o.table_id = $1')) {
            const tableId = params[0];
            const includeCompleted = params.length > 1;
            const targetWibDate = params[1];
            const rows = state.orders
                .filter((o) => {
                    if (o.table_id !== tableId || o.data_source !== 'live') return false;
                    if (!['selesai', 'dibatalkan'].includes(o.order_status)) return true;
                    if (includeCompleted && o.order_status === 'selesai') {
                        return getWibDateFromIso(o.created_at) === targetWibDate;
                    }
                    return false;
                })
                .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
                .map((o) => ({ ...o }));
            return { rows };
        }

        if (normalized.includes('FROM orders o LEFT JOIN tables t ON t.id = o.table_id WHERE')) {
            let pIdx = 0;
            const hasKitchenPaidFilter = normalized.includes('o.payment_status = $1');
            let kitchenStatuses = null;
            if (hasKitchenPaidFilter) {
                pIdx += 1; // lunas
                kitchenStatuses = params[pIdx];
                pIdx += 1;
            }

            let orderStatuses = null;
            if (normalized.includes('o.order_status = ANY($') && (!hasKitchenPaidFilter || normalized.match(/o\.order_status = ANY/g).length > 1)) {
                orderStatuses = params[pIdx];
                pIdx += 1;
            }

            let paymentStatuses = null;
            if (normalized.includes('o.payment_status = ANY($')) {
                paymentStatuses = params[pIdx];
                pIdx += 1;
            }

            let paymentMethod = null;
            if (normalized.includes('o.payment_method = $')) {
                paymentMethod = params[pIdx];
                pIdx += 1;
            }

            let tableId = null;
            if (normalized.includes('o.table_id = $')) {
                tableId = params[pIdx];
                pIdx += 1;
            }

            let dateFilter = null;
            if (normalized.includes("AT TIME ZONE 'Asia/Jakarta')::date = $")) {
                dateFilter = params[pIdx];
                pIdx += 1;
            }

            let searchTerm = null;
            if (normalized.includes('o.order_code ILIKE $')) {
                searchTerm = String(params[pIdx]).replace(/%/g, '').toLowerCase();
                pIdx += 1;
            }

            const rows = state.orders
                .filter((o) => {
                    if (o.data_source !== 'live') return false;
                    if (hasKitchenPaidFilter) {
                        if (o.payment_status !== 'lunas') return false;
                        if (!kitchenStatuses.includes(o.order_status)) return false;
                    }
                    if (orderStatuses && !orderStatuses.includes(o.order_status)) return false;
                    if (paymentStatuses && !paymentStatuses.includes(o.payment_status)) return false;
                    if (paymentMethod && o.payment_method !== paymentMethod) return false;
                    if (tableId && o.table_id !== tableId) return false;
                    if (dateFilter && getWibDateFromIso(o.created_at) !== dateFilter) return false;
                    if (searchTerm) {
                        const hay = `${o.order_code} ${o.customer_name}`.toLowerCase();
                        if (!hay.includes(searchTerm)) return false;
                    }
                    return true;
                })
                .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
                .map((o) => {
                    const table = state.tables.find((t) => t.id === o.table_id);
                    return {
                        ...o,
                        table_code: table ? table.code : null,
                        table_name: table ? table.name : null,
                    };
                });

            return { rows };
        }

        if (normalized.includes('FROM orders WHERE') && normalized.includes('FOR UPDATE')) {
            if (normalized.includes('table_id = $1')) {
                const onlyGroup = normalized.includes('pay_separately = false');
                const rows = state.orders
                    .filter(
                        (o) =>
                            o.table_id === params[0] &&
                            o.data_source === 'live' &&
                            o.order_status === params[1] &&
                            o.payment_status !== params[2] &&
                            (!onlyGroup || !o.pay_separately),
                    )
                    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
                    .map((o) => ({ ...o }));
                return { rows };
            }

            const key = String(params[0]).trim();
            const isUuid = normalized.includes('WHERE id = $1');
            const match = state.orders.find((o) => {
                if (o.data_source !== 'live') return false;
                return isUuid ? o.id === key : o.order_code.toUpperCase() === key.toUpperCase();
            });
            return { rows: match ? [{ ...match }] : [] };
        }

        if (normalized.startsWith('UPDATE orders SET payment_method = $1, payment_status = $2 WHERE id = $3')) {
            const order = state.orders.find((o) => o.id === params[2]);
            if (!order) return { rows: [] };
            order.payment_method = params[0];
            order.payment_status = params[1];
            order.updated_at = new Date().toISOString();
            return { rows: [{ ...order }] };
        }

        if (normalized.startsWith('UPDATE orders SET pay_separately = $1 WHERE id = $2')) {
            const order = state.orders.find((o) => o.id === params[1]);
            if (!order) return { rows: [] };
            order.pay_separately = Boolean(params[0]);
            order.updated_at = new Date().toISOString();
            return { rows: [{ ...order }] };
        }

        if (normalized.startsWith('UPDATE orders SET order_status = $1, status_history = $2::jsonb WHERE id = $3')) {
            const order = state.orders.find((o) => o.id === params[2]);
            if (!order) return { rows: [] };
            order.order_status = params[0];
            order.status_history = JSON.parse(params[1]);
            order.updated_at = new Date().toISOString();
            return { rows: [{ ...order }] };
        }

        if (normalized.startsWith('UPDATE orders SET payment_method = $1, payment_status = $2, order_status = $3')) {
            const order = state.orders.find((o) => o.id === params[8]);
            if (!order) return { rows: [] };
            order.payment_method = params[0];
            order.payment_status = params[1];
            order.order_status = params[2];
            order.cash_received = params[3];
            order.cash_change = params[4];
            order.cashier_id = params[5];
            order.status_history = JSON.parse(params[6]);
            order.paid_at = params[7];
            order.updated_at = params[7];
            return { rows: [{ ...order }] };
        }

        throw new Error(`Unhandled SQL in mock DB: ${normalized}`);
    }

    return {
        state,
        query: runQuery,
        connect: async () => ({
            query: runQuery,
            release: () => {},
        }),
    };
}

function connectSocketClient(baseUrl, token = null) {
    const wsUrl = `${baseUrl.replace('http://', 'ws://')}/socket.io/?EIO=4&transport=websocket`;

    return new Promise((resolve, reject) => {
        const ws = new WebSocket(wsUrl);
        const events = [];
        const waiters = [];
        const ackResolvers = new Map();
        let nextAckId = 1;
        let settled = false;

        const client = {
            events,
            emitWithAck(eventName, payload) {
                const ackId = nextAckId;
                nextAckId += 1;
                return new Promise((resAck, rejAck) => {
                    const timer = setTimeout(() => {
                        ackResolvers.delete(ackId);
                        rejAck(new Error(`Timeout waiting ack for ${eventName}`));
                    }, 3000);
                    ackResolvers.set(ackId, (data) => {
                        clearTimeout(timer);
                        resAck(data);
                    });
                    ws.send(`42${ackId}${JSON.stringify([eventName, payload])}`);
                });
            },
            waitForEvent(eventName, timeoutMs = 2000) {
                const existingIndex = events.findIndex((e) => e.name === eventName);
                if (existingIndex !== -1) {
                    const [found] = events.splice(existingIndex, 1);
                    return Promise.resolve(found.payload);
                }

                return new Promise((resEvent, rejEvent) => {
                    const timer = setTimeout(() => {
                        rejEvent(new Error(`Timeout waiting for socket event ${eventName}`));
                    }, timeoutMs);
                    waiters.push({
                        eventName,
                        resolve: (payload) => {
                            clearTimeout(timer);
                            resEvent(payload);
                        },
                    });
                });
            },
            close() {
                if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
                    ws.close();
                }
            },
        };

        ws.addEventListener('message', (msg) => {
            const raw = String(msg.data);
            if (raw === '2') {
                ws.send('3');
                return;
            }
            if (raw.startsWith('0')) {
                const connectPayload = token ? JSON.stringify({ token }) : '';
                ws.send(`40${connectPayload}`);
                return;
            }
            if (raw.startsWith('40')) {
                if (!settled) {
                    settled = true;
                    resolve(client);
                }
                return;
            }
            if (raw.startsWith('44')) {
                if (!settled) {
                    settled = true;
                    const errBody = JSON.parse(raw.slice(2) || '{}');
                    ws.close();
                    reject(new Error(errBody.message || 'Socket connection rejected'));
                }
                return;
            }
            if (raw.startsWith('43')) {
                const match = raw.slice(2).match(/^(\d+)([\s\S]+)$/);
                if (match) {
                    const ackId = Number(match[1]);
                    const ackData = JSON.parse(match[2]);
                    const resolver = ackResolvers.get(ackId);
                    if (resolver) {
                        ackResolvers.delete(ackId);
                        resolver(ackData[0]);
                    }
                }
                return;
            }
            if (raw.startsWith('42')) {
                const [eventName, payload] = JSON.parse(raw.slice(2));
                const waiterIndex = waiters.findIndex((w) => w.eventName === eventName);
                if (waiterIndex !== -1) {
                    const [waiter] = waiters.splice(waiterIndex, 1);
                    waiter.resolve(payload);
                } else {
                    events.push({ name: eventName, payload });
                }
            }
        });

        ws.addEventListener('error', (err) => {
            if (!settled) {
                settled = true;
                reject(err);
            }
        });
    });
}

function startTestServer() {
    return new Promise((resolve) => {
        const server = http.createServer(app);
        const io = initSocket(server, app);
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            resolve({ server, io, baseUrl: `http://127.0.0.1:${port}` });
        });
    });
}

function stopTestServer(io, server) {
    return new Promise((resolve, reject) => {
        io.close((err) => {
            if (err && err.code !== 'ERR_SERVER_NOT_RUNNING') {
                return reject(err);
            }
            if (server.listening) {
                return server.close((closeErr) => (closeErr ? reject(closeErr) : resolve()));
            }
            return resolve();
        });
    });
}

const ADMIN_TOKEN = signAccessToken(SAMPLE_USERS[0]).token;
const KASIR_TOKEN = signAccessToken(SAMPLE_USERS[1]).token;
const DAPUR_TOKEN = signAccessToken(SAMPLE_USERS[2]).token;
const INACTIVE_TOKEN = signAccessToken(SAMPLE_USERS[3]).token;

test('Milestone [Orders-Realtime] endpoint orders, order_items, Joi, dan Socket.io', async (t) => {
    const { server, io, baseUrl } = await startTestServer();
    const originalQuery = pool.query.bind(pool);
    const originalConnect = pool.connect.bind(pool);

    t.after(async () => {
        pool.query = originalQuery;
        pool.connect = originalConnect;
        app.set('io', null);
        await stopTestServer(io, server);
        await pool.end();
    });

    await t.test('POST /api/v1/orders menghitung harga di server, validasi meja/menu/varian, dan tolak input tidak valid', async () => {
        const db = createInMemoryDb();
        pool.query = db.query;
        pool.connect = db.connect;

        // 1. Pesanan meja sukses dengan normalisasi varian case-insensitive
        const okRes = await fetch(`${baseUrl}/api/v1/orders`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                order_type: 'meja',
                table_id: SAMPLE_TABLES[0].id,
                customer_name: '  Arya  ',
                guest_count: 4,
                note: 'Antar minuman dulu',
                payment_method: 'midtrans',
                items: [
                    {
                        menu_id: SAMPLE_MENUS[1].id,
                        variant_name: 'goreng',
                        quantity: 2,
                        note: 'Agak pedas',
                    },
                    {
                        menu_id: SAMPLE_MENUS[0].id,
                        quantity: 1,
                    },
                ],
            }),
        });
        const okBody = await okRes.json();
        assert.equal(okRes.status, 201);
        assert.equal(okBody.status, 'success');
        assert.match(okBody.data.order_code, /^ORD-\d{8}-0001$/);
        assert.equal(okBody.data.total_amount, 41000);
        assert.equal(okBody.data.payment_status, 'belum_bayar');
        assert.equal(okBody.data.order_status, 'menunggu_pembayaran');
        assert.equal(okBody.data.table.code, 'M01');
        assert.equal(okBody.data.items[0].variant_name, 'Goreng');
        assert.equal(okBody.data.items[0].unit_price, 13000);
        assert.equal(okBody.data.items[0].subtotal, 26000);
        assert.equal(okBody.data.status_history.length, 1);
        assert.equal(okBody.data.cash_received, undefined);

        // 2. Pesanan bungkus mengabaikan table_id dan menyimpan packaging_type
        const bungkusRes = await fetch(`${baseUrl}/api/v1/orders`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                order_type: 'bungkus',
                table_id: SAMPLE_TABLES[0].id,
                packaging_type: 'Kardus + plastik',
                payment_method: 'kasir',
                items: [{ menu_id: SAMPLE_MENUS[0].id, quantity: 2 }],
            }),
        });
        const bungkusBody = await bungkusRes.json();
        assert.equal(bungkusRes.status, 201);
        assert.match(bungkusBody.data.order_code, /^ORD-\d{8}-0002$/);
        assert.equal(bungkusBody.data.table_id, null);
        assert.equal(bungkusBody.data.table, null);
        assert.equal(bungkusBody.data.packaging_type, 'Kardus + plastik');
        assert.equal(bungkusBody.data.total_amount, 30000);

        // 3. Meja tidak aktif -> 400
        const inactiveTableRes = await fetch(`${baseUrl}/api/v1/orders`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                order_type: 'meja',
                table_id: SAMPLE_TABLES[2].id,
                payment_method: 'kasir',
                items: [{ menu_id: SAMPLE_MENUS[0].id, quantity: 1 }],
            }),
        });
        assert.equal(inactiveTableRes.status, 400);

        // 4. Meja tidak ditemukan -> 404
        const missingTableRes = await fetch(`${baseUrl}/api/v1/orders`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                order_type: 'meja',
                table_id: '550e8400-e29b-41d4-a716-446655440404',
                payment_method: 'kasir',
                items: [{ menu_id: SAMPLE_MENUS[0].id, quantity: 1 }],
            }),
        });
        assert.equal(missingTableRes.status, 404);

        // 5. Menu sedang habis (is_available = false) -> 422
        const unavailableRes = await fetch(`${baseUrl}/api/v1/orders`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                order_type: 'bungkus',
                payment_method: 'kasir',
                items: [{ menu_id: SAMPLE_MENUS[2].id, quantity: 1 }],
            }),
        });
        assert.equal(unavailableRes.status, 422);

        // 6. Menu bervarian tanpa variant_name atau varian tidak valid -> 422
        const badVariantRes = await fetch(`${baseUrl}/api/v1/orders`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                order_type: 'bungkus',
                payment_method: 'kasir',
                items: [{ menu_id: SAMPLE_MENUS[1].id, variant_name: 'Kuah Soto', quantity: 1 }],
            }),
        });
        assert.equal(badVariantRes.status, 422);

        // 7. Validasi Joi: items kosong, quantity <= 0, manipulasi unit_price -> 422
        const invalidJoiRes = await fetch(`${baseUrl}/api/v1/orders`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                order_type: 'meja',
                payment_method: 'tunai',
                unit_price: 100,
                items: [],
            }),
        });
        const invalidJoiBody = await invalidJoiRes.json();
        assert.equal(invalidJoiRes.status, 422);
        assert.ok(invalidJoiBody.errors.length >= 3);
    });

    await t.test('Simulasi 20 pesanan simultan menghasilkan 20 order_code unik dan berurutan tanpa bentrok', async () => {
        const db = createInMemoryDb();
        pool.query = db.query;
        pool.connect = db.connect;

        const requests = Array.from({ length: 20 }, (_, index) =>
            fetch(`${baseUrl}/api/v1/orders`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    order_type: 'meja',
                    table_id: SAMPLE_TABLES[index % 2].id,
                    customer_name: `Tamu ${index + 1}`,
                    payment_method: index % 2 === 0 ? 'kasir' : 'midtrans',
                    items: [{ menu_id: SAMPLE_MENUS[0].id, quantity: 1 }],
                }),
            }),
        );

        const responses = await Promise.all(requests);
        const bodies = await Promise.all(responses.map((r) => r.json()));

        responses.forEach((r) => assert.equal(r.status, 201));
        const codes = new Set(bodies.map((b) => b.data.order_code));
        assert.equal(codes.size, 20);
        assert.equal(db.state.orders.length, 20);
    });

    await t.test('GET /orders/:order_code, GET /tables/:code/orders, dan PATCH /orders/:order_code/payment-method', async () => {
        const db = createInMemoryDb();
        pool.query = db.query;
        pool.connect = db.connect;

        const createRes = await fetch(`${baseUrl}/api/v1/orders`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                order_type: 'meja',
                table_id: SAMPLE_TABLES[0].id,
                customer_name: 'Budi',
                payment_method: 'midtrans',
                items: [{ menu_id: SAMPLE_MENUS[0].id, quantity: 2 }],
            }),
        });
        const created = (await createRes.json()).data;

        // Detail order berdasarkan order_code & UUID
        const byCodeRes = await fetch(`${baseUrl}/api/v1/orders/${created.order_code.toLowerCase()}`);
        const byCodeBody = await byCodeRes.json();
        assert.equal(byCodeRes.status, 200);
        assert.equal(byCodeBody.data.id, created.id);
        assert.equal(byCodeBody.data.payment, null);
        assert.equal(byCodeBody.data.cash_received, undefined);

        const byIdRes = await fetch(`${baseUrl}/api/v1/orders/${created.id}`);
        assert.equal(byIdRes.status, 200);

        // Tracking bersama meja M01
        const tableOrdersRes = await fetch(`${baseUrl}/api/v1/tables/m01/orders`);
        const tableOrdersBody = await tableOrdersRes.json();
        assert.equal(tableOrdersRes.status, 200);
        assert.equal(tableOrdersBody.data.table.code, 'M01');
        assert.equal(tableOrdersBody.data.orders.length, 1);
        assert.equal(tableOrdersBody.data.orders[0].cash_received, undefined);

        // Ganti metode pembayaran midtrans -> kasir
        const switchRes = await fetch(`${baseUrl}/api/v1/orders/${created.order_code}/payment-method`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payment_method: 'kasir' }),
        });
        const switchBody = await switchRes.json();
        assert.equal(switchRes.status, 200);
        assert.equal(switchBody.data.payment_method, 'kasir');
        assert.equal(switchBody.data.payment_status, 'belum_bayar');

        // Simulasikan order selesai hari ini dan cek ?include_completed=true
        const doneOrder = db.state.orders[0];
        doneOrder.order_status = 'selesai';
        doneOrder.payment_status = 'lunas';

        const activeOnlyBody = await (await fetch(`${baseUrl}/api/v1/tables/M01/orders`)).json();
        assert.equal(activeOnlyBody.data.orders.length, 0);

        const withCompletedBody = await (
            await fetch(`${baseUrl}/api/v1/tables/M01/orders?include_completed=true`)
        ).json();
        assert.equal(withCompletedBody.data.orders.length, 1);

        // Tidak boleh ganti metode bayar jika sudah lunas/selesai -> 409
        const blockedSwitchRes = await fetch(`${baseUrl}/api/v1/orders/${created.order_code}/payment-method`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payment_method: 'midtrans' }),
        });
        assert.equal(blockedSwitchRes.status, 409);
    });

    await t.test('Alur kasir confirm, antrean staf GET /orders, dan matriks transisi PATCH /orders/:id/status', async () => {
        const db = createInMemoryDb();
        pool.query = db.query;
        pool.connect = db.connect;

        // Buat 2 pesanan di M01 dan 1 pesanan di M02
        const order1 = (
            await (
                await fetch(`${baseUrl}/api/v1/orders`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        order_type: 'meja',
                        table_id: SAMPLE_TABLES[0].id,
                        customer_name: 'Sinta',
                        payment_method: 'kasir',
                        items: [{ menu_id: SAMPLE_MENUS[0].id, quantity: 2 }], // 30000
                    }),
                })
            ).json()
        ).data;

        const order2 = (
            await (
                await fetch(`${baseUrl}/api/v1/orders`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        order_type: 'meja',
                        table_id: SAMPLE_TABLES[0].id,
                        customer_name: 'Rama',
                        payment_method: 'kasir',
                        items: [{ menu_id: SAMPLE_MENUS[1].id, variant_name: 'Rebus', quantity: 1 }], // 13000
                    }),
                })
            ).json()
        ).data;

        const order3 = (
            await (
                await fetch(`${baseUrl}/api/v1/orders`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        order_type: 'meja',
                        table_id: SAMPLE_TABLES[1].id,
                        customer_name: 'Dina',
                        payment_method: 'kasir',
                        items: [{ menu_id: SAMPLE_MENUS[0].id, quantity: 1 }], // 15000
                    }),
                })
            ).json()
        ).data;

        // Dapur TIDAK boleh konfirmasi pembayaran -> 403
        const dapurConfirmRes = await fetch(
            `${baseUrl}/api/v1/payments/cashier/${order1.order_code}/confirm`,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${DAPUR_TOKEN}`,
                },
                body: JSON.stringify({ cash_received: 50000 }),
            },
        );
        assert.equal(dapurConfirmRes.status, 403);

        // Nominal uang kurang -> 422
        const underpaidRes = await fetch(
            `${baseUrl}/api/v1/payments/cashier/${order1.order_code}/confirm`,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${KASIR_TOKEN}`,
                },
                body: JSON.stringify({ cash_received: 20000 }),
            },
        );
        assert.equal(underpaidRes.status, 422);

        // Konfirmasi pembayaran order1 berhasil -> lunas + diterima
        const confirmOrder1Res = await fetch(
            `${baseUrl}/api/v1/payments/cashier/${order1.order_code}/confirm`,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${KASIR_TOKEN}`,
                },
                body: JSON.stringify({ cash_received: 50000 }),
            },
        );
        const confirmOrder1Body = await confirmOrder1Res.json();
        assert.equal(confirmOrder1Res.status, 200);
        assert.equal(confirmOrder1Body.data.payment_status, 'lunas');
        assert.equal(confirmOrder1Body.data.order_status, 'diterima');
        assert.equal(confirmOrder1Body.data.cash_change, 20000);
        assert.equal(db.state.payments.length, 1);

        // Konfirmasi ulang order yang sama -> 409
        const duplicateConfirmRes = await fetch(
            `${baseUrl}/api/v1/payments/cashier/${order1.order_code}/confirm`,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${KASIR_TOKEN}`,
                },
                body: JSON.stringify({ cash_received: 50000 }),
            },
        );
        assert.equal(duplicateConfirmRes.status, 409);

        // Konfirmasi gabungan meja M01 (hanya order2 yang masih menunggu_pembayaran) tanpa body opsional
        const confirmTableRes = await fetch(`${baseUrl}/api/v1/payments/cashier/table/m01/confirm`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${KASIR_TOKEN}`,
            },
        });
        const confirmTableBody = await confirmTableRes.json();
        assert.equal(confirmTableRes.status, 200);
        assert.deepEqual(confirmTableBody.data.order_codes, [order2.order_code]);
        assert.deepEqual(confirmTableBody.data.orders, [order2.order_code]);
        assert.equal(confirmTableBody.data.total_amount, 13000);
        assert.equal(confirmTableBody.data.cash_received, 13000);
        assert.equal(confirmTableBody.data.cash_change, 0);

        // GET /api/v1/orders untuk dapur hanya menampilkan pesanan lunas (2 pesanan) meski minta belum_bayar
        const todayWib = getTodayWibDate();
        const dapurListRes = await fetch(
            `${baseUrl}/api/v1/orders?payment_status=belum_bayar&date=${todayWib}`,
            {
                headers: { Authorization: `Bearer ${DAPUR_TOKEN}` },
            },
        );
        const dapurListBody = await dapurListRes.json();
        assert.equal(dapurListRes.status, 200);
        assert.equal(dapurListBody.data.orders.length, 0);

        const dapurAllRes = await fetch(`${baseUrl}/api/v1/orders`, {
            headers: { Authorization: `Bearer ${DAPUR_TOKEN}` },
        });
        const dapurAllBody = await dapurAllRes.json();
        assert.equal(dapurAllRes.status, 200);
        assert.equal(dapurAllBody.data.orders.length, 2);
        assert.equal(dapurAllBody.data.orders[0].cash_received, undefined);

        // Kasir melihat semua 3 pesanan (termasuk order3 yang belum bayar)
        const kasirAllBody = await (
            await fetch(`${baseUrl}/api/v1/orders`, {
                headers: { Authorization: `Bearer ${KASIR_TOKEN}` },
            })
        ).json();
        assert.equal(kasirAllBody.data.orders.length, 3);
        assert.equal(kasirAllBody.data.orders[0].cash_received, 50000);

        // Matriks transisi status:
        // 1. Dapur tidak boleh membatalkan order3 yang menunggu_pembayaran -> 403
        const dapurCancelRes = await fetch(`${baseUrl}/api/v1/orders/${order3.id}/status`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${DAPUR_TOKEN}`,
            },
            body: JSON.stringify({ order_status: 'dibatalkan' }),
        });
        assert.equal(dapurCancelRes.status, 403);

        // 2. Transisi menunggu_pembayaran -> diterima lewat endpoint status ditolak -> 409
        const bypassPaidRes = await fetch(`${baseUrl}/api/v1/orders/${order3.id}/status`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${ADMIN_TOKEN}`,
            },
            body: JSON.stringify({ order_status: 'diterima' }),
        });
        assert.equal(bypassPaidRes.status, 409);

        // 3. Kasir membatalkan order3 -> 200
        const kasirCancelRes = await fetch(`${baseUrl}/api/v1/orders/${order3.id}/status`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${KASIR_TOKEN}`,
            },
            body: JSON.stringify({ order_status: 'dibatalkan' }),
        });
        assert.equal(kasirCancelRes.status, 200);

        // 4. Dapur update order1: diterima -> diproses -> siap_diantar
        const toProcessRes = await fetch(`${baseUrl}/api/v1/orders/${order1.id}/status`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${DAPUR_TOKEN}`,
            },
            body: JSON.stringify({ order_status: 'diproses' }),
        });
        assert.equal(toProcessRes.status, 200);

        // Lompat status diterima -> siap_diantar pada order2 -> 409
        const jumpRes = await fetch(`${baseUrl}/api/v1/orders/${order2.id}/status`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${DAPUR_TOKEN}`,
            },
            body: JSON.stringify({ order_status: 'siap_diantar' }),
        });
        assert.equal(jumpRes.status, 409);

        const toReadyRes = await fetch(`${baseUrl}/api/v1/orders/${order1.id}/status`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${DAPUR_TOKEN}`,
            },
            body: JSON.stringify({ order_status: 'siap_diantar' }),
        });
        assert.equal(toReadyRes.status, 200);

        // 5. Dapur mencoba siap_diantar -> selesai ditolak 403
        const dapurFinishRes = await fetch(`${baseUrl}/api/v1/orders/${order1.id}/status`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${DAPUR_TOKEN}`,
            },
            body: JSON.stringify({ order_status: 'selesai' }),
        });
        assert.equal(dapurFinishRes.status, 403);

        // 6. Kasir menyelesaikan order1 -> 200 dan status_history berjumlah 5
        const kasirFinishRes = await fetch(`${baseUrl}/api/v1/orders/${order1.id}/status`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${KASIR_TOKEN}`,
            },
            body: JSON.stringify({ order_status: 'selesai' }),
        });
        const kasirFinishBody = await kasirFinishRes.json();
        assert.equal(kasirFinishRes.status, 200);
        assert.equal(kasirFinishBody.data.order_status, 'selesai');
        assert.deepEqual(
            kasirFinishBody.data.status_history.map((entry) => entry.status),
            ['menunggu_pembayaran', 'diterima', 'diproses', 'siap_diantar', 'selesai'],
        );

        // 7. Filter query GET /api/v1/orders & validasi tanggal tidak valid -> 400
        const filteredOrdersRes = await fetch(
            `${baseUrl}/api/v1/orders?order_status=dibatalkan,selesai&search=Sinta&date=all`,
            { headers: { Authorization: `Bearer ${ADMIN_TOKEN}` } },
        );
        const filteredOrdersBody = await filteredOrdersRes.json();
        assert.equal(filteredOrdersRes.status, 200);
        assert.equal(filteredOrdersBody.data.orders.length, 1);
        assert.equal(filteredOrdersBody.data.orders[0].order_code, order1.order_code);

        const badDateRes = await fetch(`${baseUrl}/api/v1/orders?date=2026-02-30`, {
            headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
        });
        assert.equal(badDateRes.status, 400);

        // 8. Konfirmasi meja tanpa tagihan tersisa -> 409; order tidak ada -> 404
        const noPendingTableRes = await fetch(`${baseUrl}/api/v1/payments/cashier/table/M01/confirm`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${KASIR_TOKEN}` },
        });
        assert.equal(noPendingTableRes.status, 409);

        const missingOrderRes = await fetch(`${baseUrl}/api/v1/orders/ORD-20261218-9999`);
        assert.equal(missingOrderRes.status, 404);
    });

    await t.test('Socket.io handshake JWT, isolasi room cashier/kitchen/table/order, dan pancaran event real-time', async () => {
        const db = createInMemoryDb();
        pool.query = db.query;
        pool.connect = db.connect;

        // Handshake dengan token tidak valid atau akun nonaktif ditolak
        await assert.rejects(connectSocketClient(baseUrl, 'token.palsu.sekali'));
        await assert.rejects(connectSocketClient(baseUrl, INACTIVE_TOKEN));

        const cashierSocket = await connectSocketClient(baseUrl, KASIR_TOKEN);
        const kitchenSocket = await connectSocketClient(baseUrl, DAPUR_TOKEN);
        const adminSocket = await connectSocketClient(baseUrl, ADMIN_TOKEN);
        const guestSocket = await connectSocketClient(baseUrl);

        try {
            const tableJoinAck = await guestSocket.emitWithAck('join:table', { table_code: 'm01' });
            assert.deepEqual(tableJoinAck, { ok: true, room: 'table:M01' });

            // 1. Order dengan payment_method = 'kasir' masuk ke cashier, admin, table:M01, TIDAK ke kitchen
            const kasirOrderRes = await fetch(`${baseUrl}/api/v1/orders`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    order_type: 'meja',
                    table_id: SAMPLE_TABLES[0].id,
                    customer_name: 'Tamu Socket 1',
                    payment_method: 'kasir',
                    items: [{ menu_id: SAMPLE_MENUS[0].id, quantity: 1 }],
                }),
            });
            const kasirOrder = (await kasirOrderRes.json()).data;

            const [cashierCreated, adminCreated, guestCreated] = await Promise.all([
                cashierSocket.waitForEvent('order:created'),
                adminSocket.waitForEvent('order:created'),
                guestSocket.waitForEvent('order:created'),
            ]);
            assert.equal(cashierCreated.order_code, kasirOrder.order_code);
            assert.equal(adminCreated.order_code, kasirOrder.order_code);
            assert.equal(guestCreated.order_code, kasirOrder.order_code);
            await assert.rejects(kitchenSocket.waitForEvent('order:created', 150));

            // 2. Order dengan payment_method = 'midtrans' hanya ke table:M01, TIDAK ke cashier/kitchen
            const midtransOrderRes = await fetch(`${baseUrl}/api/v1/orders`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    order_type: 'meja',
                    table_id: SAMPLE_TABLES[0].id,
                    customer_name: 'Tamu Socket 2',
                    payment_method: 'midtrans',
                    items: [{ menu_id: SAMPLE_MENUS[0].id, quantity: 1 }],
                }),
            });
            const midtransOrder = (await midtransOrderRes.json()).data;

            const guestMidtransCreated = await guestSocket.waitForEvent('order:created');
            assert.equal(guestMidtransCreated.order_code, midtransOrder.order_code);
            await assert.rejects(cashierSocket.waitForEvent('order:created', 150));
            await assert.rejects(kitchenSocket.waitForEvent('order:created', 150));

            const orderJoinAck = await guestSocket.emitWithAck('join:order', {
                order_code: midtransOrder.order_code,
            });
            assert.deepEqual(orderJoinAck, {
                ok: true,
                room: `order:${midtransOrder.order_code}`,
            });

            // 3. Pelanggan ubah metode pembayaran midtrans -> kasir memicu payment:status_updated ke order, table, & cashier
            await fetch(`${baseUrl}/api/v1/orders/${midtransOrder.order_code}/payment-method`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ payment_method: 'kasir' }),
            });

            const [cashierPaymentEv, guestPaymentEv] = await Promise.all([
                cashierSocket.waitForEvent('payment:status_updated'),
                guestSocket.waitForEvent('payment:status_updated'),
            ]);
            assert.equal(cashierPaymentEv.payment_method, 'kasir');
            assert.equal(guestPaymentEv.order_code, midtransOrder.order_code);

            // 4. Kasir konfirmasi pembayaran -> order:paid memancar ke kitchen, cashier, table, & order
            await fetch(`${baseUrl}/api/v1/payments/cashier/${midtransOrder.order_code}/confirm`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${KASIR_TOKEN}`,
                },
                body: JSON.stringify({ cash_received: 20000 }),
            });

            const [kitchenPaidEv, cashierPaidEv, guestPaidEv] = await Promise.all([
                kitchenSocket.waitForEvent('order:paid'),
                cashierSocket.waitForEvent('order:paid'),
                guestSocket.waitForEvent('order:paid'),
            ]);
            assert.equal(kitchenPaidEv.order_status, 'diterima');
            assert.equal(cashierPaidEv.order_code, midtransOrder.order_code);
            assert.equal(guestPaidEv.payment_status, 'lunas');

            // 5. Dapur ubah status -> order:status_updated ke semua room terkait
            await fetch(`${baseUrl}/api/v1/orders/${midtransOrder.id}/status`, {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${DAPUR_TOKEN}`,
                },
                body: JSON.stringify({ order_status: 'diproses' }),
            });

            const [kitchenStatusEv, cashierStatusEv, guestStatusEv] = await Promise.all([
                kitchenSocket.waitForEvent('order:status_updated'),
                cashierSocket.waitForEvent('order:status_updated'),
                guestSocket.waitForEvent('order:status_updated'),
            ]);
            assert.equal(kitchenStatusEv.order_status, 'diproses');
            assert.equal(cashierStatusEv.order_status, 'diproses');
            assert.equal(guestStatusEv.order_status, 'diproses');

            // 6. Admin toggle ketersediaan menu -> menu:availability_updated ke semua klien termasuk guest
            await fetch(`${baseUrl}/api/v1/menus/${SAMPLE_MENUS[0].id}/availability`, {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${ADMIN_TOKEN}`,
                },
                body: JSON.stringify({ is_available: false }),
            });

            const [guestMenuEv, kitchenMenuEv] = await Promise.all([
                guestSocket.waitForEvent('menu:availability_updated'),
                kitchenSocket.waitForEvent('menu:availability_updated'),
            ]);
            assert.equal(guestMenuEv.menu_id, SAMPLE_MENUS[0].id);
            assert.equal(guestMenuEv.is_available, false);
            assert.equal(kitchenMenuEv.is_available, false);
        } finally {
            cashierSocket.close();
            kitchenSocket.close();
            adminSocket.close();
            guestSocket.close();
        }
    });

    await t.test('Group order per meja: pay_separately, PATCH /orders/:order_code/split, order:split_updated, dan filter kasir meja', async () => {
        const db = createInMemoryDb();
        pool.query = db.query;
        pool.connect = db.connect;

        const cashierSocket = await connectSocketClient(baseUrl, KASIR_TOKEN);
        const guestSocket = await connectSocketClient(baseUrl);

        try {
            await guestSocket.emitWithAck('join:table', { table_code: 'M01' });

            // 1. Pesanan meja default pay_separately = false, bungkus dipaksa false
            const groupOrder = (
                await (
                    await fetch(`${baseUrl}/api/v1/orders`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            order_type: 'meja',
                            table_id: SAMPLE_TABLES[0].id,
                            customer_name: 'Anggota Grup',
                            payment_method: 'kasir',
                            items: [{ menu_id: SAMPLE_MENUS[0].id, quantity: 1 }], // 15000
                        }),
                    })
                ).json()
            ).data;
            assert.equal(groupOrder.pay_separately, false);

            const createdEv = await guestSocket.waitForEvent('order:created');
            assert.equal(createdEv.pay_separately, false);
            await cashierSocket.waitForEvent('order:created');

            const separateOrder = (
                await (
                    await fetch(`${baseUrl}/api/v1/orders`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            order_type: 'meja',
                            table_id: SAMPLE_TABLES[0].id,
                            customer_name: 'Bayar Sendiri',
                            payment_method: 'kasir',
                            pay_separately: true,
                            items: [{ menu_id: SAMPLE_MENUS[1].id, variant_name: 'Goreng', quantity: 1 }], // 13000
                        }),
                    })
                ).json()
            ).data;
            assert.equal(separateOrder.pay_separately, true);
            await guestSocket.waitForEvent('order:created');
            await cashierSocket.waitForEvent('order:created');

            const bungkusOrder = (
                await (
                    await fetch(`${baseUrl}/api/v1/orders`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            order_type: 'bungkus',
                            customer_name: 'Bungkus',
                            payment_method: 'kasir',
                            pay_separately: true,
                            items: [{ menu_id: SAMPLE_MENUS[0].id, quantity: 1 }],
                        }),
                    })
                ).json()
            ).data;
            assert.equal(bungkusOrder.pay_separately, false);

            // Bungkus tidak boleh ubah split -> 409
            const bungkusSplitRes = await fetch(
                `${baseUrl}/api/v1/orders/${bungkusOrder.order_code}/split`,
                {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ pay_separately: true }),
                },
            );
            assert.equal(bungkusSplitRes.status, 409);

            // 2. Ubah groupOrder -> pay_separately: true lalu balik ke false, verifikasi socket & respons lengkap
            await guestSocket.emitWithAck('join:order', { order_code: groupOrder.order_code });
            const splitTrueRes = await fetch(
                `${baseUrl}/api/v1/orders/${groupOrder.order_code}/split`,
                {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ pay_separately: true }),
                },
            );
            const splitTrueBody = await splitTrueRes.json();
            assert.equal(splitTrueRes.status, 200);
            assert.equal(splitTrueBody.data.pay_separately, true);
            assert.equal(splitTrueBody.data.payment, null);

            const [guestSplitEv, cashierSplitEv] = await Promise.all([
                guestSocket.waitForEvent('order:split_updated'),
                cashierSocket.waitForEvent('order:split_updated'),
            ]);
            assert.deepEqual(guestSplitEv, {
                id: groupOrder.id,
                order_code: groupOrder.order_code,
                table: groupOrder.table,
                pay_separately: true,
            });
            assert.equal(cashierSplitEv.pay_separately, true);

            // Kembalikan groupOrder ke grup (pay_separately: false)
            const splitFalseRes = await fetch(
                `${baseUrl}/api/v1/orders/${groupOrder.order_code}/split`,
                {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ pay_separately: false }),
                },
            );
            assert.equal(splitFalseRes.status, 200);
            assert.equal((await splitFalseRes.json()).data.pay_separately, false);
            await Promise.all([
                guestSocket.waitForEvent('order:split_updated'),
                cashierSocket.waitForEvent('order:split_updated'),
            ]);

            // 3. Konfirmasi kasir meja M01 hanya melunasi groupOrder dan melewati separateOrder
            const confirmGroupRes = await fetch(
                `${baseUrl}/api/v1/payments/cashier/table/M01/confirm`,
                {
                    method: 'POST',
                    headers: { Authorization: `Bearer ${KASIR_TOKEN}` },
                },
            );
            const confirmGroupBody = await confirmGroupRes.json();
            assert.equal(confirmGroupRes.status, 200);
            assert.deepEqual(confirmGroupBody.data.orders, [groupOrder.order_code]);
            assert.deepEqual(confirmGroupBody.data.order_codes, [groupOrder.order_code]);
            assert.equal(confirmGroupBody.data.total_amount, 15000);

            // separateOrder masih belum lunas
            const sepDetailBody = await (
                await fetch(`${baseUrl}/api/v1/orders/${separateOrder.order_code}`)
            ).json();
            assert.equal(sepDetailBody.data.payment_status, 'belum_bayar');
            assert.equal(sepDetailBody.data.pay_separately, true);

            // groupOrder yang sudah lunas tidak boleh ubah split -> 409
            const paidSplitRes = await fetch(
                `${baseUrl}/api/v1/orders/${groupOrder.order_code}/split`,
                {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ pay_separately: true }),
                },
            );
            const paidSplitBody = await paidSplitRes.json();
            assert.equal(paidSplitRes.status, 409);
            assert.match(paidSplitBody.message, /sudah dibayar/i);

            // 4. Sisa meja M01 tinggal separateOrder -> confirm tanpa include_separate ditolak 409
            const noGroupRes = await fetch(`${baseUrl}/api/v1/payments/cashier/table/M01/confirm`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${KASIR_TOKEN}` },
            });
            const noGroupBody = await noGroupRes.json();
            assert.equal(noGroupRes.status, 409);
            assert.equal(noGroupBody.message, 'Tidak ada tagihan grup di meja ini.');

            // Dengan include_separate: true -> separateOrder ikut dilunasi
            const includeSepRes = await fetch(
                `${baseUrl}/api/v1/payments/cashier/table/M01/confirm`,
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${KASIR_TOKEN}`,
                    },
                    body: JSON.stringify({ include_separate: true, cash_received: 20000 }),
                },
            );
            const includeSepBody = await includeSepRes.json();
            assert.equal(includeSepRes.status, 200);
            assert.deepEqual(includeSepBody.data.orders, [separateOrder.order_code]);
            assert.equal(includeSepBody.data.cash_change, 7000);
        } finally {
            cashierSocket.close();
            guestSocket.close();
        }
    });
});
