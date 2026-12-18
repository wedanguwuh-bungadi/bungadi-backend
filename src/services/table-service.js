const QRCode = require('qrcode');
const pool = require('../config/db');
const AppError = require('../utils/app-error');

function formatTableRow(row) {
    return {
        id: row.id,
        code: row.code,
        name: row.name,
        is_active: Boolean(row.is_active),
        created_at: row.created_at,
        updated_at: row.updated_at,
    };
}

function buildTableMenuUrl(code) {
    const baseUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '');
    return `${baseUrl}/menu?table=${encodeURIComponent(code)}`;
}

/**
 * Memvalidasi kode meja dari hasil scan QR pelanggan (case-insensitive).
 */
async function validateTableByCode(code) {
    const normalizedCode = String(code || '').trim().toUpperCase();
    const result = await pool.query(
        'SELECT id, code, name, is_active FROM tables WHERE UPPER(code) = $1 LIMIT 1',
        [normalizedCode],
    );

    if (result.rows.length === 0) {
        throw new AppError('Meja dengan kode tersebut tidak ditemukan.', 404);
    }

    const table = result.rows[0];
    if (!table.is_active) {
        throw new AppError('Meja sedang tidak aktif dan tidak dapat menerima pesanan.', 400);
    }

    return {
        id: table.id,
        code: table.code,
        name: table.name,
        is_active: Boolean(table.is_active),
    };
}

/**
 * Mengambil seluruh daftar meja beserta status aktifnya.
 */
async function listTables(filters = {}) {
    const conditions = [];
    const values = [];

    if (typeof filters.is_active === 'boolean') {
        values.push(filters.is_active);
        conditions.push(`is_active = $${values.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await pool.query(
        `SELECT id, code, name, is_active, created_at, updated_at
         FROM tables
         ${whereClause}
         ORDER BY code ASC`,
        values,
    );

    return {
        tables: result.rows.map(formatTableRow),
    };
}

/**
 * Menambahkan meja baru (kode dinormalkan ke huruf besar & dicegah duplikat).
 */
async function createTable({ code, name, is_active = true }) {
    const normalizedCode = code.trim().toUpperCase();
    const existing = await pool.query(
        'SELECT id FROM tables WHERE UPPER(code) = $1 LIMIT 1',
        [normalizedCode],
    );

    if (existing.rows.length > 0) {
        throw new AppError('Kode meja sudah terdaftar.', 409);
    }

    const result = await pool.query(
        `INSERT INTO tables (code, name, is_active)
         VALUES ($1, $2, $3)
         RETURNING id, code, name, is_active, created_at, updated_at`,
        [normalizedCode, name.trim(), is_active],
    );

    return formatTableRow(result.rows[0]);
}

/**
 * Memperbarui nama atau status aktif meja berdasarkan UUID id.
 */
async function updateTable(id, payload) {
    const existing = await pool.query('SELECT id FROM tables WHERE id = $1 LIMIT 1', [id]);
    if (existing.rows.length === 0) {
        throw new AppError('Meja tidak ditemukan.', 404);
    }

    const updates = [];
    const values = [];

    if (Object.prototype.hasOwnProperty.call(payload, 'name')) {
        values.push(payload.name.trim());
        updates.push(`name = $${values.length}`);
    }
    if (Object.prototype.hasOwnProperty.call(payload, 'is_active')) {
        values.push(payload.is_active);
        updates.push(`is_active = $${values.length}`);
    }

    values.push(id);
    const result = await pool.query(
        `UPDATE tables
         SET ${updates.join(', ')}
         WHERE id = $${values.length}
         RETURNING id, code, name, is_active, created_at, updated_at`,
        values,
    );

    return formatTableRow(result.rows[0]);
}

/**
 * Membuat QR Code untuk meja menuju URL halaman menu pelanggan.
 */
async function generateTableQr(id, format = 'json') {
    const result = await pool.query(
        'SELECT id, code, name, is_active FROM tables WHERE id = $1 LIMIT 1',
        [id],
    );

    if (result.rows.length === 0) {
        throw new AppError('Meja tidak ditemukan.', 404);
    }

    const table = result.rows[0];
    const targetUrl = buildTableMenuUrl(table.code);
    const qrOptions = { width: 400, margin: 2 };

    if (format === 'png') {
        const buffer = await QRCode.toBuffer(targetUrl, { ...qrOptions, type: 'png' });
        return {
            format: 'png',
            tableCode: table.code,
            buffer,
        };
    }

    const qrDataUrl = await QRCode.toDataURL(targetUrl, qrOptions);
    return {
        format: 'json',
        payload: {
            table: {
                id: table.id,
                code: table.code,
                name: table.name,
                is_active: Boolean(table.is_active),
            },
            target_url: targetUrl,
            qr_data_url: qrDataUrl,
        },
    };
}

module.exports = {
    validateTableByCode,
    listTables,
    createTable,
    updateTable,
    generateTableQr,
};
