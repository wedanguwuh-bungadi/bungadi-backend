const AppError = require('../utils/app-error');

const POSTGRES_ERROR_MAP = {
    23505: { statusCode: 409, message: 'Data sudah terdaftar atau duplikat.' },
    '22P02': { statusCode: 400, message: 'Format parameter atau ID tidak valid.' },
    23503: { statusCode: 400, message: 'Referensi data terkait tidak valid.' },
};

/**
 * Normalisasi berbagai jenis error menjadi payload envelope standar API_CONTRACT.md.
 */
function normalizeError(err) {
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
        return {
            statusCode: 400,
            status: 'fail',
            message: 'Format JSON pada body request tidak valid.',
        };
    }

    if (err.isJoi && Array.isArray(err.details)) {
        return {
            statusCode: 422,
            status: 'fail',
            message: 'Validasi input gagal.',
            errors: err.details.map((detail) => ({
                field: detail.path.join('.'),
                message: detail.message,
            })),
        };
    }

    if (err.code && POSTGRES_ERROR_MAP[err.code]) {
        const mapped = POSTGRES_ERROR_MAP[err.code];
        return {
            statusCode: mapped.statusCode,
            status: 'fail',
            message: mapped.message,
        };
    }

    if (err instanceof AppError || (err.isOperational && err.statusCode)) {
        const statusCode = err.statusCode || 500;
        return {
            statusCode,
            status: err.status || (String(statusCode).startsWith('4') ? 'fail' : 'error'),
            message: err.message,
            errors: err.errors,
        };
    }

    return {
        statusCode: 500,
        status: 'error',
        message: 'Terjadi kesalahan pada server. Silakan coba beberapa saat lagi.',
    };
}

/**
 * Middleware penanganan error global Express (jangan membocorkan detail internal pada 5xx).
 */
function errorHandler(err, _req, res, _next) {
    const normalized = normalizeError(err);

    if (normalized.statusCode >= 500) {
        if (err.isOperational) {
            console.error(`[ERROR ${normalized.statusCode}]`, normalized.message);
        } else {
            console.error('[ERROR]', err);
        }
    }

    const body = {
        status: normalized.status,
        message: normalized.message,
    };

    if (normalized.errors) {
        body.errors = normalized.errors;
    }

    return res.status(normalized.statusCode).json(body);
}

module.exports = errorHandler;
