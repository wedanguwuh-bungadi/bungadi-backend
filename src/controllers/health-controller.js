const pool = require('../config/db');
const AppError = require('../utils/app-error');
const { sendSuccess } = require('../utils/response');

/**
 * Mengecek kesiapan server Express dan koneksi PostgreSQL.
 */
async function getHealth(_req, res, next) {
    try {
        await pool.query('SELECT 1');

        return sendSuccess(res, {
            message: 'Server dan database berjalan normal.',
            data: {
                service: 'bungadi-backend',
                database: 'connected',
                uptime_seconds: Number(process.uptime().toFixed(2)),
                timestamp: new Date().toISOString(),
            },
        });
    } catch (_err) {
        return next(new AppError('Koneksi database terputus.', 503));
    }
}

module.exports = {
    getHealth,
};
