const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

process.env.CORS_ORIGIN = 'http://localhost:5173';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-untuk-unit-test-bungadi-32chars';
process.env.JWT_EXPIRES_IN = '1d';

const pool = require('../src/config/db');
const app = require('../src/app');
const { signAccessToken } = require('../src/utils/jwt');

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

function buildSampleUsers() {
    const adminHash = bcrypt.hashSync('AdminRahasia123', 4);
    const kasirHash = bcrypt.hashSync('KasirRahasia123', 4);
    const dapurHash = bcrypt.hashSync('DapurRahasia123', 4);
    const inactiveHash = bcrypt.hashSync('Nonaktif123', 4);

    return [
        {
            id: '110e8400-e29b-41d4-a716-446655440001',
            username: 'admin',
            name: 'Admin BUNGADI',
            password_hash: adminHash,
            role: 'admin',
            is_active: true,
            created_at: '2026-12-18T08:00:00.000Z',
            updated_at: '2026-12-18T08:00:00.000Z',
        },
        {
            id: '110e8400-e29b-41d4-a716-446655440002',
            username: 'kasir1',
            name: 'Sari (Kasir)',
            password_hash: kasirHash,
            role: 'kasir',
            is_active: true,
            created_at: '2026-12-18T08:05:00.000Z',
            updated_at: '2026-12-18T08:05:00.000Z',
        },
        {
            id: '110e8400-e29b-41d4-a716-446655440003',
            username: 'dapur1',
            name: 'Pak Joko (Dapur)',
            password_hash: dapurHash,
            role: 'dapur',
            is_active: true,
            created_at: '2026-12-18T08:10:00.000Z',
            updated_at: '2026-12-18T08:10:00.000Z',
        },
        {
            id: '110e8400-e29b-41d4-a716-446655440004',
            username: 'kasir_lama',
            name: 'Kasir Nonaktif',
            password_hash: inactiveHash,
            role: 'kasir',
            is_active: false,
            created_at: '2026-12-18T08:15:00.000Z',
            updated_at: '2026-12-18T08:15:00.000Z',
        },
    ];
}

test('Milestone [Auth-RBAC] login JWT, bcrypt, manajemen user, dan proteksi RBAC', async (t) => {
    const { server, baseUrl } = await startTestServer();
    const originalQuery = pool.query.bind(pool);

    t.after(async () => {
        pool.query = originalQuery;
        await stopTestServer(server);
        await pool.end();
    });

    await t.test('POST /api/v1/auth/login memverifikasi bcrypt, mengeluarkan JWT, dan menolak akun salah/nonaktif', async () => {
        const users = buildSampleUsers();

        pool.query = async (sql, params) => {
            if (sql.includes('LOWER(username) = $1')) {
                const match = users.find((u) => u.username.toLowerCase() === params[0]);
                return { rows: match ? [match] : [] };
            }
            return { rows: [] };
        };

        const okRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: '  Kasir1 ', password: 'KasirRahasia123' }),
        });
        const okBody = await okRes.json();
        assert.equal(okRes.status, 200);
        assert.equal(okBody.status, 'success');
        assert.equal(okBody.data.token_type, 'Bearer');
        assert.equal(okBody.data.expires_in, '1d');
        assert.ok(typeof okBody.data.token === 'string' && okBody.data.token.length > 20);
        assert.deepEqual(okBody.data.user, {
            id: '110e8400-e29b-41d4-a716-446655440002',
            username: 'kasir1',
            name: 'Sari (Kasir)',
            role: 'kasir',
            is_active: true,
        });
        assert.equal(okBody.data.user.password_hash, undefined);

        const wrongPassRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'kasir1', password: 'PasswordSalah' }),
        });
        assert.equal(wrongPassRes.status, 401);

        const unknownUserRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'tidakada', password: 'PasswordSalah' }),
        });
        assert.equal(unknownUserRes.status, 401);

        const inactiveRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'kasir_lama', password: 'Nonaktif123' }),
        });
        assert.equal(inactiveRes.status, 403);

        const emptyRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: '', password: '' }),
        });
        const emptyBody = await emptyRes.json();
        assert.equal(emptyRes.status, 422);
        assert.ok(emptyBody.errors.length >= 2);
    });

    await t.test('GET /api/v1/auth/me memvalidasi Bearer JWT, kedaluwarsa, dan status aktif user', async () => {
        const users = buildSampleUsers();
        const kasir = users[1];
        const inactive = users[3];

        pool.query = async (sql, params) => {
            if (sql.includes('FROM users WHERE id = $1')) {
                const match = users.find((u) => u.id === params[0]);
                return { rows: match ? [match] : [] };
            }
            return { rows: [] };
        };

        const { token } = signAccessToken(kasir);
        const meRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        const meBody = await meRes.json();
        assert.equal(meRes.status, 200);
        assert.deepEqual(meBody.data, {
            id: kasir.id,
            username: 'kasir1',
            name: 'Sari (Kasir)',
            role: 'kasir',
            is_active: true,
        });
        assert.equal(meBody.data.password_hash, undefined);

        const noAuthRes = await fetch(`${baseUrl}/api/v1/auth/me`);
        assert.equal(noAuthRes.status, 401);

        const badSchemeRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
            headers: { Authorization: `Basic ${token}` },
        });
        assert.equal(badSchemeRes.status, 401);

        const invalidTokenRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
            headers: { Authorization: 'Bearer token.palsu.sekali' },
        });
        assert.equal(invalidTokenRes.status, 401);

        const expiredToken = jwt.sign(
            { sub: kasir.id, username: kasir.username, role: kasir.role },
            process.env.JWT_SECRET,
            { expiresIn: -10 },
        );
        const expiredRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
            headers: { Authorization: `Bearer ${expiredToken}` },
        });
        assert.equal(expiredRes.status, 401);

        const { token: inactiveToken } = signAccessToken(inactive);
        const deactivatedRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
            headers: { Authorization: `Bearer ${inactiveToken}` },
        });
        assert.equal(deactivatedRes.status, 403);
    });

    await t.test('Endpoint /api/v1/users hanya dapat diakses admin dan mendukung list, create, serta update', async () => {
        const users = buildSampleUsers();
        const admin = users[0];
        const kasir = users[1];
        const dapur = users[2];

        const { token: adminToken } = signAccessToken(admin);
        const { token: kasirToken } = signAccessToken(kasir);
        const { token: dapurToken } = signAccessToken(dapur);

        let insertedPasswordHash = null;
        let updatedPasswordHash = null;

        pool.query = async (sql, params) => {
            if (sql.includes('FROM users WHERE id = $1')) {
                const match = users.find((u) => u.id === params[0]);
                return { rows: match ? [match] : [] };
            }
            if (sql.includes('FROM users') && sql.includes('ORDER BY created_at')) {
                let filtered = [...users];
                if (sql.includes('role = $')) {
                    filtered = filtered.filter((u) => u.role === params[0]);
                }
                return { rows: filtered };
            }
            if (sql.includes('LOWER(username) = $1')) {
                const match = users.find((u) => u.username.toLowerCase() === params[0]);
                return { rows: match ? [match] : [] };
            }
            if (sql.startsWith('INSERT INTO users')) {
                insertedPasswordHash = params[2];
                const newUser = {
                    id: '110e8400-e29b-41d4-a716-446655440099',
                    username: params[0],
                    name: params[1],
                    password_hash: params[2],
                    role: params[3],
                    is_active: params[4],
                    created_at: '2026-12-18T12:00:00.000Z',
                    updated_at: '2026-12-18T12:00:00.000Z',
                };
                users.push(newUser);
                return { rows: [newUser] };
            }
            if (sql.startsWith('UPDATE users')) {
                const targetId = params[params.length - 1];
                const target = users.find((u) => u.id === targetId);
                if (!target) return { rows: [] };
                updatedPasswordHash = params[2];
                target.name = params[0];
                target.is_active = params[1];
                target.password_hash = params[2];
                target.updated_at = '2026-12-18T12:30:00.000Z';
                return { rows: [target] };
            }
            return { rows: [] };
        };

        // Non-admin ditolak 403, tanpa token ditolak 401
        const unauthRes = await fetch(`${baseUrl}/api/v1/users`);
        assert.equal(unauthRes.status, 401);

        const kasirRes = await fetch(`${baseUrl}/api/v1/users`, {
            headers: { Authorization: `Bearer ${kasirToken}` },
        });
        assert.equal(kasirRes.status, 403);

        const dapurCreateRes = await fetch(`${baseUrl}/api/v1/users`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${dapurToken}`,
            },
            body: JSON.stringify({
                username: 'stafbaru',
                name: 'Staf Baru',
                password: 'Password123',
                role: 'kasir',
            }),
        });
        assert.equal(dapurCreateRes.status, 403);

        // GET /users oleh admin
        const listRes = await fetch(`${baseUrl}/api/v1/users?role=kasir`, {
            headers: { Authorization: `Bearer ${adminToken}` },
        });
        const listBody = await listRes.json();
        assert.equal(listRes.status, 200);
        assert.equal(listBody.data.users.length, 2);
        assert.equal(listBody.data.users[0].password_hash, undefined);

        const badRoleQuery = await fetch(`${baseUrl}/api/v1/users?role=superadmin`, {
            headers: { Authorization: `Bearer ${adminToken}` },
        });
        assert.equal(badRoleQuery.status, 400);

        // POST /users oleh admin
        const createRes = await fetch(`${baseUrl}/api/v1/users`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
                username: 'Dapur_2',
                name: 'Ibu Ani (Dapur)',
                password: 'PasswordAman123',
                role: 'dapur',
            }),
        });
        const createBody = await createRes.json();
        assert.equal(createRes.status, 201);
        assert.equal(createBody.data.username, 'dapur_2');
        assert.equal(createBody.data.password_hash, undefined);
        assert.ok(insertedPasswordHash && (await bcrypt.compare('PasswordAman123', insertedPasswordHash)));

        // Duplikat username -> 409
        const dupRes = await fetch(`${baseUrl}/api/v1/users`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
                username: 'kasir1',
                name: 'Duplikat',
                password: 'PasswordAman123',
                role: 'kasir',
            }),
        });
        assert.equal(dupRes.status, 409);

        // Input invalid -> 422
        const invalidCreateRes = await fetch(`${baseUrl}/api/v1/users`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
                username: 'ab',
                name: 'A',
                password: '123',
                role: 'owner',
            }),
        });
        const invalidCreateBody = await invalidCreateRes.json();
        assert.equal(invalidCreateRes.status, 422);
        assert.ok(invalidCreateBody.errors.length >= 4);

        // PATCH /users/:id -> admin tidak boleh nonaktifkan dirinya sendiri
        const selfDeactivateRes = await fetch(`${baseUrl}/api/v1/users/${admin.id}`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({ is_active: false }),
        });
        assert.equal(selfDeactivateRes.status, 400);

        const selfRoleRes = await fetch(`${baseUrl}/api/v1/users/${admin.id}`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({ role: 'kasir' }),
        });
        assert.equal(selfRoleRes.status, 400);

        // PATCH /users/:id -> sukses update nama, status, dan reset password
        const updateRes = await fetch(`${baseUrl}/api/v1/users/${kasir.id}`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
                name: 'Sari (Kasir Senior)',
                is_active: false,
                password: 'PasswordBaru456',
            }),
        });
        const updateBody = await updateRes.json();
        assert.equal(updateRes.status, 200);
        assert.equal(updateBody.data.name, 'Sari (Kasir Senior)');
        assert.equal(updateBody.data.is_active, false);
        assert.equal(updateBody.data.password_hash, undefined);
        assert.ok(updatedPasswordHash && (await bcrypt.compare('PasswordBaru456', updatedPasswordHash)));

        // PATCH kosong -> 422, tidak ditemukan -> 404
        const emptyPatchRes = await fetch(`${baseUrl}/api/v1/users/${dapur.id}`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({}),
        });
        assert.equal(emptyPatchRes.status, 422);

        const missingPatchRes = await fetch(`${baseUrl}/api/v1/users/110e8400-e29b-41d4-a716-446655440999`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({ name: 'Ghost' }),
        });
        assert.equal(missingPatchRes.status, 404);
    });

    await t.test('Proteksi RBAC pada endpoint menus dan tables bekerja sesuai hak akses', async () => {
        const users = buildSampleUsers();
        const kasir = users[1];
        const dapur = users[2];

        const { token: kasirToken } = signAccessToken(kasir);
        const { token: dapurToken } = signAccessToken(dapur);

        pool.query = async (sql, params) => {
            if (sql.includes('FROM users WHERE id = $1')) {
                const match = users.find((u) => u.id === params[0]);
                return { rows: match ? [match] : [] };
            }
            if (sql.includes('FROM tables') && sql.includes('ORDER BY code')) {
                return {
                    rows: [
                        {
                            id: '550e8400-e29b-41d4-a716-446655440001',
                            code: 'M01',
                            name: 'Meja 1',
                            is_active: true,
                        },
                    ],
                };
            }
            return { rows: [] };
        };

        // Route admin menus menolak tanpa token (401) dan non-admin (403)
        const menuNoAuth = await fetch(`${baseUrl}/api/v1/menus`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Test', category: 'Snack', price: 10000 }),
        });
        assert.equal(menuNoAuth.status, 401);

        const menuKasir = await fetch(`${baseUrl}/api/v1/menus`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${kasirToken}`,
            },
            body: JSON.stringify({ name: 'Test', category: 'Snack', price: 10000 }),
        });
        assert.equal(menuKasir.status, 403);

        const availDapur = await fetch(`${baseUrl}/api/v1/menus/660e8400-e29b-41d4-a716-446655440001/availability`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${dapurToken}`,
            },
            body: JSON.stringify({ is_available: false }),
        });
        assert.equal(availDapur.status, 403);

        // GET /tables: kasir boleh (200), dapur ditolak (403), publik ditolak (401)
        const tablesNoAuth = await fetch(`${baseUrl}/api/v1/tables`);
        assert.equal(tablesNoAuth.status, 401);

        const tablesDapur = await fetch(`${baseUrl}/api/v1/tables`, {
            headers: { Authorization: `Bearer ${dapurToken}` },
        });
        assert.equal(tablesDapur.status, 403);

        const tablesKasir = await fetch(`${baseUrl}/api/v1/tables`, {
            headers: { Authorization: `Bearer ${kasirToken}` },
        });
        assert.equal(tablesKasir.status, 200);

        // POST /tables dan GET /tables/:id/qr: kasir ditolak (403)
        const createTableKasir = await fetch(`${baseUrl}/api/v1/tables`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${kasirToken}`,
            },
            body: JSON.stringify({ code: 'M20', name: 'Meja 20' }),
        });
        assert.equal(createTableKasir.status, 403);

        const qrKasir = await fetch(`${baseUrl}/api/v1/tables/550e8400-e29b-41d4-a716-446655440001/qr`, {
            headers: { Authorization: `Bearer ${kasirToken}` },
        });
        assert.equal(qrKasir.status, 403);
    });
});
