const express = require('express');
const validate = require('../middlewares/validate');
const { assistantRateLimiter } = require('../middlewares/rate-limit');
const { authenticate, authorize } = require('../middlewares/auth');
const { STAFF_ROLES } = require('../constants/auth');
const {
    assistantRequestSchema,
    predictionTopMenusQuerySchema,
    predictionBusyHoursQuerySchema,
    assistantHistoryQuerySchema,
} = require('../validators/ai-validator');
const aiController = require('../controllers/ai-controller');

const router = express.Router();

// Publik — Asisten Menu AI dengan rate limit ringan
router.post(
    '/assistant',
    assistantRateLimiter,
    validate(assistantRequestSchema),
    aiController.consultAssistant,
);

// Publik & Admin — Prediksi menu laris ke depan
router.get(
    '/predictions/top-menus',
    validate(predictionTopMenusQuerySchema, 'query'),
    aiController.getTopMenusPrediction,
);

// Admin saja — Prediksi jam & hari ramai ke depan
router.get(
    '/predictions/busy-hours',
    authenticate,
    authorize(STAFF_ROLES.ADMIN),
    validate(predictionBusyHoursQuerySchema, 'query'),
    aiController.getBusyHoursPrediction,
);

// Admin saja — Riwayat konsultasi & tingkat fallback Asisten Menu AI
router.get(
    '/assistant/history',
    authenticate,
    authorize(STAFF_ROLES.ADMIN),
    validate(assistantHistoryQuerySchema, 'query'),
    aiController.getAssistantHistory,
);

module.exports = router;
