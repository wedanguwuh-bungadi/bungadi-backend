const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');

process.env.CORS_ORIGIN = 'http://localhost:5173';
process.env.FRONTEND_URL = 'http://localhost:5173';
process.env.JWT_SECRET =
    process.env.JWT_SECRET || 'test-jwt-secret-untuk-unit-test-bungadi-32chars';
process.env.JWT_EXPIRES_IN = '1d';

const pool = require('../src/config/db');
const app = require('../src/app');
const { initSocket } = require('../src/socket');
const { signAccessToken } = require('../src/utils/jwt');

const SAMPLE_USERS = [
    {
        id: '110e8400-e29b-41d4-a716-446655440002',
        username: 'kasir1',
        name: 'Sari (Kasir)',
        role: 'kasir',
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
        image_url: null,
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
        image_url: null,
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
        image_url: null,
        variants: [],
        is_available: false,
    },
];

function createInMemoryDb() {
    const state = {
        users: SAMPLE_USERS.map((u) => ({ ...u })),
        tables: SAMPLE_TABLES.map((t) => ({ ...t })),
        menus: SAMPLE_MENUS.map((m) => ({ ...m, variants: [...m.variants] })),
        orders: [],
        orderItems: [],
        groupOrders: [],
        groupMembers: [],
        groupItems: [],
    };

    let seqCounter = 0;

    async function runQuery(sql, params = []) {
        const normalized = sql.replace(/\s+/g, ' ').trim();

        if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK') {
            return { rows: [] };
        }

        if (normalized.includes('pg_advisory_xact_lock')) {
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

        if (normalized.includes('FROM tables WHERE UPPER(code) =')) {
            const match = state.tables.find(
                (t) => t.code.toUpperCase() === String(params[0]).toUpperCase(),
            );
            return { rows: match ? [{ ...match }] : [] };
        }

        if (normalized.includes('FROM menus WHERE id = $1')) {
            const match = state.menus.find((m) => m.id === params[0]);
            return { rows: match ? [{ ...match }] : [] };
        }

        if (normalized.includes('FROM menus WHERE id = ANY($1::uuid[])')) {
            const ids = new Set(params[0] || []);
            return { rows: state.menus.filter((m) => ids.has(m.id)).map((m) => ({ ...m })) };
        }

        if (normalized.startsWith('SELECT id FROM group_orders WHERE group_code = $1')) {
            const match = state.groupOrders.find((g) => g.group_code === params[0]);
            return { rows: match ? [{ id: match.id }] : [] };
        }

        if (normalized.startsWith('INSERT INTO group_orders')) {
            seqCounter += 1;
            const now = new Date(Date.now() + seqCounter).toISOString();
            const group = {
                id: crypto.randomUUID(),
                group_code: params[0],
                table_id: params[1],
                host_member_id: null,
                status: params[2],
                order_id: null,
                expires_at: params[3],
                created_at: now,
                updated_at: now,
            };
            state.groupOrders.push(group);
            return { rows: [{ ...group }] };
        }

        if (normalized.startsWith('INSERT INTO group_order_members')) {
            seqCounter += 1;
            const now = new Date(Date.now() + seqCounter).toISOString();
            const isHost = normalized.includes('true, false');
            const member = {
                id: crypto.randomUUID(),
                group_order_id: params[0],
                name: params[1],
                member_token: params[2],
                is_host: isHost,
                is_ready: false,
                created_at: now,
                updated_at: now,
            };
            state.groupMembers.push(member);
            return { rows: [{ ...member }] };
        }

        if (normalized.startsWith('UPDATE group_orders SET host_member_id = $1 WHERE id = $2')) {
            const group = state.groupOrders.find((g) => g.id === params[1]);
            if (group) group.host_member_id = params[0];
            return { rows: [] };
        }

        if (normalized.startsWith('UPDATE group_orders SET status = $1, order_id = $2 WHERE id = $3')) {
            const group = state.groupOrders.find((g) => g.id === params[2]);
            if (!group) return { rows: [] };
            group.status = params[0];
            group.order_id = params[1];
            group.updated_at = new Date().toISOString();
            return { rows: [{ ...group }] };
        }

        if (normalized.startsWith('UPDATE group_orders SET status = $1 WHERE id = $2')) {
            const group = state.groupOrders.find((g) => g.id === params[1]);
            if (!group) return { rows: [] };
            group.status = params[0];
            group.updated_at = new Date().toISOString();
            return { rows: [{ ...group }] };
        }

        if (normalized.includes('FROM group_orders g INNER JOIN tables t')) {
            const group = state.groupOrders.find((g) => g.id === params[0]);
            if (!group) return { rows: [] };
            const table = state.tables.find((t) => t.id === group.table_id);
            const order = group.order_id
                ? state.orders.find((o) => o.id === group.order_id)
                : null;
            return {
                rows: [
                    {
                        ...group,
                        table_code: table ? table.code : null,
                        table_name: table ? table.name : null,
                        official_order_code: order ? order.order_code : null,
                        official_payment_method: order ? order.payment_method : null,
                        official_payment_status: order ? order.payment_status : null,
                        official_order_status: order ? order.order_status : null,
                        official_total_amount: order ? order.total_amount : null,
                    },
                ],
            };
        }

        if (normalized.includes('FROM group_orders WHERE UPPER(group_code) = UPPER($1)')) {
            const match = state.groupOrders.find(
                (g) => g.group_code.toUpperCase() === String(params[0]).toUpperCase(),
            );
            return { rows: match ? [{ ...match }] : [] };
        }

        if (
            normalized.includes('FROM group_order_members') &&
            normalized.includes('member_token = $2')
        ) {
            const match = state.groupMembers.find(
                (m) => m.group_order_id === params[0] && m.member_token === params[1],
            );
            return { rows: match ? [{ ...match }] : [] };
        }

        if (
            normalized.includes('FROM group_order_members') &&
            normalized.includes('WHERE id = $1 AND group_order_id = $2')
        ) {
            const match = state.groupMembers.find(
                (m) => m.id === params[0] && m.group_order_id === params[1],
            );
            return { rows: match ? [{ id: match.id }] : [] };
        }

        if (normalized.includes('FROM group_order_members WHERE group_order_id = $1')) {
            const rows = state.groupMembers
                .filter((m) => m.group_order_id === params[0])
                .sort((a, b) => Number(b.is_host) - Number(a.is_host) || a.created_at.localeCompare(b.created_at))
                .map((m) => ({ ...m }));
            return { rows };
        }

        if (normalized.startsWith('UPDATE group_order_members SET is_ready = false WHERE id = $1')) {
            const member = state.groupMembers.find((m) => m.id === params[0]);
            if (member) member.is_ready = false;
            return { rows: [] };
        }

        if (normalized.startsWith('UPDATE group_order_members SET is_ready = $1 WHERE id = $2')) {
            const member = state.groupMembers.find((m) => m.id === params[1]);
            if (member) member.is_ready = Boolean(params[0]);
            return { rows: [] };
        }

        if (normalized.startsWith('DELETE FROM group_order_members WHERE id = $1')) {
            state.groupMembers = state.groupMembers.filter((m) => m.id !== params[0]);
            state.groupItems = state.groupItems.filter((item) => item.member_id !== params[0]);
            return { rows: [] };
        }

        if (normalized.includes('FROM group_order_items gi INNER JOIN menus m')) {
            const rows = state.groupItems
                .filter((gi) => gi.group_order_id === params[0])
                .map((gi) => {
                    const menu = state.menus.find((m) => m.id === gi.menu_id);
                    return {
                        ...gi,
                        menu_name: menu.name,
                        category: menu.category,
                        unit_price: menu.price,
                        image_url: menu.image_url,
                        is_available: menu.is_available,
                    };
                });
            return { rows };
        }

        if (
            normalized.includes('FROM group_order_items') &&
            normalized.includes('WHERE id = $1 AND group_order_id = $2')
        ) {
            const match = state.groupItems.find(
                (gi) => gi.id === params[0] && gi.group_order_id === params[1],
            );
            return { rows: match ? [{ ...match }] : [] };
        }

        if (normalized.includes('FROM group_order_items WHERE group_order_id = $1')) {
            const rows = state.groupItems
                .filter((gi) => gi.group_order_id === params[0])
                .map((gi) => ({ ...gi }));
            return { rows };
        }

        if (normalized.startsWith('DELETE FROM group_order_items WHERE group_order_id = $1 AND member_id = $2')) {
            state.groupItems = state.groupItems.filter(
                (gi) => !(gi.group_order_id === params[0] && gi.member_id === params[1]),
            );
            return { rows: [] };
        }

        if (normalized.startsWith('DELETE FROM group_order_items WHERE id = $1')) {
            state.groupItems = state.groupItems.filter((gi) => gi.id !== params[0]);
            return { rows: [] };
        }

        if (normalized.startsWith('INSERT INTO group_order_items')) {
            for (let i = 0; i < params.length; i += 6) {
                seqCounter += 1;
                const now = new Date(Date.now() + seqCounter).toISOString();
                state.groupItems.push({
                    id: crypto.randomUUID(),
                    group_order_id: params[i],
                    member_id: params[i + 1],
                    menu_id: params[i + 2],
                    variant_name: params[i + 3],
                    quantity: params[i + 4],
                    note: params[i + 5],
                    created_at: now,
                    updated_at: now,
                });
            }
            return { rows: [] };
        }

        if (normalized.startsWith('UPDATE group_order_items SET variant_name = $1')) {
            const item = state.groupItems.find((gi) => gi.id === params[3]);
            if (item) {
                item.variant_name = params[0];
                item.quantity = params[1];
                item.note = params[2];
                item.updated_at = new Date().toISOString();
            }
            return { rows: [] };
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

        if (normalized.includes('FROM orders o WHERE o.table_id = $1')) {
            const tableId = params[0];
            const rows = state.orders
                .filter(
                    (o) =>
                        o.table_id === tableId &&
                        o.data_source === 'live' &&
                        !['selesai', 'dibatalkan'].includes(o.order_status),
                )
                .map((o) => ({ ...o }));
            return { rows };
        }

        throw new Error(`Unhandled SQL in Group Order mock DB: ${normalized}`);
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

const KASIR_TOKEN = signAccessToken(SAMPLE_USERS[0]).token;

test('Group Order via Invite Link: isolasi meja, live keranjang grup, ready lock, kick anggota, & checkout', async (t) => {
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

    await t.test('Alur lengkap host buat link -> anggota join -> pilih menu -> ready lock -> kick anggota -> checkout 1 order resmi', async () => {
        const db = createInMemoryDb();
        pool.query = db.query;
        pool.connect = db.connect;

        const cashierSocket = await connectSocketClient(baseUrl, KASIR_TOKEN);
        const hostSocket = await connectSocketClient(baseUrl);
        const memberSocket = await connectSocketClient(baseUrl);
        const soloGuestSocket = await connectSocketClient(baseUrl);

        try {
            await soloGuestSocket.emitWithAck('join:table', { table_code: 'M01' });

            // Meja nonaktif ditolak 400
            const inactiveRes = await fetch(`${baseUrl}/api/v1/group-orders`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ table_code: 'M99', host_name: 'Arya' }),
            });
            assert.equal(inactiveRes.status, 400);

            // 1. Host membuat group order di Meja M01
            const createRes = await fetch(`${baseUrl}/api/v1/group-orders`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ table_code: 'm01', host_name: 'Arya' }),
            });
            const createBody = await createRes.json();
            assert.equal(createRes.status, 201);
            const { group_order: initialGroup, member: hostMember, member_token: hostToken } =
                createBody.data;
            assert.match(initialGroup.group_code, /^GRP-[A-Z0-9]{6}$/);
            assert.equal(
                initialGroup.share_url,
                `http://localhost:5173/menu?table=M01&group=${initialGroup.group_code}`,
            );
            assert.equal(hostMember.is_host, true);
            assert.equal(initialGroup.can_checkout, false);

            await hostSocket.emitWithAck('join:group', { group_code: initialGroup.group_code });

            // 2. Pengunjung meja M01 yang scan QR sendiri tidak melihat draft group order
            const tableOrdersRes = await fetch(`${baseUrl}/api/v1/tables/M01/orders`);
            const tableOrdersBody = await tableOrdersRes.json();
            assert.equal(tableOrdersBody.data.orders.length, 0);

            // 3. Anggota Budi join lewat link
            const joinBudiRes = await fetch(
                `${baseUrl}/api/v1/group-orders/${initialGroup.group_code}/join`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name: 'Budi' }),
                },
            );
            const joinBudiBody = await joinBudiRes.json();
            assert.equal(joinBudiRes.status, 201);
            const budiToken = joinBudiBody.data.member_token;
            assert.equal(joinBudiBody.data.member.is_host, false);

            const joinEv = await hostSocket.waitForEvent('group_order:updated');
            assert.equal(joinEv.member_count, 2);
            // Solo guest di meja M01 tidak menerima event group_order:updated
            await assert.rejects(soloGuestSocket.waitForEvent('group_order:updated', 120));

            await memberSocket.emitWithAck('join:group', { group_code: initialGroup.group_code });

            // Rejoin dengan token sama bersifat idempoten (200)
            const rejoinRes = await fetch(
                `${baseUrl}/api/v1/group-orders/${initialGroup.group_code}/join`,
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Group-Member-Token': budiToken,
                    },
                    body: JSON.stringify({ name: 'Budi' }),
                },
            );
            assert.equal(rejoinRes.status, 200);

            // 4. Host menambah menu dan menandai diri selesai memilih
            const addHostItemRes = await fetch(
                `${baseUrl}/api/v1/group-orders/${initialGroup.group_code}/items`,
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Group-Member-Token': hostToken,
                    },
                    body: JSON.stringify({
                        menu_id: SAMPLE_MENUS[0].id, // 15000
                        quantity: 1,
                        note: 'Hangat',
                        is_ready: true,
                    }),
                },
            );
            const addHostItemBody = await addHostItemRes.json();
            assert.equal(addHostItemRes.status, 201);
            assert.equal(addHostItemBody.data.ready_count, 1);
            assert.equal(addHostItemBody.data.can_checkout, false);

            const budiSeesHost = await memberSocket.waitForEvent('group_order:updated');
            assert.equal(budiSeesHost.members[0].items.length, 1);
            await hostSocket.waitForEvent('group_order:updated');

            // Tanpa token ditolak 401
            const noTokenRes = await fetch(
                `${baseUrl}/api/v1/group-orders/${initialGroup.group_code}/ready`,
                {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ is_ready: true }),
                },
            );
            assert.equal(noTokenRes.status, 401);

            // Budi tidak boleh edit item milik host -> 403
            const hostItemId = addHostItemBody.data.members[0].items[0].id;
            const editOtherRes = await fetch(
                `${baseUrl}/api/v1/group-orders/${initialGroup.group_code}/items/${hostItemId}`,
                {
                    method: 'PATCH',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Group-Member-Token': budiToken,
                    },
                    body: JSON.stringify({ quantity: 5 }),
                },
            );
            assert.equal(editOtherRes.status, 403);

            // Host tidak boleh checkout saat Budi belum selesai memilih -> 409
            const prematureCheckoutRes = await fetch(
                `${baseUrl}/api/v1/group-orders/${initialGroup.group_code}/checkout`,
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Group-Member-Token': hostToken,
                    },
                    body: JSON.stringify({ payment_method: 'kasir' }),
                },
            );
            const prematureCheckoutBody = await prematureCheckoutRes.json();
            assert.equal(prematureCheckoutRes.status, 409);
            assert.match(prematureCheckoutBody.message, /Budi/i);

            // 5. Budi kirim pilihan menunya via PUT /my-items (otomatis is_ready = true)
            const budiItemsRes = await fetch(
                `${baseUrl}/api/v1/group-orders/${initialGroup.group_code}/my-items`,
                {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Group-Member-Token': budiToken,
                    },
                    body: JSON.stringify({
                        items: [
                            {
                                menu_id: SAMPLE_MENUS[1].id, // 13000
                                variant_name: 'goreng',
                                quantity: 2,
                                note: 'Pedas',
                            },
                        ],
                    }),
                },
            );
            const budiItemsBody = await budiItemsRes.json();
            assert.equal(budiItemsRes.status, 200);
            assert.equal(budiItemsBody.data.can_checkout, true);
            assert.equal(budiItemsBody.data.total_amount, 41000);
            await hostSocket.waitForEvent('group_order:updated');
            await memberSocket.waitForEvent('group_order:updated');

            // Bukan host (Budi) dilarang checkout -> 403
            const nonHostCheckoutRes = await fetch(
                `${baseUrl}/api/v1/group-orders/${initialGroup.group_code}/checkout`,
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Group-Member-Token': budiToken,
                    },
                    body: JSON.stringify({ payment_method: 'kasir' }),
                },
            );
            assert.equal(nonHostCheckoutRes.status, 403);

            // 6. Anggota ke-3 (Cici) masuk grup tapi belum pilih -> can_checkout balik false
            const joinCiciBody = await (
                await fetch(`${baseUrl}/api/v1/group-orders/${initialGroup.group_code}/join`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name: 'Cici' }),
                })
            ).json();
            const ciciMember = joinCiciBody.data.member;
            const ciciToken = joinCiciBody.data.member_token;
            assert.equal(joinCiciBody.data.group_order.can_checkout, false);
            await hostSocket.waitForEvent('group_order:updated');
            await memberSocket.waitForEvent('group_order:updated');

            // Budi tidak boleh kick Cici -> 403
            const budiKickRes = await fetch(
                `${baseUrl}/api/v1/group-orders/${initialGroup.group_code}/members/${ciciMember.id}`,
                {
                    method: 'DELETE',
                    headers: { 'X-Group-Member-Token': budiToken },
                },
            );
            assert.equal(budiKickRes.status, 403);

            // Host kick Cici -> can_checkout jadi true lagi
            const hostKickRes = await fetch(
                `${baseUrl}/api/v1/group-orders/${initialGroup.group_code}/members/${ciciMember.id}`,
                {
                    method: 'DELETE',
                    headers: { 'X-Group-Member-Token': hostToken },
                },
            );
            const hostKickBody = await hostKickRes.json();
            assert.equal(hostKickRes.status, 200);
            assert.equal(hostKickBody.data.member_count, 2);
            assert.equal(hostKickBody.data.can_checkout, true);

            const removedEv = await memberSocket.waitForEvent('group_order:member_removed');
            assert.equal(removedEv.removed_member_id, ciciMember.id);
            await hostSocket.waitForEvent('group_order:updated');
            await memberSocket.waitForEvent('group_order:updated');

            // Cici yang sudah dikeluarkan ditolak 403
            const kickedActionRes = await fetch(
                `${baseUrl}/api/v1/group-orders/${initialGroup.group_code}/ready`,
                {
                    method: 'PATCH',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Group-Member-Token': ciciToken,
                    },
                    body: JSON.stringify({ is_ready: true }),
                },
            );
            assert.equal(kickedActionRes.status, 403);

            // 7. Host lanjut ke pembayaran (checkout -> 1 order resmi)
            const checkoutRes = await fetch(
                `${baseUrl}/api/v1/group-orders/${initialGroup.group_code}/checkout`,
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Group-Member-Token': hostToken,
                    },
                    body: JSON.stringify({
                        payment_method: 'kasir',
                        note: 'Pesanan rombongan',
                    }),
                },
            );
            const checkoutBody = await checkoutRes.json();
            assert.equal(checkoutRes.status, 201);
            const { group_order: finalGroup, order: officialOrder } = checkoutBody.data;
            assert.equal(finalGroup.status, 'checked_out');
            assert.equal(finalGroup.order.order_code, officialOrder.order_code);
            assert.equal(officialOrder.guest_count, 2);
            assert.equal(officialOrder.total_amount, 41000);
            assert.equal(officialOrder.items.length, 2);
            assert.equal(officialOrder.items[0].note, '[Arya] Hangat');
            assert.equal(officialOrder.items[1].note, '[Budi] Pedas');

            const [checkedOutEv, kasirOrderEv] = await Promise.all([
                memberSocket.waitForEvent('group_order:checked_out'),
                cashierSocket.waitForEvent('order:created'),
            ]);
            assert.equal(checkedOutEv.order.order_code, officialOrder.order_code);
            assert.equal(kasirOrderEv.order_code, officialOrder.order_code);

            // Setelah checked_out, tidak bisa join lagi -> 409
            const postCheckoutJoinRes = await fetch(
                `${baseUrl}/api/v1/group-orders/${initialGroup.group_code}/join`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name: 'Terlambat' }),
                },
            );
            assert.equal(postCheckoutJoinRes.status, 409);
        } finally {
            cashierSocket.close();
            hostSocket.close();
            memberSocket.close();
            soloGuestSocket.close();
        }
    });

    await t.test('Host dapat membatalkan group order dan sesi expired otomatis ditolak 409', async () => {
        const db = createInMemoryDb();
        pool.query = db.query;
        pool.connect = db.connect;

        const createBody = await (
            await fetch(`${baseUrl}/api/v1/group-orders`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ table_id: SAMPLE_TABLES[0].id, host_name: 'Arya' }),
            })
        ).json();
        const { group_order: grp, member_token: hostToken } = createBody.data;

        // Cancel oleh host -> status cancelled
        const cancelRes = await fetch(`${baseUrl}/api/v1/group-orders/${grp.group_code}/cancel`, {
            method: 'POST',
            headers: { 'X-Group-Member-Token': hostToken },
        });
        const cancelBody = await cancelRes.json();
        assert.equal(cancelRes.status, 200);
        assert.equal(cancelBody.data.status, 'cancelled');

        const joinCancelledRes = await fetch(
            `${baseUrl}/api/v1/group-orders/${grp.group_code}/join`,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: 'Budi' }),
            },
        );
        assert.equal(joinCancelledRes.status, 409);

        // Sesi expired
        const createExpired = await (
            await fetch(`${baseUrl}/api/v1/group-orders`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ table_code: 'M01', host_name: 'Arya 2' }),
            })
        ).json();
        db.state.groupOrders[1].expires_at = new Date(Date.now() - 60_000).toISOString();

        const expiredGetBody = await (
            await fetch(`${baseUrl}/api/v1/group-orders/${createExpired.data.group_order.group_code}`)
        ).json();
        assert.equal(expiredGetBody.data.status, 'expired');

        const joinExpiredRes = await fetch(
            `${baseUrl}/api/v1/group-orders/${createExpired.data.group_order.group_code}/join`,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: 'Budi' }),
            },
        );
        assert.equal(joinExpiredRes.status, 409);
    });
});
