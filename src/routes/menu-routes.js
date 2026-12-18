const express = require('express');
const validate = require('../middlewares/validate');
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

// Endpoint admin (proteksi JWT + RBAC admin akan ditambahkan di milestone [Auth-RBAC])
router.post('/', validate(createMenuSchema, 'body'), menuController.createMenu);
router.patch(
    '/:id',
    validate(uuidParamSchema, 'params'),
    validate(updateMenuSchema, 'body'),
    menuController.updateMenu,
);
router.patch(
    '/:id/availability',
    validate(uuidParamSchema, 'params'),
    validate(updateMenuAvailabilitySchema, 'body'),
    menuController.updateMenuAvailability,
);
router.delete('/:id', validate(uuidParamSchema, 'params'), menuController.deleteMenu);

module.exports = router;
