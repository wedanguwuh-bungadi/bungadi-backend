const pool = require('../config/db');
const midtransGateway = require('../config/midtrans');
const AppError = require('../utils/app-error');
const { withTransaction } = require('../utils/db-transaction');
const {
    ORDER_STATUSES,
    PAYMENT_STATUSES,
    PAYMENT_RECORD_STATUSES,
    PUBLIC_PAYMENT_METHODS,
} = require('../constants/order');
const {
    getWibDateString,
    buildOrderLookupCondition,
    fetchTableSummary,
    loadOrderItemsByOrderIds,
    formatOrder,
} = require('./order-service');

const MIDTRANS_EXPIRY_MINUTES = 5;

function escapeRegex(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function resolveNextMidtransOrderId(orderCode, existingPayments = []) {
    const pattern = new RegExp(`^${escapeRegex(orderCode)}-(\\d+)$`, 'i');
    let maxAttempt = 0;

    for (const row of existingPayments) {
        const match = String(row.midtrans_order_id || '').match(pattern);
        if (match) {
            const attempt = Number(match[1]);
            if (attempt > maxAttempt) {
                maxAttempt = attempt;
            }
        }
    }

    return `${orderCode}-${maxAttempt + 1}`;
}

async function generateNextGroupPaymentCode(client, tableCode) {
    const dateCompact = getWibDateString(new Date()).replace(/-/g, '');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `group_payment_code_${tableCode}_${dateCompact}`,
    ]);

    const seqRes = await client.query(
        `SELECT COALESCE(MAX(SUBSTRING(midtrans_order_id FROM '[0-9]+$')::int), 0) AS max_seq
         FROM payments
         WHERE midtrans_order_id ~ $1`,
        [`^GRP-${escapeRegex(tableCode)}-${dateCompact}-[0-9]+$`],
    );

    const nextSeq = Number(seqRes.rows[0]?.max_seq || 0) + 1;
    return `GRP-${tableCode}-${dateCompact}-${String(nextSeq).padStart(4, '0')}`;
}

function buildMidtransSnapPayload({ midtransOrderId, grossAmount, customerLabel, items = [] }) {
    const payload = {
        transaction_details: {
            order_id: midtransOrderId,
            gross_amount: Number(grossAmount),
        },
        customer_details: {
            first_name: String(customerLabel || 'Pelanggan BUNGADI').slice(0, 255),
        },
        custom_expiry: {
            expiry_duration: MIDTRANS_EXPIRY_MINUTES,
            unit: 'minute',
        },
    };

    if (Array.isArray(items) && items.length > 0) {
        const itemDetails = items.map((item) => {
            const nameWithVariant = item.variant_name
                ? `${item.menu_name} (${item.variant_name})`
                : item.menu_name;

            return {
                id: String(item.menu_id || item.id).slice(0, 50),
                price: Number(item.unit_price),
                quantity: Number(item.quantity),
                name: String(nameWithVariant).slice(0, 50),
            };
        });

        const itemsTotal = itemDetails.reduce(
            (sum, item) => sum + item.price * item.quantity,
            0,
        );

        if (itemsTotal === Number(grossAmount)) {
            payload.item_details = itemDetails;
        }
    }

    return payload;
}

function extractQrisUrl(payload) {
    if (!payload || typeof payload !== 'object') {
        return null;
    }

    if (typeof payload.qris_url === 'string' && payload.qris_url.trim()) {
        return payload.qris_url.trim();
    }

    if (Array.isArray(payload.actions)) {
        const qrAction = payload.actions.find(
            (action) =>
                action &&
                typeof action.url === 'string' &&
                ['generate-qr-code', 'generate-qr-code-v2'].includes(action.name),
        );
        if (qrAction) {
            return qrAction.url;
        }
    }

    return null;
}

function mapMidtransTransactionStatus(transactionStatus, fraudStatus) {
    const normalizedTx = String(transactionStatus || '').trim().toLowerCase();
    const normalizedFraud = String(fraudStatus || '').trim().toLowerCase();

    switch (normalizedTx) {
        case 'settlement':
            return {
                paymentRecordStatus: PAYMENT_RECORD_STATUSES.SETTLEMENT,
                orderPaymentStatus: PAYMENT_STATUSES.LUNAS,
                isPaid: true,
            };
        case 'capture':
            if (normalizedFraud === 'challenge') {
                return {
                    paymentRecordStatus: PAYMENT_RECORD_STATUSES.PENDING,
                    orderPaymentStatus: PAYMENT_STATUSES.MENUNGGU_VERIFIKASI,
                    isPaid: false,
                };
            }
            if (normalizedFraud === 'deny') {
                return {
                    paymentRecordStatus: PAYMENT_RECORD_STATUSES.DENY,
                    orderPaymentStatus: PAYMENT_STATUSES.GAGAL,
                    isPaid: false,
                };
            }
            return {
                paymentRecordStatus: PAYMENT_RECORD_STATUSES.CAPTURE,
                orderPaymentStatus: PAYMENT_STATUSES.LUNAS,
                isPaid: true,
            };
        case 'pending':
        case 'authorize':
            return {
                paymentRecordStatus: PAYMENT_RECORD_STATUSES.PENDING,
                orderPaymentStatus: PAYMENT_STATUSES.MENUNGGU_VERIFIKASI,
                isPaid: false,
            };
        case 'expire':
            return {
                paymentRecordStatus: PAYMENT_RECORD_STATUSES.EXPIRE,
                orderPaymentStatus: PAYMENT_STATUSES.KEDALUWARSA,
                isPaid: false,
            };
        case 'cancel':
            return {
                paymentRecordStatus: PAYMENT_RECORD_STATUSES.CANCEL,
                orderPaymentStatus: PAYMENT_STATUSES.GAGAL,
                isPaid: false,
            };
        case 'deny':
        case 'failure':
            return {
                paymentRecordStatus: PAYMENT_RECORD_STATUSES.DENY,
                orderPaymentStatus: PAYMENT_STATUSES.GAGAL,
                isPaid: false,
            };
        default:
            return null;
    }
}

async function formatOrdersWithRelations(client, orderRows, { includeCashierFields = false } = {}) {
    if (!Array.isArray(orderRows) || orderRows.length === 0) {
        return [];
    }

    const orderIds = orderRows.map((row) => row.id);
    const itemsMap = await loadOrderItemsByOrderIds(client, orderIds);
    const tableCache = new Map();

    const formatted = [];
    for (const row of orderRows) {
        let table = null;
        if (row.table_id) {
            if (!tableCache.has(row.table_id)) {
                tableCache.set(row.table_id, await fetchTableSummary(client, row.table_id));
            }
            table = tableCache.get(row.table_id);
        }

        formatted.push(
            formatOrder(row, itemsMap.get(row.id) || [], {
                table,
                includeCashierFields,
            }),
        );
    }

    return formatted;
}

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

async function markOrderPaidByMidtrans(client, orderRow, paidAt) {
    const currentHistory = Array.isArray(orderRow.status_history) ? orderRow.status_history : [];
    const updatedHistory = [...currentHistory, { status: ORDER_STATUSES.DITERIMA, at: paidAt }];

    const updatedOrderRes = await client.query(
        `UPDATE orders
         SET payment_method = $1,
             payment_status = $2,
             order_status = $3,
             status_history = $4::jsonb,
             paid_at = $5
         WHERE id = $6
         RETURNING *`,
        [
            PUBLIC_PAYMENT_METHODS.MIDTRANS,
            PAYMENT_STATUSES.LUNAS,
            ORDER_STATUSES.DITERIMA,
            JSON.stringify(updatedHistory),
            paidAt,
            orderRow.id,
        ],
    );

    return updatedOrderRes.rows[0];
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

        const [realtimeOrder] = await formatOrdersWithRelations(client, [updatedRow], {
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
 * Melunaskan pesanan grup (pay_separately = false) di satu meja sekaligus,
 * atau seluruh pesanan meja jika include_separate = true.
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

        const includeSeparate = payload?.include_separate === true;
        const separateClause = includeSeparate ? '' : 'AND pay_separately = false';

        const pendingRes = await client.query(
            `SELECT *
             FROM orders
             WHERE table_id = $1
               AND data_source = 'live'
               AND order_status = $2
               AND payment_status <> $3
               ${separateClause}
             ORDER BY created_at ASC
             FOR UPDATE`,
            [table.id, ORDER_STATUSES.MENUNGGU_PEMBAYARAN, PAYMENT_STATUSES.LUNAS],
        );

        if (pendingRes.rows.length === 0) {
            const message = includeSeparate
                ? 'Tidak ada pesanan yang menunggu pembayaran pada meja ini.'
                : 'Tidak ada tagihan grup di meja ini.';
            throw new AppError(message, 409);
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

        const orderCodes = realtimeOrders.map((order) => order.order_code);

        return {
            responseData: {
                table,
                order_codes: orderCodes,
                orders: orderCodes,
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

/**
 * Membuat transaksi Midtrans Snap Sandbox untuk satu pesanan (countdown 5 menit & suffix retry unik).
 */
async function createMidtransPayment(orderCodeOrId) {
    const reservation = await withTransaction(async (client) => {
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
        if (totalAmount <= 0) {
            throw new AppError('Nominal pembayaran harus lebih besar dari 0.', 422);
        }

        const existingPaymentsRes = await client.query(
            `SELECT midtrans_order_id
             FROM payments
             WHERE order_id = $1
               AND midtrans_order_id IS NOT NULL`,
            [existing.id],
        );
        const table = await fetchTableSummary(client, existing.table_id);
        const itemsMap = await loadOrderItemsByOrderIds(client, [existing.id]);

        const midtransOrderId = resolveNextMidtransOrderId(
            existing.order_code,
            existingPaymentsRes.rows,
        );

        const insertedPaymentRes = await client.query(
            `INSERT INTO payments (order_id, method, status, amount, midtrans_order_id)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING *`,
            [
                existing.id,
                PUBLIC_PAYMENT_METHODS.MIDTRANS,
                PAYMENT_RECORD_STATUSES.PENDING,
                totalAmount,
                midtransOrderId,
            ],
        );

        return {
            order: existing,
            table,
            items: itemsMap.get(existing.id) || [],
            payment: insertedPaymentRes.rows[0],
            midtransOrderId,
        };
    });

    const customerLabel =
        reservation.order.customer_name ||
        (reservation.table ? `Pelanggan ${reservation.table.code}` : 'Pelanggan BUNGADI');

    const snapPayload = buildMidtransSnapPayload({
        midtransOrderId: reservation.midtransOrderId,
        grossAmount: reservation.order.total_amount,
        customerLabel,
        items: reservation.items,
    });

    const expiresAt = new Date(Date.now() + MIDTRANS_EXPIRY_MINUTES * 60 * 1000).toISOString();
    let snapResponse;

    try {
        snapResponse = await midtransGateway.createSnapTransaction(snapPayload);
        if (!snapResponse || !snapResponse.token) {
            throw new AppError('Respon Midtrans tidak menyertakan snap token.', 502);
        }
    } catch (err) {
        try {
            await pool.query('DELETE FROM payments WHERE id = $1 AND snap_token IS NULL', [
                reservation.payment.id,
            ]);
        } catch (_cleanupErr) {
            // Abaikan error cleanup agar error utama tetap dikembalikan
        }

        if (err instanceof AppError) {
            throw err;
        }
        throw new AppError(
            'Gagal membuat transaksi pembayaran Midtrans. Silakan coba lagi atau bayar di kasir.',
            502,
        );
    }

    return withTransaction(async (client) => {
        const orderRes = await client.query(
            `SELECT *
             FROM orders
             WHERE id = $1
               AND data_source = 'live'
             LIMIT 1
             FOR UPDATE`,
            [reservation.order.id],
        );

        const currentOrder = orderRes.rows[0];
        if (
            !currentOrder ||
            currentOrder.payment_status === PAYMENT_STATUSES.LUNAS ||
            currentOrder.order_status !== ORDER_STATUSES.MENUNGGU_PEMBAYARAN
        ) {
            await client.query('DELETE FROM payments WHERE id = $1', [reservation.payment.id]);
            throw new AppError('Pesanan sudah lunas atau sudah dibatalkan.', 409);
        }

        const updatedPaymentRes = await client.query(
            `UPDATE payments
             SET snap_token = $1,
                 redirect_url = $2
             WHERE id = $3
             RETURNING *`,
            [snapResponse.token, snapResponse.redirect_url || null, reservation.payment.id],
        );
        const updatedPayment = updatedPaymentRes.rows[0];

        let finalOrder = currentOrder;
        let paymentContextUpdated = false;
        const previousMethod = currentOrder.payment_method;

        if (
            currentOrder.payment_method !== PUBLIC_PAYMENT_METHODS.MIDTRANS ||
            currentOrder.payment_status !== PAYMENT_STATUSES.BELUM_BAYAR
        ) {
            const updatedOrderRes = await client.query(
                `UPDATE orders
                 SET payment_method = $1,
                     payment_status = $2
                 WHERE id = $3
                 RETURNING *`,
                [
                    PUBLIC_PAYMENT_METHODS.MIDTRANS,
                    PAYMENT_STATUSES.BELUM_BAYAR,
                    currentOrder.id,
                ],
            );
            finalOrder = updatedOrderRes.rows[0];
            paymentContextUpdated = true;
        }

        const realtimeOrder = paymentContextUpdated
            ? formatOrder(finalOrder, reservation.items, { table: reservation.table })
            : null;

        return {
            responseData: {
                payment_id: updatedPayment.id,
                order_code: finalOrder.order_code,
                midtrans_order_id: updatedPayment.midtrans_order_id,
                amount: Number(updatedPayment.amount),
                status: updatedPayment.status,
                snap_token: updatedPayment.snap_token,
                redirect_url: updatedPayment.redirect_url,
                expires_at: expiresAt,
            },
            realtimeOrder,
            notifyCashier:
                paymentContextUpdated && previousMethod === PUBLIC_PAYMENT_METHODS.KASIR,
        };
    });
}

/**
 * Membuat satu transaksi Midtrans Snap gabungan untuk seluruh pesanan grup (pay_separately = false) di satu meja.
 */
async function createGroupMidtransPayment(tableCode) {
    const reservation = await withTransaction(async (client) => {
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

        const groupOrdersRes = await client.query(
            `SELECT *
             FROM orders
             WHERE table_id = $1
               AND data_source = 'live'
               AND order_status = $2
               AND payment_status <> $3
               AND pay_separately = false
             ORDER BY created_at ASC
             FOR UPDATE`,
            [table.id, ORDER_STATUSES.MENUNGGU_PEMBAYARAN, PAYMENT_STATUSES.LUNAS],
        );

        if (groupOrdersRes.rows.length === 0) {
            throw new AppError('Tidak ada tagihan grup di meja ini.', 409);
        }

        const groupOrders = groupOrdersRes.rows;
        const totalAmount = groupOrders.reduce((sum, row) => sum + Number(row.total_amount), 0);
        if (totalAmount <= 0) {
            throw new AppError('Nominal pembayaran grup harus lebih besar dari 0.', 422);
        }

        const orderIds = groupOrders.map((row) => row.id);
        const itemsMap = await loadOrderItemsByOrderIds(client, orderIds);
        const groupPaymentCode = await generateNextGroupPaymentCode(client, table.code);

        const combinedItems = [];
        for (const order of groupOrders) {
            const orderItems = itemsMap.get(order.id) || [];
            combinedItems.push(...orderItems);
        }

        const insertedPaymentRes = await client.query(
            `INSERT INTO payments (order_id, group_order_ids, method, status, amount, midtrans_order_id)
             VALUES ($1, $2::uuid[], $3, $4, $5, $6)
             RETURNING *`,
            [
                groupOrders[0].id,
                orderIds,
                PUBLIC_PAYMENT_METHODS.MIDTRANS,
                PAYMENT_RECORD_STATUSES.PENDING,
                totalAmount,
                groupPaymentCode,
            ],
        );

        return {
            table,
            orders: groupOrders,
            orderIds,
            itemsMap,
            combinedItems,
            totalAmount,
            payment: insertedPaymentRes.rows[0],
            groupPaymentCode,
        };
    });

    const snapPayload = buildMidtransSnapPayload({
        midtransOrderId: reservation.groupPaymentCode,
        grossAmount: reservation.totalAmount,
        customerLabel: `Grup ${reservation.table.name}`,
        items: reservation.combinedItems,
    });

    const expiresAt = new Date(Date.now() + MIDTRANS_EXPIRY_MINUTES * 60 * 1000).toISOString();
    let snapResponse;

    try {
        snapResponse = await midtransGateway.createSnapTransaction(snapPayload);
        if (!snapResponse || !snapResponse.token) {
            throw new AppError('Respon Midtrans tidak menyertakan snap token.', 502);
        }
    } catch (err) {
        try {
            await pool.query('DELETE FROM payments WHERE id = $1 AND snap_token IS NULL', [
                reservation.payment.id,
            ]);
        } catch (_cleanupErr) {
            // Abaikan error cleanup agar error utama tetap dikembalikan
        }

        if (err instanceof AppError) {
            throw err;
        }
        throw new AppError(
            'Gagal membuat transaksi pembayaran Midtrans grup. Silakan coba lagi atau bayar di kasir.',
            502,
        );
    }

    return withTransaction(async (client) => {
        const ordersRes = await client.query(
            `SELECT *
             FROM orders
             WHERE id = ANY($1::uuid[])
               AND data_source = 'live'
             ORDER BY created_at ASC
             FOR UPDATE`,
            [reservation.orderIds],
        );

        const currentOrders = ordersRes.rows;
        const stillEligible =
            currentOrders.length === reservation.orderIds.length &&
            currentOrders.every(
                (order) =>
                    order.order_status === ORDER_STATUSES.MENUNGGU_PEMBAYARAN &&
                    order.payment_status !== PAYMENT_STATUSES.LUNAS &&
                    !order.pay_separately,
            );

        if (!stillEligible) {
            await client.query('DELETE FROM payments WHERE id = $1', [reservation.payment.id]);
            throw new AppError(
                'Status sebagian pesanan grup telah berubah. Silakan muat ulang tagihan meja.',
                409,
            );
        }

        const updatedPaymentRes = await client.query(
            `UPDATE payments
             SET snap_token = $1,
                 redirect_url = $2
             WHERE id = $3
             RETURNING *`,
            [snapResponse.token, snapResponse.redirect_url || null, reservation.payment.id],
        );
        const updatedPayment = updatedPaymentRes.rows[0];

        const updatedContextEvents = [];
        for (const order of currentOrders) {
            const previousMethod = order.payment_method;
            if (
                order.payment_method !== PUBLIC_PAYMENT_METHODS.MIDTRANS ||
                order.payment_status !== PAYMENT_STATUSES.BELUM_BAYAR
            ) {
                const updatedOrderRes = await client.query(
                    `UPDATE orders
                     SET payment_method = $1,
                         payment_status = $2
                     WHERE id = $3
                     RETURNING *`,
                    [
                        PUBLIC_PAYMENT_METHODS.MIDTRANS,
                        PAYMENT_STATUSES.BELUM_BAYAR,
                        order.id,
                    ],
                );
                const updatedOrder = updatedOrderRes.rows[0];
                updatedContextEvents.push({
                    order: formatOrder(updatedOrder, reservation.itemsMap.get(order.id) || [], {
                        table: reservation.table,
                    }),
                    notifyCashier: previousMethod === PUBLIC_PAYMENT_METHODS.KASIR,
                });
            }
        }

        return {
            responseData: {
                group_payment_code: reservation.groupPaymentCode,
                order_codes: currentOrders.map((order) => order.order_code),
                total_amount: Number(updatedPayment.amount),
                snap_token: updatedPayment.snap_token,
                redirect_url: updatedPayment.redirect_url,
                expires_at: expiresAt,
            },
            updatedContextEvents,
        };
    });
}

async function applyMidtransStatusUpdate({
    midtransOrderId,
    midtransTransactionId = null,
    transactionStatus,
    fraudStatus = null,
    rawNotification = null,
}) {
    return withTransaction(async (client) => {
        const paymentRes = await client.query(
            `SELECT *
             FROM payments
             WHERE UPPER(midtrans_order_id) = UPPER($1)
             LIMIT 1
             FOR UPDATE`,
            [midtransOrderId],
        );

        if (paymentRes.rows.length === 0) {
            throw new AppError('Transaksi pembayaran Midtrans tidak ditemukan.', 404);
        }

        const paymentRow = paymentRes.rows[0];
        const isGroup =
            Array.isArray(paymentRow.group_order_ids) && paymentRow.group_order_ids.length > 0;
        const targetOrderIds = isGroup ? paymentRow.group_order_ids : [paymentRow.order_id];

        const ordersRes = await client.query(
            `SELECT *
             FROM orders
             WHERE id = ANY($1::uuid[])
               AND data_source = 'live'
             ORDER BY created_at ASC
             FOR UPDATE`,
            [targetOrderIds],
        );

        if (ordersRes.rows.length === 0) {
            throw new AppError('Pesanan tidak ditemukan.', 404);
        }

        const orderRows = ordersRes.rows;

        if (rawNotification && rawNotification.gross_amount !== undefined) {
            const parsedGross = Number(rawNotification.gross_amount);
            if (!Number.isFinite(parsedGross) || Math.round(parsedGross) !== Number(paymentRow.amount)) {
                throw new AppError('Nominal pembayaran tidak sesuai dengan tagihan pesanan.', 400);
            }
        }

        const mapped = mapMidtransTransactionStatus(transactionStatus, fraudStatus);
        if (!mapped) {
            const allAlreadyPaid = orderRows.every(
                (order) => order.payment_status === PAYMENT_STATUSES.LUNAS,
            );
            if (allAlreadyPaid) {
                return {
                    isGroup,
                    order: formatOrder(orderRows[0], [], { table: null }),
                    orders: orderRows.map((o) => formatOrder(o, [], { table: null })),
                    realtimeOrders: [],
                    payment: paymentRow,
                    eventType: null,
                };
            }
            throw new AppError('Status transaksi Midtrans tidak dikenali.', 400);
        }

        const qrisUrl = extractQrisUrl(rawNotification);
        const rawJson = rawNotification ? JSON.stringify(rawNotification) : null;
        const unpaidActiveOrders = orderRows.filter(
            (order) =>
                order.payment_status !== PAYMENT_STATUSES.LUNAS &&
                order.order_status !== ORDER_STATUSES.DIBATALKAN,
        );

        if (unpaidActiveOrders.length === 0) {
            const alreadyFinalSuccess =
                mapped.isPaid &&
                [
                    PAYMENT_RECORD_STATUSES.SETTLEMENT,
                    PAYMENT_RECORD_STATUSES.CAPTURE,
                    PAYMENT_RECORD_STATUSES.PAID,
                ].includes(paymentRow.status);

            let finalPaymentRow = paymentRow;
            if (!alreadyFinalSuccess && paymentRow.status !== mapped.paymentRecordStatus) {
                const updatedPayRes = await client.query(
                    `UPDATE payments
                     SET status = $1,
                         midtrans_transaction_id = COALESCE($2, midtrans_transaction_id),
                         raw_notification = COALESCE($3::jsonb, raw_notification),
                         qris_url = COALESCE($4, qris_url)
                     WHERE id = $5
                     RETURNING *`,
                    [
                        mapped.paymentRecordStatus,
                        midtransTransactionId,
                        rawJson,
                        qrisUrl,
                        paymentRow.id,
                    ],
                );
                finalPaymentRow = updatedPayRes.rows[0];
            }

            const formattedOrders = orderRows.map((o) => formatOrder(o, [], { table: null }));
            return {
                isGroup,
                order: formattedOrders[0],
                orders: formattedOrders,
                realtimeOrders: [],
                payment: finalPaymentRow,
                eventType: null,
            };
        }

        if (mapped.isPaid) {
            const paidAt = new Date().toISOString();

            const updatedPayRes = await client.query(
                `UPDATE payments
                 SET status = $1,
                     midtrans_transaction_id = COALESCE($2, midtrans_transaction_id),
                     raw_notification = COALESCE($3::jsonb, raw_notification),
                     qris_url = COALESCE($4, qris_url),
                     paid_at = COALESCE(paid_at, $5)
                 WHERE id = $6
                 RETURNING *`,
                [
                    mapped.paymentRecordStatus,
                    midtransTransactionId,
                    rawJson,
                    qrisUrl,
                    paidAt,
                    paymentRow.id,
                ],
            );

            const newlyPaidMap = new Map();
            for (const orderRow of unpaidActiveOrders) {
                const updatedRow = await markOrderPaidByMidtrans(client, orderRow, paidAt);
                newlyPaidMap.set(updatedRow.id, updatedRow);
            }

            const mergedOrderRows = orderRows.map(
                (orderRow) => newlyPaidMap.get(orderRow.id) || orderRow,
            );
            const formattedAll = await formatOrdersWithRelations(client, mergedOrderRows);
            const realtimeOrders = formattedAll.filter((order) => newlyPaidMap.has(order.id));

            return {
                isGroup,
                order: formattedAll[0],
                orders: formattedAll,
                realtimeOrders,
                payment: updatedPayRes.rows[0],
                eventType: realtimeOrders.length > 0 ? 'order:paid' : null,
            };
        }

        const updatedPayRes = await client.query(
            `UPDATE payments
             SET status = $1,
                 midtrans_transaction_id = COALESCE($2, midtrans_transaction_id),
                 raw_notification = COALESCE($3::jsonb, raw_notification),
                 qris_url = COALESCE($4, qris_url)
             WHERE id = $5
             RETURNING *`,
            [
                mapped.paymentRecordStatus,
                midtransTransactionId,
                rawJson,
                qrisUrl,
                paymentRow.id,
            ],
        );

        const updatedMap = new Map();
        for (const orderRow of unpaidActiveOrders) {
            if (orderRow.payment_method !== PUBLIC_PAYMENT_METHODS.MIDTRANS) {
                continue;
            }

            const latestPaymentRes = await client.query(
                `SELECT id
                 FROM payments
                 WHERE (order_id = $1 OR (group_order_ids IS NOT NULL AND $1 = ANY(group_order_ids)))
                   AND midtrans_order_id IS NOT NULL
                 ORDER BY created_at DESC, id DESC
                 LIMIT 1`,
                [orderRow.id],
            );

            const isLatestAttempt = latestPaymentRes.rows[0]?.id === paymentRow.id;
            if (isLatestAttempt && orderRow.payment_status !== mapped.orderPaymentStatus) {
                const updatedOrderRes = await client.query(
                    `UPDATE orders
                     SET payment_status = $1
                     WHERE id = $2
                     RETURNING *`,
                    [mapped.orderPaymentStatus, orderRow.id],
                );
                updatedMap.set(orderRow.id, updatedOrderRes.rows[0]);
            }
        }

        const mergedOrderRows = orderRows.map(
            (orderRow) => updatedMap.get(orderRow.id) || orderRow,
        );
        const realtimeOrders =
            updatedMap.size > 0
                ? await formatOrdersWithRelations(client, [...updatedMap.values()])
                : [];
        const formattedAll = mergedOrderRows.map(
            (row) => realtimeOrders.find((o) => o.id === row.id) || formatOrder(row, [], { table: null }),
        );

        return {
            isGroup,
            order: formattedAll[0],
            orders: formattedAll,
            realtimeOrders,
            payment: updatedPayRes.rows[0],
            eventType: realtimeOrders.length > 0 ? 'payment:status_updated' : null,
        };
    });
}

/**
 * Memproses HTTP notification webhook dari server Midtrans secara terverifikasi dan idempoten.
 * Mendukung pembayaran satuan maupun grup meja.
 */
async function handleMidtransWebhook(payload) {
    if (!payload || typeof payload !== 'object') {
        throw new AppError('Payload notifikasi webhook Midtrans tidak valid.', 400);
    }

    const orderId = payload.order_id;
    const statusCode = payload.status_code;
    const grossAmount = payload.gross_amount;
    const transactionStatus = payload.transaction_status;

    if (
        orderId === undefined ||
        orderId === null ||
        String(orderId).trim() === '' ||
        statusCode === undefined ||
        statusCode === null ||
        String(statusCode).trim() === '' ||
        grossAmount === undefined ||
        grossAmount === null ||
        String(grossAmount).trim() === '' ||
        transactionStatus === undefined ||
        transactionStatus === null ||
        String(transactionStatus).trim() === ''
    ) {
        throw new AppError('Payload notifikasi webhook Midtrans tidak lengkap.', 400);
    }

    const isSignatureValid = midtransGateway.verifyWebhookSignature({
        orderId,
        statusCode,
        grossAmount,
        signatureKey: payload.signature_key,
    });

    if (!isSignatureValid) {
        throw new AppError('Signature webhook Midtrans tidak valid.', 401);
    }

    const result = await applyMidtransStatusUpdate({
        midtransOrderId: String(orderId).trim(),
        midtransTransactionId: payload.transaction_id ? String(payload.transaction_id) : null,
        transactionStatus,
        fraudStatus: payload.fraud_status || null,
        rawNotification: payload,
    });

    if (result.isGroup) {
        const orderCodes = result.orders.map((order) => order.order_code);
        return {
            responseData: {
                group_payment_code: result.payment.midtrans_order_id,
                order_code: orderCodes[0] || result.payment.midtrans_order_id,
                order_codes: orderCodes,
                payment_status: result.orders[0]?.payment_status || PAYMENT_STATUSES.BELUM_BAYAR,
                order_status:
                    result.orders[0]?.order_status || ORDER_STATUSES.MENUNGGU_PEMBAYARAN,
            },
            realtimeOrders: result.realtimeOrders,
            eventType: result.eventType,
        };
    }

    return {
        responseData: {
            order_code: result.order.order_code,
            payment_status: result.order.payment_status,
            order_status: result.order.order_status,
        },
        realtimeOrders: result.realtimeOrders,
        eventType: result.eventType,
    };
}

async function fetchMidtransStatusOrPending(midtransOrderId, fallbackErrorMessage) {
    try {
        const statusRes = await midtransGateway.getTransactionStatus(midtransOrderId);
        return { isPending404: false, statusRes };
    } catch (err) {
        if (err instanceof AppError) {
            throw err;
        }

        const midtransHttpStatus = Number(
            err?.httpStatusCode ?? err?.ApiResponse?.status_code ?? 0,
        );
        if (midtransHttpStatus === 404) {
            return { isPending404: true, statusRes: null };
        }

        throw new AppError(fallbackErrorMessage, 502);
    }
}

/**
 * Mengecek ulang status transaksi terakhir ke Midtrans Status API dan menyinkronkannya ke database.
 */
async function checkMidtransPaymentStatus(orderCodeOrId) {
    const lookup = buildOrderLookupCondition(orderCodeOrId, 1);
    const orderRes = await pool.query(
        `SELECT *
         FROM orders
         WHERE ${lookup.clause}
         LIMIT 1`,
        [lookup.param],
    );

    if (orderRes.rows.length === 0) {
        throw new AppError('Pesanan tidak ditemukan.', 404);
    }

    const orderRow = orderRes.rows[0];
    const paymentRes = await pool.query(
        `SELECT *
         FROM payments
         WHERE (order_id = $1 OR (group_order_ids IS NOT NULL AND $1 = ANY(group_order_ids)))
           AND midtrans_order_id IS NOT NULL
         ORDER BY created_at DESC, id DESC
         LIMIT 1`,
        [orderRow.id],
    );

    if (paymentRes.rows.length === 0) {
        throw new AppError('Transaksi Midtrans untuk pesanan ini belum dibuat.', 404);
    }

    const latestPayment = paymentRes.rows[0];

    if (orderRow.payment_status === PAYMENT_STATUSES.LUNAS) {
        return {
            responseData: {
                order_code: orderRow.order_code,
                midtrans_order_id: latestPayment.midtrans_order_id,
                transaction_status:
                    latestPayment.status === PAYMENT_RECORD_STATUSES.PAID
                        ? 'settlement'
                        : latestPayment.status,
                payment_status: orderRow.payment_status,
                order_status: orderRow.order_status,
            },
            realtimeOrders: [],
            eventType: null,
        };
    }

    const { isPending404, statusRes } = await fetchMidtransStatusOrPending(
        latestPayment.midtrans_order_id,
        'Gagal memeriksa status pembayaran ke Midtrans. Silakan coba beberapa saat lagi.',
    );

    if (isPending404) {
        return {
            responseData: {
                order_code: orderRow.order_code,
                midtrans_order_id: latestPayment.midtrans_order_id,
                transaction_status: 'pending',
                payment_status: orderRow.payment_status,
                order_status: orderRow.order_status,
            },
            realtimeOrders: [],
            eventType: null,
        };
    }

    const updated = await applyMidtransStatusUpdate({
        midtransOrderId: latestPayment.midtrans_order_id,
        midtransTransactionId: statusRes.transaction_id ? String(statusRes.transaction_id) : null,
        transactionStatus: statusRes.transaction_status,
        fraudStatus: statusRes.fraud_status || null,
        rawNotification: statusRes,
    });

    const syncedOrder = updated.orders.find((o) => o.id === orderRow.id) || updated.order;

    return {
        responseData: {
            order_code: syncedOrder.order_code,
            midtrans_order_id: latestPayment.midtrans_order_id,
            transaction_status: String(statusRes.transaction_status || updated.payment.status),
            payment_status: syncedOrder.payment_status,
            order_status: syncedOrder.order_status,
        },
        realtimeOrders: updated.realtimeOrders,
        eventType: updated.eventType,
    };
}

/**
 * Mengecek ulang status transaksi grup Midtrans ke Status API dan menyinkronkan semua pesanan grup.
 */
async function checkGroupMidtransPaymentStatus(groupPaymentCode) {
    const normalizedCode = String(groupPaymentCode || '').trim();
    const paymentRes = await pool.query(
        `SELECT *
         FROM payments
         WHERE UPPER(midtrans_order_id) = UPPER($1)
           AND group_order_ids IS NOT NULL
         LIMIT 1`,
        [normalizedCode],
    );

    if (paymentRes.rows.length === 0) {
        throw new AppError('Transaksi pembayaran grup Midtrans tidak ditemukan.', 404);
    }

    const groupPayment = paymentRes.rows[0];
    const ordersRes = await pool.query(
        `SELECT *
         FROM orders
         WHERE id = ANY($1::uuid[])
           AND data_source = 'live'
         ORDER BY created_at ASC`,
        [groupPayment.group_order_ids],
    );

    const groupOrders = ordersRes.rows;
    const orderCodes = groupOrders.map((order) => order.order_code);
    const allAlreadyPaid =
        groupOrders.length > 0 &&
        groupOrders.every((order) => order.payment_status === PAYMENT_STATUSES.LUNAS);

    if (allAlreadyPaid) {
        return {
            responseData: {
                group_payment_code: groupPayment.midtrans_order_id,
                transaction_status:
                    groupPayment.status === PAYMENT_RECORD_STATUSES.PAID
                        ? 'settlement'
                        : groupPayment.status,
                payment_status: PAYMENT_STATUSES.LUNAS,
                order_codes: orderCodes,
            },
            realtimeOrders: [],
            eventType: null,
        };
    }

    const { isPending404, statusRes } = await fetchMidtransStatusOrPending(
        groupPayment.midtrans_order_id,
        'Gagal memeriksa status pembayaran grup ke Midtrans. Silakan coba beberapa saat lagi.',
    );

    if (isPending404) {
        return {
            responseData: {
                group_payment_code: groupPayment.midtrans_order_id,
                transaction_status: 'pending',
                payment_status: groupOrders[0]?.payment_status || PAYMENT_STATUSES.BELUM_BAYAR,
                order_codes: orderCodes,
            },
            realtimeOrders: [],
            eventType: null,
        };
    }

    const updated = await applyMidtransStatusUpdate({
        midtransOrderId: groupPayment.midtrans_order_id,
        midtransTransactionId: statusRes.transaction_id ? String(statusRes.transaction_id) : null,
        transactionStatus: statusRes.transaction_status,
        fraudStatus: statusRes.fraud_status || null,
        rawNotification: statusRes,
    });

    const syncedOrderCodes = updated.orders.map((order) => order.order_code);
    const aggregatePaymentStatus = updated.orders.every(
        (order) => order.payment_status === PAYMENT_STATUSES.LUNAS,
    )
        ? PAYMENT_STATUSES.LUNAS
        : updated.orders[0]?.payment_status || PAYMENT_STATUSES.BELUM_BAYAR;

    return {
        responseData: {
            group_payment_code: groupPayment.midtrans_order_id,
            transaction_status: String(statusRes.transaction_status || updated.payment.status),
            payment_status: aggregatePaymentStatus,
            order_codes: syncedOrderCodes,
        },
        realtimeOrders: updated.realtimeOrders,
        eventType: updated.eventType,
    };
}

module.exports = {
    confirmCashierOrder,
    confirmCashierTable,
    createMidtransPayment,
    createGroupMidtransPayment,
    handleMidtransWebhook,
    checkMidtransPaymentStatus,
    checkGroupMidtransPaymentStatus,
};
