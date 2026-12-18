const aiService = require('../services/ai-service');
const { sendSuccess } = require('../utils/response');

async function consultAssistant(req, res, next) {
    try {
        const payload = req.validated?.body || {};
        const data = await aiService.consultAssistant(payload);

        return sendSuccess(res, {
            message: 'Rekomendasi menu berhasil dibuat.',
            data,
        });
    } catch (err) {
        return next(err);
    }
}

async function getTopMenusPrediction(req, res, next) {
    try {
        const query = req.validated?.query || {};
        const data = await aiService.getTopMenusPrediction(query);

        return sendSuccess(res, {
            message: 'Prediksi menu laris berhasil diambil.',
            data,
        });
    } catch (err) {
        return next(err);
    }
}

async function getBusyHoursPrediction(req, res, next) {
    try {
        const query = req.validated?.query || {};
        const data = await aiService.getBusyHoursPrediction(query);

        return sendSuccess(res, {
            message: 'Prediksi jam ramai berhasil diambil.',
            data,
        });
    } catch (err) {
        return next(err);
    }
}

async function getAssistantHistory(req, res, next) {
    try {
        const query = req.validated?.query || {};
        const data = await aiService.getAssistantHistory(query);

        return sendSuccess(res, {
            message: 'Riwayat Asisten Menu AI berhasil diambil.',
            data,
        });
    } catch (err) {
        return next(err);
    }
}

module.exports = {
    consultAssistant,
    getTopMenusPrediction,
    getBusyHoursPrediction,
    getAssistantHistory,
};
