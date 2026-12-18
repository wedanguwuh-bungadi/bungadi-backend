const express = require('express');
const validate = require('../middlewares/validate');
const { authenticate, authorize } = require('../middlewares/auth');
const { STAFF_ROLES } = require('../constants/auth');
const {
    analyticsSummaryQuerySchema,
    analyticsTopMenusQuerySchema,
    analyticsBusyHoursQuerySchema,
} = require('../validators/analytics-validator');
const analyticsController = require('../controllers/analytics-controller');

const router = express.Router();

// Seluruh endpoint analitik khusus admin (JWT + RBAC admin)
router.use(authenticate, authorize(STAFF_ROLES.ADMIN));

router.get(
    '/summary',
    validate(analyticsSummaryQuerySchema, 'query'),
    analyticsController.getSummary,
);

router.get(
    '/top-menus',
    validate(analyticsTopMenusQuerySchema, 'query'),
    analyticsController.getTopMenus,
);

router.get(
    '/busy-hours',
    validate(analyticsBusyHoursQuerySchema, 'query'),
    analyticsController.getBusyHours,
);

module.exports = router;
