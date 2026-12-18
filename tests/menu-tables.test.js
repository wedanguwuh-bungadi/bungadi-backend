const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

process.env.CORS_ORIGIN = 'http://localhost:5173';
process.env.FRONTEND_URL = 'http://localhost:5173/';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-untuk-unit-test-bungadi-32chars';

const pool = require('../src/config/db');
const app = require('../src/app');
const { signAccessToken } = require('../src/utils/jwt');

const TEST_ADMIN_USER = {
    id: '110e8400-e29b-41d4-a716-446655440001',
    username: 'admin',
    name: 'Admin BUNGADI',
    role: 'admin',
    is_active: true,
};

const { token: ADMIN_TOKEN } = signAccessToken(TEST_ADMIN_USER);
const ADMIN_AUTH_HEADER = { Authorization: `Bearer ${ADMIN_TOKEN}` };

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

function buildSampleMenus() {
    const items = [];
    // 6 Makanan + 1 Tambahan (Top 5 seharusnya dari 7 item grup makanan)
    const makananSold = [228, 120, 95, 80, 61, 56, 40];
    for (let i = 0; i < makananSold.length; i += 1) {
        const idx = i + 1;
        items.push({
            id: `660e8400-e29b-41d4-a716-44665544000${idx}`,
            menu_code: `MNU00${idx}`,
            slug: `menu-makanan-${idx}`,
            name: `Menu Makanan ${idx}`,
            category: i === 6 ? 'Tambahan' : 'Makanan',
            price: 15000 + i * 1000,
            description: i === 0 ? 'Soto rempah hangat' : '',
            image_url: null,
            variants: i === 2 ? ['Rebus', 'Goreng'] : [],
            is_available: i !== 3,
            portions: 1,
            spicy_level: 'Tidak pedas',
            portion_weight: 'Berat',
            is_group_friendly: false,
            is_addon: i === 6,
            sold_count: makananSold[i],
            created_at: '2026-12-17T10:00:00.000Z',
            updated_at: '2026-12-17T10:00:00.000Z',
        });
    }

    // 4 Wedang/Minuman + 3 Kopi (untuk uji Top 5 grup minuman vs sub-filter ?category=Kopi)
    const minumanSpecs = [
        { code: 'MNU024', slug: 'wedang-uwuh-bungadi', name: 'Wedang Uwuh BuNgadi', category: 'Wedang/Minuman', sold: 312 },
        { code: 'MNU025', slug: 'wedang-uwuh', name: 'Wedang Uwuh', category: 'Wedang/Minuman', sold: 250 },
        { code: 'MNU026', slug: 'teh-panas', name: 'Teh', category: 'Minuman', sold: 210 },
        { code: 'MNU027', slug: 'jahe-susu', name: 'Jahe Susu', category: 'Wedang/Minuman', sold: 180 },
        { code: 'MNU028', slug: 'kopi-bungadi', name: 'Kopi BuNgadi', category: 'Kopi', sold: 170 },
        { code: 'MNU029', slug: 'kopi-tarik', name: 'Kopi Tarik Ireng', category: 'Kopi', sold: 90 },
        { code: 'MNU030', slug: 'filter-coffee', name: 'Filter Coffee', category: 'Kopi', sold: 0 },
    ];
    minumanSpecs.forEach((spec, idx) => {
        items.push({
            id: `660e8400-e29b-41d4-a716-44665544010${idx + 1}`,
            menu_code: spec.code,
            slug: spec.slug,
            name: spec.name,
            category: spec.category,
            price: 12000,
            description: spec.name.includes('Uwuh') ? 'Wedang rempah khas Imogiri' : '',
            image_url: null,
            variants: ['Panas', 'Es'],
            is_available: true,
            portions: 1,
            spicy_level: 'Tidak pedas',
            portion_weight: 'Ringan',
            is_group_friendly: false,
            is_addon: false,
            sold_count: spec.sold,
            created_at: '2026-12-17T10:00:00.000Z',
            updated_at: '2026-12-17T10:00:00.000Z',
        });
    });

    // 2 Snack
    items.push({
        id: '660e8400-e29b-41d4-a716-446655440201',
        menu_code: 'MNU068',
        slug: 'pisang-goreng',
        name: 'Pisang Goreng',
        category: 'Snack',
        price: 10000,
        description: '',
        image_url: null,
        variants: [],
        is_available: true,
        portions: 1,
        spicy_level: 'Tidak pedas',
        portion_weight: 'Ringan',
        is_group_friendly: true,
        is_addon: false,
        sold_count: 150,
        created_at: '2026-12-17T10:00:00.000Z',
        updated_at: '2026-12-17T10:00:00.000Z',
    });

    return items;
}

test('Milestone [Menu-Tables] endpoints menus, tables, dan QR code', async (t) => {
    const { server, baseUrl } = await startTestServer();
    const originalQuery = pool.query.bind(pool);

    t.after(async () => {
        pool.query = originalQuery;
        app.set('io', null);
        await stopTestServer(server);
        await pool.end();
    });

    // =========================================================================
    // TABLES & QR CODE
    // =========================================================================
    await t.test('GET /api/v1/tables/:code mendukung case-insensitive dan menolak meja nonaktif/hilang', async () => {
        const tableM01 = {
            id: '550e8400-e29b-41d4-a716-446655440001',
            code: 'M01',
            name: 'Meja 1',
            is_active: true,
        };
        const tableM99 = {
            id: '550e8400-e29b-41d4-a716-446655440099',
            code: 'M99',
            name: 'Meja 99',
            is_active: false,
        };

        pool.query = async (_sql, params) => {
            if (params[0] === 'M01') return { rows: [tableM01] };
            if (params[0] === 'M99') return { rows: [tableM99] };
            return { rows: [] };
        };

        const okRes = await fetch(`${baseUrl}/api/v1/tables/m01`);
        const okBody = await okRes.json();
        assert.equal(okRes.status, 200);
        assert.equal(okBody.status, 'success');
        assert.deepEqual(okBody.data, tableM01);

        const inactiveRes = await fetch(`${baseUrl}/api/v1/tables/M99`);
        const inactiveBody = await inactiveRes.json();
        assert.equal(inactiveRes.status, 400);
        assert.equal(inactiveBody.status, 'fail');

        const missingRes = await fetch(`${baseUrl}/api/v1/tables/M404`);
        const missingBody = await missingRes.json();
        assert.equal(missingRes.status, 404);
        assert.equal(missingBody.status, 'fail');
    });

    await t.test('GET /api/v1/tables mengembalikan daftar meja dan memvalidasi filter is_active', async () => {
        const tables = [
            { id: '550e8400-e29b-41d4-a716-446655440001', code: 'M01', name: 'Meja 1', is_active: true },
            { id: '550e8400-e29b-41d4-a716-446655440002', code: 'M02', name: 'Meja 2', is_active: false },
        ];

        pool.query = async (sql, params) => {
            if (sql.includes('FROM users WHERE id = $1')) {
                return { rows: [TEST_ADMIN_USER] };
            }
            if (params && params.length === 1) {
                return { rows: tables.filter((item) => item.is_active === params[0]) };
            }
            return { rows: tables };
        };

        const allRes = await fetch(`${baseUrl}/api/v1/tables`, {
            headers: ADMIN_AUTH_HEADER,
        });
        const allBody = await allRes.json();
        assert.equal(allRes.status, 200);
        assert.equal(allBody.data.tables.length, 2);

        const activeRes = await fetch(`${baseUrl}/api/v1/tables?is_active=true`, {
            headers: ADMIN_AUTH_HEADER,
        });
        const activeBody = await activeRes.json();
        assert.equal(activeRes.status, 200);
        assert.equal(activeBody.data.tables.length, 1);

        const badRes = await fetch(`${baseUrl}/api/v1/tables?is_active=bukanbool`, {
            headers: ADMIN_AUTH_HEADER,
        });
        assert.equal(badRes.status, 400);
    });

    await t.test('POST /api/v1/tables membuat meja baru, menormalkan kode, dan menolak duplikat/invalid', async () => {
        pool.query = async (sql, params) => {
            if (sql.includes('FROM users WHERE id = $1')) {
                return { rows: [TEST_ADMIN_USER] };
            }
            if (sql.startsWith('SELECT id FROM tables')) {
                return params[0] === 'M01' ? { rows: [{ id: 'existing' }] } : { rows: [] };
            }
            return {
                rows: [
                    {
                        id: '550e8400-e29b-41d4-a716-446655440019',
                        code: params[0],
                        name: params[1],
                        is_active: params[2],
                        created_at: '2026-12-18T10:00:00.000Z',
                        updated_at: '2026-12-18T10:00:00.000Z',
                    },
                ],
            };
        };

        const createRes = await fetch(`${baseUrl}/api/v1/tables`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...ADMIN_AUTH_HEADER },
            body: JSON.stringify({ code: 'm19', name: 'Meja 19' }),
        });
        const createBody = await createRes.json();
        assert.equal(createRes.status, 201);
        assert.equal(createBody.data.code, 'M19');
        assert.equal(createBody.data.is_active, true);

        const dupRes = await fetch(`${baseUrl}/api/v1/tables`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...ADMIN_AUTH_HEADER },
            body: JSON.stringify({ code: 'M01', name: 'Meja 1' }),
        });
        assert.equal(dupRes.status, 409);

        const invalidRes = await fetch(`${baseUrl}/api/v1/tables`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...ADMIN_AUTH_HEADER },
            body: JSON.stringify({ code: 'M 19', name: '' }),
        });
        const invalidBody = await invalidRes.json();
        assert.equal(invalidRes.status, 422);
        assert.ok(Array.isArray(invalidBody.errors));
        assert.ok(invalidBody.errors.length >= 2);
    });

    await t.test('PATCH /api/v1/tables/:id memperbarui meja dan memvalidasi UUID/body', async () => {
        const tableId = '550e8400-e29b-41d4-a716-446655440001';

        pool.query = async (sql, params) => {
            if (sql.includes('FROM users WHERE id = $1')) {
                return { rows: [TEST_ADMIN_USER] };
            }
            if (sql.startsWith('SELECT id FROM tables')) {
                return params[0] === tableId ? { rows: [{ id: tableId }] } : { rows: [] };
            }
            return {
                rows: [
                    {
                        id: tableId,
                        code: 'M01',
                        name: params[0],
                        is_active: params[1],
                        created_at: '2026-12-18T10:00:00.000Z',
                        updated_at: '2026-12-18T10:05:00.000Z',
                    },
                ],
            };
        };

        const okRes = await fetch(`${baseUrl}/api/v1/tables/${tableId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', ...ADMIN_AUTH_HEADER },
            body: JSON.stringify({ name: 'Meja VIP 1', is_active: false }),
        });
        const okBody = await okRes.json();
        assert.equal(okRes.status, 200);
        assert.equal(okBody.data.name, 'Meja VIP 1');
        assert.equal(okBody.data.is_active, false);

        const emptyBodyRes = await fetch(`${baseUrl}/api/v1/tables/${tableId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', ...ADMIN_AUTH_HEADER },
            body: JSON.stringify({}),
        });
        assert.equal(emptyBodyRes.status, 422);

        const badUuidRes = await fetch(`${baseUrl}/api/v1/tables/bukan-uuid`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', ...ADMIN_AUTH_HEADER },
            body: JSON.stringify({ is_active: true }),
        });
        assert.equal(badUuidRes.status, 400);

        const notFoundRes = await fetch(`${baseUrl}/api/v1/tables/550e8400-e29b-41d4-a716-446655440999`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', ...ADMIN_AUTH_HEADER },
            body: JSON.stringify({ is_active: true }),
        });
        assert.equal(notFoundRes.status, 404);
    });

    await t.test('GET /api/v1/tables/:id/qr menghasilkan JSON data URL dan PNG binary', async () => {
        const tableId = '550e8400-e29b-41d4-a716-446655440001';

        pool.query = async (sql, params) => {
            if (sql.includes('FROM users WHERE id = $1')) {
                return { rows: [TEST_ADMIN_USER] };
            }
            if (params[0] === tableId) {
                return { rows: [{ id: tableId, code: 'M01', name: 'Meja 1', is_active: true }] };
            }
            return { rows: [] };
        };

        const jsonRes = await fetch(`${baseUrl}/api/v1/tables/${tableId}/qr`, {
            headers: ADMIN_AUTH_HEADER,
        });
        const jsonBody = await jsonRes.json();
        assert.equal(jsonRes.status, 200);
        assert.equal(jsonBody.data.target_url, 'http://localhost:5173/menu?table=M01');
        assert.ok(jsonBody.data.qr_data_url.startsWith('data:image/png;base64,'));

        const pngRes = await fetch(`${baseUrl}/api/v1/tables/${tableId}/qr?format=png`, {
            headers: ADMIN_AUTH_HEADER,
        });
        const pngBuffer = Buffer.from(await pngRes.arrayBuffer());
        assert.equal(pngRes.status, 200);
        assert.equal(pngRes.headers.get('content-type'), 'image/png');
        assert.deepEqual(pngBuffer.subarray(0, 4), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

        const badFormatRes = await fetch(`${baseUrl}/api/v1/tables/${tableId}/qr?format=svg`, {
            headers: ADMIN_AUTH_HEADER,
        });
        assert.equal(badFormatRes.status, 400);

        const notFoundRes = await fetch(`${baseUrl}/api/v1/tables/550e8400-e29b-41d4-a716-446655440999/qr`, {
            headers: ADMIN_AUTH_HEADER,
        });
        assert.equal(notFoundRes.status, 404);
    });

    // =========================================================================
    // MENUS (PUBLIK & ADMIN)
    // =========================================================================
    await t.test('GET /api/v1/menus menghitung Top 5 best seller per grup & sub-kategori dengan benar', async () => {
        const sampleMenus = buildSampleMenus();
        pool.query = async () => ({ rows: sampleMenus });

        const allRes = await fetch(`${baseUrl}/api/v1/menus`);
        const allBody = await allRes.json();
        assert.equal(allRes.status, 200);
        assert.deepEqual(allBody.data.groups, {
            makanan: ['Makanan', 'Tambahan'],
            minuman: ['Minuman', 'Wedang/Minuman', 'Kopi'],
            snack: ['Snack'],
        });
        assert.equal(allBody.data.menus.length, sampleMenus.length);

        const makananBestSellers = allBody.data.menus.filter(
            (m) => ['Makanan', 'Tambahan'].includes(m.category) && m.is_best_seller,
        );
        assert.equal(makananBestSellers.length, 5);
        assert.deepEqual(
            makananBestSellers.map((m) => m.best_seller_rank),
            [1, 2, 3, 4, 5],
        );

        // Menu Kopi kedua (sold_count=90) tidak masuk Top 5 grup minuman, tapi masuk Top 5 saat sub-filter ?category=Kopi
        const kopiInAll = allBody.data.menus.find((m) => m.menu_code === 'MNU029');
        assert.equal(kopiInAll.is_best_seller, false);
        const kopiZeroSales = allBody.data.menus.find((m) => m.menu_code === 'MNU030');
        assert.equal(kopiZeroSales.is_best_seller, false);

        const kopiRes = await fetch(`${baseUrl}/api/v1/menus?category=Kopi`);
        const kopiBody = await kopiRes.json();
        assert.equal(kopiRes.status, 200);
        assert.equal(kopiBody.data.menus.length, 3);
        const kopiTarIk = kopiBody.data.menus.find((m) => m.menu_code === 'MNU029');
        assert.equal(kopiTarIk.is_best_seller, true);
        assert.equal(kopiTarIk.best_seller_rank, 2);
        // sold_count === 0 tetap tidak diberi badge best seller
        const kopiZeroFiltered = kopiBody.data.menus.find((m) => m.menu_code === 'MNU030');
        assert.equal(kopiZeroFiltered.is_best_seller, false);

        const multiCatRes = await fetch(`${baseUrl}/api/v1/menus?category=Minuman,Wedang/Minuman`);
        const multiCatBody = await multiCatRes.json();
        assert.equal(multiCatRes.status, 200);
        assert.equal(multiCatBody.data.menus.length, 4);

        const searchRes = await fetch(`${baseUrl}/api/v1/menus?search=uwuh&best_seller_only=true`);
        const searchBody = await searchRes.json();
        assert.equal(searchRes.status, 200);
        assert.equal(searchBody.data.menus.length, 2);
        assert.equal(searchBody.data.menus[0].menu_code, 'MNU024');

        const badCatRes = await fetch(`${baseUrl}/api/v1/menus?category=TidakAda`);
        assert.equal(badCatRes.status, 400);
    });

    await t.test('GET /api/v1/menus/:id mendukung pencarian dengan UUID maupun slug', async () => {
        const sampleMenus = buildSampleMenus();
        pool.query = async () => ({ rows: sampleMenus });

        const byUuidRes = await fetch(`${baseUrl}/api/v1/menus/660e8400-e29b-41d4-a716-446655440101`);
        const byUuidBody = await byUuidRes.json();
        assert.equal(byUuidRes.status, 200);
        assert.equal(byUuidBody.data.menu_code, 'MNU024');
        assert.equal(byUuidBody.data.is_best_seller, true);
        assert.equal(byUuidBody.data.best_seller_rank, 1);

        const bySlugRes = await fetch(`${baseUrl}/api/v1/menus/wedang-uwuh-bungadi`);
        const bySlugBody = await bySlugRes.json();
        assert.equal(bySlugRes.status, 200);
        assert.equal(bySlugBody.data.id, '660e8400-e29b-41d4-a716-446655440101');

        const notFoundRes = await fetch(`${baseUrl}/api/v1/menus/menu-khayalan`);
        assert.equal(notFoundRes.status, 404);
    });

    await t.test('POST /api/v1/menus membuat menu baru, auto-generate kode/slug, dan menolak input invalid', async () => {
        pool.query = async (sql, params) => {
            if (sql.includes('FROM users WHERE id = $1')) {
                return { rows: [TEST_ADMIN_USER] };
            }
            if (sql.includes('MAX(SUBSTRING(menu_code')) {
                return { rows: [{ max_num: 68 }] };
            }
            if (sql.includes('SELECT slug FROM menus')) {
                return { rows: [{ slug: 'tahu-walik' }] };
            }
            if (sql.includes('UPPER(menu_code)')) {
                return params[0] === 'MNU024' ? { rows: [{ id: 'dup' }] } : { rows: [] };
            }
            if (sql.includes('INSERT INTO menus')) {
                return {
                    rows: [
                        {
                            id: '660e8400-e29b-41d4-a716-446655440900',
                            menu_code: params[0],
                            slug: params[1],
                            name: params[2],
                            category: params[3],
                            price: params[4],
                            description: params[5],
                            image_url: params[6],
                            variants: JSON.parse(params[7]),
                            is_available: params[8],
                            portions: params[9],
                            spicy_level: params[10],
                            portion_weight: params[11],
                            is_group_friendly: params[12],
                            is_addon: params[13],
                        },
                    ],
                };
            }
            return { rows: [] };
        };

        const createRes = await fetch(`${baseUrl}/api/v1/menus`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...ADMIN_AUTH_HEADER },
            body: JSON.stringify({
                name: 'Tahu Walik',
                category: 'Snack',
                price: 14000,
                variants: ['Original', 'Pedas'],
            }),
        });
        const createBody = await createRes.json();
        assert.equal(createRes.status, 201);
        assert.equal(createBody.data.menu_code, 'MNU069');
        assert.equal(createBody.data.slug, 'tahu-walik-2');
        assert.equal(createBody.data.sold_count, 0);
        assert.equal(createBody.data.is_best_seller, false);

        const dupCodeRes = await fetch(`${baseUrl}/api/v1/menus`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...ADMIN_AUTH_HEADER },
            body: JSON.stringify({
                menu_code: 'MNU024',
                name: 'Menu Duplikat',
                category: 'Snack',
                price: 10000,
            }),
        });
        assert.equal(dupCodeRes.status, 409);

        const invalidRes = await fetch(`${baseUrl}/api/v1/menus`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...ADMIN_AUTH_HEADER },
            body: JSON.stringify({
                name: '',
                category: 'Dessert',
                price: -5000,
                image_url: 'bukan-url',
            }),
        });
        const invalidBody = await invalidRes.json();
        assert.equal(invalidRes.status, 422);
        assert.ok(invalidBody.errors.length >= 3);
    });

    await t.test('PATCH /api/v1/menus/:id, PATCH availability (plus Socket.io hook), dan DELETE /api/v1/menus/:id', async () => {
        const sampleMenus = buildSampleMenus();
        const targetMenu = sampleMenus[0];
        const emittedEvents = [];

        app.set('io', {
            emit(event, payload) {
                emittedEvents.push({ event, payload });
            },
        });

        pool.query = async (sql, params) => {
            if (sql.includes('FROM users WHERE id = $1')) {
                return { rows: [TEST_ADMIN_USER] };
            }
            if (sql.startsWith('SELECT id FROM menus WHERE id = $1')) {
                return params[0] === targetMenu.id ? { rows: [{ id: targetMenu.id }] } : { rows: [] };
            }
            if (sql.startsWith('UPDATE menus') && sql.includes('SET is_available = $1')) {
                if (params[1] !== targetMenu.id) return { rows: [] };
                targetMenu.is_available = params[0];
                return {
                    rows: [
                        {
                            id: targetMenu.id,
                            menu_code: targetMenu.menu_code,
                            name: targetMenu.name,
                            is_available: targetMenu.is_available,
                            updated_at: '2026-12-18T11:00:00.000Z',
                        },
                    ],
                };
            }
            if (sql.startsWith('UPDATE menus')) {
                targetMenu.price = params[0];
                targetMenu.image_url = params[1];
                return { rows: [{ id: targetMenu.id }] };
            }
            if (sql.startsWith('DELETE FROM menus')) {
                if (params[0] !== targetMenu.id) return { rows: [] };
                return {
                    rows: [{ id: targetMenu.id, menu_code: targetMenu.menu_code, name: targetMenu.name }],
                };
            }
            return { rows: sampleMenus };
        };

        const patchRes = await fetch(`${baseUrl}/api/v1/menus/${targetMenu.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', ...ADMIN_AUTH_HEADER },
            body: JSON.stringify({ price: 18000, image_url: '' }),
        });
        const patchBody = await patchRes.json();
        assert.equal(patchRes.status, 200);
        assert.equal(patchBody.data.price, 18000);
        assert.equal(patchBody.data.image_url, null);

        const availRes = await fetch(`${baseUrl}/api/v1/menus/${targetMenu.id}/availability`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', ...ADMIN_AUTH_HEADER },
            body: JSON.stringify({ is_available: false }),
        });
        const availBody = await availRes.json();
        assert.equal(availRes.status, 200);
        assert.equal(availBody.data.is_available, false);
        assert.equal(emittedEvents.length, 1);
        assert.equal(emittedEvents[0].event, 'menu:availability_updated');
        assert.equal(emittedEvents[0].payload.menu_id, targetMenu.id);
        assert.equal(emittedEvents[0].payload.is_available, false);

        const badAvailRes = await fetch(`${baseUrl}/api/v1/menus/${targetMenu.id}/availability`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', ...ADMIN_AUTH_HEADER },
            body: JSON.stringify({}),
        });
        assert.equal(badAvailRes.status, 422);

        const delRes = await fetch(`${baseUrl}/api/v1/menus/${targetMenu.id}`, {
            method: 'DELETE',
            headers: ADMIN_AUTH_HEADER,
        });
        const delBody = await delRes.json();
        assert.equal(delRes.status, 200);
        assert.equal(delBody.data.menu_code, targetMenu.menu_code);

        const missingDelRes = await fetch(`${baseUrl}/api/v1/menus/660e8400-e29b-41d4-a716-446655440999`, {
            method: 'DELETE',
            headers: ADMIN_AUTH_HEADER,
        });
        assert.equal(missingDelRes.status, 404);
    });
});
