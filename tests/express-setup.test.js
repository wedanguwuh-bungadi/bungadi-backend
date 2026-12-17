const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

process.env.CORS_ORIGIN = 'http://localhost:5173';

const pool = require('../src/config/db');
const app = require('../src/app');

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

test('Express setup & health endpoint', async (t) => {
    const { server, baseUrl } = await startTestServer();
    const originalQuery = pool.query.bind(pool);

    t.after(async () => {
        pool.query = originalQuery;
        await stopTestServer(server);
        await pool.end();
    });

    await t.test('GET /api/v1/health mengembalikan 200 saat DB terhubung', async () => {
        pool.query = async () => ({ rows: [{ '?column?': 1 }] });

        const res = await fetch(`${baseUrl}/api/v1/health`);
        const body = await res.json();

        assert.equal(res.status, 200);
        assert.equal(body.status, 'success');
        assert.equal(body.message, 'Server dan database berjalan normal.');
        assert.equal(body.data.service, 'bungadi-backend');
        assert.equal(body.data.database, 'connected');
        assert.equal(typeof body.data.uptime_seconds, 'number');
        assert.ok(!Number.isNaN(Date.parse(body.data.timestamp)));
    });

    await t.test('GET /api/v1/health mengembalikan 503 saat DB terputus', async () => {
        pool.query = async () => {
            throw new Error('ECONNREFUSED');
        };

        const res = await fetch(`${baseUrl}/api/v1/health`);
        const body = await res.json();

        assert.equal(res.status, 503);
        assert.deepEqual(body, {
            status: 'error',
            message: 'Koneksi database terputus.',
        });
    });

    await t.test('Route tidak dikenal mengembalikan 404 dengan format fail', async () => {
        const res = await fetch(`${baseUrl}/api/v1/tidak-terdaftar`);
        const body = await res.json();

        assert.equal(res.status, 404);
        assert.equal(body.status, 'fail');
        assert.match(body.message, /tidak ditemukan/i);
    });

    await t.test('JSON body rusak mengembalikan 400 tanpa membocorkan stack trace', async () => {
        const res = await fetch(`${baseUrl}/api/v1/health`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{"rusak":',
        });
        const body = await res.json();

        assert.equal(res.status, 400);
        assert.equal(body.status, 'fail');
        assert.equal(body.message, 'Format JSON pada body request tidak valid.');
        assert.equal(body.stack, undefined);
    });

    await t.test('CORS mengizinkan origin terdaftar dan memblokir origin asing', async () => {
        pool.query = async () => ({ rows: [{ '?column?': 1 }] });

        const allowedRes = await fetch(`${baseUrl}/api/v1/health`, {
            headers: { Origin: 'http://localhost:5173' },
        });
        assert.equal(allowedRes.headers.get('access-control-allow-origin'), 'http://localhost:5173');

        const blockedRes = await fetch(`${baseUrl}/api/v1/health`, {
            headers: { Origin: 'https://evil.example' },
        });
        assert.equal(blockedRes.headers.get('access-control-allow-origin'), null);
    });
});
