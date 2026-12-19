const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');

process.env.CORS_ORIGIN = 'http://localhost:5173';
process.env.JWT_SECRET =
    process.env.JWT_SECRET || 'test-jwt-secret-untuk-unit-test-bungadi-32chars';
process.env.JWT_EXPIRES_IN = '1d';
process.env.MIDTRANS_SERVER_KEY = 'SB-Mid-server-test-bungadi-123456';
process.env.MIDTRANS_CLIENT_KEY = 'SB-Mid-client-test-bungadi-123456';
process.env.MIDTRANS_IS_PRODUCTION = 'false';

const pool = require('../src/config/db');
const midtransGateway = require('../src/config/midtrans');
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
];

const SAMPLE_TABLES = [
    {
        id: '550e8400-e29b-41d4-a716-446655440001',
        code: 'M01',
        name: 'Meja 1',
        is_active: true,
    },
];

const SAMPLE_MENUS = [
    {
        id: '660e8400-e29b-41d4-a716-446655440001',
        menu_code: 'MNU024',
        slug: 'wedang-uwuh-bungadi',
        name: 'Wedang Uwuh Spesial Rempah Gunungkidul Warisan Nusantara Asli',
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
];

function createMidtransSignature({ order_id, status_code, gross_amount }, serverKey) {
    return crypto
        .createHash('sha512')
        .update(`${order_id}${status_code}${gross_amount}${serverKey}`)
        .digest('hex');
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

    let seqCounter = 0;
    let lockChain = Promise.resolve();

    async function acquireLock() {
        const previous = lockChain;
        let release;
        lockChain = new Promise((resolve) => {
            release = resolve;
        });
        await previous;
        return release;
    }

    async function runQuery(sql, params = [], txState = null) {
        const normalized = sql.replace(/\s+/g, ' ').trim();

        if (normalized === 'BEGIN') {
            return { rows: [] };
        }

        if (normalized === 'COMMIT' || normalized === 'ROLLBACK') {
            if (txState?.releaseLock) {
                txState.releaseLock();
                txState.releaseLock = null;
            }
            return { rows: [] };
        }

        if (normalized.includes('pg_advisory_xact_lock')) {
            if (txState && !txState.releaseLock) {
                txState.releaseLock = await acquireLock();
            }
            return { rows: [{ pg_advisory_xact_lock: '' }] };
        }

        if (normalized.includes('FROM users WHERE id = $1')) {
            const match = state.users.find((u) => u.id === params[0]);
            return { rows: match ? [{ ...match }] : [] };
        }

        if (normalized.includes('FROM tables WHERE id = $1')) {
            const match = state.tables.find((t) => t.id === params[0]);
            return { rows: match ? [{ ...match }] : [] };
        }

        if (normalized.includes('FROM tables WHERE UPPER(code) = $1')) {
            const match = state.tables.find(
                (t) => t.code.toUpperCase() === String(params[0]).toUpperCase(),
            );
            return { rows: match ? [{ ...match }] : [] };
        }

        if (normalized.includes('FROM menus WHERE id = ANY($1::uuid[])')) {
            const ids = new Set(params[0] || []);
            return { rows: state.menus.filter((m) => ids.has(m.id)).map((m) => ({ ...m })) };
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

        if (normalized.includes('MAX(SUBSTRING(midtrans_order_id')) {
            const regex = new RegExp(params[0]);
            let maxSeq = 0;
            for (const payment of state.payments) {
                if (payment.midtrans_order_id && regex.test(payment.midtrans_order_id)) {
                    const num = Number(payment.midtrans_order_id.split('-').pop());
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

        if (
            normalized.includes('FROM payments') &&
            normalized.includes('UPPER(midtrans_order_id) = UPPER($1)')
        ) {
            const requireGroup = normalized.includes('group_order_ids IS NOT NULL');
            const match = state.payments.find(
                (p) =>
                    p.midtrans_order_id &&
                    p.midtrans_order_id.toUpperCase() === String(params[0]).toUpperCase() &&
                    (!requireGroup || (Array.isArray(p.group_order_ids) && p.group_order_ids.length > 0)),
            );
            return { rows: match ? [{ ...match }] : [] };
        }

        if (
            normalized.includes('SELECT midtrans_order_id FROM payments') &&
            normalized.includes('WHERE order_id = $1')
        ) {
            return {
                rows: state.payments
                    .filter((p) => p.order_id === params[0] && p.midtrans_order_id)
                    .map((p) => ({ midtrans_order_id: p.midtrans_order_id })),
            };
        }

        if (
            normalized.includes('SELECT id FROM payments') &&
            normalized.includes('midtrans_order_id IS NOT NULL')
        ) {
            const rows = state.payments
                .filter(
                    (p) =>
                        (p.order_id === params[0] ||
                            (Array.isArray(p.group_order_ids) &&
                                p.group_order_ids.includes(params[0]))) &&
                        p.midtrans_order_id,
                )
                .sort((a, b) => (b.seq || 0) - (a.seq || 0))
                .slice(0, 1)
                .map((p) => ({ id: p.id }));
            return { rows };
        }

        if (
            normalized.includes('FROM payments WHERE') &&
            normalized.includes('midtrans_order_id IS NOT NULL')
        ) {
            const rows = state.payments
                .filter(
                    (p) =>
                        (p.order_id === params[0] ||
                            (Array.isArray(p.group_order_ids) &&
                                p.group_order_ids.includes(params[0]))) &&
                        p.midtrans_order_id,
                )
                .sort((a, b) => (b.seq || 0) - (a.seq || 0))
                .slice(0, 1)
                .map((p) => ({ ...p }));
            return { rows };
        }

        if (normalized.includes('FROM payments WHERE order_id = $1')) {
            const rows = state.payments
                .filter(
                    (p) =>
                        p.order_id === params[0] ||
                        (Array.isArray(p.group_order_ids) && p.group_order_ids.includes(params[0])),
                )
                .sort((a, b) => (b.seq || 0) - (a.seq || 0))
                .slice(0, 1)
                .map((p) => ({ ...p }));
            return { rows };
        }

        if (
            normalized.startsWith(
                'INSERT INTO payments (order_id, group_order_ids, method, status, amount, midtrans_order_id)',
            )
        ) {
            if (state.payments.some((p) => p.midtrans_order_id === params[5])) {
                const err = new Error('duplicate key value violates unique constraint');
                err.code = '23505';
                throw err;
            }
            seqCounter += 1;
            const now = new Date(Date.now() + seqCounter).toISOString();
            const payment = {
                id: crypto.randomUUID(),
                order_id: params[0],
                group_order_ids: [...(params[1] || [])],
                method: params[2],
                status: params[3],
                amount: params[4],
                midtrans_order_id: params[5],
                midtrans_transaction_id: null,
                snap_token: null,
                redirect_url: null,
                qris_url: null,
                raw_notification: null,
                verified_by: null,
                paid_at: null,
                created_at: now,
                updated_at: now,
                seq: seqCounter,
            };
            state.payments.push(payment);
            return { rows: [{ ...payment }] };
        }

        if (
            normalized.startsWith(
                'INSERT INTO payments (order_id, method, status, amount, midtrans_order_id)',
            )
        ) {
            if (state.payments.some((p) => p.midtrans_order_id === params[4])) {
                const err = new Error('duplicate key value violates unique constraint');
                err.code = '23505';
                throw err;
            }
            seqCounter += 1;
            const now = new Date(Date.now() + seqCounter).toISOString();
            const payment = {
                id: crypto.randomUUID(),
                order_id: params[0],
                method: params[1],
                status: params[2],
                amount: params[3],
                midtrans_order_id: params[4],
                midtrans_transaction_id: null,
                snap_token: null,
                redirect_url: null,
                qris_url: null,
                raw_notification: null,
                verified_by: null,
                paid_at: null,
                created_at: now,
                updated_at: now,
                seq: seqCounter,
            };
            state.payments.push(payment);
            return { rows: [{ ...payment }] };
        }

        if (normalized.startsWith('INSERT INTO payments')) {
            seqCounter += 1;
            const now = params[4];
            const payment = {
                id: crypto.randomUUID(),
                order_id: params[0],
                method: params[1],
                status: 'paid',
                amount: params[2],
                midtrans_order_id: null,
                midtrans_transaction_id: null,
                snap_token: null,
                redirect_url: null,
                qris_url: null,
                raw_notification: null,
                verified_by: params[3],
                paid_at: now,
                created_at: now,
                updated_at: now,
                seq: seqCounter,
            };
            state.payments.push(payment);
            return { rows: [{ ...payment }] };
        }

        if (normalized.startsWith('DELETE FROM payments WHERE id = $1')) {
            const requireNullSnap = normalized.includes('snap_token IS NULL');
            state.payments = state.payments.filter((p) => {
                if (p.id !== params[0]) return true;
                if (requireNullSnap && p.snap_token !== null) return true;
                return false;
            });
            return { rows: [] };
        }

        if (normalized.startsWith('UPDATE payments SET snap_token = $1, redirect_url = $2 WHERE id = $3')) {
            const payment = state.payments.find((p) => p.id === params[2]);
            if (!payment) return { rows: [] };
            payment.snap_token = params[0];
            payment.redirect_url = params[1];
            payment.updated_at = new Date().toISOString();
            return { rows: [{ ...payment }] };
        }

        if (normalized.startsWith('UPDATE payments SET status = $1')) {
            const hasPaidAt = normalized.includes('paid_at = COALESCE');
            const paymentId = hasPaidAt ? params[5] : params[4];
            const payment = state.payments.find((p) => p.id === paymentId);
            if (!payment) return { rows: [] };

            payment.status = params[0];
            if (params[1] !== null && params[1] !== undefined) {
                payment.midtrans_transaction_id = params[1];
            }
            if (params[2] !== null && params[2] !== undefined) {
                payment.raw_notification = JSON.parse(params[2]);
            }
            if (params[3] !== null && params[3] !== undefined) {
                payment.qris_url = params[3];
            }
            if (hasPaidAt && !payment.paid_at) {
                payment.paid_at = params[4];
            }
            payment.updated_at = new Date().toISOString();
            return { rows: [{ ...payment }] };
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

        if (normalized.includes('FROM orders WHERE') && normalized.includes('FOR UPDATE')) {
            if (txState && !txState.releaseLock) {
                txState.releaseLock = await acquireLock();
            }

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

            if (normalized.includes('WHERE id = ANY($1::uuid[])')) {
                const ids = new Set(params[0] || []);
                const rows = state.orders
                    .filter((o) => ids.has(o.id) && o.data_source === 'live')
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

        if (normalized.includes('FROM orders WHERE id = ANY($1::uuid[])')) {
            const ids = new Set(params[0] || []);
            const rows = state.orders
                .filter((o) => ids.has(o.id) && o.data_source === 'live')
                .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
                .map((o) => ({ ...o }));
            return { rows };
        }

        if (normalized.includes('FROM orders WHERE') && normalized.includes('LIMIT 1')) {
            const key = String(params[0]).trim();
            const isUuid = normalized.includes('WHERE id = $1');
            const match = state.orders.find((o) => {
                if (o.data_source !== 'live') return false;
                return isUuid ? o.id === key : o.order_code.toUpperCase() === key.toUpperCase();
            });
            return { rows: match ? [{ ...match }] : [] };
        }

        if (
            normalized.startsWith(
                'UPDATE orders SET payment_method = $1, payment_status = $2 WHERE id = $3',
            )
        ) {
            const order = state.orders.find((o) => o.id === params[2]);
            if (!order) return { rows: [] };
            order.payment_method = params[0];
            order.payment_status = params[1];
            order.updated_at = new Date().toISOString();
            return { rows: [{ ...order }] };
        }

        if (
            normalized.startsWith(
                'UPDATE orders SET payment_method = $1, payment_status = $2, order_status = $3, status_history = $4::jsonb, paid_at = $5 WHERE id = $6',
            )
        ) {
            const order = state.orders.find((o) => o.id === params[5]);
            if (!order) return { rows: [] };
            order.payment_method = params[0];
            order.payment_status = params[1];
            order.order_status = params[2];
            order.status_history = JSON.parse(params[3]);
            order.paid_at = params[4];
            order.updated_at = params[4];
            return { rows: [{ ...order }] };
        }

        if (normalized.startsWith('UPDATE orders SET payment_status = $1 WHERE id = $2')) {
            const order = state.orders.find((o) => o.id === params[1]);
            if (!order) return { rows: [] };
            order.payment_status = params[0];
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

        if (
            normalized.startsWith(
                'UPDATE orders SET order_status = $1, status_history = $2::jsonb WHERE id = $3',
            )
        ) {
            const order = state.orders.find((o) => o.id === params[2]);
            if (!order) return { rows: [] };
            order.order_status = params[0];
            order.status_history = JSON.parse(params[1]);
            order.updated_at = new Date().toISOString();
            return { rows: [{ ...order }] };
        }

        if (
            normalized.startsWith(
                'UPDATE orders SET payment_method = $1, payment_status = $2, order_status = $3, cash_received = $4',
            )
        ) {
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

        throw new Error(`Unhandled SQL in Midtrans mock DB: ${normalized}`);
    }

    return {
        state,
        query: (sql, params) => runQuery(sql, params),
        connect: async () => {
            const txState = { releaseLock: null };
            return {
                query: (sql, params) => runQuery(sql, params, txState),
                release: () => {
                    if (txState.releaseLock) {
                        txState.releaseLock();
                        txState.releaseLock = null;
                    }
                },
            };
        },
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

function stopTestServer(server, io) {
    return new Promise((resolve) => {
        io.close(() => {
            server.close(() => resolve());
        });
    });
}

async function createMidtransOrder(baseUrl, overrides = {}) {
    const res = await fetch(`${baseUrl}/api/v1/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            order_type: 'meja',
            table_id: SAMPLE_TABLES[0].id,
            customer_name: 'Arya',
            guest_count: 2,
            payment_method: 'midtrans',
            items: [
                {
                    menu_id: SAMPLE_MENUS[0].id,
                    quantity: 1,
                },
                {
                    menu_id: SAMPLE_MENUS[1].id,
                    variant_name: 'Goreng',
                    quantity: 2,
                },
            ],
            ...overrides,
        }),
    });

    const body = await res.json();
    assert.equal(res.status, 201);
    return body.data;
}

test('Milestone [Midtrans] pembayaran sandbox, webhook idempoten, dan cek status', async (t) => {
    const { server, io, baseUrl } = await startTestServer();
    const originalQuery = pool.query.bind(pool);
    const originalConnect = pool.connect.bind(pool);
    const originalCreateSnap = midtransGateway.createSnapTransaction;
    const originalGetStatus = midtransGateway.getTransactionStatus;
    const originalServerKey = process.env.MIDTRANS_SERVER_KEY;

    const { token: kasirToken } = signAccessToken(SAMPLE_USERS[1]);
    const { token: dapurToken } = signAccessToken(SAMPLE_USERS[2]);

    t.after(async () => {
        pool.query = originalQuery;
        pool.connect = originalConnect;
        midtransGateway.createSnapTransaction = originalCreateSnap;
        midtransGateway.getTransactionStatus = originalGetStatus;
        process.env.MIDTRANS_SERVER_KEY = originalServerKey;
        await stopTestServer(server, io);
        await pool.end();
    });

    await t.test(
        'POST /api/v1/payments/midtrans membuat Snap token (expiry 5 menit), suffix retry unik, & rollback saat gagal',
        async () => {
            const db = createInMemoryDb();
            pool.query = db.query;
            pool.connect = db.connect;

            const capturedPayloads = [];
            midtransGateway.createSnapTransaction = async (parameter) => {
                capturedPayloads.push(parameter);
                const attempt = capturedPayloads.length;
                return {
                    token: `snap-token-${attempt}`,
                    redirect_url: `https://app.sandbox.midtrans.com/snap/v2/vtweb/snap-token-${attempt}`,
                };
            };

            const order = await createMidtransOrder(baseUrl);
            assert.equal(order.total_amount, 41000);

            // Attempt 1
            const res1 = await fetch(`${baseUrl}/api/v1/payments/midtrans`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ order_code: order.order_code }),
            });
            const body1 = await res1.json();

            assert.equal(res1.status, 201);
            assert.equal(body1.status, 'success');
            assert.equal(body1.data.order_code, order.order_code);
            assert.equal(body1.data.midtrans_order_id, `${order.order_code}-1`);
            assert.equal(body1.data.amount, 41000);
            assert.equal(body1.data.status, 'pending');
            assert.equal(body1.data.snap_token, 'snap-token-1');
            assert.ok(body1.data.redirect_url.includes('snap-token-1'));

            const expiresDiffMs = Date.parse(body1.data.expires_at) - Date.now();
            assert.ok(expiresDiffMs > 4 * 60 * 1000 && expiresDiffMs <= 5 * 60 * 1000 + 2000);

            assert.deepEqual(capturedPayloads[0].custom_expiry, {
                expiry_duration: 5,
                unit: 'minute',
            });
            assert.equal(capturedPayloads[0].transaction_details.order_id, `${order.order_code}-1`);
            assert.equal(capturedPayloads[0].transaction_details.gross_amount, 41000);
            assert.ok(capturedPayloads[0].item_details[0].name.length <= 50);

            // Simulasi 2 panggilan paralel (retry) -> harus dapat -2 dan -3 tanpa bentrok
            const [res2, res3] = await Promise.all([
                fetch(`${baseUrl}/api/v1/payments/midtrans`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ order_code: order.order_code }),
                }),
                fetch(`${baseUrl}/api/v1/payments/midtrans`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ order_code: order.order_code }),
                }),
            ]);
            const [body2, body3] = await Promise.all([res2.json(), res3.json()]);
            assert.equal(res2.status, 201);
            assert.equal(res3.status, 201);
            const retryIds = [body2.data.midtrans_order_id, body3.data.midtrans_order_id].sort();
            assert.deepEqual(retryIds, [`${order.order_code}-2`, `${order.order_code}-3`]);

            // Jika Midtrans API gagal -> 502 dan row placeholder harus dibersihkan
            midtransGateway.createSnapTransaction = async () => {
                throw new Error('Midtrans timeout');
            };
            const resFail = await fetch(`${baseUrl}/api/v1/payments/midtrans`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ order_code: order.order_code }),
            });
            assert.equal(resFail.status, 502);
            assert.equal(db.state.payments.length, 3);

            // Validasi input kosong (422) & order tidak ada (404)
            const resInvalid = await fetch(`${baseUrl}/api/v1/payments/midtrans`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ order_code: '' }),
            });
            assert.equal(resInvalid.status, 422);

            const resNotFound = await fetch(`${baseUrl}/api/v1/payments/midtrans`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ order_code: 'ORD-20261218-9999' }),
            });
            assert.equal(resNotFound.status, 404);
        },
    );

    await t.test(
        'POST /api/v1/payments/midtrans/webhook verifikasi signature SHA512, mapping status, idempoten, anti-downgrade, & Socket.io',
        async () => {
            const db = createInMemoryDb();
            pool.query = db.query;
            pool.connect = db.connect;

            let attemptSeq = 0;
            midtransGateway.createSnapTransaction = async () => {
                attemptSeq += 1;
                return {
                    token: `snap-${attemptSeq}`,
                    redirect_url: `https://app.sandbox.midtrans.com/snap/v2/vtweb/snap-${attemptSeq}`,
                };
            };

            const order = await createMidtransOrder(baseUrl);
            const pay1Res = await fetch(`${baseUrl}/api/v1/payments/midtrans`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ order_code: order.order_code }),
            });
            const pay1 = (await pay1Res.json()).data;

            const kitchenSocket = await connectSocketClient(baseUrl, dapurToken);
            const cashierSocket = await connectSocketClient(baseUrl, kasirToken);
            const guestSocket = await connectSocketClient(baseUrl);
            await guestSocket.emitWithAck('join:table', { table_code: 'M01' });
            await guestSocket.emitWithAck('join:order', { order_code: order.order_code });
            guestSocket.events.length = 0;
            cashierSocket.events.length = 0;
            kitchenSocket.events.length = 0;

            try {
                // 1. Signature tidak valid -> 401
                const badSigRes = await fetch(`${baseUrl}/api/v1/payments/midtrans/webhook`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        order_id: pay1.midtrans_order_id,
                        status_code: '200',
                        gross_amount: '41000.00',
                        transaction_status: 'settlement',
                        signature_key: 'invalid-signature',
                    }),
                });
                assert.equal(badSigRes.status, 401);

                // 2. Payload wajib tidak lengkap -> 400
                const badPayloadRes = await fetch(`${baseUrl}/api/v1/payments/midtrans/webhook`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        order_id: pay1.midtrans_order_id,
                    }),
                });
                assert.equal(badPayloadRes.status, 400);

                // 3. Nominal gross_amount tidak cocok -> 400
                const tamperedGross = {
                    order_id: pay1.midtrans_order_id,
                    status_code: '200',
                    gross_amount: '1000.00',
                    transaction_status: 'settlement',
                };
                const tamperedRes = await fetch(`${baseUrl}/api/v1/payments/midtrans/webhook`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        ...tamperedGross,
                        signature_key: createMidtransSignature(
                            tamperedGross,
                            process.env.MIDTRANS_SERVER_KEY,
                        ),
                    }),
                });
                assert.equal(tamperedRes.status, 400);

                // 4. Status pending -> menunggu_verifikasi + emit payment:status_updated
                const pendingPayload = {
                    order_id: pay1.midtrans_order_id,
                    status_code: '201',
                    gross_amount: '41000.00',
                    transaction_status: 'pending',
                    transaction_id: 'mid-tx-100',
                };
                const pendingRes = await fetch(`${baseUrl}/api/v1/payments/midtrans/webhook`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        ...pendingPayload,
                        signature_key: createMidtransSignature(
                            pendingPayload,
                            process.env.MIDTRANS_SERVER_KEY,
                        ),
                    }),
                });
                const pendingBody = await pendingRes.json();
                assert.equal(pendingRes.status, 200);
                assert.equal(pendingBody.data.payment_status, 'menunggu_verifikasi');
                assert.equal(pendingBody.data.order_status, 'menunggu_pembayaran');

                const guestPendingEvent = await guestSocket.waitForEvent('payment:status_updated');
                assert.equal(guestPendingEvent.payment_status, 'menunggu_verifikasi');
                assert.equal(kitchenSocket.events.length, 0);

                // 5. Buat attempt kedua (-2), lalu webhook expire dari attempt lama (-1) masuk -> tidak ubah order ke kedaluwarsa
                const pay2Res = await fetch(`${baseUrl}/api/v1/payments/midtrans`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ order_code: order.order_code }),
                });
                const pay2 = (await pay2Res.json()).data;
                assert.equal(pay2.midtrans_order_id, `${order.order_code}-2`);
                guestSocket.events.length = 0;

                const oldExpirePayload = {
                    order_id: pay1.midtrans_order_id,
                    status_code: '407',
                    gross_amount: '41000.00',
                    transaction_status: 'expire',
                    transaction_id: 'mid-tx-100',
                };
                const oldExpireRes = await fetch(`${baseUrl}/api/v1/payments/midtrans/webhook`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        ...oldExpirePayload,
                        signature_key: createMidtransSignature(
                            oldExpirePayload,
                            process.env.MIDTRANS_SERVER_KEY,
                        ),
                    }),
                });
                const oldExpireBody = await oldExpireRes.json();
                assert.equal(oldExpireRes.status, 200);
                assert.equal(oldExpireBody.data.payment_status, 'belum_bayar');
                assert.equal(
                    db.state.payments.find((p) => p.id === pay1.payment_id).status,
                    'expire',
                );

                // 6. Attempt -2 settlement -> lunas, order_status: diterima, emit order:paid ke kitchen/cashier/table/order
                const settlePayload = {
                    order_id: pay2.midtrans_order_id,
                    status_code: '200',
                    gross_amount: '41000.00',
                    transaction_status: 'settlement',
                    transaction_id: 'mid-tx-200',
                };
                const settleRes = await fetch(`${baseUrl}/api/v1/payments/midtrans/webhook`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        ...settlePayload,
                        signature_key: createMidtransSignature(
                            settlePayload,
                            process.env.MIDTRANS_SERVER_KEY,
                        ),
                    }),
                });
                const settleBody = await settleRes.json();
                assert.equal(settleRes.status, 200);
                assert.equal(settleBody.data.payment_status, 'lunas');
                assert.equal(settleBody.data.order_status, 'diterima');

                const [kitchenPaid, cashierPaid, guestPaid] = await Promise.all([
                    kitchenSocket.waitForEvent('order:paid'),
                    cashierSocket.waitForEvent('order:paid'),
                    guestSocket.waitForEvent('order:paid'),
                ]);
                assert.equal(kitchenPaid.order_code, order.order_code);
                assert.equal(cashierPaid.order_status, 'diterima');
                assert.equal(guestPaid.payment_status, 'lunas');

                // Ubah status dapur ke diproses untuk memastikan webhook duplikat tidak me-reset order_status
                const prepRes = await fetch(`${baseUrl}/api/v1/orders/${order.id}/status`, {
                    method: 'PATCH',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${dapurToken}`,
                    },
                    body: JSON.stringify({ order_status: 'diproses' }),
                });
                assert.equal(prepRes.status, 200);

                kitchenSocket.events.length = 0;
                cashierSocket.events.length = 0;
                guestSocket.events.length = 0;

                // 7. Webhook settlement duplikat -> tetap 200 OK, status_history tidak dobel, order_status tetap diproses, tidak emit order:paid ulang
                const dupSettleRes = await fetch(`${baseUrl}/api/v1/payments/midtrans/webhook`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        ...settlePayload,
                        signature_key: createMidtransSignature(
                            settlePayload,
                            process.env.MIDTRANS_SERVER_KEY,
                        ),
                    }),
                });
                const dupSettleBody = await dupSettleRes.json();
                assert.equal(dupSettleRes.status, 200);
                assert.equal(dupSettleBody.data.payment_status, 'lunas');
                assert.equal(dupSettleBody.data.order_status, 'diproses');

                const savedOrder = db.state.orders.find((o) => o.id === order.id);
                assert.equal(savedOrder.status_history.length, 3);
                assert.equal(
                    kitchenSocket.events.filter((e) => e.name === 'order:paid').length,
                    0,
                );

                // 8. Webhook deny/cancel untuk attempt lama setelah lunas -> tidak men-downgrade order yang sudah lunas
                const lateDenyPayload = {
                    order_id: pay1.midtrans_order_id,
                    status_code: '202',
                    gross_amount: '41000.00',
                    transaction_status: 'deny',
                };
                const lateDenyRes = await fetch(`${baseUrl}/api/v1/payments/midtrans/webhook`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        ...lateDenyPayload,
                        signature_key: createMidtransSignature(
                            lateDenyPayload,
                            process.env.MIDTRANS_SERVER_KEY,
                        ),
                    }),
                });
                const lateDenyBody = await lateDenyRes.json();
                assert.equal(lateDenyRes.status, 200);
                assert.equal(lateDenyBody.data.payment_status, 'lunas');
                assert.equal(lateDenyBody.data.order_status, 'diproses');

                // 9. Order yang sudah lunas tidak boleh membuat transaksi Midtrans baru (409)
                const retryPaidRes = await fetch(`${baseUrl}/api/v1/payments/midtrans`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ order_code: order.order_code }),
                });
                assert.equal(retryPaidRes.status, 409);
            } finally {
                kitchenSocket.close();
                cashierSocket.close();
                guestSocket.close();
            }
        },
    );

    await t.test(
        'Webhook expire/cancel/capture dan ganti metode ke kasir menjaga konsistensi status',
        async () => {
            const db = createInMemoryDb();
            pool.query = db.query;
            pool.connect = db.connect;

            let seq = 0;
            midtransGateway.createSnapTransaction = async () => {
                seq += 1;
                return { token: `snap-${seq}`, redirect_url: `https://snap/${seq}` };
            };

            // Order A: expire -> retry -> capture (accept)
            const orderA = await createMidtransOrder(baseUrl);
            const payA1 = (
                await (
                    await fetch(`${baseUrl}/api/v1/payments/midtrans`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ order_code: orderA.order_code }),
                    })
                ).json()
            ).data;

            const expirePayload = {
                order_id: payA1.midtrans_order_id,
                status_code: '407',
                gross_amount: '41000.00',
                transaction_status: 'expire',
            };
            const expireRes = await fetch(`${baseUrl}/api/v1/payments/midtrans/webhook`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ...expirePayload,
                    signature_key: createMidtransSignature(
                        expirePayload,
                        process.env.MIDTRANS_SERVER_KEY,
                    ),
                }),
            });
            assert.equal((await expireRes.json()).data.payment_status, 'kedaluwarsa');

            const payA2 = (
                await (
                    await fetch(`${baseUrl}/api/v1/payments/midtrans`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ order_code: orderA.order_code }),
                    })
                ).json()
            ).data;
            assert.equal(payA2.midtrans_order_id, `${orderA.order_code}-2`);

            const capturePayload = {
                order_id: payA2.midtrans_order_id,
                status_code: '200',
                gross_amount: '41000.00',
                transaction_status: 'capture',
                fraud_status: 'accept',
                transaction_id: 'mid-cap-1',
            };
            const captureRes = await fetch(`${baseUrl}/api/v1/payments/midtrans/webhook`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ...capturePayload,
                    signature_key: createMidtransSignature(
                        capturePayload,
                        process.env.MIDTRANS_SERVER_KEY,
                    ),
                }),
            });
            const captureBody = await captureRes.json();
            assert.equal(captureBody.data.payment_status, 'lunas');
            assert.equal(captureBody.data.order_status, 'diterima');

            // Order B: buat Midtrans lalu beralih ke kasir -> webhook expire dari Midtrans tidak ubah order.payment_status menjadi kedaluwarsa
            const orderB = await createMidtransOrder(baseUrl);
            const payB1 = (
                await (
                    await fetch(`${baseUrl}/api/v1/payments/midtrans`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ order_code: orderB.order_code }),
                    })
                ).json()
            ).data;

            const switchRes = await fetch(
                `${baseUrl}/api/v1/orders/${orderB.order_code}/payment-method`,
                {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ payment_method: 'kasir' }),
                },
            );
            assert.equal(switchRes.status, 200);

            const expireBPayload = {
                order_id: payB1.midtrans_order_id,
                status_code: '407',
                gross_amount: '41000.00',
                transaction_status: 'expire',
            };
            const expireBRes = await fetch(`${baseUrl}/api/v1/payments/midtrans/webhook`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ...expireBPayload,
                    signature_key: createMidtransSignature(
                        expireBPayload,
                        process.env.MIDTRANS_SERVER_KEY,
                    ),
                }),
            });
            const expireBBody = await expireBRes.json();
            assert.equal(expireBRes.status, 200);
            assert.equal(expireBBody.data.payment_status, 'belum_bayar');

            // Order C: cancel webhook -> payment_status gagal
            const orderC = await createMidtransOrder(baseUrl);
            const payC1 = (
                await (
                    await fetch(`${baseUrl}/api/v1/payments/midtrans`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ order_code: orderC.order_code }),
                    })
                ).json()
            ).data;

            const cancelPayload = {
                order_id: payC1.midtrans_order_id,
                status_code: '200',
                gross_amount: '41000.00',
                transaction_status: 'cancel',
            };
            const cancelRes = await fetch(`${baseUrl}/api/v1/payments/midtrans/webhook`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ...cancelPayload,
                    signature_key: createMidtransSignature(
                        cancelPayload,
                        process.env.MIDTRANS_SERVER_KEY,
                    ),
                }),
            });
            assert.equal((await cancelRes.json()).data.payment_status, 'gagal');
        },
    );

    await t.test(
        'GET /api/v1/payments/midtrans/:order_code/status menyinkronkan Status API, handle 404 Snap, & emit Socket.io',
        async () => {
            const db = createInMemoryDb();
            pool.query = db.query;
            pool.connect = db.connect;

            midtransGateway.createSnapTransaction = async () => ({
                token: 'snap-sync-1',
                redirect_url: 'https://app.sandbox.midtrans.com/snap/v2/vtweb/snap-sync-1',
            });

            const order = await createMidtransOrder(baseUrl);

            // Belum dibuat transaksi Midtrans -> 404
            const noTxRes = await fetch(
                `${baseUrl}/api/v1/payments/midtrans/${order.order_code}/status`,
            );
            assert.equal(noTxRes.status, 404);

            const pay = (
                await (
                    await fetch(`${baseUrl}/api/v1/payments/midtrans`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ order_code: order.order_code }),
                    })
                ).json()
            ).data;

            // Midtrans Status API mengembalikan 404 (pelanggan belum memilih metode di popup Snap) -> tetap 200 pending
            midtransGateway.getTransactionStatus = async () => {
                const err = new Error('Transaction does not exist');
                err.httpStatusCode = 404;
                throw err;
            };
            const snapWaitRes = await fetch(
                `${baseUrl}/api/v1/payments/midtrans/${order.order_code}/status`,
            );
            const snapWaitBody = await snapWaitRes.json();
            assert.equal(snapWaitRes.status, 200);
            assert.equal(snapWaitBody.data.transaction_status, 'pending');
            assert.equal(snapWaitBody.data.payment_status, 'belum_bayar');

            // Midtrans Status API gangguan jaringan -> 502
            midtransGateway.getTransactionStatus = async () => {
                throw new Error('ECONNRESET');
            };
            const netErrRes = await fetch(
                `${baseUrl}/api/v1/payments/midtrans/${order.order_code}/status`,
            );
            assert.equal(netErrRes.status, 502);

            // Midtrans Status API mengembalikan settlement -> sinkron ke DB + emit order:paid
            const kitchenSocket = await connectSocketClient(baseUrl, dapurToken);
            kitchenSocket.events.length = 0;

            try {
                let statusCallCount = 0;
                midtransGateway.getTransactionStatus = async (midtransOrderId) => {
                    statusCallCount += 1;
                    assert.equal(midtransOrderId, pay.midtrans_order_id);
                    return {
                        order_id: midtransOrderId,
                        transaction_id: 'mid-sync-tx-99',
                        gross_amount: '41000.00',
                        transaction_status: 'settlement',
                        status_code: '200',
                    };
                };

                const syncRes = await fetch(
                    `${baseUrl}/api/v1/payments/midtrans/${order.order_code}/status`,
                );
                const syncBody = await syncRes.json();

                assert.equal(syncRes.status, 200);
                assert.equal(syncBody.data.order_code, order.order_code);
                assert.equal(syncBody.data.midtrans_order_id, pay.midtrans_order_id);
                assert.equal(syncBody.data.transaction_status, 'settlement');
                assert.equal(syncBody.data.payment_status, 'lunas');
                assert.equal(syncBody.data.order_status, 'diterima');

                const kitchenEvent = await kitchenSocket.waitForEvent('order:paid');
                assert.equal(kitchenEvent.order_code, order.order_code);

                // Panggilan ulang saat sudah lunas tidak memanggil Midtrans API lagi & tetap 200
                const cachedSyncRes = await fetch(
                    `${baseUrl}/api/v1/payments/midtrans/${order.order_code}/status`,
                );
                const cachedSyncBody = await cachedSyncRes.json();
                assert.equal(cachedSyncRes.status, 200);
                assert.equal(cachedSyncBody.data.payment_status, 'lunas');
                assert.equal(statusCallCount, 1);
            } finally {
                kitchenSocket.close();
            }
        },
    );

    await t.test(
        'Group Order Midtrans: POST /payments/midtrans/table/:code, webhook grup, dan GET .../table-payments/:code/status',
        async () => {
            const db = createInMemoryDb();
            pool.query = db.query;
            pool.connect = db.connect;

            const capturedPayloads = [];
            midtransGateway.createSnapTransaction = async (payload) => {
                capturedPayloads.push(payload);
                return {
                    token: `snap-group-${capturedPayloads.length}`,
                    redirect_url: `https://app.sandbox.midtrans.com/snap/v2/vtweb/snap-group-${capturedPayloads.length}`,
                };
            };

            const createCustomOrder = async ({ customer_name, payment_method, pay_separately }) => {
                const res = await fetch(`${baseUrl}/api/v1/orders`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        order_type: 'meja',
                        table_id: SAMPLE_TABLES[0].id,
                        customer_name,
                        payment_method,
                        pay_separately,
                        items: [{ menu_id: SAMPLE_MENUS[0].id, quantity: 1 }], // 15000
                    }),
                });
                assert.equal(res.status, 201);
                return (await res.json()).data;
            };

            // 1. Buat 2 order grup (15rb + 15rb = 30rb) dan 1 order bayar sendiri (15rb)
            const g1 = await createCustomOrder({
                customer_name: 'Grup 1',
                payment_method: 'midtrans',
                pay_separately: false,
            });
            const g2 = await createCustomOrder({
                customer_name: 'Grup 2',
                payment_method: 'kasir',
                pay_separately: false,
            });
            const sep = await createCustomOrder({
                customer_name: 'Sendiri',
                payment_method: 'midtrans',
                pay_separately: true,
            });

            const createGroupRes = await fetch(`${baseUrl}/api/v1/payments/midtrans/table/m01`, {
                method: 'POST',
            });
            const createGroupBody = await createGroupRes.json();
            assert.equal(createGroupRes.status, 201);
            assert.match(createGroupBody.data.group_payment_code, /^GRP-M01-\d{8}-0001$/);
            assert.deepEqual(createGroupBody.data.order_codes, [g1.order_code, g2.order_code]);
            assert.equal(createGroupBody.data.total_amount, 30000);
            assert.equal(createGroupBody.data.snap_token, 'snap-group-1');
            assert.equal(capturedPayloads[0].transaction_details.gross_amount, 30000);

            // 2. Webhook settlement grup melunasi g1 & g2 sekaligus + emit order:paid, membiarkan sep tetap belum_bayar
            const kitchenSocket = await connectSocketClient(baseUrl, dapurToken);
            const guestSocket = await connectSocketClient(baseUrl);
            try {
                await guestSocket.emitWithAck('join:table', { table_code: 'M01' });

                const webhookPayload = {
                    order_id: createGroupBody.data.group_payment_code,
                    status_code: '200',
                    gross_amount: '30000.00',
                    transaction_status: 'settlement',
                    transaction_id: 'mid-grp-tx-1',
                };
                const webhookRes = await fetch(`${baseUrl}/api/v1/payments/midtrans/webhook`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        ...webhookPayload,
                        signature_key: createMidtransSignature(
                            webhookPayload,
                            process.env.MIDTRANS_SERVER_KEY,
                        ),
                    }),
                });
                const webhookBody = await webhookRes.json();
                assert.equal(webhookRes.status, 200);
                assert.equal(
                    webhookBody.data.group_payment_code,
                    createGroupBody.data.group_payment_code,
                );
                assert.deepEqual(webhookBody.data.order_codes, [g1.order_code, g2.order_code]);

                const paidEvents = [
                    await kitchenSocket.waitForEvent('order:paid'),
                    await kitchenSocket.waitForEvent('order:paid'),
                ];
                assert.deepEqual(
                    paidEvents.map((ev) => ev.order_code).sort(),
                    [g1.order_code, g2.order_code].sort(),
                );

                // sep tetap belum_bayar
                const sepBody = await (
                    await fetch(`${baseUrl}/api/v1/orders/${sep.order_code}`)
                ).json();
                assert.equal(sepBody.data.payment_status, 'belum_bayar');

                // Tidak ada lagi tagihan grup tersisa -> 409
                const emptyGroupRes = await fetch(`${baseUrl}/api/v1/payments/midtrans/table/M01`, {
                    method: 'POST',
                });
                const emptyGroupBody = await emptyGroupRes.json();
                assert.equal(emptyGroupRes.status, 409);
                assert.equal(emptyGroupBody.message, 'Tidak ada tagihan grup di meja ini.');

                // 3. Ubah sep ikut grup lagi dan cek sinkronisasi GET /table-payments/:group_payment_code/status
                await fetch(`${baseUrl}/api/v1/orders/${sep.order_code}/split`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ pay_separately: false }),
                });

                const groupPay2 = (
                    await (
                        await fetch(`${baseUrl}/api/v1/payments/midtrans/table/M01`, {
                            method: 'POST',
                        })
                    ).json()
                ).data;
                assert.match(groupPay2.group_payment_code, /^GRP-M01-\d{8}-0002$/);
                assert.deepEqual(groupPay2.order_codes, [sep.order_code]);

                midtransGateway.getTransactionStatus = async (code) => {
                    assert.equal(code, groupPay2.group_payment_code);
                    return {
                        order_id: code,
                        transaction_id: 'mid-grp-tx-2',
                        gross_amount: '15000.00',
                        transaction_status: 'settlement',
                        status_code: '200',
                    };
                };

                const syncGroupRes = await fetch(
                    `${baseUrl}/api/v1/payments/midtrans/table-payments/${groupPay2.group_payment_code}/status`,
                );
                const syncGroupBody = await syncGroupRes.json();
                assert.equal(syncGroupRes.status, 200);
                assert.equal(syncGroupBody.data.group_payment_code, groupPay2.group_payment_code);
                assert.equal(syncGroupBody.data.transaction_status, 'settlement');
                assert.equal(syncGroupBody.data.payment_status, 'lunas');
                assert.deepEqual(syncGroupBody.data.order_codes, [sep.order_code]);

                const thirdPaid = await kitchenSocket.waitForEvent('order:paid');
                assert.equal(thirdPaid.order_code, sep.order_code);
            } finally {
                kitchenSocket.close();
                guestSocket.close();
            }
        },
    );
});
