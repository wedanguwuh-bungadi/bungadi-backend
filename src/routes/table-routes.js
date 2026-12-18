const express = require('express');
const validate = require('../middlewares/validate');
const { authenticate, authorize } = require('../middlewares/auth');
const { STAFF_ROLES } = require('../constants/auth');
const { uuidParamSchema } = require('../validators/common-validator');
const {
    tableCodeParamSchema,
    listTablesQuerySchema,
    createTableSchema,
    updateTableSchema,
    tableQrQuerySchema,
} = require('../validators/table-validator');
const { listTableOrdersQuerySchema } = require('../validators/order-validator');
const tableController = require('../controllers/table-controller');
const orderController = require('../controllers/order-controller');

const router = express.Router();

// Endpoint staf/admin (dilindungi JWT + RBAC)
router.get(
    '/',
    authenticate,
    authorize(STAFF_ROLES.ADMIN, STAFF_ROLES.KASIR),
    validate(listTablesQuerySchema, 'query'),
    tableController.getTables,
);
router.post(
    '/',
    authenticate,
    authorize(STAFF_ROLES.ADMIN),
    validate(createTableSchema, 'body'),
    tableController.createTable,
);
router.get(
    '/:id/qr',
    authenticate,
    authorize(STAFF_ROLES.ADMIN),
    validate(uuidParamSchema, 'params'),
    validate(tableQrQuerySchema, 'query'),
    tableController.getTableQr,
);
router.patch(
    '/:id',
    authenticate,
    authorize(STAFF_ROLES.ADMIN),
    validate(uuidParamSchema, 'params'),
    validate(updateTableSchema, 'body'),
    tableController.updateTable,
);

// Endpoint publik validasi QR meja & pelacakan pesanan bersama per meja
router.get(
    '/:code/orders',
    validate(tableCodeParamSchema, 'params'),
    validate(listTableOrdersQuerySchema, 'query'),
    orderController.getTableOrders,
);
router.get('/:code', validate(tableCodeParamSchema, 'params'), tableController.validateTableByCode);

module.exports = router;
