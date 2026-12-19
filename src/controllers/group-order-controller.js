const { GROUP_MEMBER_TOKEN_HEADER } = require('../constants/group-order');
const groupOrderService = require('../services/group-order-service');
const { emitOrderCreated } = require('../socket/order-events');
const {
    emitGroupOrderUpdated,
    emitGroupMemberRemoved,
    emitGroupOrderCheckedOut,
} = require('../socket/group-order-events');
const { sendSuccess } = require('../utils/response');

function readMemberToken(req) {
    return req.get(GROUP_MEMBER_TOKEN_HEADER) || null;
}

async function createGroupOrder(req, res, next) {
    try {
        const payload = req.validated?.body || req.body;
        const result = await groupOrderService.createGroupOrder(payload);

        return sendSuccess(res, {
            statusCode: 201,
            message: 'Group order berhasil dibuat. Bagikan link kepada anggota meja.',
            data: result,
        });
    } catch (err) {
        return next(err);
    }
}

async function getGroupOrderDetail(req, res, next) {
    try {
        const { group_code: groupCode } = req.validated?.params || req.params;
        const data = await groupOrderService.getGroupOrderByCode(groupCode, readMemberToken(req));

        return sendSuccess(res, {
            message: 'Detail group order berhasil diambil.',
            data,
        });
    } catch (err) {
        return next(err);
    }
}

async function joinGroupOrder(req, res, next) {
    try {
        const { group_code: groupCode } = req.validated?.params || req.params;
        const payload = req.validated?.body || req.body;
        const { isRejoin, ...data } = await groupOrderService.joinGroupOrder(
            groupCode,
            payload,
            readMemberToken(req),
        );

        if (!isRejoin) {
            emitGroupOrderUpdated(req.app.get('io'), data.group_order);
        }

        return sendSuccess(res, {
            statusCode: isRejoin ? 200 : 201,
            message: isRejoin
                ? 'Berhasil terhubung kembali ke group order.'
                : 'Berhasil bergabung ke group order.',
            data,
        });
    } catch (err) {
        return next(err);
    }
}

async function addGroupItem(req, res, next) {
    try {
        const { group_code: groupCode } = req.validated?.params || req.params;
        const payload = req.validated?.body || req.body;
        const groupOrder = await groupOrderService.addGroupItem(
            groupCode,
            readMemberToken(req),
            payload,
        );

        emitGroupOrderUpdated(req.app.get('io'), groupOrder);

        return sendSuccess(res, {
            statusCode: 201,
            message: 'Menu berhasil ditambahkan ke pesanan grup.',
            data: groupOrder,
        });
    } catch (err) {
        return next(err);
    }
}

async function replaceMyGroupItems(req, res, next) {
    try {
        const { group_code: groupCode } = req.validated?.params || req.params;
        const payload = req.validated?.body || req.body;
        const groupOrder = await groupOrderService.replaceMyGroupItems(
            groupCode,
            readMemberToken(req),
            payload,
        );

        emitGroupOrderUpdated(req.app.get('io'), groupOrder);

        return sendSuccess(res, {
            message: 'Pilihan menu Anda di grup berhasil disimpan.',
            data: groupOrder,
        });
    } catch (err) {
        return next(err);
    }
}

async function updateGroupItem(req, res, next) {
    try {
        const { group_code: groupCode, item_id: itemId } = req.validated?.params || req.params;
        const payload = req.validated?.body || req.body;
        const groupOrder = await groupOrderService.updateGroupItem(
            groupCode,
            itemId,
            readMemberToken(req),
            payload,
        );

        emitGroupOrderUpdated(req.app.get('io'), groupOrder);

        return sendSuccess(res, {
            message: 'Item pesanan grup berhasil diperbarui.',
            data: groupOrder,
        });
    } catch (err) {
        return next(err);
    }
}

async function deleteGroupItem(req, res, next) {
    try {
        const { group_code: groupCode, item_id: itemId } = req.validated?.params || req.params;
        const groupOrder = await groupOrderService.deleteGroupItem(
            groupCode,
            itemId,
            readMemberToken(req),
        );

        emitGroupOrderUpdated(req.app.get('io'), groupOrder);

        return sendSuccess(res, {
            message: 'Item pesanan grup berhasil dihapus.',
            data: groupOrder,
        });
    } catch (err) {
        return next(err);
    }
}

async function updateMemberReady(req, res, next) {
    try {
        const { group_code: groupCode } = req.validated?.params || req.params;
        const { is_ready: isReady } = req.validated?.body || req.body;
        const groupOrder = await groupOrderService.updateMemberReady(
            groupCode,
            readMemberToken(req),
            isReady,
        );

        emitGroupOrderUpdated(req.app.get('io'), groupOrder);

        return sendSuccess(res, {
            message: isReady
                ? 'Status Anda ditandai selesai memilih menu.'
                : 'Anda kembali ke mode memilih menu.',
            data: groupOrder,
        });
    } catch (err) {
        return next(err);
    }
}

async function removeGroupMember(req, res, next) {
    try {
        const { group_code: groupCode, member_id: memberId } = req.validated?.params || req.params;
        const { groupOrder, removedMemberId } = await groupOrderService.removeGroupMember(
            groupCode,
            memberId,
            readMemberToken(req),
        );

        emitGroupMemberRemoved(req.app.get('io'), {
            groupCode: groupOrder.group_code,
            removedMemberId,
            groupOrder,
        });

        return sendSuccess(res, {
            message: 'Anggota berhasil dikeluarkan dari group order.',
            data: groupOrder,
        });
    } catch (err) {
        return next(err);
    }
}

async function cancelGroupOrder(req, res, next) {
    try {
        const { group_code: groupCode } = req.validated?.params || req.params;
        const groupOrder = await groupOrderService.cancelGroupOrder(
            groupCode,
            readMemberToken(req),
        );

        emitGroupOrderUpdated(req.app.get('io'), groupOrder);

        return sendSuccess(res, {
            message: 'Group order berhasil dibatalkan.',
            data: groupOrder,
        });
    } catch (err) {
        return next(err);
    }
}

async function checkoutGroupOrder(req, res, next) {
    try {
        const { group_code: groupCode } = req.validated?.params || req.params;
        const payload = req.validated?.body || req.body;
        const { groupOrder, order } = await groupOrderService.checkoutGroupOrder(
            groupCode,
            readMemberToken(req),
            payload,
        );

        const io = req.app.get('io');
        emitOrderCreated(io, order);
        emitGroupOrderCheckedOut(io, { groupOrder, order });

        return sendSuccess(res, {
            statusCode: 201,
            message: 'Pesanan grup berhasil dibuat dan siap dilanjutkan ke pembayaran.',
            data: {
                group_order: groupOrder,
                order,
            },
        });
    } catch (err) {
        return next(err);
    }
}

module.exports = {
    createGroupOrder,
    getGroupOrderDetail,
    joinGroupOrder,
    addGroupItem,
    replaceMyGroupItems,
    updateGroupItem,
    deleteGroupItem,
    updateMemberReady,
    removeGroupMember,
    cancelGroupOrder,
    checkoutGroupOrder,
};
