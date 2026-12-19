const { Server } = require('socket.io');
const pool = require('../config/db');
const { createCorsOriginValidator } = require('../config/cors');
const { STAFF_ROLES } = require('../constants/auth');
const { verifyAccessToken, extractBearerToken } = require('../utils/jwt');
const { isValidUuid } = require('../validators/common-validator');
const { formatUser } = require('../services/user-service');

const TABLE_CODE_PATTERN = /^[A-Z0-9_-]{1,20}$/;
const ORDER_CODE_PATTERN = /^[A-Z0-9_-]{1,40}$/;
const GROUP_CODE_PATTERN = /^[A-Z0-9_-]{4,30}$/;

function extractSocketToken(handshake) {
    const authToken = handshake?.auth?.token;
    if (typeof authToken === 'string' && authToken.trim()) {
        const trimmed = authToken.trim();
        return extractBearerToken(trimmed) || trimmed;
    }

    return extractBearerToken(handshake?.headers?.authorization);
}

function normalizeRoomCode(value, pattern) {
    if (typeof value !== 'string') {
        return null;
    }
    const normalized = value.trim().toUpperCase();
    return pattern.test(normalized) ? normalized : null;
}

function sendAck(ack, payload) {
    if (typeof ack === 'function') {
        ack(payload);
    }
}

function registerRoomHandlers(socket, { eventBase, payloadKey, pattern, roomPrefix, errorMessage }) {
    socket.on(`join:${eventBase}`, (payload, ack) => {
        const code = normalizeRoomCode(payload?.[payloadKey], pattern);
        if (!code) {
            return sendAck(ack, { ok: false, message: errorMessage });
        }

        const room = `${roomPrefix}:${code}`;
        socket.join(room);
        return sendAck(ack, { ok: true, room });
    });

    socket.on(`leave:${eventBase}`, (payload, ack) => {
        const code = normalizeRoomCode(payload?.[payloadKey], pattern);
        if (!code) {
            return sendAck(ack, { ok: false, message: errorMessage });
        }

        const room = `${roomPrefix}:${code}`;
        socket.leave(room);
        return sendAck(ack, { ok: true, room });
    });
}

/**
 * Menginisialisasi Socket.io pada HTTP server, melakukan autentikasi handshake staf opsional,
 * serta menangani room staf (cashier/kitchen) dan room pelanggan (table/order/group).
 */
function initSocket(httpServer, app) {
    const io = new Server(httpServer, {
        cors: {
            origin: createCorsOriginValidator(),
            credentials: true,
        },
    });

    io.use(async (socket, next) => {
        try {
            const token = extractSocketToken(socket.handshake);
            if (!token) {
                socket.data.user = null;
                return next();
            }

            const payload = verifyAccessToken(token);
            if (!payload?.sub || !isValidUuid(payload.sub)) {
                return next(new Error('Token autentikasi socket tidak valid.'));
            }

            const result = await pool.query(
                'SELECT id, username, name, role, is_active FROM users WHERE id = $1 LIMIT 1',
                [payload.sub],
            );

            if (result.rows.length === 0) {
                return next(new Error('Sesi autentikasi socket tidak valid.'));
            }

            const user = result.rows[0];
            if (!user.is_active) {
                return next(new Error('Akun Anda sedang dinonaktifkan.'));
            }

            socket.data.user = formatUser(user);
            return next();
        } catch (err) {
            return next(new Error(err.message || 'Autentikasi socket gagal.'));
        }
    });

    io.on('connection', (socket) => {
        const user = socket.data.user;
        if (user) {
            if (user.role === STAFF_ROLES.KASIR || user.role === STAFF_ROLES.ADMIN) {
                socket.join('cashier');
            }
            if (user.role === STAFF_ROLES.DAPUR || user.role === STAFF_ROLES.ADMIN) {
                socket.join('kitchen');
            }
        }

        registerRoomHandlers(socket, {
            eventBase: 'table',
            payloadKey: 'table_code',
            pattern: TABLE_CODE_PATTERN,
            roomPrefix: 'table',
            errorMessage: 'Kode meja tidak valid.',
        });

        registerRoomHandlers(socket, {
            eventBase: 'order',
            payloadKey: 'order_code',
            pattern: ORDER_CODE_PATTERN,
            roomPrefix: 'order',
            errorMessage: 'Kode pesanan tidak valid.',
        });

        registerRoomHandlers(socket, {
            eventBase: 'group',
            payloadKey: 'group_code',
            pattern: GROUP_CODE_PATTERN,
            roomPrefix: 'group',
            errorMessage: 'Kode group order tidak valid.',
        });
    });

    if (app && typeof app.set === 'function') {
        app.set('io', io);
    }

    return io;
}

module.exports = {
    initSocket,
};
