const jwt = require('jsonwebtoken');
const AppError = require('./app-error');

function getJwtSecret() {
    const secret = process.env.JWT_SECRET;
    if (!secret || !secret.trim()) {
        throw new AppError('Konfigurasi JWT_SECRET belum tersedia di server.', 500);
    }
    return secret;
}

function getJwtExpiresIn() {
    return (process.env.JWT_EXPIRES_IN || '1d').trim();
}

/**
 * Membuat JWT akses untuk staf terautentikasi.
 */
function signAccessToken(user) {
    const expiresIn = getJwtExpiresIn();
    const token = jwt.sign(
        {
            sub: user.id,
            username: user.username,
            role: user.role,
        },
        getJwtSecret(),
        { expiresIn },
    );

    return { token, expiresIn };
}

/**
 * Memverifikasi JWT akses dan memetakan error token menjadi 401 Unauthorized.
 */
function verifyAccessToken(token) {
    try {
        return jwt.verify(token, getJwtSecret());
    } catch (err) {
        if (err.name === 'TokenExpiredError') {
            throw new AppError('Sesi login telah kedaluwarsa. Silakan login kembali.', 401);
        }
        if (err.name === 'JsonWebTokenError' || err.name === 'NotBeforeError') {
            throw new AppError('Token autentikasi tidak valid.', 401);
        }
        throw err;
    }
}

module.exports = {
    getJwtExpiresIn,
    signAccessToken,
    verifyAccessToken,
};
