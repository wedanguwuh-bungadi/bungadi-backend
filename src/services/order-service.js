const pool = require('../config/db');
const AppError = require('../utils/app-error');
const { withTransaction } = require('../utils/db-transaction');
const { isValidUuid } = require('../validators/common-validator');
const { STAFF_ROLES } = require('../constants/auth');
const { ANALYTICS_DATA_SOURCES, WIB_TIMEZONE } = require('../constants/analytics');
const {
    ORDER_TYPES,
    PAYMENT_STATUSES,
    ORDER_STATUSES,
    KITCHEN_VISIBLE_STATUSES,
    ORDER_STATUS_TRANSITIONS,
} = require('../constants/order');

function toIsoOrNull(value) {
    if (!value) {
        return null;
    }
    return value instanceof Date ? value.toISOString() : value;
}

function getWibDateString(date = new Date()) {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jakarta',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(date);
}

function formatOrderItem(row) {
    return {
        id: row.id,
        menu_id: row.menu_id ?? null,
        menu_name: row.menu_name,
        variant_name: row.variant_name ?? null,
        unit_price: Number(row.unit_price),
        quantity: Number(row.quantity),
        subtotal: Number(row.subtotal),
        note: row.note ?? '',
    };
}

function formatPaymentSummary(row) {
    if (!row) {
        return null;
    }
    return {
        id: row.id,
        method: row.method,
        status: row.status,
        amount: Number(row.amount),
        midtrans_order_id: row.midtrans_order_id ?? null,
        snap_token: row.snap_token ?? null,
        redirect_url: row.redirect_url ?? null,
        qris_url: row.qris_url ?? null,
        paid_at: toIsoOrNull(row.paid_at),
        created_at: toIsoOrNull(row.created_at),
    };
}

function formatOrder(row, items = [], options = {}) {
    const { includeCashierFields = false, payment = undefined, table = undefined } = options;

    let resolvedTable = null;
    if (table !== undefined) {
        resolvedTable = table;
    } else if (row.table_id && row.table_code) {
        resolvedTable = {
            id: row.table_id,
            code: row.table_code,
            name: row.table_name,
        };
    }

    const formatted = {
        id: row.id,
        order_code: row.order_code,
        order_type: row.order_type,
        table_id: row.table_id ?? null,
        table: resolvedTable,
        customer_name: row.customer_name ?? '',
        guest_count: Number(row.guest_count),
        note: row.note ?? '',
        packaging_type: row.packaging_type ?? null,
        payment_method: row.payment_method,
        payment_status: row.payment_status,
        order_status: row.order_status,
        total_amount: Number(row.total_amount),
        data_source: row.data_source || ANALYTICS_DATA_SOURCES.LIVE,
        items,
        status_history: Array.isArray(row.status_history) ? row.status_history : [],
        paid_at: toIsoOrNull(row.paid_at),
        created_at: toIsoOrNull(row.created_at),
        updated_at: toIsoOrNull(row.updated_at),
    };

    if (includeCashierFields) {
        formatted.cash_received =
            row.cash_received !== null && row.cash_received !== undefined
                ? Number(row.cash_received)
                : null;
        formatted.cash_change =
            row.cash_change !== null && row.cash_change !== undefined
                ? Number(row.cash_change)
                : null;
    }

    if (payment !== undefined) {
        formatted.payment = payment;
    }

    return formatted;
}

function buildOrderLookupCondition(orderCodeOrId, paramIndex = 1, tableAlias = '') {
    const prefix = tableAlias ? `${tableAlias}.` : '';
    const trimmed = String(orderCodeOrId || '').trim();
    if (isValidUuid(trimmed)) {
        return {
            clause: `${prefix}id = $${paramIndex} AND ${prefix}data_source = 'live'`,
            param: trimmed,
        };
    }

    return {
        clause: `UPPER(${prefix}order_code) = UPPER($${paramIndex}) AND ${prefix}data_source = 'live'`,
        param: trimmed,
    };
}

async function fetchTableSummary(dbClient, tableId) {
    if (!tableId) {
        return null;
    }

    const res = await dbClient.query('SELECT id, code, name FROM tables WHERE id = $1 LIMIT 1', [
        tableId,
    ]);
    if (res.rows.length === 0) {
        return null;
    }

    const row = res.rows[0];
    return {
        id: row.id,
        code: row.code,
        name: row.name,
    };
}

async function loadOrderItemsByOrderIds(dbClient, orderIds) {
    const itemsMap = new Map();
    if (!Array.isArray(orderIds) || orderIds.length === 0) {
        return itemsMap;
    }

    const result = await dbClient.query(
        `SELECT id, order_id, menu_id, menu_name, variant_name, unit_price, quantity, subtotal, note, created_at
         FROM order_items
         WHERE order_id = ANY($1::uuid[])
         ORDER BY created_at ASC, id ASC`,
        [orderIds],
    );

    for (const row of result.rows) {
        if (!itemsMap.has(row.order_id)) {
            itemsMap.set(row.order_id, []);
        }
        itemsMap.get(row.order_id).push(formatOrderItem(row));
    }

    return itemsMap;
}

function resolveOrderItemVariant(menu, rawVariantName) {
    const availableVariants = Array.isArray(menu.variants) ? menu.variants : [];
    const trimmedInput = typeof rawVariantName === 'string' ? rawVariantName.trim() : '';

    if (availableVariants.length > 0) {
        if (!trimmedInput) {
            throw new AppError(
                `Menu "${menu.name}" wajib memilih varian (${availableVariants.join(', ')}).`,
                422,
            );
        }

        const matched = availableVariants.find(
            (variant) => String(variant).trim().toLowerCase() === trimmedInput.toLowerCase(),
        );

        if (!matched) {
            throw new AppError(
                `Varian "${trimmedInput}" tidak valid untuk menu "${menu.name}". Pilihan: ${availableVariants.join(', ')}.`,
                422,
            );
        }

        return matched;
    }

    if (trimmedInput) {
        throw new AppError(`Menu "${menu.name}" tidak memiliki pilihan varian.`, 422);
    }

    return null;
}

async function generateNextOrderCode(client, now) {
    const dateCompact = getWibDateString(now).replace(/-/g, '');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `order_code_${dateCompact}`,
    ]);

    const seqRes = await client.query(
        `SELECT COALESCE(MAX(SUBSTRING(order_code FROM '[0-9]+$')::int), 0) AS max_seq
         FROM orders
         WHERE order_code ~ $1`,
        [`^ORD-${dateCompact}-[0-9]+$`],
    );

    const nextSeq = Number(seqRes.rows[0]?.max_seq || 0) + 1;
    return `ORD-${dateCompact}-${String(nextSeq).padStart(4, '0')}`;
}

async function insertOrderItemsBatch(client, orderId, preparedItems) {
    const placeholders = [];
    const values = [];
    let idx = 1;

    for (const item of preparedItems) {
        placeholders.push(
            `($${idx}, $${idx + 1}, $${idx + 2}, $${idx + 3}, $${idx + 4}, $${idx + 5}, $${idx + 6}, $${idx + 7})`,
        );
        values.push(
            orderId,
            item.menu_id,
            item.menu_name,
            item.variant_name,
            item.unit_price,
            item.quantity,
            item.subtotal,
            item.note,
        );
        idx += 8;
    }

    const result = await client.query(
        `INSERT INTO order_items (
            order_id,
            menu_id,
            menu_name,
            variant_name,
            unit_price,
            quantity,
            subtotal,
            note
         )
         VALUES ${placeholders.join(', ')}
         RETURNING id, order_id, menu_id, menu_name, variant_name, unit_price, quantity, subtotal, note, created_at`,
        values,
    );

    return result.rows.map(formatOrderItem);
}

/**
 * Menjalankan pembuatan pesanan resmi (orders + order_items) dalam transaksi DB yang sedang berjalan.
 */
async function createOrderWithClient(client, payload) {
    let table = null;
    let tableId = null;

    if (payload.order_type === ORDER_TYPES.MEJA) {
        const tableRes = await client.query(
            'SELECT id, code, name, is_active FROM tables WHERE id = $1 LIMIT 1',
            [payload.table_id],
        );

        if (tableRes.rows.length === 0) {
            throw new AppError('Meja tidak ditemukan.', 404);
        }

        const tableRow = tableRes.rows[0];
        if (!tableRow.is_active) {
            throw new AppError(
                'Meja sedang tidak aktif dan tidak dapat menerima pesanan.',
                400,
            );
        }

        tableId = tableRow.id;
        table = {
            id: tableRow.id,
            code: tableRow.code,
            name: tableRow.name,
        };
    }

    const uniqueMenuIds = [...new Set(payload.items.map((item) => item.menu_id))];
    const menuRes = await client.query(
        'SELECT id, name, price, variants, is_available FROM menus WHERE id = ANY($1::uuid[])',
        [uniqueMenuIds],
    );

    const menuMap = new Map(menuRes.rows.map((row) => [row.id, row]));
    const preparedItems = [];
    let totalAmount = 0;

    for (const item of payload.items) {
        const menu = menuMap.get(item.menu_id);
        if (!menu) {
            throw new AppError('Salah satu menu yang dipilih tidak ditemukan.', 404);
        }
        if (!menu.is_available) {
            throw new AppError(`Menu "${menu.name}" sedang habis dan tidak tersedia.`, 422);
        }

        const resolvedVariant = resolveOrderItemVariant(menu, item.variant_name);
        const unitPrice = Number(menu.price);
        const subtotal = unitPrice * item.quantity;
        totalAmount += subtotal;

        preparedItems.push({
            menu_id: menu.id,
            menu_name: menu.name,
            variant_name: resolvedVariant,
            unit_price: unitPrice,
            quantity: item.quantity,
            subtotal,
            note: typeof item.note === 'string' ? item.note.trim() : '',
        });
    }

    // Ambil timestamp setelah advisory lock diperoleh agar created_at selalu berurutan sesuai order_code
    const orderCode = await generateNextOrderCode(client, new Date());
    const nowIso = new Date().toISOString();
    const initialHistory = [{ status: ORDER_STATUSES.MENUNGGU_PEMBAYARAN, at: nowIso }];
    const customerName =
        typeof payload.customer_name === 'string' ? payload.customer_name.trim() : '';
    const orderNote = typeof payload.note === 'string' ? payload.note.trim() : '';
    const packagingType =
        payload.order_type === ORDER_TYPES.BUNGKUS &&
        typeof payload.packaging_type === 'string' &&
        payload.packaging_type.trim()
            ? payload.packaging_type.trim()
            : null;

    const orderRes = await client.query(
        `INSERT INTO orders (
            order_code,
            table_id,
            order_type,
            customer_name,
            guest_count,
            note,
            packaging_type,
            payment_method,
            payment_status,
            order_status,
            total_amount,
            status_history,
            data_source,
            created_at,
            updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, 'live', $13, $13)
         RETURNING *`,
        [
            orderCode,
            tableId,
            payload.order_type,
            customerName,
            payload.guest_count,
            orderNote,
            packagingType,
            payload.payment_method,
            PAYMENT_STATUSES.BELUM_BAYAR,
            ORDER_STATUSES.MENUNGGU_PEMBAYARAN,
            totalAmount,
            JSON.stringify(initialHistory),
            nowIso,
        ],
    );

    const orderRow = orderRes.rows[0];
    const insertedItems = await insertOrderItemsBatch(client, orderRow.id, preparedItems);

    return formatOrder(orderRow, insertedItems, { table });
}

/**
 * Membuat pesanan baru dengan validasi meja, ketersediaan menu, varian,
 * dan kalkulasi subtotal/total_amount sepenuhnya di server.
 */
async function createOrder(payload) {
    return withTransaction((client) => createOrderWithClient(client, payload));
}

async function loadLatestPaymentSummary(dbClient, orderId) {
    const paymentRes = await dbClient.query(
        `SELECT id, method, status, amount, midtrans_order_id, snap_token, redirect_url, qris_url, paid_at, created_at
         FROM payments
         WHERE order_id = $1
         ORDER BY created_at DESC, id DESC
         LIMIT 1`,
        [orderId],
    );
    return formatPaymentSummary(paymentRes.rows[0]);
}

/**
 * Mengambil detail pesanan publik berdasarkan order_code atau UUID id.
 */
async function getOrderByCodeOrId(orderCodeOrId) {
    const lookup = buildOrderLookupCondition(orderCodeOrId, 1, 'o');
    const orderRes = await pool.query(
        `SELECT o.*, t.code AS table_code, t.name AS table_name
         FROM orders o
         LEFT JOIN tables t ON t.id = o.table_id
         WHERE ${lookup.clause}
         LIMIT 1`,
        [lookup.param],
    );

    if (orderRes.rows.length === 0) {
        throw new AppError('Pesanan tidak ditemukan.', 404);
    }

    const orderRow = orderRes.rows[0];
    const [itemsMap, payment] = await Promise.all([
        loadOrderItemsByOrderIds(pool, [orderRow.id]),
        loadLatestPaymentSummary(pool, orderRow.id),
    ]);

    return formatOrder(orderRow, itemsMap.get(orderRow.id) || [], { payment });
}

/**
 * Mengambil daftar pesanan live aktif pada suatu meja (untuk tracking bersama satu meja).
 */
async function listTableOrders(tableCode, filters = {}) {
    const normalizedCode = String(tableCode || '').trim().toUpperCase();
    const tableRes = await pool.query(
        'SELECT id, code, name, is_active FROM tables WHERE UPPER(code) = $1 LIMIT 1',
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

    const includeCompleted = filters.include_completed === true;
    const queryParams = [table.id];
    let statusCondition = "o.order_status NOT IN ('selesai', 'dibatalkan')";

    if (includeCompleted) {
        queryParams.push(getWibDateString());
        statusCondition = `(
            o.order_status NOT IN ('selesai', 'dibatalkan')
            OR (
                o.order_status = 'selesai'
                AND (o.created_at AT TIME ZONE 'Asia/Jakarta')::date = $2::date
            )
        )`;
    }

    const ordersRes = await pool.query(
        `SELECT o.*
         FROM orders o
         WHERE o.table_id = $1
           AND o.data_source = 'live'
           AND ${statusCondition}
         ORDER BY o.created_at ASC`,
        queryParams,
    );

    const orderIds = ordersRes.rows.map((row) => row.id);
    const itemsMap = await loadOrderItemsByOrderIds(pool, orderIds);

    return {
        table,
        orders: ordersRes.rows.map((row) =>
            formatOrder(row, itemsMap.get(row.id) || [], { table }),
        ),
    };
}

/**
 * Mengambil daftar pesanan untuk staf (default antrean live hari ini; admin dapat
 * memfilter data_source = 'sintetis' | 'all', start_date/end_date WIB, serta pagination).
 */
async function listStaffOrders(filters = {}, actorUser) {
    const dataSource = filters.data_source || ANALYTICS_DATA_SOURCES.LIVE;
    if (actorUser.role !== STAFF_ROLES.ADMIN && dataSource !== ANALYTICS_DATA_SOURCES.LIVE) {
        throw new AppError(
            'Hanya admin yang dapat mengakses data pesanan historis atau gabungan.',
            403,
        );
    }

    const conditions = [];
    const values = [];

    if (dataSource === ANALYTICS_DATA_SOURCES.LIVE) {
        conditions.push("o.data_source = 'live'");
    } else if (dataSource === ANALYTICS_DATA_SOURCES.SINTETIS) {
        values.push(ANALYTICS_DATA_SOURCES.SINTETIS);
        conditions.push(`o.data_source = $${values.length}`);
    }

    if (actorUser.role === STAFF_ROLES.DAPUR) {
        values.push(PAYMENT_STATUSES.LUNAS);
        conditions.push(`o.payment_status = $${values.length}`);

        values.push(KITCHEN_VISIBLE_STATUSES);
        conditions.push(`o.order_status = ANY($${values.length}::text[])`);
    }

    if (Array.isArray(filters.order_status) && filters.order_status.length > 0) {
        values.push(filters.order_status);
        conditions.push(`o.order_status = ANY($${values.length}::text[])`);
    }

    if (Array.isArray(filters.payment_status) && filters.payment_status.length > 0) {
        values.push(filters.payment_status);
        conditions.push(`o.payment_status = ANY($${values.length}::text[])`);
    }

    if (filters.payment_method) {
        values.push(filters.payment_method);
        conditions.push(`o.payment_method = $${values.length}`);
    }

    if (filters.table_id) {
        values.push(filters.table_id);
        conditions.push(`o.table_id = $${values.length}`);
    }

    const hasCustomRange = Boolean(filters.start_date || filters.end_date);
    if (hasCustomRange) {
        if (filters.start_date) {
            values.push(filters.start_date);
            conditions.push(
                `o.created_at >= ($${values.length}::date::timestamp AT TIME ZONE '${WIB_TIMEZONE}')`,
            );
        }
        if (filters.end_date) {
            values.push(filters.end_date);
            conditions.push(
                `o.created_at < (($${values.length}::date + 1)::timestamp AT TIME ZONE '${WIB_TIMEZONE}')`,
            );
        }
    } else if (filters.date && filters.date !== 'all') {
        values.push(filters.date);
        conditions.push(`(o.created_at AT TIME ZONE '${WIB_TIMEZONE}')::date = $${values.length}::date`);
    } else if (!filters.date && dataSource === ANALYTICS_DATA_SOURCES.LIVE) {
        values.push(getWibDateString());
        conditions.push(`(o.created_at AT TIME ZONE '${WIB_TIMEZONE}')::date = $${values.length}::date`);
    }

    if (typeof filters.search === 'string' && filters.search.trim()) {
        values.push(`%${filters.search.trim()}%`);
        conditions.push(
            `(o.order_code ILIKE $${values.length} OR o.customer_name ILIKE $${values.length})`,
        );
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const isPaginated =
        filters.page !== undefined ||
        filters.limit !== undefined ||
        dataSource !== ANALYTICS_DATA_SOURCES.LIVE;
    const sortDir = (
        filters.sort || (dataSource !== ANALYTICS_DATA_SOURCES.LIVE ? 'desc' : 'asc')
    ).toUpperCase();

    if (!isPaginated) {
        const ordersRes = await pool.query(
            `SELECT o.*, t.code AS table_code, t.name AS table_name
             FROM orders o
             LEFT JOIN tables t ON t.id = o.table_id
             ${whereSql}
             ORDER BY o.created_at ${sortDir}`,
            values,
        );

        const orderIds = ordersRes.rows.map((row) => row.id);
        const itemsMap = await loadOrderItemsByOrderIds(pool, orderIds);
        const includeCashierFields = actorUser.role !== STAFF_ROLES.DAPUR;

        return {
            orders: ordersRes.rows.map((row) =>
                formatOrder(row, itemsMap.get(row.id) || [], { includeCashierFields }),
            ),
        };
    }

    const page = filters.page || 1;
    const limit = filters.limit || 50;
    const offset = (page - 1) * limit;
    const limitPlaceholder = `$${values.length + 1}`;
    const offsetPlaceholder = `$${values.length + 2}`;

    const [countRes, ordersRes] = await Promise.all([
        pool.query(`SELECT COUNT(*)::int AS total FROM orders o ${whereSql}`, values),
        pool.query(
            `SELECT o.*, t.code AS table_code, t.name AS table_name
             FROM orders o
             LEFT JOIN tables t ON t.id = o.table_id
             ${whereSql}
             ORDER BY o.created_at ${sortDir}, o.id ${sortDir}
             LIMIT ${limitPlaceholder} OFFSET ${offsetPlaceholder}`,
            [...values, limit, offset],
        ),
    ]);

    const orderIds = ordersRes.rows.map((row) => row.id);
    const itemsMap = await loadOrderItemsByOrderIds(pool, orderIds);
    const includeCashierFields = actorUser.role !== STAFF_ROLES.DAPUR;
    const total = Number(countRes.rows[0]?.total ?? 0);

    return {
        orders: ordersRes.rows.map((row) =>
            formatOrder(row, itemsMap.get(row.id) || [], { includeCashierFields }),
        ),
        pagination: {
            page,
            limit,
            total,
            total_pages: total > 0 ? Math.ceil(total / limit) : 0,
        },
    };
}

/**
 * Mengubah metode pembayaran pesanan yang masih menunggu pembayaran (mis. midtrans -> kasir).
 */
async function updateOrderPaymentMethod(orderCodeOrId, nextMethod) {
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
            existing.order_status !== ORDER_STATUSES.MENUNGGU_PEMBAYARAN ||
            existing.payment_status === PAYMENT_STATUSES.LUNAS
        ) {
            throw new AppError(
                'Metode pembayaran tidak dapat diubah karena pesanan sudah lunas atau dibatalkan.',
                409,
            );
        }

        const previousMethod = existing.payment_method;
        const updatedRes = await client.query(
            `UPDATE orders
             SET payment_method = $1,
                 payment_status = $2
             WHERE id = $3
             RETURNING *`,
            [nextMethod, PAYMENT_STATUSES.BELUM_BAYAR, existing.id],
        );

        const updatedRow = updatedRes.rows[0];
        const table = await fetchTableSummary(client, updatedRow.table_id);
        const itemsMap = await loadOrderItemsByOrderIds(client, [updatedRow.id]);

        return {
            order: formatOrder(updatedRow, itemsMap.get(updatedRow.id) || [], { table }),
            previousMethod,
        };
    });
}

/**
 * Memperbarui order_status sesuai matriks transisi dan izin role staf.
 */
async function updateOrderStatus(orderId, nextStatus, actorUser) {
    return withTransaction(async (client) => {
        const existingRes = await client.query(
            `SELECT *
             FROM orders
             WHERE id = $1
               AND data_source = 'live'
             LIMIT 1
             FOR UPDATE`,
            [orderId],
        );

        if (existingRes.rows.length === 0) {
            throw new AppError('Pesanan tidak ditemukan.', 404);
        }

        const existing = existingRes.rows[0];
        if (existing.order_status === nextStatus) {
            throw new AppError(`Pesanan sudah berstatus "${nextStatus}".`, 409);
        }

        const transition = ORDER_STATUS_TRANSITIONS[existing.order_status]?.[nextStatus];
        if (!transition) {
            if (
                existing.order_status === ORDER_STATUSES.MENUNGGU_PEMBAYARAN &&
                nextStatus === ORDER_STATUSES.DITERIMA
            ) {
                throw new AppError(
                    'Status "diterima" hanya dapat diproses melalui konfirmasi kasir atau webhook Midtrans.',
                    409,
                );
            }

            throw new AppError(
                `Transisi status dari "${existing.order_status}" ke "${nextStatus}" tidak valid.`,
                409,
            );
        }

        if (!transition.allowedRoles.includes(actorUser.role)) {
            throw new AppError(
                `Role ${actorUser.role} tidak memiliki izin untuk mengubah status menjadi "${nextStatus}".`,
                403,
            );
        }

        if (transition.requirePaid && existing.payment_status !== PAYMENT_STATUSES.LUNAS) {
            throw new AppError('Pesanan belum berstatus lunas sehingga belum dapat diproses.', 409);
        }

        const nowIso = new Date().toISOString();
        const currentHistory = Array.isArray(existing.status_history) ? existing.status_history : [];
        const updatedHistory = [...currentHistory, { status: nextStatus, at: nowIso }];

        const updatedRes = await client.query(
            `UPDATE orders
             SET order_status = $1,
                 status_history = $2::jsonb
             WHERE id = $3
             RETURNING *`,
            [nextStatus, JSON.stringify(updatedHistory), existing.id],
        );

        const updatedRow = updatedRes.rows[0];
        const table = await fetchTableSummary(client, updatedRow.table_id);
        const itemsMap = await loadOrderItemsByOrderIds(client, [updatedRow.id]);

        return formatOrder(updatedRow, itemsMap.get(updatedRow.id) || [], {
            table,
            includeCashierFields: actorUser.role !== STAFF_ROLES.DAPUR,
        });
    });
}

module.exports = {
    toIsoOrNull,
    getWibDateString,
    formatOrderItem,
    formatOrder,
    buildOrderLookupCondition,
    fetchTableSummary,
    loadOrderItemsByOrderIds,
    resolveOrderItemVariant,
    createOrderWithClient,
    createOrder,
    getOrderByCodeOrId,
    listTableOrders,
    listStaffOrders,
    updateOrderPaymentMethod,
    updateOrderStatus,
};
