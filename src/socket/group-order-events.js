const { emitToRooms } = require('./order-events');

function buildGroupRoom(groupCode) {
    return groupCode ? `group:${groupCode}` : null;
}

/**
 * Memancarkan snapshot terbaru sesi group order ke seluruh anggota di room group:<group_code>.
 */
function emitGroupOrderUpdated(io, groupOrder) {
    emitToRooms(io, [buildGroupRoom(groupOrder?.group_code)], 'group_order:updated', groupOrder);
}

/**
 * Memancarkan notifikasi saat host mengeluarkan anggota dari sesi group order.
 */
function emitGroupMemberRemoved(io, { groupCode, removedMemberId, groupOrder }) {
    const room = buildGroupRoom(groupCode);
    emitToRooms(io, [room], 'group_order:member_removed', {
        group_code: groupCode,
        removed_member_id: removedMemberId,
    });
    if (groupOrder) {
        emitToRooms(io, [room], 'group_order:updated', groupOrder);
    }
}

/**
 * Memancarkan event saat host checkout group order menjadi order resmi.
 */
function emitGroupOrderCheckedOut(io, { groupOrder, order }) {
    const room = buildGroupRoom(groupOrder?.group_code);
    emitToRooms(io, [room], 'group_order:checked_out', {
        group_code: groupOrder.group_code,
        status: groupOrder.status,
        order,
        group_order: groupOrder,
    });
    emitToRooms(io, [room], 'group_order:updated', groupOrder);
}

module.exports = {
    emitGroupOrderUpdated,
    emitGroupMemberRemoved,
    emitGroupOrderCheckedOut,
};
