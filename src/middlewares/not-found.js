const AppError = require('../utils/app-error');

/**
 * Middleware fallback ketika route yang diminta tidak terdaftar.
 */
function notFound(req, _res, next) {
    next(new AppError(`Endpoint ${req.method} ${req.originalUrl} tidak ditemukan.`, 404));
}

module.exports = notFound;
