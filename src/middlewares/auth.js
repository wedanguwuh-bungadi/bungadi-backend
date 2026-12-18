const pool = require('../config/db');
const AppError = require('../utils/app-error');
const { verifyAccessToken } = require('../utils/jwt');
const { isValidUuid } = require('../validators/common-validator');
const { formatUser } = require('../services/user-service');

function extractBearerToken(authHeader) {
    if (typeof authHeader !== 'string') {
        return null;
    }

    const parts = authHeader.trim().split(/\s+/);
    if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer' || !parts[1]) {
        return null;
    }

    return parts[1];
}

/**
 * Memverifikasi JWT Bearer dan memuat profil staf aktif dari database ke req.user.
 */
async function authenticate(req, _res, next) {
    try {
        const token = extractBearerToken(req.headers.authorization);
        if (!token) {
            throw new AppError('Token autentikasi tidak ditemukan atau format Bearer tidak valid.', 401);
        }

        const payload = verifyAccessToken(token);
        if (!payload?.sub || !isValidUuid(payload.sub)) {
            throw new AppError('Token autentikasi tidak valid.', 401);
        }

        const result = await pool.query(
            'SELECT id, username, name, role, is_active FROM users WHERE id = $1 LIMIT 1',
            [payload.sub],
        );

        if (result.rows.length === 0) {
            throw new AppError('Sesi autentikasi tidak valid.', 401);
        }

        const user = result.rows[0];
        if (!user.is_active) {
            throw new AppError('Akun Anda sedang dinonaktifkan. Hubungi admin.', 403);
        }

        req.user = formatUser(user);
        return next();
    } catch (err) {
        return next(err);
    }
}

/**
 * Membatasi akses endpoint hanya untuk role staf tertentu.
 */
function authorize(...allowedRoles) {
    return (req, _res, next) => {
        if (!req.user) {
            return next(new AppError('Autentikasi diperlukan.', 401));
        }

        if (!allowedRoles.includes(req.user.role)) {
            return next(new AppError('Anda tidak memiliki izin untuk mengakses fitur ini.', 403));
        }

        return next();
    };
}

module.exports = {
    authenticate,
    authorize,
};
