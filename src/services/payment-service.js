const AppError = require('../utils/app-error');
const { withTransaction } = require('../utils/db-transaction');
const { ORDER_STATUSES, PAYMENT_STATUSES, PUBLIC_PAYMENT_METHODS } = require('../constants/order');
const {
    buildOrderLookupCondition,
    fetchTableSummary,
    loadOrderItemsByOrderIds,
    formatOrder,
} = require('./order-service');

async function markOrderPaidAtCashier(client, orderRow, { cashReceived, cashChange, cashierId, paidAt }) {
    const currentHistory = Array.isArray(orderRow.status_history) ? orderRow.status_history : [];
    const updatedHistory = [...currentHistory, { status: ORDER_STATUSES.DITERIMA, at: paidAt }];

    const updatedRes = await client.query(
        `UPDATE orders
         SET payment_method = $1,
             payment_status = $2,
             order_status = $3,
             cash_received = $4,
             cash_change = $5,
             cashier_id = $6,
             status_history = $7::jsonb,
             paid_at = $8
         WHERE id = $9
         RETURNING *`,
        [
            PUBLIC_PAYMENT_METHODS.KASIR,
            PAYMENT_STATUSES.LUNAS,
            ORDER_STATUSES.DITERIMA,
            cashReceived,
            cashChange,
            cashierId,
            JSON.stringify(updatedHistory),
            paidAt,
            orderRow.id,
        ],
    );

    await client.query(
        `INSERT INTO payments (order_id, method, status, amount, verified_by, paid_at)
         VALUES ($1, $2, 'paid', $3, $4, $5)`,
        [orderRow.id, PUBLIC_PAYMENT_METHODS.KASIR, Number(orderRow.total_amount), cashierId, paidAt],
    );

    return updatedRes.rows[0];
}

/**
 * Mengonfirmasi pembayaran di kasir untuk satu pesanan dan mengirimkannya ke antrean dapur.
 */
async function confirmCashierOrder(orderCodeOrId, { cash_received: cashReceived }, actorUser) {
    return withTransaction(async (client) => {
        const lookup = buildOrderLookupCondition(orderCodeOrId, 1);
        const existingRes = await client.query(
            `SELECT *
             FROM orders
             WHERE ${lookup.clause}
             LIMIT 1
             FOR UPDATE`,
            [lookup.param],
        );

        if (existingRes.rows.length === 0) {
            throw new AppError('Pesanan tidak ditemukan.', 404);
        }

        const existing = existingRes.rows[0];
        if (
            existing.payment_status === PAYMENT_STATUSES.LUNAS ||
            existing.order_status !== ORDER_STATUSES.MENUNGGU_PEMBAYARAN
        ) {
            throw new AppError('Pesanan sudah lunas atau sudah dibatalkan.', 409);
        }

        const totalAmount = Number(existing.total_amount);
        if (cashReceived < totalAmount) {
            throw new AppError('Nominal uang diterima kurang dari total tagihan pesanan.', 422);
        }

        const cashChange = cashReceived - totalAmount;
        const paidAt = new Date().toISOString();

        const updatedRow = await markOrderPaidAtCashier(client, existing, {
            cashReceived,
            cashChange,
            cashierId: actorUser.id,
            paidAt,
        });

        const [table, itemsMap] = await Promise.all([
            fetchTableSummary(client, updatedRow.table_id),
            loadOrderItemsByOrderIds(client, [updatedRow.id]),
        ]);

        const realtimeOrder = formatOrder(updatedRow, itemsMap.get(updatedRow.id) || [], {
            table,
            includeCashierFields: true,
        });

        return {
            responseData: {
                order_code: realtimeOrder.order_code,
                payment_status: realtimeOrder.payment_status,
                order_status: realtimeOrder.order_status,
                total_amount: realtimeOrder.total_amount,
                cash_received: cashReceived,
                cash_change: cashChange,
                paid_at: realtimeOrder.paid_at,
            },
            realtimeOrder,
        };
    });
}

/**
 * Melunaskan seluruh pesanan menunggu pembayaran pada satu meja sekaligus (rombongan).
 */
async function confirmCashierTable(tableCode, payload = {}, actorUser) {
    return withTransaction(async (client) => {
        const normalizedCode = String(tableCode || '').trim().toUpperCase();
        const tableRes = await client.query(
            'SELECT id, code, name FROM tables WHERE UPPER(code) = $1 LIMIT 1',
            [normalizedCode],
        );

        if (tableRes.rows.length === 0) {
            throw new AppError('Meja dengan kode tersebut tidak ditemukan.', 404);
        }

        const tableRow = tableRes.rows[0];
        const table = {
            id: tableRow.id,
            code: tableRow.code,
            name: tableRow.name,
        };

        const pendingRes = await client.query(
            `SELECT *
             FROM orders
             WHERE table_id = $1
               AND data_source = 'live'
               AND order_status = $2
               AND payment_status <> $3
             ORDER BY created_at ASC
             FOR UPDATE`,
            [table.id, ORDER_STATUSES.MENUNGGU_PEMBAYARAN, PAYMENT_STATUSES.LUNAS],
        );

        if (pendingRes.rows.length === 0) {
            throw new AppError('Tidak ada pesanan yang menunggu pembayaran pada meja ini.', 409);
        }

        const pendingOrders = pendingRes.rows;
        const totalCombinedAmount = pendingOrders.reduce(
            (sum, row) => sum + Number(row.total_amount),
            0,
        );

        const hasCashReceived = typeof payload.cash_received === 'number';
        if (hasCashReceived && payload.cash_received < totalCombinedAmount) {
            throw new AppError('Nominal uang diterima kurang dari total tagihan meja.', 422);
        }

        const cashReceived = hasCashReceived ? payload.cash_received : totalCombinedAmount;
        const cashChange = cashReceived - totalCombinedAmount;
        const paidAt = new Date().toISOString();

        const orderIds = pendingOrders.map((row) => row.id);
        const itemsMap = await loadOrderItemsByOrderIds(client, orderIds);
        const realtimeOrders = [];

        for (let i = 0; i < pendingOrders.length; i += 1) {
            const row = pendingOrders[i];
            const rowTotal = Number(row.total_amount);
            const isLast = i === pendingOrders.length - 1;
            const updatedRow = await markOrderPaidAtCashier(client, row, {
                cashReceived: isLast ? rowTotal + cashChange : rowTotal,
                cashChange: isLast ? cashChange : 0,
                cashierId: actorUser.id,
                paidAt,
            });

            realtimeOrders.push(
                formatOrder(updatedRow, itemsMap.get(updatedRow.id) || [], {
                    table,
                    includeCashierFields: true,
                }),
            );
        }

        return {
            responseData: {
                table,
                order_codes: realtimeOrders.map((order) => order.order_code),
                confirmed_count: realtimeOrders.length,
                total_amount: totalCombinedAmount,
                cash_received: cashReceived,
                cash_change: cashChange,
                paid_at: paidAt,
            },
            realtimeOrders,
        };
    });
}

module.exports = {
    confirmCashierOrder,
    confirmCashierTable,
};
