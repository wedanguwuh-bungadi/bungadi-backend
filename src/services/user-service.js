const bcrypt = require('bcrypt');
const pool = require('../config/db');
const AppError = require('../utils/app-error');
const { BCRYPT_SALT_ROUNDS } = require('../constants/auth');

/**
 * Memformat baris user DB menjadi objek aman tanpa password_hash.
 */
function formatUser(row, { includeTimestamps = false } = {}) {
    const formatted = {
        id: row.id,
        username: row.username,
        name: row.name,
        role: row.role,
        is_active: Boolean(row.is_active),
    };

    if (includeTimestamps) {
        formatted.created_at = row.created_at;
        formatted.updated_at = row.updated_at;
    }

    return formatted;
}

/**
 * Mengambil seluruh daftar akun staf dengan filter opsional role, is_active, atau search.
 */
async function listUsers(filters = {}) {
    const conditions = [];
    const values = [];

    if (filters.role) {
        values.push(filters.role);
        conditions.push(`role = $${values.length}`);
    }

    if (typeof filters.is_active === 'boolean') {
        values.push(filters.is_active);
        conditions.push(`is_active = $${values.length}`);
    }

    if (filters.search) {
        values.push(`%${filters.search}%`);
        conditions.push(`(username ILIKE $${values.length} OR name ILIKE $${values.length})`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await pool.query(
        `SELECT id, username, name, role, is_active, created_at, updated_at
         FROM users
         ${whereClause}
         ORDER BY created_at ASC, username ASC`,
        values,
    );

    return {
        users: result.rows.map((row) => formatUser(row, { includeTimestamps: true })),
    };
}

/**
 * Membuat akun staf baru oleh admin (password di-hash dengan bcrypt).
 */
async function createUser({ username, name, password, role, is_active = true }) {
    const normalizedUsername = username.trim().toLowerCase();
    const existing = await pool.query(
        'SELECT id FROM users WHERE LOWER(username) = $1 LIMIT 1',
        [normalizedUsername],
    );

    if (existing.rows.length > 0) {
        throw new AppError('Username sudah digunakan.', 409);
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_SALT_ROUNDS);
    const result = await pool.query(
        `INSERT INTO users (username, name, password_hash, role, is_active)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, username, name, role, is_active, created_at, updated_at`,
        [normalizedUsername, name.trim(), passwordHash, role, is_active],
    );

    return formatUser(result.rows[0], { includeTimestamps: true });
}

/**
 * Memperbarui profil, role, status aktif, atau mereset password akun staf.
 */
async function updateUser(id, payload, actorUserId = null) {
    const existing = await pool.query(
        'SELECT id, username, name, role, is_active FROM users WHERE id = $1 LIMIT 1',
        [id],
    );

    if (existing.rows.length === 0) {
        throw new AppError('Akun staf tidak ditemukan.', 404);
    }

    const targetUser = existing.rows[0];
    if (actorUserId && id === actorUserId) {
        if (Object.prototype.hasOwnProperty.call(payload, 'is_active') && payload.is_active === false) {
            throw new AppError('Admin tidak dapat menonaktifkan akunnya sendiri.', 400);
        }
        if (Object.prototype.hasOwnProperty.call(payload, 'role') && payload.role !== targetUser.role) {
            throw new AppError('Admin tidak dapat mengubah role akunnya sendiri.', 400);
        }
    }

    const updates = [];
    const values = [];

    if (Object.prototype.hasOwnProperty.call(payload, 'name')) {
        values.push(payload.name.trim());
        updates.push(`name = $${values.length}`);
    }
    if (Object.prototype.hasOwnProperty.call(payload, 'role')) {
        values.push(payload.role);
        updates.push(`role = $${values.length}`);
    }
    if (Object.prototype.hasOwnProperty.call(payload, 'is_active')) {
        values.push(payload.is_active);
        updates.push(`is_active = $${values.length}`);
    }
    if (Object.prototype.hasOwnProperty.call(payload, 'password')) {
        const passwordHash = await bcrypt.hash(payload.password, BCRYPT_SALT_ROUNDS);
        values.push(passwordHash);
        updates.push(`password_hash = $${values.length}`);
    }

    if (updates.length === 0) {
        throw new AppError('Minimal satu field user harus diperbarui.', 422);
    }

    values.push(id);
    const result = await pool.query(
        `UPDATE users
         SET ${updates.join(', ')}
         WHERE id = $${values.length}
         RETURNING id, username, name, role, is_active, created_at, updated_at`,
        values,
    );

    return formatUser(result.rows[0], { includeTimestamps: true });
}

module.exports = {
    formatUser,
    listUsers,
    createUser,
    updateUser,
};
