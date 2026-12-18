const paymentService = require('../services/payment-service');
const { emitOrderPaid, emitPaymentStatusUpdated } = require('../socket/order-events');
const { sendSuccess } = require('../utils/response');

function emitMidtransOrderEvent(io, eventType, realtimeOrder) {
    if (!realtimeOrder || !eventType) {
        return;
    }

    if (eventType === 'order:paid') {
        emitOrderPaid(io, realtimeOrder);
        return;
    }

    if (eventType === 'payment:status_updated') {
        emitPaymentStatusUpdated(io, realtimeOrder);
    }
}

async function confirmCashierOrder(req, res, next) {
    try {
        const { order_code: orderCode } = req.validated?.params || req.params;
        const payload = req.validated?.body || req.body;
        const { responseData, realtimeOrder } = await paymentService.confirmCashierOrder(
            orderCode,
            payload,
            req.user,
        );

        emitOrderPaid(req.app.get('io'), realtimeOrder);

        return sendSuccess(res, {
            message: 'Pembayaran kasir berhasil dikonfirmasi.',
            data: responseData,
        });
    } catch (err) {
        return next(err);
    }
}

async function confirmCashierTable(req, res, next) {
    try {
        const { code } = req.validated?.params || req.params;
        const payload = req.validated?.body || req.body || {};
        const { responseData, realtimeOrders } = await paymentService.confirmCashierTable(
            code,
            payload,
            req.user,
        );

        const io = req.app.get('io');
        for (const order of realtimeOrders) {
            emitOrderPaid(io, order);
        }

        return sendSuccess(res, {
            message: `Pembayaran gabungan meja ${responseData.table.code} berhasil dikonfirmasi.`,
            data: responseData,
        });
    } catch (err) {
        return next(err);
    }
}

async function createMidtransPayment(req, res, next) {
    try {
        const { order_code: orderCode } = req.validated?.body || req.body;
        const { responseData, realtimeOrder, notifyCashier } =
            await paymentService.createMidtransPayment(orderCode);

        if (realtimeOrder) {
            emitPaymentStatusUpdated(req.app.get('io'), realtimeOrder, { notifyCashier });
        }

        return sendSuccess(res, {
            statusCode: 201,
            message: 'Transaksi Midtrans berhasil dibuat.',
            data: responseData,
        });
    } catch (err) {
        return next(err);
    }
}

async function handleMidtransWebhook(req, res, next) {
    try {
        const { responseData, realtimeOrder, eventType } =
            await paymentService.handleMidtransWebhook(req.body);

        emitMidtransOrderEvent(req.app.get('io'), eventType, realtimeOrder);

        return sendSuccess(res, {
            message: 'Notifikasi webhook Midtrans berhasil diproses.',
            data: responseData,
        });
    } catch (err) {
        return next(err);
    }
}

async function checkMidtransPaymentStatus(req, res, next) {
    try {
        const { order_code: orderCode } = req.validated?.params || req.params;
        const { responseData, realtimeOrder, eventType } =
            await paymentService.checkMidtransPaymentStatus(orderCode);

        emitMidtransOrderEvent(req.app.get('io'), eventType, realtimeOrder);

        return sendSuccess(res, {
            message: 'Status pembayaran berhasil disinkronkan.',
            data: responseData,
        });
    } catch (err) {
        return next(err);
    }
}

module.exports = {
    confirmCashierOrder,
    confirmCashierTable,
    createMidtransPayment,
    handleMidtransWebhook,
    checkMidtransPaymentStatus,
};
