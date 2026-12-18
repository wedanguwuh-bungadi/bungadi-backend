const paymentService = require('../services/payment-service');
const { emitOrderPaid } = require('../socket/order-events');
const { sendSuccess } = require('../utils/response');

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

module.exports = {
    confirmCashierOrder,
    confirmCashierTable,
};
