const { PUBLIC_PAYMENT_METHODS } = require('../constants/order');
const orderService = require('../services/order-service');
const {
    emitOrderCreated,
    emitOrderStatusUpdated,
    emitPaymentStatusUpdated,
    emitOrderSplitUpdated,
} = require('../socket/order-events');
const { sendSuccess } = require('../utils/response');

async function createOrder(req, res, next) {
    try {
        const payload = req.validated?.body || req.body;
        const order = await orderService.createOrder(payload);

        emitOrderCreated(req.app.get('io'), order);

        return sendSuccess(res, {
            statusCode: 201,
            message: 'Pesanan berhasil dibuat.',
            data: order,
        });
    } catch (err) {
        return next(err);
    }
}

async function getOrderDetail(req, res, next) {
    try {
        const { order_code: orderCode } = req.validated?.params || req.params;
        const order = await orderService.getOrderByCodeOrId(orderCode);

        return sendSuccess(res, {
            message: 'Detail pesanan berhasil diambil.',
            data: order,
        });
    } catch (err) {
        return next(err);
    }
}

async function getTableOrders(req, res, next) {
    try {
        const { code } = req.validated?.params || req.params;
        const filters = req.validated?.query || {};
        const data = await orderService.listTableOrders(code, filters);

        return sendSuccess(res, {
            message: `Daftar pesanan aktif meja ${data.table.code} berhasil diambil.`,
            data,
        });
    } catch (err) {
        return next(err);
    }
}

async function getOrders(req, res, next) {
    try {
        const filters = req.validated?.query || {};
        const data = await orderService.listStaffOrders(filters, req.user);

        return sendSuccess(res, {
            message: 'Daftar antrean pesanan berhasil diambil.',
            data,
        });
    } catch (err) {
        return next(err);
    }
}

async function updatePaymentMethod(req, res, next) {
    try {
        const { order_code: orderCode } = req.validated?.params || req.params;
        const { payment_method: paymentMethod } = req.validated?.body || req.body;
        const { order, previousMethod } = await orderService.updateOrderPaymentMethod(
            orderCode,
            paymentMethod,
        );

        emitPaymentStatusUpdated(req.app.get('io'), order, {
            notifyCashier:
                order.payment_method === PUBLIC_PAYMENT_METHODS.KASIR ||
                previousMethod === PUBLIC_PAYMENT_METHODS.KASIR,
        });

        return sendSuccess(res, {
            message: 'Metode pembayaran berhasil diperbarui.',
            data: order,
        });
    } catch (err) {
        return next(err);
    }
}

async function updateOrderSplit(req, res, next) {
    try {
        const { order_code: orderCode } = req.validated?.params || req.params;
        const { pay_separately: paySeparately } = req.validated?.body || req.body;
        const order = await orderService.updateOrderSplit(orderCode, paySeparately);

        emitOrderSplitUpdated(req.app.get('io'), order);

        return sendSuccess(res, {
            message: 'Pilihan pembayaran pesanan berhasil diperbarui.',
            data: order,
        });
    } catch (err) {
        return next(err);
    }
}

async function updateOrderStatus(req, res, next) {
    try {
        const { id } = req.validated?.params || req.params;
        const { order_status: orderStatus } = req.validated?.body || req.body;
        const order = await orderService.updateOrderStatus(id, orderStatus, req.user);

        emitOrderStatusUpdated(req.app.get('io'), order);

        return sendSuccess(res, {
            message: 'Status pesanan berhasil diperbarui.',
            data: order,
        });
    } catch (err) {
        return next(err);
    }
}

module.exports = {
    createOrder,
    getOrderDetail,
    getTableOrders,
    getOrders,
    updatePaymentMethod,
    updateOrderSplit,
    updateOrderStatus,
};
