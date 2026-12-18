const analyticsService = require('../services/analytics-service');
const { sendSuccess } = require('../utils/response');

async function getSummary(req, res, next) {
    try {
        const filters = req.validated?.query || {};
        const data = await analyticsService.getAnalyticsSummary(filters);

        return sendSuccess(res, {
            message: 'Ringkasan penjualan berhasil diambil.',
            data,
        });
    } catch (err) {
        return next(err);
    }
}

async function getTopMenus(req, res, next) {
    try {
        const filters = req.validated?.query || {};
        const data = await analyticsService.getTopMenus(filters);

        return sendSuccess(res, {
            message: 'Menu terlaris berhasil diambil.',
            data,
        });
    } catch (err) {
        return next(err);
    }
}

async function getBusyHours(req, res, next) {
    try {
        const filters = req.validated?.query || {};
        const data = await analyticsService.getBusyHours(filters);

        return sendSuccess(res, {
            message: 'Analisis jam ramai berhasil diambil.',
            data,
        });
    } catch (err) {
        return next(err);
    }
}

module.exports = {
    getSummary,
    getTopMenus,
    getBusyHours,
};
