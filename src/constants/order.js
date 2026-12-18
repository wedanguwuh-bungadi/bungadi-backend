const { STAFF_ROLES } = require('./auth');

const ORDER_TYPES = Object.freeze({
    MEJA: 'meja',
    BUNGKUS: 'bungkus',
});

const VALID_ORDER_TYPES = Object.freeze(Object.values(ORDER_TYPES));

const PUBLIC_PAYMENT_METHODS = Object.freeze({
    MIDTRANS: 'midtrans',
    KASIR: 'kasir',
});

const VALID_PUBLIC_PAYMENT_METHODS = Object.freeze(Object.values(PUBLIC_PAYMENT_METHODS));

const ALL_PAYMENT_METHODS = Object.freeze(['midtrans', 'qris', 'kasir', 'tunai']);

const PAYMENT_STATUSES = Object.freeze({
    BELUM_BAYAR: 'belum_bayar',
    MENUNGGU_VERIFIKASI: 'menunggu_verifikasi',
    LUNAS: 'lunas',
    GAGAL: 'gagal',
    KEDALUWARSA: 'kedaluwarsa',
});

const VALID_PAYMENT_STATUSES = Object.freeze(Object.values(PAYMENT_STATUSES));

const PAYMENT_RECORD_STATUSES = Object.freeze({
    PENDING: 'pending',
    SETTLEMENT: 'settlement',
    CAPTURE: 'capture',
    EXPIRE: 'expire',
    CANCEL: 'cancel',
    DENY: 'deny',
    PAID: 'paid',
});

const ORDER_STATUSES = Object.freeze({
    MENUNGGU_PEMBAYARAN: 'menunggu_pembayaran',
    DITERIMA: 'diterima',
    DIPROSES: 'diproses',
    SIAP_DIANTAR: 'siap_diantar',
    SELESAI: 'selesai',
    DIBATALKAN: 'dibatalkan',
});

const VALID_ORDER_STATUSES = Object.freeze(Object.values(ORDER_STATUSES));

const KITCHEN_VISIBLE_STATUSES = Object.freeze([
    ORDER_STATUSES.DITERIMA,
    ORDER_STATUSES.DIPROSES,
    ORDER_STATUSES.SIAP_DIANTAR,
    ORDER_STATUSES.SELESAI,
]);

/**
 * Matriks transisi status pesanan dan izin role staf sesuai API_CONTRACT.md.
 * Transisi menunggu_pembayaran -> diterima hanya melalui konfirmasi kasir atau webhook Midtrans.
 */
const ORDER_STATUS_TRANSITIONS = Object.freeze({
    [ORDER_STATUSES.MENUNGGU_PEMBAYARAN]: Object.freeze({
        [ORDER_STATUSES.DIBATALKAN]: Object.freeze({
            allowedRoles: [STAFF_ROLES.KASIR, STAFF_ROLES.ADMIN],
            requirePaid: false,
        }),
    }),
    [ORDER_STATUSES.DITERIMA]: Object.freeze({
        [ORDER_STATUSES.DIPROSES]: Object.freeze({
            allowedRoles: [STAFF_ROLES.DAPUR, STAFF_ROLES.KASIR, STAFF_ROLES.ADMIN],
            requirePaid: true,
        }),
    }),
    [ORDER_STATUSES.DIPROSES]: Object.freeze({
        [ORDER_STATUSES.SIAP_DIANTAR]: Object.freeze({
            allowedRoles: [STAFF_ROLES.DAPUR, STAFF_ROLES.KASIR, STAFF_ROLES.ADMIN],
            requirePaid: true,
        }),
    }),
    [ORDER_STATUSES.SIAP_DIANTAR]: Object.freeze({
        [ORDER_STATUSES.SELESAI]: Object.freeze({
            allowedRoles: [STAFF_ROLES.KASIR, STAFF_ROLES.ADMIN],
            requirePaid: true,
        }),
    }),
});

module.exports = {
    ORDER_TYPES,
    VALID_ORDER_TYPES,
    PUBLIC_PAYMENT_METHODS,
    VALID_PUBLIC_PAYMENT_METHODS,
    ALL_PAYMENT_METHODS,
    PAYMENT_STATUSES,
    VALID_PAYMENT_STATUSES,
    PAYMENT_RECORD_STATUSES,
    ORDER_STATUSES,
    VALID_ORDER_STATUSES,
    KITCHEN_VISIBLE_STATUSES,
    ORDER_STATUS_TRANSITIONS,
};
