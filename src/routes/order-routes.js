const express = require('express');
const validate = require('../middlewares/validate');
const { authenticate, authorize } = require('../middlewares/auth');
const { STAFF_ROLES } = require('../constants/auth');
const { uuidParamSchema } = require('../validators/common-validator');
const {
    createOrderSchema,
    orderCodeParamSchema,
    updatePaymentMethodSchema,
    updateOrderSplitSchema,
    listOrdersQuerySchema,
    updateOrderStatusSchema,
} = require('../validators/order-validator');
const orderController = require('../controllers/order-controller');

const router = express.Router();

// Endpoint publik pelanggan
router.post('/', validate(createOrderSchema, 'body'), orderController.createOrder);
router.get('/:order_code', validate(orderCodeParamSchema, 'params'), orderController.getOrderDetail);
router.patch(
    '/:order_code/payment-method',
    validate(orderCodeParamSchema, 'params'),
    validate(updatePaymentMethodSchema, 'body'),
    orderController.updatePaymentMethod,
);
router.patch(
    '/:order_code/split',
    validate(orderCodeParamSchema, 'params'),
    validate(updateOrderSplitSchema, 'body'),
    orderController.updateOrderSplit,
);

// Endpoint operasional staf (JWT + RBAC)
router.get(
    '/',
    authenticate,
    authorize(STAFF_ROLES.ADMIN, STAFF_ROLES.KASIR, STAFF_ROLES.DAPUR),
    validate(listOrdersQuerySchema, 'query'),
    orderController.getOrders,
);
router.patch(
    '/:id/status',
    authenticate,
    authorize(STAFF_ROLES.ADMIN, STAFF_ROLES.KASIR, STAFF_ROLES.DAPUR),
    validate(uuidParamSchema, 'params'),
    validate(updateOrderStatusSchema, 'body'),
    orderController.updateOrderStatus,
);

module.exports = router;
