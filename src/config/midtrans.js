const crypto = require('crypto');
const midtransClient = require('midtrans-client');
const AppError = require('../utils/app-error');

let cachedClientKey = null;
let cachedSnapClient = null;

function getMidtransConfig() {
    const serverKey = String(process.env.MIDTRANS_SERVER_KEY || '').trim();
    const clientKey = String(process.env.MIDTRANS_CLIENT_KEY || '').trim();
    const isProduction = String(process.env.MIDTRANS_IS_PRODUCTION || 'false').trim().toLowerCase() === 'true';

    return {
        isProduction,
        serverKey,
        clientKey,
    };
}

function getSnapClient() {
    const config = getMidtransConfig();
    if (!config.serverKey) {
        throw new AppError('Konfigurasi MIDTRANS_SERVER_KEY belum diatur di server.', 500);
    }

    const cacheSignature = `${config.isProduction}:${config.serverKey}:${config.clientKey}`;
    if (!cachedSnapClient || cachedClientKey !== cacheSignature) {
        cachedSnapClient = new midtransClient.Snap(config);
        cachedClientKey = cacheSignature;
    }

    return cachedSnapClient;
}

/**
 * Mengembalikan server key Midtrans aktif untuk penandatanganan & verifikasi webhook.
 */
function getServerKey() {
    const { serverKey } = getMidtransConfig();
    if (!serverKey) {
        throw new AppError('Konfigurasi MIDTRANS_SERVER_KEY belum diatur di server.', 500);
    }
    return serverKey;
}

/**
 * Memverifikasi signature_key SHA512 dari notifikasi webhook Midtrans secara timing-safe.
 */
function verifyWebhookSignature({ orderId, statusCode, grossAmount, signatureKey }) {
    const serverKey = midtransGateway.getServerKey();
    const normalizedProvided = String(signatureKey || '').trim().toLowerCase();
    if (!normalizedProvided) {
        return false;
    }

    const expected = crypto
        .createHash('sha512')
        .update(`${String(orderId)}${String(statusCode)}${String(grossAmount)}${serverKey}`)
        .digest('hex')
        .toLowerCase();

    const providedBuffer = Buffer.from(normalizedProvided, 'utf8');
    const expectedBuffer = Buffer.from(expected, 'utf8');

    if (providedBuffer.length !== expectedBuffer.length) {
        return false;
    }

    return crypto.timingSafeEqual(providedBuffer, expectedBuffer);
}

/**
 * Membuat transaksi Midtrans Snap (token & redirect URL) lewat sandbox/production client.
 */
async function createSnapTransaction(parameter) {
    const snap = getSnapClient();
    return snap.createTransaction(parameter);
}

/**
 * Mengecek status transaksi terkini langsung ke Midtrans Status API.
 */
async function getTransactionStatus(midtransOrderId) {
    const snap = getSnapClient();
    return snap.transaction.status(midtransOrderId);
}

const midtransGateway = {
    getMidtransConfig,
    getServerKey,
    verifyWebhookSignature,
    createSnapTransaction,
    getTransactionStatus,
};

module.exports = midtransGateway;
