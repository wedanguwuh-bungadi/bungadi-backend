require('dotenv').config();
const assert = require('node:assert/strict');
const http = require('node:http');
const app = require('../src/app');
const pool = require('../src/config/db');
const { initSocket } = require('../src/socket');

const DEFAULT_PORT = Number(process.env.PORT) || 3000;
const EXPLICIT_BASE_URL = process.env.E2E_BASE_URL ? process.env.E2E_BASE_URL.replace(/\/+$/, '') : null;
const TABLE_CODES = ['M01', 'M02', 'M03', 'M04'];
const ORDERS_PER_TABLE = 5;
const TOTAL_CONCURRENT_ORDERS = TABLE_CODES.length * ORDERS_PER_TABLE;
const MAX_BATCH_DURATION_MS = 60_000;
const MAX_REALTIME_DELAY_MS = 2_000;
const E2E_TAG = `[E2E-TEST-${Date.now()}]`;

function isLocalUrl(urlString) {
    try {
        const parsed = new URL(urlString);
        return ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname);
    } catch {
        return false;
    }
}

/**
 * Mengirim request HTTP JSON ke server target dan mengukur waktu responsnya.
 */
async function requestJson(
    baseUrl,
    path,
    { method = 'GET', token = null, body = undefined, rawBody = undefined } = {},
) {
    const headers = {};
    let requestBody;

    if (rawBody !== undefined) {
        headers['Content-Type'] = 'application/json';
        requestBody = rawBody;
    } else if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
        requestBody = JSON.stringify(body);
    }

    if (token) {
        headers.Authorization = `Bearer ${token}`;
    }

    const startedAt = Date.now();
    const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: requestBody,
    });
    const completedAt = Date.now();
    const rawText = await res.text();
    let parsed = null;
    if (rawText) {
        try {
            parsed = JSON.parse(rawText);
        } catch {
            parsed = rawText;
        }
    }

    return {
        status: res.status,
        body: parsed,
        headers: res.headers,
        startedAt,
        completedAt,
        elapsedMs: completedAt - startedAt,
    };
}

/**
 * Menghubungkan klien WebSocket Engine.IO v4 / Socket.io ke server live.
 */
function connectSocketClient(baseUrl, token = null) {
    const wsUrl = `${baseUrl.replace(/^http/i, 'ws')}/socket.io/?EIO=4&transport=websocket`;

    return new Promise((resolve, reject) => {
        const ws = new WebSocket(wsUrl);
        const events = [];
        const waiters = [];
        const ackResolvers = new Map();
        let nextAckId = 1;
        let settled = false;

        function notifyWaiters() {
            for (let i = waiters.length - 1; i >= 0; i -= 1) {
                const waiter = waiters[i];
                const matching = events.filter(
                    (ev) => ev.name === waiter.eventName && waiter.predicate(ev.payload, ev),
                );
                if (matching.length >= waiter.minCount) {
                    waiters.splice(i, 1);
                    waiter.resolve(matching);
                }
            }
        }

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
            waitForEvents(eventName, { minCount = 1, predicate = () => true, timeoutMs = 4000 } = {}) {
                const existing = events.filter(
                    (ev) => ev.name === eventName && predicate(ev.payload, ev),
                );
                if (existing.length >= minCount) {
                    return Promise.resolve(existing);
                }

                return new Promise((resEvent, rejEvent) => {
                    const timer = setTimeout(() => {
                        const idx = waiters.findIndex((w) => w.reject === rejEvent);
                        if (idx !== -1) {
                            waiters.splice(idx, 1);
                        }
                        const currentCount = events.filter(
                            (ev) => ev.name === eventName && predicate(ev.payload, ev),
                        ).length;
                        rejEvent(
                            new Error(
                                `Timeout menunggu ${minCount} event "${eventName}" (baru masuk ${currentCount})`,
                            ),
                        );
                    }, timeoutMs);

                    waiters.push({
                        eventName,
                        minCount,
                        predicate,
                        resolve: (matched) => {
                            clearTimeout(timer);
                            resEvent(matched);
                        },
                        reject: rejEvent,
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
                events.push({ name: eventName, payload, receivedAt: Date.now() });
                notifyWaiters();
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

function startEphemeralServer() {
    return new Promise((resolve) => {
        const server = http.createServer(app);
        const io = initSocket(server, app);
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            resolve({ server, io, baseUrl: `http://127.0.0.1:${port}` });
        });
    });
}

function stopEphemeralServer(io, server) {
    return new Promise((resolve, reject) => {
        io.close((err) => {
            if (err) {
                reject(err);
                return;
            }
            server.close((closeErr) => {
                if (closeErr && closeErr.code !== 'ERR_SERVER_NOT_RUNNING') {
                    reject(closeErr);
                    return;
                }
                resolve();
            });
        });
    });
}

/**
 * Menentukan target server: pakai E2E_BASE_URL jika diset, cek localhost aktif,
 * atau hidupkan server lokal sementara yang terhubung ke DB aktif di .env.
 */
async function resolveTargetServer() {
    if (EXPLICIT_BASE_URL) {
        return { baseUrl: EXPLICIT_BASE_URL, ownedServer: null };
    }

    const defaultUrl = `http://localhost:${DEFAULT_PORT}`;
    try {
        const health = await requestJson(defaultUrl, '/api/v1/health');
        if (health.status === 200) {
            return { baseUrl: defaultUrl, ownedServer: null };
        }
    } catch {
        // Server belum berjalan di port default; nyalakan server lokal sementara
    }

    const ownedServer = await startEphemeralServer();
    return { baseUrl: ownedServer.baseUrl, ownedServer };
}

async function loginStaff(baseUrl, username, password, roleLabel) {
    assert.ok(
        password && password.trim(),
        `Env password untuk ${roleLabel} belum diisi di .env (dibutuhkan untuk uji E2E staf).`,
    );

    const res = await requestJson(baseUrl, '/api/v1/auth/login', {
        method: 'POST',
        body: { username, password },
    });

    assert.equal(res.status, 200, `Login ${roleLabel} gagal (${res.status}): ${res.body?.message}`);
    assert.ok(res.body?.data?.token, `Token login ${roleLabel} tidak ditemukan`);
    return res.body.data.token;
}

async function fetchFixtures(baseUrl) {
    const health = await requestJson(baseUrl, '/api/v1/health');
    assert.equal(health.status, 200, `GET /api/v1/health gagal (${health.status})`);
    assert.equal(health.body?.data?.database, 'connected', 'Database tidak connected');

    const tables = [];
    for (const code of TABLE_CODES) {
        const res = await requestJson(baseUrl, `/api/v1/tables/${code}`);
        assert.equal(res.status, 200, `Validasi meja ${code} gagal (${res.status})`);
        tables.push(res.body.data);
    }

    const menusRes = await requestJson(baseUrl, '/api/v1/menus?is_available=true');
    assert.equal(menusRes.status, 200, 'Gagal mengambil daftar menu tersedia');
    const availableMenus = menusRes.body?.data?.menus || [];
    assert.ok(availableMenus.length >= 4, 'Minimal butuh 4 menu tersedia untuk simulasi');

    const allMenusRes = await requestJson(baseUrl, '/api/v1/menus');
    assert.equal(allMenusRes.status, 200, 'Gagal mengambil seluruh daftar menu');

    return {
        tables,
        availableMenus,
        allMenus: allMenusRes.body?.data?.menus || [],
    };
}

function buildOrderItemFromMenu(menu, quantity = 1) {
    const hasVariants = Array.isArray(menu.variants) && menu.variants.length > 0;
    return {
        menu_id: menu.id,
        variant_name: hasVariants ? menu.variants[0] : null,
        quantity,
        note: 'Uji E2E simultan',
    };
}

function extractOrderSequence(orderCode) {
    const match = String(orderCode || '').match(/^ORD-\d{8}-(\d+)$/);
    assert.ok(match, `Format order_code tidak sesuai: ${orderCode}`);
    return Number(match[1]);
}

/**
 * Menguji 20 pesanan simultan dari 4 meja (M01-M04) beserta real-time Socket.io <= 2 detik
 * dan alur pembayaran kasir -> antrean dapur -> selesai.
 */
async function runSimultaneousOrdersSuite(baseUrl, fixtures, tokens) {
    console.log('\n[1/2] Menjalankan Uji 20 Pesanan Simultan (4 Meja x 5 Pesanan) & Real-time...');

    const { tables, availableMenus } = fixtures;
    const kasirSocket = await connectSocketClient(baseUrl, tokens.kasir);
    const dapurSocket = await connectSocketClient(baseUrl, tokens.dapur);
    const tableSockets = new Map();

    try {
        for (const table of tables) {
            const client = await connectSocketClient(baseUrl);
            const ack = await client.emitWithAck('join:table', { table_code: table.code });
            assert.equal(ack.ok, true, `Gagal join room table:${table.code}`);
            tableSockets.set(table.code, client);
        }

        const specs = [];
        for (let tIdx = 0; tIdx < tables.length; tIdx += 1) {
            const table = tables[tIdx];
            for (let slot = 1; slot <= ORDERS_PER_TABLE; slot += 1) {
                const menu = availableMenus[(tIdx * ORDERS_PER_TABLE + slot) % availableMenus.length];
                const customerName = `${E2E_TAG} ${table.code}-Guest-${slot}`;
                specs.push({
                    table,
                    menu,
                    customerName,
                    payload: {
                        order_type: 'meja',
                        table_id: table.id,
                        customer_name: customerName,
                        guest_count: 2,
                        payment_method: 'kasir',
                        note: `Simulasi meja ${table.code} #${slot}`,
                        items: [buildOrderItemFromMenu(menu, 1)],
                    },
                });
            }
        }

        const batchStartedAt = Date.now();
        const responses = await Promise.all(
            specs.map(async (spec) => {
                const res = await requestJson(baseUrl, '/api/v1/orders', {
                    method: 'POST',
                    body: spec.payload,
                });
                return { spec, res };
            }),
        );
        const batchElapsedMs = Date.now() - batchStartedAt;

        assert.equal(responses.length, TOTAL_CONCURRENT_ORDERS);
        assert.ok(
            batchElapsedMs <= MAX_BATCH_DURATION_MS,
            `20 pesanan terlalu lambat: ${batchElapsedMs} ms (maks ${MAX_BATCH_DURATION_MS} ms)`,
        );

        const createdOrders = responses.map(({ spec, res }) => {
            assert.equal(
                res.status,
                201,
                `Order ${spec.customerName} gagal (${res.status}): ${res.body?.message}`,
            );
            const order = res.body?.data;
            assert.ok(order?.id && order?.order_code, 'Order id/order_code kosong');
            assert.equal(order.table?.code, spec.table.code, 'Order tertukar ke meja lain');
            assert.equal(order.customer_name, spec.customerName);
            assert.equal(order.payment_status, 'belum_bayar');
            assert.equal(order.order_status, 'menunggu_pembayaran');
            return {
                ...order,
                httpCompletedAt: res.completedAt,
                expectedTableCode: spec.table.code,
            };
        });

        const orderCodeSet = new Set(createdOrders.map((o) => o.order_code));
        assert.equal(
            orderCodeSet.size,
            TOTAL_CONCURRENT_ORDERS,
            'Terjadi duplikasi order_code saat request paralel',
        );

        const sortedByCode = [...createdOrders].sort(
            (a, b) => extractOrderSequence(a.order_code) - extractOrderSequence(b.order_code),
        );
        const sequences = sortedByCode.map((o) => extractOrderSequence(o.order_code));
        for (let i = 1; i < sequences.length; i += 1) {
            assert.equal(
                sequences[i],
                sequences[i - 1] + 1,
                `Urutan order_code lompat/tidak berurutan: ${sortedByCode[i - 1].order_code} -> ${sortedByCode[i].order_code}`,
            );
            assert.ok(
                new Date(sortedByCode[i].created_at).getTime() >=
                    new Date(sortedByCode[i - 1].created_at).getTime(),
                'Timestamp created_at tidak berurutan sesuai order_code',
            );
        }

        // Verifikasi 5 pesanan per meja tercatat akurat dan tidak tertukar antar meja
        const createdOrderMap = new Map(createdOrders.map((o) => [o.order_code, o]));
        for (const table of tables) {
            const tableOrdersRes = await requestJson(baseUrl, `/api/v1/tables/${table.code}/orders`);
            assert.equal(tableOrdersRes.status, 200);
            const tableTestOrders = (tableOrdersRes.body?.data?.orders || []).filter((o) =>
                o.customer_name.startsWith(E2E_TAG),
            );
            assert.equal(
                tableTestOrders.length,
                ORDERS_PER_TABLE,
                `Meja ${table.code} harus memiliki tepat ${ORDERS_PER_TABLE} order uji`,
            );
            for (const item of tableTestOrders) {
                assert.equal(item.table?.code, table.code);
                assert.ok(
                    item.customer_name.includes(` ${table.code}-Guest-`),
                    `Order ${item.order_code} nyasar ke meja ${table.code}`,
                );
            }
        }

        // Verifikasi event order:created masuk ke kasir & tiap meja <= 2 detik
        const cashierCreatedEvents = await kasirSocket.waitForEvents('order:created', {
            minCount: TOTAL_CONCURRENT_ORDERS,
            predicate: (payload) => createdOrderMap.has(payload?.order_code),
            timeoutMs: 4000,
        });

        let maxRealtimeCreateDelayMs = 0;
        for (const ev of cashierCreatedEvents) {
            const ref = createdOrderMap.get(ev.payload.order_code);
            const delayMs = ev.receivedAt - ref.httpCompletedAt;
            if (delayMs > maxRealtimeCreateDelayMs) {
                maxRealtimeCreateDelayMs = delayMs;
            }
            assert.ok(
                delayMs <= MAX_REALTIME_DELAY_MS,
                `Event order:created ke kasir melebihi 2 detik (${delayMs} ms)`,
            );
        }

        for (const table of tables) {
            const client = tableSockets.get(table.code);
            const tableEvents = await client.waitForEvents('order:created', {
                minCount: ORDERS_PER_TABLE,
                predicate: (payload) => createdOrderMap.has(payload?.order_code),
                timeoutMs: 4000,
            });
            assert.equal(tableEvents.length, ORDERS_PER_TABLE);
            for (const ev of tableEvents) {
                assert.equal(
                    ev.payload.table?.code,
                    table.code,
                    `Event meja ${ev.payload.table?.code} bocor ke socket meja ${table.code}`,
                );
            }
        }

        // Sebelum lunas, role dapur tidak boleh melihat order uji yang belum bayar
        const kitchenBeforeRes = await requestJson(baseUrl, '/api/v1/orders', {
            token: tokens.dapur,
        });
        assert.equal(kitchenBeforeRes.status, 200);
        const leakedToKitchen = (kitchenBeforeRes.body?.data?.orders || []).filter((o) =>
            createdOrderMap.has(o.order_code),
        );
        assert.equal(leakedToKitchen.length, 0, 'Order belum lunas bocor ke tampilan dapur!');

        // Konfirmasi 1 order satuan (M01 order pertama) + sisanya per meja via kasir
        const firstM01Order = createdOrders.find((o) => o.expectedTableCode === 'M01');
        const confirmSingleAt = Date.now();
        const singleConfirmRes = await requestJson(
            baseUrl,
            `/api/v1/payments/cashier/${firstM01Order.order_code}/confirm`,
            {
                method: 'POST',
                token: tokens.kasir,
                body: { cash_received: firstM01Order.total_amount + 5000 },
            },
        );
        assert.equal(singleConfirmRes.status, 200, 'Konfirmasi kasir satuan gagal');
        assert.equal(singleConfirmRes.body?.data?.payment_status, 'lunas');
        assert.equal(singleConfirmRes.body?.data?.order_status, 'diterima');
        assert.equal(singleConfirmRes.body?.data?.cash_change, 5000);

        const tableConfirmTimestamps = new Map();
        for (const table of tables) {
            const confirmRes = await requestJson(
                baseUrl,
                `/api/v1/payments/cashier/table/${table.code}/confirm`,
                {
                    method: 'POST',
                    token: tokens.kasir,
                    body: {},
                },
            );
            assert.equal(
                confirmRes.status,
                200,
                `Konfirmasi meja ${table.code} gagal (${confirmRes.status}): ${confirmRes.body?.message}`,
            );
            const expectedCount = table.code === 'M01' ? ORDERS_PER_TABLE - 1 : ORDERS_PER_TABLE;
            assert.equal(confirmRes.body?.data?.confirmed_count, expectedCount);
            const confirmedAt = Date.now();
            for (const code of confirmRes.body.data.order_codes) {
                tableConfirmTimestamps.set(code, confirmedAt);
            }
        }
        tableConfirmTimestamps.set(firstM01Order.order_code, confirmSingleAt);

        // Verifikasi seluruh 20 order:paid masuk ke socket dapur <= 2 detik
        const kitchenPaidEvents = await dapurSocket.waitForEvents('order:paid', {
            minCount: TOTAL_CONCURRENT_ORDERS,
            predicate: (payload) => createdOrderMap.has(payload?.order_code),
            timeoutMs: 4000,
        });

        let maxRealtimePaidDelayMs = 0;
        for (const ev of kitchenPaidEvents) {
            const confirmedAt = tableConfirmTimestamps.get(ev.payload.order_code) || ev.receivedAt;
            const delayMs = ev.receivedAt - confirmedAt;
            if (delayMs > maxRealtimePaidDelayMs) {
                maxRealtimePaidDelayMs = delayMs;
            }
            assert.ok(
                delayMs <= MAX_REALTIME_DELAY_MS,
                `Event order:paid ke dapur melebihi 2 detik (${delayMs} ms)`,
            );
        }

        const kitchenAfterRes = await requestJson(baseUrl, '/api/v1/orders', {
            token: tokens.dapur,
        });
        assert.equal(kitchenAfterRes.status, 200);
        const visibleInKitchen = (kitchenAfterRes.body?.data?.orders || []).filter((o) =>
            createdOrderMap.has(o.order_code),
        );
        assert.equal(visibleInKitchen.length, TOTAL_CONCURRENT_ORDERS);

        // Verifikasi progres status dapur -> siap_diantar -> selesai & event order:status_updated
        const statusTrackAt = Date.now();
        const stepDiproses = await requestJson(baseUrl, `/api/v1/orders/${firstM01Order.id}/status`, {
            method: 'PATCH',
            token: tokens.dapur,
            body: { order_status: 'diproses' },
        });
        assert.equal(stepDiproses.status, 200);
        assert.equal(stepDiproses.body?.data?.order_status, 'diproses');

        const stepSiap = await requestJson(baseUrl, `/api/v1/orders/${firstM01Order.id}/status`, {
            method: 'PATCH',
            token: tokens.dapur,
            body: { order_status: 'siap_diantar' },
        });
        assert.equal(stepSiap.status, 200);
        assert.equal(stepSiap.body?.data?.order_status, 'siap_diantar');

        const stepSelesai = await requestJson(baseUrl, `/api/v1/orders/${firstM01Order.id}/status`, {
            method: 'PATCH',
            token: tokens.kasir,
            body: { order_status: 'selesai' },
        });
        assert.equal(stepSelesai.status, 200);
        assert.equal(stepSelesai.body?.data?.order_status, 'selesai');

        const statusEvents = await tableSockets.get('M01').waitForEvents('order:status_updated', {
            minCount: 3,
            predicate: (payload) => payload?.order_code === firstM01Order.order_code,
            timeoutMs: 4000,
        });
        assert.ok(statusEvents.length >= 3);
        const statusDelayMs = statusEvents[statusEvents.length - 1].receivedAt - statusTrackAt;

        console.log(
            `   OK: 20/20 pesanan paralel selesai dalam ${batchElapsedMs} ms | ` +
                `urutan ${sortedByCode[0].order_code}..${sortedByCode[sortedByCode.length - 1].order_code} | ` +
                `max real-time order:created ${Math.max(0, maxRealtimeCreateDelayMs)} ms, ` +
                `order:paid ${Math.max(0, maxRealtimePaidDelayMs)} ms, ` +
                `status flow ${statusDelayMs} ms`,
        );
    } finally {
        kasirSocket.close();
        dapurSocket.close();
        for (const client of tableSockets.values()) {
            client.close();
        }
    }
}

/**
 * Menguji berbagai skenario input invalid, auth/RBAC, bisnis, analytics, dan fallback AI ke server live.
 */
async function runInvalidAndSecuritySuite(baseUrl, fixtures, tokens) {
    console.log('\n[2/2] Menjalankan Uji Input Invalid, RBAC, & Negative Flows...');

    const { tables, availableMenus } = fixtures;
    const validTable = tables[0];
    const menuWithoutVariants =
        availableMenus.find((m) => !Array.isArray(m.variants) || m.variants.length === 0) ||
        availableMenus[0];
    const menuWithVariants = availableMenus.find(
        (m) => Array.isArray(m.variants) && m.variants.length > 0,
    );

    let toggledMenuId = null;
    let passedCases = 0;
    const recordPass = (label) => {
        passedCases += 1;
        console.log(`   - [PASS] ${label}`);
    };

    try {
        // 1. Route & JSON malformed
        const notFoundRoute = await requestJson(baseUrl, '/api/v1/endpoint-tidak-ada');
        assert.equal(notFoundRoute.status, 404);
        recordPass('Endpoint tidak terdaftar mengembalikan 404');

        const badJson = await requestJson(baseUrl, '/api/v1/orders', {
            method: 'POST',
            rawBody: '{"order_type": ',
        });
        assert.equal(badJson.status, 400);
        recordPass('Body JSON rusak mengembalikan 400');

        // 2. Meja QR tidak terdaftar
        const missingTable = await requestJson(baseUrl, '/api/v1/tables/M999');
        assert.equal(missingTable.status, 404);
        recordPass('QR meja tidak terdaftar (M999) ditolak 404');

        // 3. Validasi Joi createOrder (422) & referensi UUID fiktif (404)
        const invalidOrderPayloads = [
            {
                label: 'Order dengan items kosong ditolak 422',
                body: {
                    order_type: 'meja',
                    table_id: validTable.id,
                    payment_method: 'kasir',
                    items: [],
                },
                expectedStatus: 422,
            },
            {
                label: 'Order dengan quantity 0 / negatif ditolak 422',
                body: {
                    order_type: 'meja',
                    table_id: validTable.id,
                    payment_method: 'kasir',
                    items: [{ menu_id: menuWithoutVariants.id, quantity: 0 }],
                },
                expectedStatus: 422,
            },
            {
                label: 'Order dengan order_type invalid ditolak 422',
                body: {
                    order_type: 'dine_in',
                    table_id: validTable.id,
                    payment_method: 'kasir',
                    items: [buildOrderItemFromMenu(menuWithoutVariants, 1)],
                },
                expectedStatus: 422,
            },
            {
                label: 'Order dengan payment_method invalid ditolak 422',
                body: {
                    order_type: 'meja',
                    table_id: validTable.id,
                    payment_method: 'crypto',
                    items: [buildOrderItemFromMenu(menuWithoutVariants, 1)],
                },
                expectedStatus: 422,
            },
            {
                label: 'Order meja tanpa table_id ditolak 422',
                body: {
                    order_type: 'meja',
                    payment_method: 'kasir',
                    items: [buildOrderItemFromMenu(menuWithoutVariants, 1)],
                },
                expectedStatus: 422,
            },
            {
                label: 'Order dengan table_id UUID fiktif ditolak 404',
                body: {
                    order_type: 'meja',
                    table_id: '00000000-0000-4000-8000-000000000000',
                    payment_method: 'kasir',
                    items: [buildOrderItemFromMenu(menuWithoutVariants, 1)],
                },
                expectedStatus: 404,
            },
            {
                label: 'Order dengan menu_id UUID fiktif ditolak 404',
                body: {
                    order_type: 'meja',
                    table_id: validTable.id,
                    payment_method: 'kasir',
                    items: [{ menu_id: '00000000-0000-4000-8000-000000000000', quantity: 1 }],
                },
                expectedStatus: 404,
            },
        ];

        for (const testCase of invalidOrderPayloads) {
            const res = await requestJson(baseUrl, '/api/v1/orders', {
                method: 'POST',
                body: testCase.body,
            });
            assert.equal(
                res.status,
                testCase.expectedStatus,
                `${testCase.label} -> dapat ${res.status}: ${res.body?.message}`,
            );
            recordPass(testCase.label);
        }

        if (menuWithVariants) {
            const missingVariantRes = await requestJson(baseUrl, '/api/v1/orders', {
                method: 'POST',
                body: {
                    order_type: 'meja',
                    table_id: validTable.id,
                    payment_method: 'kasir',
                    items: [{ menu_id: menuWithVariants.id, quantity: 1 }],
                },
            });
            assert.equal(missingVariantRes.status, 422);
            recordPass('Order menu bervarian tanpa variant_name ditolak 422');
        }

        // 4. Menu habis (is_available = false)
        const toggleOff = await requestJson(
            baseUrl,
            `/api/v1/menus/${menuWithoutVariants.id}/availability`,
            {
                method: 'PATCH',
                token: tokens.admin,
                body: { is_available: false },
            },
        );
        assert.equal(toggleOff.status, 200);
        toggledMenuId = menuWithoutVariants.id;

        const outOfStockRes = await requestJson(baseUrl, '/api/v1/orders', {
            method: 'POST',
            body: {
                order_type: 'meja',
                table_id: validTable.id,
                payment_method: 'kasir',
                items: [buildOrderItemFromMenu(menuWithoutVariants, 1)],
            },
        });
        assert.equal(outOfStockRes.status, 422);
        recordPass('Order menu berstatus habis (is_available=false) ditolak 422');

        await requestJson(baseUrl, `/api/v1/menus/${toggledMenuId}/availability`, {
            method: 'PATCH',
            token: tokens.admin,
            body: { is_available: true },
        });
        toggledMenuId = null;

        // 5. Auth & RBAC
        const wrongPass = await requestJson(baseUrl, '/api/v1/auth/login', {
            method: 'POST',
            body: {
                username: process.env.SEED_ADMIN_USERNAME || 'admin',
                password: 'password_pasti_salah_123',
            },
        });
        assert.equal(wrongPass.status, 401);
        recordPass('Login dengan password salah ditolak 401');

        const emptyLogin = await requestJson(baseUrl, '/api/v1/auth/login', {
            method: 'POST',
            body: { username: '', password: '' },
        });
        assert.equal(emptyLogin.status, 422);
        recordPass('Login payload kosong ditolak 422');

        const noTokenOrders = await requestJson(baseUrl, '/api/v1/orders');
        assert.equal(noTokenOrders.status, 401);
        recordPass('Akses /api/v1/orders tanpa JWT ditolak 401');

        const badTokenMe = await requestJson(baseUrl, '/api/v1/auth/me', {
            token: 'token.jwt.palsu',
        });
        assert.equal(badTokenMe.status, 401);
        recordPass('Akses /api/v1/auth/me dengan JWT palsu ditolak 401');

        const kasirCreateMenu = await requestJson(baseUrl, '/api/v1/menus', {
            method: 'POST',
            token: tokens.kasir,
            body: { name: 'Menu Ilegal', category: 'Makanan', price: 10000 },
        });
        assert.equal(kasirCreateMenu.status, 403);
        recordPass('RBAC: kasir ditolak membuat menu (403)');

        const kasirAnalytics = await requestJson(baseUrl, '/api/v1/analytics/summary', {
            token: tokens.kasir,
        });
        assert.equal(kasirAnalytics.status, 403);
        recordPass('RBAC: kasir ditolak mengakses analytics admin (403)');

        const dapurBusyPred = await requestJson(baseUrl, '/api/v1/ai/predictions/busy-hours', {
            token: tokens.dapur,
        });
        assert.equal(dapurBusyPred.status, 403);
        recordPass('RBAC: dapur ditolak mengakses prediksi jam ramai admin (403)');

        const adminBadMenu = await requestJson(baseUrl, '/api/v1/menus', {
            method: 'POST',
            token: tokens.admin,
            body: { name: '', category: 'Makanan', price: -5000 },
        });
        assert.equal(adminBadMenu.status, 422);
        recordPass('Admin kirim menu dengan nama kosong & harga negatif ditolak 422');

        // 6. Transisi status ilegal, nominal kasir kurang, dan pembatalan
        const tempOrderRes = await requestJson(baseUrl, '/api/v1/orders', {
            method: 'POST',
            body: {
                order_type: 'meja',
                table_id: validTable.id,
                customer_name: `${E2E_TAG} NegativeFlow`,
                payment_method: 'kasir',
                items: [buildOrderItemFromMenu(menuWithoutVariants, 1)],
            },
        });
        assert.equal(tempOrderRes.status, 201);
        const tempOrder = tempOrderRes.body.data;

        const dapurSkipPay = await requestJson(baseUrl, `/api/v1/orders/${tempOrder.id}/status`, {
            method: 'PATCH',
            token: tokens.dapur,
            body: { order_status: 'diproses' },
        });
        assert.equal(dapurSkipPay.status, 409);
        recordPass('Dapur memproses pesanan yang belum lunas ditolak 409');

        const dapurCancel = await requestJson(baseUrl, `/api/v1/orders/${tempOrder.id}/status`, {
            method: 'PATCH',
            token: tokens.dapur,
            body: { order_status: 'dibatalkan' },
        });
        assert.equal(dapurCancel.status, 403);
        recordPass('RBAC: dapur membatalkan pesanan ditolak 403');

        const underpaid = await requestJson(
            baseUrl,
            `/api/v1/payments/cashier/${tempOrder.order_code}/confirm`,
            {
                method: 'POST',
                token: tokens.kasir,
                body: { cash_received: 1 },
            },
        );
        assert.equal(underpaid.status, 422);
        recordPass('Konfirmasi kasir dengan cash_received < total ditolak 422');

        const cancelOrder = await requestJson(baseUrl, `/api/v1/orders/${tempOrder.id}/status`, {
            method: 'PATCH',
            token: tokens.kasir,
            body: { order_status: 'dibatalkan' },
        });
        assert.equal(cancelOrder.status, 200);

        const switchCancelled = await requestJson(
            baseUrl,
            `/api/v1/orders/${tempOrder.order_code}/payment-method`,
            {
                method: 'PATCH',
                body: { payment_method: 'midtrans' },
            },
        );
        assert.equal(switchCancelled.status, 409);
        recordPass('Ubah metode bayar pada pesanan yang sudah dibatalkan ditolak 409');

        // 7. Midtrans webhook invalid
        const incompleteWebhook = await requestJson(baseUrl, '/api/v1/payments/midtrans/webhook', {
            method: 'POST',
            body: { order_id: 'ORD-INVALID' },
        });
        assert.equal(incompleteWebhook.status, 400);
        recordPass('Webhook Midtrans dengan payload tidak lengkap ditolak 400');

        // 8. Analytics & AI invalid + AI fallback
        const badDateRange = await requestJson(
            baseUrl,
            '/api/v1/analytics/summary?start_date=2026-12-20&end_date=2026-12-01',
            { token: tokens.admin },
        );
        assert.equal(badDateRange.status, 400);
        recordPass('Analytics dengan start_date > end_date ditolak 400');

        const badAnalyticsLimit = await requestJson(
            baseUrl,
            '/api/v1/analytics/top-menus?limit=999',
            { token: tokens.admin },
        );
        assert.equal(badAnalyticsLimit.status, 400);
        recordPass('Analytics top-menus dengan limit > 50 ditolak 400');

        const badAiPrompt = await requestJson(baseUrl, '/api/v1/ai/assistant', {
            method: 'POST',
            body: { prompt: '' },
        });
        assert.equal(badAiPrompt.status, 422);
        recordPass('Asisten AI dengan prompt kosong ditolak 422');

        const validAiRes = await requestJson(baseUrl, '/api/v1/ai/assistant', {
            method: 'POST',
            body: {
                table_id: validTable.id,
                prompt: `${E2E_TAG} Rekomendasi minuman hangat untuk 2 orang`,
                people: 2,
                budget: 50000,
                preferences: ['hangat'],
                excluded: ['pedas'],
            },
        });
        assert.equal(validAiRes.status, 200);
        assert.ok(Array.isArray(validAiRes.body?.data?.recommended_items));
        recordPass(
            `Asisten AI merespons 200 (is_fallback=${Boolean(validAiRes.body?.data?.is_fallback)})`,
        );

        console.log(`   OK: Total ${passedCases} skenario negatif, validasi Joi, & RBAC lulus!`);
    } finally {
        if (toggledMenuId) {
            await requestJson(baseUrl, `/api/v1/menus/${toggledMenuId}/availability`, {
                method: 'PATCH',
                token: tokens.admin,
                body: { is_available: true },
            }).catch(() => {});
        }
    }
}

async function cleanupTestRecords(baseUrl) {
    if (process.env.E2E_SKIP_CLEANUP === 'true') {
        console.log('\nCleanup dilewati karena E2E_SKIP_CLEANUP=true.');
        return;
    }

    const canUseDbCleanup = !EXPLICIT_BASE_URL || isLocalUrl(baseUrl) || process.env.E2E_ALLOW_DB_CLEANUP === 'true';
    if (!canUseDbCleanup) {
        console.log('\nCleanup DB otomatis dilewati untuk target URL remote.');
        return;
    }

    const deletedOrders = await pool.query(
        "DELETE FROM orders WHERE data_source = 'live' AND customer_name LIKE $1",
        [`${E2E_TAG}%`],
    );
    const deletedAssistant = await pool.query(
        'DELETE FROM assistant_history WHERE prompt LIKE $1',
        [`${E2E_TAG}%`],
    );

    console.log(
        `\nCleanup selesai: ${deletedOrders.rowCount} order uji & ${deletedAssistant.rowCount} riwayat AI uji dihapus.`,
    );
}

async function main() {
    const { baseUrl, ownedServer } = await resolveTargetServer();
    console.log(`Menjalankan Live E2E Test Suite terhadap ${baseUrl}`);

    try {
        const fixtures = await fetchFixtures(baseUrl);
        const tokens = {
            admin: await loginStaff(
                baseUrl,
                process.env.SEED_ADMIN_USERNAME || 'admin',
                process.env.SEED_ADMIN_PASSWORD,
                'admin',
            ),
            kasir: await loginStaff(
                baseUrl,
                process.env.SEED_KASIR_USERNAME || 'kasir1',
                process.env.SEED_KASIR_PASSWORD,
                'kasir',
            ),
            dapur: await loginStaff(
                baseUrl,
                process.env.SEED_DAPUR_USERNAME || 'dapur1',
                process.env.SEED_DAPUR_PASSWORD,
                'dapur',
            ),
        };

        await runSimultaneousOrdersSuite(baseUrl, fixtures, tokens);
        await runInvalidAndSecuritySuite(baseUrl, fixtures, tokens);

        console.log('\nSEMUA PENGUJIAN LIVE E2E LULUS.');
    } finally {
        await cleanupTestRecords(baseUrl).catch((cleanupErr) => {
            console.error('Gagal cleanup data uji E2E:', cleanupErr.message);
        });
        if (ownedServer) {
            await stopEphemeralServer(ownedServer.io, ownedServer.server);
        }
        await pool.end().catch(() => {});
    }
}

main().catch((err) => {
    console.error('\nLive E2E Test GAGAL:', err);
    process.exitCode = 1;
});
