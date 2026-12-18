const authService = require('../services/auth-service');
const { sendSuccess } = require('../utils/response');

async function login(req, res, next) {
    try {
        const payload = req.validated?.body || req.body;
        const data = await authService.login(payload);

        return sendSuccess(res, {
            message: 'Login berhasil.',
            data,
        });
    } catch (err) {
        return next(err);
    }
}

async function getMe(req, res, next) {
    try {
        return sendSuccess(res, {
            message: 'Profil pengguna berhasil diambil.',
            data: req.user,
        });
    } catch (err) {
        return next(err);
    }
}

module.exports = {
    login,
    getMe,
};
