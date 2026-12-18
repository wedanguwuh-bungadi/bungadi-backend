const bcrypt = require('bcrypt');
const pool = require('../config/db');
const AppError = require('../utils/app-error');
const { signAccessToken } = require('../utils/jwt');
const { formatUser } = require('./user-service');

/**
 * Memverifikasi kredensial staf dan menghasilkan JWT akses beserta profil user.
 */
async function login({ username, password }) {
    const normalizedUsername = username.trim().toLowerCase();
    const result = await pool.query(
        `SELECT id, username, name, password_hash, role, is_active
         FROM users
         WHERE LOWER(username) = $1
         LIMIT 1`,
        [normalizedUsername],
    );

    if (result.rows.length === 0) {
        throw new AppError('Username atau password salah.', 401);
    }

    const user = result.rows[0];
    const isPasswordValid = await bcrypt.compare(password, user.password_hash);
    if (!isPasswordValid) {
        throw new AppError('Username atau password salah.', 401);
    }

    if (!user.is_active) {
        throw new AppError('Akun Anda sedang dinonaktifkan. Hubungi admin.', 403);
    }

    const { token, expiresIn } = signAccessToken(user);

    return {
        token,
        token_type: 'Bearer',
        expires_in: expiresIn,
        user: formatUser(user),
    };
}

module.exports = {
    login,
};
