const { PUBLIC_PAYMENT_METHODS } = require('../constants/order');

function emitToRooms(io, rooms, eventName, payload) {
    if (!io) {
        return;
    }

    const uniqueRooms = [...new Set(rooms.filter(Boolean))];
    if (uniqueRooms.length === 0) {
        return;
    }

    let target = io;
    for (const room of uniqueRooms) {
        target = target.to(room);
    }
    target.emit(eventName, payload);
}

function formatRealtimeItems(items = [], { includeSubtotal = true } = {}) {
    return items.map((item) => {
        const mapped = {
            menu_name: item.menu_name,
            variant_name: item.variant_name ?? null,
            quantity: Number(item.quantity),
            note: item.note ?? '',
        };
        if (includeSubtotal) {
            mapped.subtotal = Number(item.subtotal);
        }
        return mapped;
    });
}

function buildTableRoom(order) {
    return order?.table?.code ? `table:${order.table.code}` : null;
}

/**
 * Memancarkan event order:created ke kasir (khusus metode bayar kasir) dan pelanggan satu meja.
 */
function emitOrderCreated(io, order) {
    const rooms = [];
    if (order.payment_method === PUBLIC_PAYMENT_METHODS.KASIR) {
        rooms.push('cashier');
    }
    if (order.order_type === 'meja') {
        rooms.push(buildTableRoom(order));
    }

    emitToRooms(io, rooms, 'order:created', {
        id: order.id,
        order_code: order.order_code,
        order_type: order.order_type,
        table: order.table,
        customer_name: order.customer_name,
        guest_count: order.guest_count,
        payment_method: order.payment_method,
        payment_status: order.payment_status,
        order_status: order.order_status,
        pay_separately: Boolean(order.pay_separately),
        total_amount: order.total_amount,
        items: formatRealtimeItems(order.items, { includeSubtotal: true }),
        created_at: order.created_at,
    });
}

/**
 * Memancarkan event order:paid saat pesanan lunas agar langsung masuk ke antrean dapur dan kasir.
 */
function emitOrderPaid(io, order) {
    const rooms = [
        'kitchen',
        'cashier',
        buildTableRoom(order),
        `order:${order.order_code}`,
    ];

    emitToRooms(io, rooms, 'order:paid', {
        id: order.id,
        order_code: order.order_code,
        order_type: order.order_type,
        table: order.table,
        customer_name: order.customer_name,
        guest_count: order.guest_count,
        payment_method: order.payment_method,
        payment_status: order.payment_status,
        order_status: order.order_status,
        pay_separately: Boolean(order.pay_separately),
        total_amount: order.total_amount,
        items: formatRealtimeItems(order.items, { includeSubtotal: false }),
        paid_at: order.paid_at,
    });
}

/**
 * Memancarkan event order:status_updated saat staf memperbarui status pesanan.
 */
function emitOrderStatusUpdated(io, order) {
    const rooms = [
        'cashier',
        'kitchen',
        buildTableRoom(order),
        `order:${order.order_code}`,
    ];

    emitToRooms(io, rooms, 'order:status_updated', {
        id: order.id,
        order_code: order.order_code,
        table: order.table,
        payment_status: order.payment_status,
        order_status: order.order_status,
        status_history: order.status_history,
        updated_at: order.updated_at,
    });
}

/**
 * Memancarkan event payment:status_updated saat status pembayaran non-lunas berubah atau ganti metode bayar.
 */
function emitPaymentStatusUpdated(io, order, { notifyCashier = false } = {}) {
    const rooms = [
        `order:${order.order_code}`,
        buildTableRoom(order),
        notifyCashier ? 'cashier' : null,
    ];

    emitToRooms(io, rooms, 'payment:status_updated', {
        order_id: order.id,
        order_code: order.order_code,
        table: order.table,
        payment_method: order.payment_method,
        payment_status: order.payment_status,
        order_status: order.order_status,
        updated_at: order.updated_at,
    });
}

function emitOrderSplitUpdated(io, order) {
    const rooms = [
        buildTableRoom(order),
        `order:${order.order_code}`,
        'cashier',
    ];

    emitToRooms(io, rooms, 'order:split_updated', {
        id: order.id,
        order_code: order.order_code,
        table: order.table,
        pay_separately: Boolean(order.pay_separately),
    });
}

module.exports = {
    emitOrderCreated,
    emitOrderPaid,
    emitOrderStatusUpdated,
    emitPaymentStatusUpdated,
    emitOrderSplitUpdated,
};
