const express = require('express');
const validate = require('../middlewares/validate');
const { authenticate, authorize } = require('../middlewares/auth');
const { STAFF_ROLES } = require('../constants/auth');
const { uuidParamSchema } = require('../validators/common-validator');
const {
    listMenusQuerySchema,
    createMenuSchema,
    updateMenuSchema,
    updateMenuAvailabilitySchema,
} = require('../validators/menu-validator');
const menuController = require('../controllers/menu-controller');

const router = express.Router();

// Endpoint publik
router.get('/', validate(listMenusQuerySchema, 'query'), menuController.getMenus);
router.get('/:id', menuController.getMenuDetail);

// Endpoint admin (dilindungi JWT + RBAC admin)
router.post(
    '/',
    authenticate,
    authorize(STAFF_ROLES.ADMIN),
    validate(createMenuSchema, 'body'),
    menuController.createMenu,
);
router.patch(
    '/:id',
    authenticate,
    authorize(STAFF_ROLES.ADMIN),
    validate(uuidParamSchema, 'params'),
    validate(updateMenuSchema, 'body'),
    menuController.updateMenu,
);
router.patch(
    '/:id/availability',
    authenticate,
    authorize(STAFF_ROLES.ADMIN),
    validate(uuidParamSchema, 'params'),
    validate(updateMenuAvailabilitySchema, 'body'),
    menuController.updateMenuAvailability,
);
router.delete(
    '/:id',
    authenticate,
    authorize(STAFF_ROLES.ADMIN),
    validate(uuidParamSchema, 'params'),
    menuController.deleteMenu,
);

module.exports = router;
