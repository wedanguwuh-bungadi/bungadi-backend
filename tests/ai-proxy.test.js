const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');

process.env.CORS_ORIGIN = 'http://localhost:5173';
process.env.JWT_SECRET =
    process.env.JWT_SECRET || 'test-jwt-secret-untuk-unit-test-bungadi-32chars';
process.env.JWT_EXPIRES_IN = '1d';

const pool = require('../src/config/db');
const aiGateway = require('../src/config/ai-client');
const app = require('../src/app');
const { signAccessToken } = require('../src/utils/jwt');
const { assistantRateLimiter } = require('../src/middlewares/rate-limit');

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
    {
        id: '550e8400-e29b-41d4-a716-446655440002',
        code: 'M02',
        name: 'Meja 2 (Perbaikan)',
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
        price: 10000,
        description: 'Minuman rempah hangat khas Imogiri.',
        variants: [],
        is_available: true,
        portions: 1,
        spicy_level: 'Tidak pedas',
        portion_weight: 'Ringan',
        is_group_friendly: false,
        is_addon: false,
        reference_sold_count: 420,
    },
    {
        id: '660e8400-e29b-41d4-a716-446655440002',
        menu_code: 'MNU001',
        slug: 'soto-ayam-kampung',
        name: 'Soto Ayam Kampung',
        category: 'Makanan',
        price: 15000,
        description: 'Soto ayam kampung hangat tidak pedas.',
        variants: [],
        is_available: true,
        portions: 1,
        spicy_level: 'Tidak pedas',
        portion_weight: 'Berat',
        is_group_friendly: false,
        is_addon: false,
        reference_sold_count: 350,
    },
    {
        id: '660e8400-e29b-41d4-a716-446655440003',
        menu_code: 'MNU008',
        slug: 'oseng-mercon-sapi',
        name: 'Oseng Mercon Sapi',
        category: 'Makanan',
        price: 22000,
        description: 'Oseng sapi super pedas.',
        variants: [],
        is_available: true,
        portions: 1,
        spicy_level: 'Pedas',
        portion_weight: 'Berat',
        is_group_friendly: false,
        is_addon: false,
        reference_sold_count: 500,
    },
    {
        id: '660e8400-e29b-41d4-a716-446655440004',
        menu_code: 'MNU041',
        slug: 'tempe-mendoan',
        name: 'Tempe Mendoan',
        category: 'Snack',
        price: 8000,
        description: 'Tempe mendoan hangat.',
        variants: [],
        is_available: true,
        portions: 1,
        spicy_level: 'Tidak pedas',
        portion_weight: 'Ringan',
        is_group_friendly: true,
        is_addon: false,
        reference_sold_count: 280,
    },
    {
        id: '660e8400-e29b-41d4-a716-446655440005',
        menu_code: 'MNU099',
        slug: 'pisang-goreng-habis',
        name: 'Pisang Goreng Keju',
        category: 'Snack',
        price: 12000,
        description: 'Sedang habis.',
        variants: [],
        is_available: false,
        portions: 1,
        spicy_level: 'Tidak pedas',
        portion_weight: 'Ringan',
        is_group_friendly: false,
        is_addon: false,
        reference_sold_count: 150,
    },
];

const SAMPLE_ORDERS = [
    // 2025-11-02 19:15 WIB (Minggu)
    {
        id: '990e8400-e29b-41d4-a716-446655440001',
        order_status: 'selesai',
        data_source: 'sintetis',
        total_amount: 45000,
        created_at: '2025-11-02T12:15:00.000Z',
    },
    // 2026-10-31 19:45 WIB (Sabtu) -> rentang historis ~12 bulan
    {
        id: '990e8400-e29b-41d4-a716-446655440002',
        order_status: 'selesai',
        data_source: 'sintetis',
        total_amount: 30000,
        created_at: '2026-10-31T12:45:00.000Z',
    },
    // 2026-11-01 12:10 WIB (Minggu)
    {
        id: '990e8400-e29b-41d4-a716-446655440003',
        order_status: 'selesai',
        data_source: 'live',
        total_amount: 25000,
        created_at: '2026-11-01T05:10:00.000Z',
    },
];

function getWibParts(isoTimestamp) {
    const wibMs = Date.parse(isoTimestamp) + 7 * 3600000;
    const d = new Date(wibMs);
    return {
        hour: d.getUTCHours(),
        dayOfWeek: d.getUTCDay(),
    };
}

function createInMemoryDb() {
    const state = {
        users: SAMPLE_USERS.map((u) => ({ ...u })),
        tables: SAMPLE_TABLES.map((t) => ({ ...t })),
        menus: SAMPLE_MENUS.map((m) => ({ ...m, variants: [...m.variants] })),
        orders: SAMPLE_ORDERS.map((o) => ({ ...o })),
        assistantHistory: [],
    };

    let seq = 0;

    async function query(sql, params = []) {
        const normalized = sql.replace(/\s+/g, ' ').trim();

        if (normalized.includes('FROM users WHERE id = $1')) {
            const user = state.users.find((u) => u.id === params[0]);
            return { rows: user ? [{ ...user }] : [] };
        }

        if (normalized.includes('SELECT id, is_active FROM tables WHERE id = $1')) {
            const table = state.tables.find((t) => t.id === params[0]);
            return { rows: table ? [{ id: table.id, is_active: table.is_active }] : [] };
        }

        if (normalized.includes('FROM menus m') && normalized.includes('completed_sales')) {
            const rows = state.menus
                .map((m) => ({
                    ...m,
                    sold_count: m.reference_sold_count,
                }))
                .sort((a, b) => b.sold_count - a.sold_count || a.name.localeCompare(b.name, 'id'));
            return { rows };
        }

        if (normalized.startsWith('INSERT INTO assistant_history')) {
            seq += 1;
            const id = crypto.randomUUID();
            const createdAt = new Date(Date.UTC(2026, 11, 19, 2, seq, 0));
            const record = {
                id,
                table_id: params[0],
                prompt: params[1],
                people: params[2],
                budget: params[3],
                preferences: JSON.parse(params[4]),
                excluded: JSON.parse(params[5]),
                reply: params[6],
                recommended_items: JSON.parse(params[7]),
                estimated_total: Number(params[8]),
                is_fallback: Boolean(params[9]),
                is_off_topic: Boolean(params[10]),
                latency_ms: params[11],
                created_at: createdAt,
            };
            state.assistantHistory.push(record);
            return { rows: [{ id: record.id, created_at: record.created_at }] };
        }

        if (normalized.includes('span_months FROM orders')) {
            const completed = state.orders.filter((o) => o.order_status === 'selesai');
            if (completed.length < 2) {
                return { rows: [{ span_months: 1 }] };
            }
            const times = completed.map((o) => Date.parse(o.created_at));
            const spanMonths = (Math.max(...times) - Math.min(...times)) / (30 * 24 * 3600 * 1000);
            return { rows: [{ span_months: spanMonths }] };
        }

        if (normalized.includes('EXTRACT(HOUR FROM') && normalized.includes('FROM orders o')) {
            const completed = state.orders.filter((o) => o.order_status === 'selesai');
            const map = new Map();
            for (const o of completed) {
                const { hour } = getWibParts(o.created_at);
                const cur = map.get(hour) || { hour, orders: 0, revenue: 0 };
                cur.orders += 1;
                cur.revenue += o.total_amount;
                map.set(hour, cur);
            }
            return { rows: Array.from(map.values()).sort((a, b) => a.hour - b.hour) };
        }

        if (normalized.includes('EXTRACT(DOW FROM') && normalized.includes('FROM orders o')) {
            const completed = state.orders.filter((o) => o.order_status === 'selesai');
            const map = new Map();
            for (const o of completed) {
                const { dayOfWeek } = getWibParts(o.created_at);
                const cur = map.get(dayOfWeek) || { day_of_week: dayOfWeek, orders: 0, revenue: 0 };
                cur.orders += 1;
                cur.revenue += o.total_amount;
                map.set(dayOfWeek, cur);
            }
            return {
                rows: Array.from(map.values()).sort((a, b) => a.day_of_week - b.day_of_week),
            };
        }

        if (normalized.includes('COUNT(*) FILTER (WHERE is_fallback = true)')) {
            const totalRequests = state.assistantHistory.length;
            const fallbackCount = state.assistantHistory.filter((h) => h.is_fallback).length;
            return {
                rows: [{ total_requests: totalRequests, fallback_count: fallbackCount }],
            };
        }

        if (normalized.includes('SELECT COUNT(*)::int AS total FROM assistant_history')) {
            const hasFilter = normalized.includes('ah.is_fallback = $1');
            const filtered = hasFilter
                ? state.assistantHistory.filter((h) => h.is_fallback === params[0])
                : state.assistantHistory;
            return { rows: [{ total: filtered.length }] };
        }

        if (normalized.includes('FROM assistant_history ah LEFT JOIN tables t')) {
            const hasFilter = normalized.includes('ah.is_fallback = $1');
            const filtered = hasFilter
                ? state.assistantHistory.filter((h) => h.is_fallback === params[0])
                : state.assistantHistory;
            const limit = hasFilter ? params[1] : params[0];
            const offset = hasFilter ? params[2] : params[1];

            const sorted = [...filtered].sort(
                (a, b) => b.created_at.getTime() - a.created_at.getTime() || b.id.localeCompare(a.id),
            );
            const sliced = sorted.slice(offset, offset + limit).map((item) => {
                const table = state.tables.find((t) => t.id === item.table_id);
                return {
                    ...item,
                    table_code: table?.code ?? null,
                    table_name: table?.name ?? null,
                };
            });

            return { rows: sliced };
        }

        throw new Error(`Unhandled SQL in ai-proxy test mock: ${normalized}`);
    }

    return { state, query };
}

function createStaffToken(user) {
    return signAccessToken(user).token;
}

async function startTestServer() {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    return {
        server,
        baseUrl: `http://127.0.0.1:${address.port}`,
    };
}

async function requestJson(baseUrl, path, { method = 'GET', token, body } = {}) {
    const headers = { Accept: 'application/json' };
    if (token) {
        headers.Authorization = `Bearer ${token}`;
    }
    if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
    }

    const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    return { status: res.status, headers: res.headers, body: json };
}

test('Milestone [AI-Proxy] gateway HTTP client, validasi RBAC/Joi, proxy FastAPI, fallback DB, rate limit, dan history', async (t) => {
    const originalQuery = pool.query.bind(pool);
    const originalGateway = {
        requestAssistant: aiGateway.requestAssistant,
        getTopMenusPrediction: aiGateway.getTopMenusPrediction,
        getBusyHoursPrediction: aiGateway.getBusyHoursPrediction,
    };
    const originalEnv = {
        AI_SERVICE_URL: process.env.AI_SERVICE_URL,
        AI_TIMEOUT_MS: process.env.AI_TIMEOUT_MS,
        AI_SERVICE_API_KEY: process.env.AI_SERVICE_API_KEY,
        AI_ASSISTANT_RATE_LIMIT_MAX: process.env.AI_ASSISTANT_RATE_LIMIT_MAX,
        AI_ASSISTANT_RATE_LIMIT_WINDOW_MS: process.env.AI_ASSISTANT_RATE_LIMIT_WINDOW_MS,
    };

    const db = createInMemoryDb();
    pool.query = db.query;

    const { server, baseUrl } = await startTestServer();
    assistantRateLimiter.reset();

    t.after(async () => {
        pool.query = originalQuery;
        aiGateway.requestAssistant = originalGateway.requestAssistant;
        aiGateway.getTopMenusPrediction = originalGateway.getTopMenusPrediction;
        aiGateway.getBusyHoursPrediction = originalGateway.getBusyHoursPrediction;
        assistantRateLimiter.reset();

        for (const [key, val] of Object.entries(originalEnv)) {
            if (val === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = val;
            }
        }
        await new Promise((resolve) => {
            server.close(resolve);
            server.closeAllConnections?.();
        });
    });

    const adminToken = createStaffToken(SAMPLE_USERS[0]);
    const kasirToken = createStaffToken(SAMPLE_USERS[1]);
    const dapurToken = createStaffToken(SAMPLE_USERS[2]);

    await t.test('1. aiGateway menangani HTTP normal, API key, timeout (ai_timeout), 429 (rate_limited), dan offline (ai_unavailable)', async (sub) => {
        let mode = 'normal';
        let capturedApiKey = null;

        const mockFastApi = http.createServer(async (req, res) => {
            capturedApiKey = req.headers['x-api-key'] || null;

            if (mode === 'timeout') {
                await new Promise((r) => setTimeout(r, 140));
            }
            if (mode === 'rate_limited') {
                res.writeHead(429, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ detail: 'Gemini quota exceeded' }));
                return;
            }
            if (req.url === '/internal/ai/assistant' && req.method === 'POST') {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(
                    JSON.stringify({
                        reply: 'Paket hangat dari FastAPI.',
                        recommended_items: [
                            { menu_code: 'MNU024', quantity: 2, reason: 'Hangat' },
                        ],
                        is_off_topic: false,
                    }),
                );
                return;
            }
            if (req.url?.startsWith('/internal/ai/predictions/top-menus') && req.method === 'POST') {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(
                    JSON.stringify({
                        horizon: '1m',
                        predictions: [
                            { menu_id: '660e8400-e29b-41d4-a716-446655440001', predicted_qty: 37.33, confidence: null },
                        ],
                    }),
                );
                return;
            }
            res.writeHead(404);
            res.end();
        });

        await new Promise((resolve) => mockFastApi.listen(0, '127.0.0.1', resolve));
        const aiPort = mockFastApi.address().port;

        sub.after(async () => {
            await new Promise((resolve) => {
                mockFastApi.close(resolve);
                mockFastApi.closeAllConnections?.();
            });
        });

        process.env.AI_SERVICE_URL = `http://127.0.0.1:${aiPort}`;
        process.env.AI_TIMEOUT_MS = '60';
        process.env.AI_SERVICE_API_KEY = 'rahasia-internal-ae';

        const okRes = await originalGateway.requestAssistant({ prompt: 'wedang hangat' });
        assert.equal(capturedApiKey, 'rahasia-internal-ae');
        assert.equal(okRes.reply, 'Paket hangat dari FastAPI.');
        assert.equal(okRes.recommended_items.length, 1);

        const topPredRes = await originalGateway.getTopMenusPrediction({
            horizon: '1m',
            limit: 5,
            menus: [],
        });
        assert.equal(topPredRes.predictions.length, 1);
        assert.equal(topPredRes.predictions[0].predicted_qty, 37.33);

        mode = 'timeout';
        await assert.rejects(
            () => originalGateway.requestAssistant({ prompt: 'tes timeout' }),
            (err) => err.fallbackReason === 'ai_timeout',
        );

        mode = 'rate_limited';
        await assert.rejects(
            () => originalGateway.requestAssistant({ prompt: 'tes 429' }),
            (err) => err.fallbackReason === 'rate_limited',
        );

        await new Promise((resolve) => {
            mockFastApi.close(resolve);
            mockFastApi.closeAllConnections?.();
        });
        await assert.rejects(
            () => originalGateway.requestAssistant({ prompt: 'tes offline' }),
            (err) => err.fallbackReason === 'ai_unavailable',
        );
    });

    await t.test('2. Validasi Joi dan proteksi RBAC endpoint /ai/* berjalan sesuai kontrak', async () => {
        // Endpoint admin wajib JWT admin
        for (const path of ['/api/v1/ai/predictions/busy-hours', '/api/v1/ai/assistant/history']) {
            const noAuth = await requestJson(baseUrl, path);
            assert.equal(noAuth.status, 401);

            const kasirRes = await requestJson(baseUrl, path, { token: kasirToken });
            assert.equal(kasirRes.status, 403);

            const dapurRes = await requestJson(baseUrl, path, { token: dapurToken });
            assert.equal(dapurRes.status, 403);
        }

        // Validasi body assistant (422)
        const shortPrompt = await requestJson(baseUrl, '/api/v1/ai/assistant', {
            method: 'POST',
            body: { prompt: 'hi' },
        });
        assert.equal(shortPrompt.status, 422);

        const negativeBudget = await requestJson(baseUrl, '/api/v1/ai/assistant', {
            method: 'POST',
            body: { prompt: 'paket makan siang', budget: -5000 },
        });
        assert.equal(negativeBudget.status, 422);

        // Meja tidak terdaftar (404) dan tidak aktif (400)
        const missingTable = await requestJson(baseUrl, '/api/v1/ai/assistant', {
            method: 'POST',
            body: {
                table_id: '550e8400-e29b-41d4-a716-446655449999',
                prompt: 'rekomendasi wedang hangat',
            },
        });
        assert.equal(missingTable.status, 404);

        const inactiveTable = await requestJson(baseUrl, '/api/v1/ai/assistant', {
            method: 'POST',
            body: {
                table_id: SAMPLE_TABLES[1].id,
                prompt: 'rekomendasi wedang hangat',
            },
        });
        assert.equal(inactiveTable.status, 400);

        // Validasi query parameter (400)
        const badHorizon = await requestJson(
            baseUrl,
            '/api/v1/ai/predictions/top-menus?horizon=6m',
        );
        assert.equal(badHorizon.status, 400);

        const badHistoryQuery = await requestJson(
            baseUrl,
            '/api/v1/ai/assistant/history?is_fallback=bukan_bool',
            { token: adminToken },
        );
        assert.equal(badHistoryQuery.status, 400);
    });

    await t.test('3. POST /api/v1/ai/assistant memvalidasi harga & stok DB, menangani off-topic, dan menyimpan assistant_history', async () => {
        assistantRateLimiter.reset();
        let receivedMenusPayload = [];

        aiGateway.requestAssistant = async (payload) => {
            receivedMenusPayload = payload.menus;
            return {
                reply: 'Berikut paket makan siang tidak pedas untuk 4 orang.',
                recommended_items: [
                    // Harga palsu dari AI sengaja berbeda; harus dihitung ulang dari DB (Rp15.000)
                    {
                        menu_id: '660e8400-e29b-41d4-a716-446655440002',
                        unit_price: 999999,
                        quantity: 2,
                        reason: 'Soto favorit',
                    },
                    // Duplikat menu sama via menu_code -> harus digabung menjadi qty 4
                    {
                        menu_code: 'MNU001',
                        quantity: 2,
                        reason: 'Tambahan porsi',
                    },
                    // Menu sedang habis (is_available = false) -> wajib dibuang guardrail
                    {
                        menu_id: '660e8400-e29b-41d4-a716-446655440005',
                        quantity: 1,
                        reason: 'Menu habis',
                    },
                    // Menu fiktif/halusinasi AI -> wajib dibuang guardrail
                    {
                        menu_id: '660e8400-e29b-41d4-a716-446655449999',
                        quantity: 1,
                        reason: 'Halusinasi',
                    },
                ],
                is_off_topic: false,
            };
        };

        const res = await requestJson(baseUrl, '/api/v1/ai/assistant', {
            method: 'POST',
            body: {
                table_id: SAMPLE_TABLES[0].id,
                prompt: 'Rekomendasi makan siang untuk 4 orang budget 100 ribu, tidak pedas',
                people: 4,
                budget: 100000,
                preferences: ['hangat'],
                excluded: ['pedas'],
            },
        });

        assert.equal(res.status, 200);
        assert.equal(res.body.status, 'success');
        // Hanya menu is_available = true yang dikirim ke FastAPI (4 dari 5 sample menu)
        assert.equal(receivedMenusPayload.length, 4);
        assert.equal(
            receivedMenusPayload.some((m) => m.id === '660e8400-e29b-41d4-a716-446655440005'),
            false,
        );

        const data = res.body.data;
        assert.ok(data.history_id);
        assert.equal(data.is_fallback, false);
        assert.equal(data.fallback_reason, null);
        assert.equal(data.is_off_topic, false);
        assert.equal(data.recommended_items.length, 1);
        assert.equal(data.recommended_items[0].menu_name, 'Soto Ayam Kampung');
        assert.equal(data.recommended_items[0].unit_price, 15000);
        assert.equal(data.recommended_items[0].quantity, 4);
        assert.equal(data.recommended_items[0].subtotal, 60000);
        assert.equal(data.estimated_total, 60000);
        assert.equal(db.state.assistantHistory.length, 1);

        // Skenario off-topic
        aiGateway.requestAssistant = async () => ({
            reply: 'Maaf, pertanyaan tersebut di luar topik menu Wedanguwuh BUNGADI.',
            recommended_items: [],
            is_off_topic: true,
        });

        const offTopicRes = await requestJson(baseUrl, '/api/v1/ai/assistant', {
            method: 'POST',
            body: { prompt: 'Berapa jarak bumi ke bulan?' },
        });
        assert.equal(offTopicRes.status, 200);
        assert.equal(offTopicRes.body.data.is_off_topic, true);
        assert.equal(offTopicRes.body.data.is_fallback, false);
        assert.equal(offTopicRes.body.data.recommended_items.length, 0);
        assert.equal(offTopicRes.body.data.estimated_total, 0);
    });

    await t.test('4. Fallback Asisten Menu aktif secara jujur saat FastAPI timeout, rate_limited, atau unavailable', async () => {
        assistantRateLimiter.reset();

        const scenarios = [
            { reason: 'ai_timeout', keyword: 'terlalu lama' },
            { reason: 'rate_limited', keyword: 'batas permintaan' },
            { reason: 'ai_unavailable', keyword: 'tidak dapat dihubungi' },
        ];

        for (const scenario of scenarios) {
            aiGateway.requestAssistant = async () => {
                throw new aiGateway.AiGatewayError('Upstream error', scenario.reason);
            };

            const res = await requestJson(baseUrl, '/api/v1/ai/assistant', {
                method: 'POST',
                body: {
                    table_id: SAMPLE_TABLES[0].id,
                    prompt: 'Paket makan siang dan wedang hangat untuk 2 orang tidak pedas',
                    people: 2,
                    budget: 60000,
                    preferences: ['hangat'],
                    excluded: ['pedas'],
                },
            });

            assert.equal(res.status, 200);
            const data = res.body.data;
            assert.equal(data.is_fallback, true);
            assert.equal(data.fallback_reason, scenario.reason);
            assert.ok(data.reply.toLowerCase().includes(scenario.keyword));
            assert.ok(data.recommended_items.length >= 1);
            assert.ok(data.estimated_total <= 60000);
            // Menu pedas (Oseng Mercon Sapi) harus tersaring
            assert.equal(
                data.recommended_items.some((i) => i.menu_name === 'Oseng Mercon Sapi'),
                false,
            );
        }
    });

    await t.test('5. Rate limit ringan pada POST /api/v1/ai/assistant mengembalikan 429 saat melampaui batas', async () => {
        assistantRateLimiter.reset();
        process.env.AI_ASSISTANT_RATE_LIMIT_MAX = '2';
        process.env.AI_ASSISTANT_RATE_LIMIT_WINDOW_MS = '60000';

        aiGateway.requestAssistant = async () => ({
            reply: 'Rekomendasi cepat.',
            recommended_items: [{ menu_code: 'MNU024', quantity: 1 }],
            is_off_topic: false,
        });

        const first = await requestJson(baseUrl, '/api/v1/ai/assistant', {
            method: 'POST',
            body: { prompt: 'wedang hangat satu' },
        });
        const second = await requestJson(baseUrl, '/api/v1/ai/assistant', {
            method: 'POST',
            body: { prompt: 'wedang hangat dua' },
        });
        const third = await requestJson(baseUrl, '/api/v1/ai/assistant', {
            method: 'POST',
            body: { prompt: 'wedang hangat tiga' },
        });

        assert.equal(first.status, 200);
        assert.equal(second.status, 200);
        assert.equal(third.status, 429);
        assert.equal(third.body.status, 'fail');
        assert.ok(third.headers.get('retry-after'));
    });

    await t.test('6. Prediksi top-menus & busy-hours mendukung jalur FastAPI normal dan fallback DB', async () => {
        // Jalur normal top-menus (termasuk verifikasi confidence null dan angka desimal tetap terjaga)
        aiGateway.getTopMenusPrediction = async (args) => {
            assert.ok(Array.isArray(args.menus) && args.menus.length === 5);
            return {
                horizon: '3m',
                predictions: [
                    { menu_code: 'MNU024', predicted_qty: 1200, confidence: 0.91 },
                    { menu_id: '660e8400-e29b-41d4-a716-446655440002', predicted_qty: 37.33, confidence: null },
                ],
            };
        };

        const topNormal = await requestJson(
            baseUrl,
            '/api/v1/ai/predictions/top-menus?horizon=3m&limit=5',
        );
        assert.equal(topNormal.status, 200);
        assert.equal(topNormal.body.data.horizon, '3m');
        assert.equal(topNormal.body.data.note, 'Prediksi berdasarkan data simulasi');
        assert.equal(topNormal.body.data.is_fallback, false);
        assert.equal(topNormal.body.data.predictions[0].menu_name, 'Wedang Uwuh BuNgadi');
        assert.equal(topNormal.body.data.predictions[0].predicted_qty, 1200);
        assert.equal(topNormal.body.data.predictions[1].predicted_qty, 37.33);
        assert.equal(topNormal.body.data.predictions[1].confidence, null);

        // Jalur fallback top-menus
        aiGateway.getTopMenusPrediction = async () => {
            throw new aiGateway.AiGatewayError('FastAPI offline', 'ai_unavailable');
        };
        const topFallback = await requestJson(
            baseUrl,
            '/api/v1/ai/predictions/top-menus?horizon=1m&limit=2',
        );
        assert.equal(topFallback.status, 200);
        assert.equal(topFallback.body.data.is_fallback, true);
        assert.equal(topFallback.body.data.fallback_reason, 'ai_unavailable');
        assert.equal(topFallback.body.data.predictions.length, 2);
        assert.equal(topFallback.body.data.predictions[0].menu_name, 'Oseng Mercon Sapi');

        // Jalur normal busy-hours (admin) termasuk angka desimal dari FastAPI AE
        aiGateway.getBusyHoursPrediction = async () => ({
            horizon: '1m',
            predictions_hourly: [
                { hour: 10, predicted_orders: 0.68, crowd_level: 'normal' },
                { hour: 19, predicted_orders: 52, crowd_level: 'ramai' },
            ],
            predictions_daily: [{ day_of_week: 0, day_name: 'Minggu', predicted_orders: 35.94, crowd_level: 'ramai' }],
        });

        const busyNormal = await requestJson(
            baseUrl,
            '/api/v1/ai/predictions/busy-hours?horizon=1m',
            { token: adminToken },
        );
        assert.equal(busyNormal.status, 200);
        assert.equal(busyNormal.body.data.is_fallback, false);
        assert.equal(busyNormal.body.data.predictions_hourly.length, 24);
        assert.equal(busyNormal.body.data.predictions_hourly[10].predicted_orders, 0.68);
        assert.equal(busyNormal.body.data.predictions_hourly[19].label, '19:00');
        assert.equal(busyNormal.body.data.predictions_hourly[19].predicted_orders, 52);
        assert.equal(busyNormal.body.data.predictions_daily.length, 7);
        assert.equal(busyNormal.body.data.predictions_daily[6].day_name, 'Minggu');
        assert.equal(busyNormal.body.data.predictions_daily[6].predicted_orders, 35.94);

        // Jalur fallback busy-hours (admin)
        aiGateway.getBusyHoursPrediction = async () => {
            throw new aiGateway.AiGatewayError('Timeout', 'ai_timeout');
        };

        const busyFallback = await requestJson(
            baseUrl,
            '/api/v1/ai/predictions/busy-hours?horizon=3m',
            { token: adminToken },
        );
        assert.equal(busyFallback.status, 200);
        assert.equal(busyFallback.body.data.is_fallback, true);
        assert.equal(busyFallback.body.data.fallback_reason, 'ai_timeout');
        assert.equal(busyFallback.body.data.predictions_hourly.length, 24);
        assert.equal(busyFallback.body.data.predictions_hourly[19].crowd_level, 'ramai');
        assert.equal(busyFallback.body.data.predictions_daily.length, 7);
    });

    await t.test('7. GET /api/v1/ai/assistant/history menampilkan metrik fallback, filter is_fallback, dan pagination', async () => {
        const allHistory = await requestJson(
            baseUrl,
            '/api/v1/ai/assistant/history?page=1&limit=3',
            { token: adminToken },
        );
        assert.equal(allHistory.status, 200);
        const data = allHistory.body.data;

        // Total dari tes 3 (2 req) + tes 4 (3 fallback) + tes 5 (2 req) = 7 record (3 fallback)
        assert.equal(data.summary.total_requests, 7);
        assert.equal(data.summary.fallback_count, 3);
        assert.equal(data.summary.fallback_rate, Number((3 / 7).toFixed(4)));
        assert.equal(data.items.length, 3);
        assert.equal(data.pagination.total, 7);
        assert.equal(data.pagination.total_pages, 3);

        const onlyFallback = await requestJson(
            baseUrl,
            '/api/v1/ai/assistant/history?is_fallback=true&limit=10',
            { token: adminToken },
        );
        assert.equal(onlyFallback.status, 200);
        assert.equal(onlyFallback.body.data.items.length, 3);
        assert.ok(onlyFallback.body.data.items.every((item) => item.is_fallback === true));
        assert.equal(onlyFallback.body.data.items[0].table_code, 'M01');
    });
});
