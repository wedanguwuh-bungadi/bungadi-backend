const express = require('express');
const validate = require('../middlewares/validate');
const { authenticate, authorize } = require('../middlewares/auth');
const { STAFF_ROLES } = require('../constants/auth');
const { tableCodeParamSchema } = require('../validators/table-validator');
const { orderCodeParamSchema } = require('../validators/order-validator');
const {
    cashierOrderConfirmSchema,
    cashierTableConfirmSchema,
} = require('../validators/payment-validator');
const paymentController = require('../controllers/payment-controller');

const router = express.Router();

// Konfirmasi pembayaran tunai/kasir (khusus kasir & admin)
router.post(
    '/cashier/table/:code/confirm',
    authenticate,
    authorize(STAFF_ROLES.KASIR, STAFF_ROLES.ADMIN),
    validate(tableCodeParamSchema, 'params'),
    validate(cashierTableConfirmSchema, 'body'),
    paymentController.confirmCashierTable,
);

router.post(
    '/cashier/:order_code/confirm',
    authenticate,
    authorize(STAFF_ROLES.KASIR, STAFF_ROLES.ADMIN),
    validate(orderCodeParamSchema, 'params'),
    validate(cashierOrderConfirmSchema, 'body'),
    paymentController.confirmCashierOrder,
);

module.exports = router;
