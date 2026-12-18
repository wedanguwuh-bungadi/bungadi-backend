const userService = require('../services/user-service');
const { sendSuccess } = require('../utils/response');

async function getUsers(req, res, next) {
    try {
        const filters = req.validated?.query || {};
        const data = await userService.listUsers(filters);

        return sendSuccess(res, {
            message: 'Daftar akun staf berhasil diambil.',
            data,
        });
    } catch (err) {
        return next(err);
    }
}

async function createUser(req, res, next) {
    try {
        const payload = req.validated?.body || req.body;
        const user = await userService.createUser(payload);

        return sendSuccess(res, {
            statusCode: 201,
            message: 'Akun staf berhasil dibuat.',
            data: user,
        });
    } catch (err) {
        return next(err);
    }
}

async function updateUser(req, res, next) {
    try {
        const { id } = req.validated?.params || req.params;
        const payload = req.validated?.body || req.body;
        const user = await userService.updateUser(id, payload, req.user?.id || null);

        return sendSuccess(res, {
            message: 'Akun staf berhasil diperbarui.',
            data: user,
        });
    } catch (err) {
        return next(err);
    }
}

module.exports = {
    getUsers,
    createUser,
    updateUser,
};
