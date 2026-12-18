const menuService = require('../services/menu-service');
const { sendSuccess } = require('../utils/response');

async function getMenus(req, res, next) {
    try {
        const filters = req.validated?.query || {};
        const data = await menuService.listMenus(filters);

        return sendSuccess(res, {
            message: 'Daftar menu berhasil diambil.',
            data,
        });
    } catch (err) {
        return next(err);
    }
}

async function getMenuDetail(req, res, next) {
    try {
        const menu = await menuService.getMenuByIdOrSlug(req.params.id);

        return sendSuccess(res, {
            message: 'Detail menu berhasil diambil.',
            data: menu,
        });
    } catch (err) {
        return next(err);
    }
}

async function createMenu(req, res, next) {
    try {
        const payload = req.validated?.body || req.body;
        const menu = await menuService.createMenu(payload);

        return sendSuccess(res, {
            statusCode: 201,
            message: 'Menu berhasil ditambahkan.',
            data: menu,
        });
    } catch (err) {
        return next(err);
    }
}

async function updateMenu(req, res, next) {
    try {
        const { id } = req.validated?.params || req.params;
        const payload = req.validated?.body || req.body;
        const menu = await menuService.updateMenu(id, payload);

        return sendSuccess(res, {
            message: 'Menu berhasil diperbarui.',
            data: menu,
        });
    } catch (err) {
        return next(err);
    }
}

async function updateMenuAvailability(req, res, next) {
    try {
        const { id } = req.validated?.params || req.params;
        const { is_available: isAvailable } = req.validated?.body || req.body;
        const { menu, socketPayload } = await menuService.updateMenuAvailability(id, isAvailable);

        const io = req.app.get('io');
        if (io) {
            io.emit('menu:availability_updated', socketPayload);
        }

        return sendSuccess(res, {
            message: 'Ketersediaan menu berhasil diperbarui.',
            data: menu,
        });
    } catch (err) {
        return next(err);
    }
}

async function deleteMenu(req, res, next) {
    try {
        const { id } = req.validated?.params || req.params;
        const deleted = await menuService.deleteMenu(id);

        return sendSuccess(res, {
            message: 'Menu berhasil dihapus.',
            data: deleted,
        });
    } catch (err) {
        return next(err);
    }
}

module.exports = {
    getMenus,
    getMenuDetail,
    createMenu,
    updateMenu,
    updateMenuAvailability,
    deleteMenu,
};
