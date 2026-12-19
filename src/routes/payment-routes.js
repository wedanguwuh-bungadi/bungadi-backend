const express = require('express');
const validate = require('../middlewares/validate');
const { authenticate, authorize } = require('../middlewares/auth');
const { STAFF_ROLES } = require('../constants/auth');
const { tableCodeParamSchema } = require('../validators/table-validator');
const { orderCodeParamSchema } = require('../validators/order-validator');
const {
    createMidtransPaymentSchema,
    groupPaymentCodeParamSchema,
    cashierOrderConfirmSchema,
    cashierTableConfirmSchema,
} = require('../validators/payment-validator');
const paymentController = require('../controllers/payment-controller');

const router = express.Router();

// Transaksi Midtrans sandbox, webhook notifikasi, & sinkronisasi status (publik)
router.post(
    '/midtrans',
    validate(createMidtransPaymentSchema, 'body'),
    paymentController.createMidtransPayment,
);
router.post(
    '/midtrans/table/:code',
    validate(tableCodeParamSchema, 'params'),
    paymentController.createGroupMidtransPayment,
);
router.get(
    '/midtrans/table-payments/:group_payment_code/status',
    validate(groupPaymentCodeParamSchema, 'params'),
    paymentController.checkGroupMidtransPaymentStatus,
);
router.post('/midtrans/webhook', paymentController.handleMidtransWebhook);
router.get(
    '/midtrans/:order_code/status',
    validate(orderCodeParamSchema, 'params'),
    paymentController.checkMidtransPaymentStatus,
);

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
