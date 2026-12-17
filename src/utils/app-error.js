/**
 * Error aplikasi terstruktur untuk error operasional yang aman dikirim ke klien.
 */
class AppError extends Error {
    constructor(message, statusCode = 500, errors = undefined) {
        super(message);
        this.statusCode = statusCode;
        this.status = String(statusCode).startsWith('4') ? 'fail' : 'error';
        this.errors = errors;
        this.isOperational = true;
        Error.captureStackTrace(this, this.constructor);
    }
}

module.exports = AppError;
