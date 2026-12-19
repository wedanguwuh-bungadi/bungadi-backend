const crypto = require('node:crypto');
const pool = require('../config/db');
const AppError = require('../utils/app-error');
const { withTransaction } = require('../utils/db-transaction');
const { ORDER_TYPES } = require('../constants/order');
const {
    GROUP_ORDER_STATUSES,
    GROUP_CODE_ALPHABET,
    GROUP_CODE_LENGTH,
    GROUP_ORDER_EXPIRY_HOURS,
} = require('../constants/group-order');
const {
    toIsoOrNull,
    resolveOrderItemVariant,
    createOrderWithClient,
} = require('./order-service');

function buildShareUrl(tableCode, groupCode) {
    const baseUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '');
    return `${baseUrl}/menu?table=${encodeURIComponent(tableCode)}&group=${encodeURIComponent(groupCode)}`;
}

function generateRandomGroupCode() {
    const bytes = crypto.randomBytes(GROUP_CODE_LENGTH);
    let suffix = '';
    for (let i = 0; i < GROUP_CODE_LENGTH; i += 1) {
        suffix += GROUP_CODE_ALPHABET[bytes[i] % GROUP_CODE_ALPHABET.length];
    }
    return `GRP-${suffix}`;
}

async function generateUniqueGroupCode(client) {
    for (let attempt = 0; attempt < 10; attempt += 1) {
        const candidate = generateRandomGroupCode();
        const existing = await client.query(
            'SELECT id FROM group_orders WHERE group_code = $1 LIMIT 1',
            [candidate],
        );
        if (existing.rows.length === 0) {
            return candidate;
        }
    }
    throw new AppError('Gagal membuat kode unik group order. Silakan coba lagi.', 500);
}

function generateMemberToken() {
    return crypto.randomBytes(24).toString('hex');
}

function formatMemberPublic(row) {
    return {
        id: row.id,
        name: row.name,
        is_host: Boolean(row.is_host),
        is_ready: Boolean(row.is_ready),
        joined_at: toIsoOrNull(row.created_at),
    };
}

function formatDraftItem(row) {
    const unitPrice = Number(row.unit_price);
    const quantity = Number(row.quantity);
    return {
        id: row.id,
        menu_id: row.menu_id,
        menu_name: row.menu_name,
        category: row.category,
        image_url: row.image_url ?? null,
        variant_name: row.variant_name ?? null,
        unit_price: unitPrice,
        quantity,
        subtotal: unitPrice * quantity,
        note: row.note ?? '',
        is_available: Boolean(row.is_available),
    };
}

async function loadGroupOrderSnapshot(dbClient, groupId, { currentMemberToken = null } = {}) {
    const groupRes = await dbClient.query(
        `SELECT g.*,
                t.code AS table_code,
                t.name AS table_name,
                o.order_code AS official_order_code,
                o.payment_method AS official_payment_method,
                o.payment_status AS official_payment_status,
                o.order_status AS official_order_status,
                o.total_amount AS official_total_amount
         FROM group_orders g
         INNER JOIN tables t ON t.id = g.table_id
         LEFT JOIN orders o ON o.id = g.order_id
         WHERE g.id = $1
         LIMIT 1`,
        [groupId],
    );

    if (groupRes.rows.length === 0) {
        throw new AppError('Group order tidak ditemukan.', 404);
    }

    const groupRow = groupRes.rows[0];
    const membersRes = await dbClient.query(
        `SELECT id, group_order_id, name, member_token, is_host, is_ready, created_at
         FROM group_order_members
         WHERE group_order_id = $1
         ORDER BY is_host DESC, created_at ASC, id ASC`,
        [groupId],
    );

    const itemsRes = await dbClient.query(
        `SELECT gi.id,
                gi.group_order_id,
                gi.member_id,
                gi.menu_id,
                gi.variant_name,
                gi.quantity,
                gi.note,
                m.name AS menu_name,
                m.category,
                m.price AS unit_price,
                m.image_url,
                m.is_available
         FROM group_order_items gi
         INNER JOIN menus m ON m.id = gi.menu_id
         WHERE gi.group_order_id = $1
         ORDER BY gi.created_at ASC, gi.id ASC`,
        [groupId],
    );

    const itemsByMember = new Map();
    const unavailableItems = [];
    let totalItems = 0;
    let totalAmount = 0;

    for (const rawItem of itemsRes.rows) {
        const formattedItem = formatDraftItem(rawItem);
        if (!itemsByMember.has(rawItem.member_id)) {
            itemsByMember.set(rawItem.member_id, []);
        }
        itemsByMember.get(rawItem.member_id).push(formattedItem);

        totalItems += formattedItem.quantity;
        totalAmount += formattedItem.subtotal;
        if (!formattedItem.is_available) {
            unavailableItems.push({
                item_id: formattedItem.id,
                menu_id: formattedItem.menu_id,
                menu_name: formattedItem.menu_name,
            });
        }
    }

    let currentMember = null;
    let readyCount = 0;
    const members = membersRes.rows.map((memberRow) => {
        const memberItems = itemsByMember.get(memberRow.id) || [];
        const memberSubtotal = memberItems.reduce((sum, item) => sum + item.subtotal, 0);
        const publicMember = {
            ...formatMemberPublic(memberRow),
            subtotal: memberSubtotal,
            items: memberItems,
        };

        if (publicMember.is_ready) {
            readyCount += 1;
        }
        if (currentMemberToken && memberRow.member_token === currentMemberToken) {
            currentMember = formatMemberPublic(memberRow);
        }

        return publicMember;
    });

    const memberCount = members.length;
    const allMembersReady = memberCount > 0 && readyCount === memberCount;
    const canCheckout =
        groupRow.status === GROUP_ORDER_STATUSES.OPEN &&
        allMembersReady &&
        totalItems > 0 &&
        unavailableItems.length === 0;

    const officialOrder = groupRow.order_id && groupRow.official_order_code
        ? {
              id: groupRow.order_id,
              order_code: groupRow.official_order_code,
              payment_method: groupRow.official_payment_method,
              payment_status: groupRow.official_payment_status,
              order_status: groupRow.official_order_status,
              total_amount: Number(groupRow.official_total_amount),
          }
        : null;

    return {
        groupOrder: {
            id: groupRow.id,
            group_code: groupRow.group_code,
            share_url: buildShareUrl(groupRow.table_code, groupRow.group_code),
            status: groupRow.status,
            table: {
                id: groupRow.table_id,
                code: groupRow.table_code,
                name: groupRow.table_name,
            },
            host_member_id: groupRow.host_member_id ?? null,
            all_members_ready: allMembersReady,
            can_checkout: canCheckout,
            ready_count: readyCount,
            member_count: memberCount,
            total_items: totalItems,
            total_amount: totalAmount,
            unavailable_items: unavailableItems,
            order: officialOrder,
            members,
            expires_at: toIsoOrNull(groupRow.expires_at),
            created_at: toIsoOrNull(groupRow.created_at),
            updated_at: toIsoOrNull(groupRow.updated_at),
        },
        currentMember,
    };
}

function assertGroupStatusOpen(status) {
    if (status === GROUP_ORDER_STATUSES.OPEN) {
        return;
    }

    if (status === GROUP_ORDER_STATUSES.CHECKED_OUT) {
        throw new AppError(
            'Group order sudah dilanjutkan ke pembayaran dan tidak dapat diubah.',
            409,
        );
    }
    if (status === GROUP_ORDER_STATUSES.CANCELLED) {
        throw new AppError('Group order telah dibatalkan oleh pembuat grup.', 409);
    }
    throw new AppError('Sesi group order telah kedaluwarsa. Silakan buat group order baru.', 409);
}

async function lockGroupOrder(client, groupCode, { requireOpen = true } = {}) {
    const res = await client.query(
        `SELECT *
         FROM group_orders
         WHERE UPPER(group_code) = UPPER($1)
         LIMIT 1
         FOR UPDATE`,
        [String(groupCode || '').trim()],
    );

    if (res.rows.length === 0) {
        throw new AppError('Group order tidak ditemukan.', 404);
    }

    let groupRow = res.rows[0];
    if (
        groupRow.status === GROUP_ORDER_STATUSES.OPEN &&
        new Date(groupRow.expires_at).getTime() <= Date.now()
    ) {
        const expiredRes = await client.query(
            `UPDATE group_orders
             SET status = $1
             WHERE id = $2
             RETURNING *`,
            [GROUP_ORDER_STATUSES.EXPIRED, groupRow.id],
        );
        groupRow = expiredRes.rows[0];
    }

    if (requireOpen) {
        assertGroupStatusOpen(groupRow.status);
    }

    return groupRow;
}

async function resolveGroupMember(client, groupId, memberToken, { requireHost = false } = {}) {
    const token = typeof memberToken === 'string' ? memberToken.trim() : '';
    if (!token) {
        throw new AppError('Token anggota group order (X-Group-Member-Token) wajib dikirim.', 401);
    }

    const memberRes = await client.query(
        `SELECT *
         FROM group_order_members
         WHERE group_order_id = $1
           AND member_token = $2
         LIMIT 1
         FOR UPDATE`,
        [groupId, token],
    );

    if (memberRes.rows.length === 0) {
        throw new AppError('Anda tidak terdaftar sebagai anggota aktif pada group order ini.', 403);
    }

    const member = memberRes.rows[0];
    if (requireHost && !member.is_host) {
        throw new AppError(
            'Aksi ini hanya dapat dilakukan oleh pembuat group order.',
            403,
        );
    }

    return member;
}

async function validateMenuItemChoice(client, menuId, rawVariantName) {
    const menuRes = await client.query(
        'SELECT id, name, price, variants, is_available FROM menus WHERE id = $1 LIMIT 1',
        [menuId],
    );
    if (menuRes.rows.length === 0) {
        throw new AppError('Menu yang dipilih tidak ditemukan.', 404);
    }

    const menu = menuRes.rows[0];
    if (!menu.is_available) {
        throw new AppError(`Menu "${menu.name}" sedang habis dan tidak tersedia.`, 422);
    }

    const resolvedVariant = resolveOrderItemVariant(menu, rawVariantName);
    return { menu, resolvedVariant };
}

/**
 * Membuat sesi group order baru untuk 1 meja beserta token host (pembuat grup).
 */
async function createGroupOrder({ table_id: tableId, table_code: tableCode, host_name: hostName }) {
    return withTransaction(async (client) => {
        const tableRes = tableId
            ? await client.query(
                  'SELECT id, code, name, is_active FROM tables WHERE id = $1 LIMIT 1',
                  [tableId],
              )
            : await client.query(
                  'SELECT id, code, name, is_active FROM tables WHERE UPPER(code) = UPPER($1) LIMIT 1',
                  [tableCode],
              );

        if (tableRes.rows.length === 0) {
            throw new AppError('Meja tidak ditemukan.', 404);
        }

        const table = tableRes.rows[0];
        if (!table.is_active) {
            throw new AppError('Meja sedang tidak aktif dan tidak dapat membuat group order.', 400);
        }

        const groupCode = await generateUniqueGroupCode(client);
        const memberToken = generateMemberToken();
        const expiresAt = new Date(
            Date.now() + GROUP_ORDER_EXPIRY_HOURS * 60 * 60 * 1000,
        ).toISOString();

        const groupRes = await client.query(
            `INSERT INTO group_orders (group_code, table_id, status, expires_at)
             VALUES ($1, $2, $3, $4)
             RETURNING *`,
            [groupCode, table.id, GROUP_ORDER_STATUSES.OPEN, expiresAt],
        );
        const groupRow = groupRes.rows[0];

        const hostRes = await client.query(
            `INSERT INTO group_order_members (group_order_id, name, member_token, is_host, is_ready)
             VALUES ($1, $2, $3, true, false)
             RETURNING *`,
            [groupRow.id, hostName.trim(), memberToken],
        );
        const hostRow = hostRes.rows[0];

        await client.query(
            'UPDATE group_orders SET host_member_id = $1 WHERE id = $2',
            [hostRow.id, groupRow.id],
        );

        const { groupOrder } = await loadGroupOrderSnapshot(client, groupRow.id);

        return {
            group_order: groupOrder,
            member: formatMemberPublic(hostRow),
            member_token: memberToken,
        };
    });
}

/**
 * Mengambil snapshot status & daftar anggota/item suatu group order.
 */
async function getGroupOrderByCode(groupCode, memberToken = null) {
    const res = await pool.query(
        'SELECT id, status, expires_at FROM group_orders WHERE UPPER(group_code) = UPPER($1) LIMIT 1',
        [String(groupCode || '').trim()],
    );

    if (res.rows.length === 0) {
        throw new AppError('Group order tidak ditemukan.', 404);
    }

    const row = res.rows[0];
    if (
        row.status === GROUP_ORDER_STATUSES.OPEN &&
        new Date(row.expires_at).getTime() <= Date.now()
    ) {
        await pool.query(
            'UPDATE group_orders SET status = $1 WHERE id = $2 AND status = $3',
            [GROUP_ORDER_STATUSES.EXPIRED, row.id, GROUP_ORDER_STATUSES.OPEN],
        );
    }

    const { groupOrder, currentMember } = await loadGroupOrderSnapshot(pool, row.id, {
        currentMemberToken: memberToken,
    });

    return {
        ...groupOrder,
        current_member: currentMember,
    };
}

/**
 * Bergabung sebagai anggota group order melalui kode/link grup (idempoten jika membawa token yang sama).
 */
async function joinGroupOrder(groupCode, { name }, existingMemberToken = null) {
    return withTransaction(async (client) => {
        const groupRow = await lockGroupOrder(client, groupCode, { requireOpen: true });

        if (typeof existingMemberToken === 'string' && existingMemberToken.trim()) {
            const existingMemberRes = await client.query(
                `SELECT *
                 FROM group_order_members
                 WHERE group_order_id = $1
                   AND member_token = $2
                 LIMIT 1`,
                [groupRow.id, existingMemberToken.trim()],
            );

            if (existingMemberRes.rows.length > 0) {
                const existingMember = existingMemberRes.rows[0];
                const { groupOrder } = await loadGroupOrderSnapshot(client, groupRow.id);
                return {
                    isRejoin: true,
                    group_order: groupOrder,
                    member: formatMemberPublic(existingMember),
                    member_token: existingMember.member_token,
                };
            }
        }

        const memberToken = generateMemberToken();
        const insertedRes = await client.query(
            `INSERT INTO group_order_members (group_order_id, name, member_token, is_host, is_ready)
             VALUES ($1, $2, $3, false, false)
             RETURNING *`,
            [groupRow.id, name.trim(), memberToken],
        );
        const memberRow = insertedRes.rows[0];

        const { groupOrder } = await loadGroupOrderSnapshot(client, groupRow.id);

        return {
            isRejoin: false,
            group_order: groupOrder,
            member: formatMemberPublic(memberRow),
            member_token: memberToken,
        };
    });
}

/**
 * Menambahkan 1 item menu ke keranjang anggota pada group order.
 */
async function addGroupItem(groupCode, memberToken, payload) {
    return withTransaction(async (client) => {
        const groupRow = await lockGroupOrder(client, groupCode, { requireOpen: true });
        const member = await resolveGroupMember(client, groupRow.id, memberToken);

        const { resolvedVariant } = await validateMenuItemChoice(
            client,
            payload.menu_id,
            payload.variant_name,
        );

        await client.query(
            `INSERT INTO group_order_items (group_order_id, member_id, menu_id, variant_name, quantity, note)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
                groupRow.id,
                member.id,
                payload.menu_id,
                resolvedVariant,
                payload.quantity,
                typeof payload.note === 'string' ? payload.note.trim() : '',
            ],
        );

        const nextReady =
            typeof payload.is_ready === 'boolean' ? payload.is_ready : false;
        if (member.is_ready !== nextReady) {
            await client.query(
                'UPDATE group_order_members SET is_ready = $1 WHERE id = $2',
                [nextReady, member.id],
            );
        }

        const { groupOrder } = await loadGroupOrderSnapshot(client, groupRow.id);
        return groupOrder;
    });
}

/**
 * Mengganti seluruh pilihan item milik anggota sekaligus (mendukung submit pilihan 1-klik).
 */
async function replaceMyGroupItems(groupCode, memberToken, { items, is_ready: isReady }) {
    return withTransaction(async (client) => {
        const groupRow = await lockGroupOrder(client, groupCode, { requireOpen: true });
        const member = await resolveGroupMember(client, groupRow.id, memberToken);

        const preparedItems = [];
        if (items.length > 0) {
            const uniqueMenuIds = [...new Set(items.map((item) => item.menu_id))];
            const menuRes = await client.query(
                'SELECT id, name, price, variants, is_available FROM menus WHERE id = ANY($1::uuid[])',
                [uniqueMenuIds],
            );
            const menuMap = new Map(menuRes.rows.map((row) => [row.id, row]));

            for (const item of items) {
                const menu = menuMap.get(item.menu_id);
                if (!menu) {
                    throw new AppError('Salah satu menu yang dipilih tidak ditemukan.', 404);
                }
                if (!menu.is_available) {
                    throw new AppError(`Menu "${menu.name}" sedang habis dan tidak tersedia.`, 422);
                }

                const resolvedVariant = resolveOrderItemVariant(menu, item.variant_name);
                preparedItems.push({
                    menu_id: menu.id,
                    variant_name: resolvedVariant,
                    quantity: item.quantity,
                    note: typeof item.note === 'string' ? item.note.trim() : '',
                });
            }
        }

        await client.query(
            'DELETE FROM group_order_items WHERE group_order_id = $1 AND member_id = $2',
            [groupRow.id, member.id],
        );

        if (preparedItems.length > 0) {
            const placeholders = [];
            const values = [];
            let idx = 1;

            for (const item of preparedItems) {
                placeholders.push(
                    `($${idx}, $${idx + 1}, $${idx + 2}, $${idx + 3}, $${idx + 4}, $${idx + 5})`,
                );
                values.push(
                    groupRow.id,
                    member.id,
                    item.menu_id,
                    item.variant_name,
                    item.quantity,
                    item.note,
                );
                idx += 6;
            }

            await client.query(
                `INSERT INTO group_order_items (
                    group_order_id,
                    member_id,
                    menu_id,
                    variant_name,
                    quantity,
                    note
                 )
                 VALUES ${placeholders.join(', ')}`,
                values,
            );
        }

        const nextReady = typeof isReady === 'boolean' ? isReady : preparedItems.length > 0;
        await client.query(
            'UPDATE group_order_members SET is_ready = $1 WHERE id = $2',
            [nextReady, member.id],
        );

        const { groupOrder } = await loadGroupOrderSnapshot(client, groupRow.id);
        return groupOrder;
    });
}

/**
 * Mengubah item milik anggota di dalam sesi group order.
 */
async function updateGroupItem(groupCode, itemId, memberToken, payload) {
    return withTransaction(async (client) => {
        const groupRow = await lockGroupOrder(client, groupCode, { requireOpen: true });
        const member = await resolveGroupMember(client, groupRow.id, memberToken);

        const itemRes = await client.query(
            `SELECT *
             FROM group_order_items
             WHERE id = $1
               AND group_order_id = $2
             LIMIT 1
             FOR UPDATE`,
            [itemId, groupRow.id],
        );

        if (itemRes.rows.length === 0) {
            throw new AppError('Item pesanan grup tidak ditemukan.', 404);
        }

        const existingItem = itemRes.rows[0];
        if (existingItem.member_id !== member.id) {
            throw new AppError('Anda hanya dapat mengubah item pesanan Anda sendiri.', 403);
        }

        const nextVariantInput = Object.prototype.hasOwnProperty.call(payload, 'variant_name')
            ? payload.variant_name
            : existingItem.variant_name;
        const { resolvedVariant } = await validateMenuItemChoice(
            client,
            existingItem.menu_id,
            nextVariantInput,
        );

        const nextQuantity = Object.prototype.hasOwnProperty.call(payload, 'quantity')
            ? payload.quantity
            : existingItem.quantity;
        const nextNote = Object.prototype.hasOwnProperty.call(payload, 'note')
            ? typeof payload.note === 'string'
                ? payload.note.trim()
                : ''
            : existingItem.note;

        await client.query(
            `UPDATE group_order_items
             SET variant_name = $1,
                 quantity = $2,
                 note = $3
             WHERE id = $4`,
            [resolvedVariant, nextQuantity, nextNote, existingItem.id],
        );

        if (member.is_ready) {
            await client.query(
                'UPDATE group_order_members SET is_ready = false WHERE id = $1',
                [member.id],
            );
        }

        const { groupOrder } = await loadGroupOrderSnapshot(client, groupRow.id);
        return groupOrder;
    });
}

/**
 * Menghapus item milik anggota dari keranjang group order.
 */
async function deleteGroupItem(groupCode, itemId, memberToken) {
    return withTransaction(async (client) => {
        const groupRow = await lockGroupOrder(client, groupCode, { requireOpen: true });
        const member = await resolveGroupMember(client, groupRow.id, memberToken);

        const itemRes = await client.query(
            `SELECT *
             FROM group_order_items
             WHERE id = $1
               AND group_order_id = $2
             LIMIT 1
             FOR UPDATE`,
            [itemId, groupRow.id],
        );

        if (itemRes.rows.length === 0) {
            throw new AppError('Item pesanan grup tidak ditemukan.', 404);
        }

        const existingItem = itemRes.rows[0];
        if (existingItem.member_id !== member.id) {
            throw new AppError('Anda hanya dapat menghapus item pesanan Anda sendiri.', 403);
        }

        await client.query('DELETE FROM group_order_items WHERE id = $1', [existingItem.id]);

        if (member.is_ready) {
            await client.query(
                'UPDATE group_order_members SET is_ready = false WHERE id = $1',
                [member.id],
            );
        }

        const { groupOrder } = await loadGroupOrderSnapshot(client, groupRow.id);
        return groupOrder;
    });
}

/**
 * Menandai anggota sudah selesai memilih menu (is_ready = true) atau kembali mengedit (false).
 */
async function updateMemberReady(groupCode, memberToken, isReady) {
    return withTransaction(async (client) => {
        const groupRow = await lockGroupOrder(client, groupCode, { requireOpen: true });
        const member = await resolveGroupMember(client, groupRow.id, memberToken);

        await client.query(
            'UPDATE group_order_members SET is_ready = $1 WHERE id = $2',
            [Boolean(isReady), member.id],
        );

        const { groupOrder } = await loadGroupOrderSnapshot(client, groupRow.id);
        return groupOrder;
    });
}

/**
 * Mengeluarkan anggota lain dari sesi group order (khusus host pembuat grup).
 */
async function removeGroupMember(groupCode, targetMemberId, hostMemberToken) {
    return withTransaction(async (client) => {
        const groupRow = await lockGroupOrder(client, groupCode, { requireOpen: true });
        const hostMember = await resolveGroupMember(client, groupRow.id, hostMemberToken, {
            requireHost: true,
        });

        if (targetMemberId === hostMember.id) {
            throw new AppError(
                'Pembuat grup tidak dapat mengeluarkan dirinya sendiri. Batalkan grup jika ingin menutup sesi.',
                400,
            );
        }

        const targetRes = await client.query(
            `SELECT id
             FROM group_order_members
             WHERE id = $1
               AND group_order_id = $2
             LIMIT 1`,
            [targetMemberId, groupRow.id],
        );

        if (targetRes.rows.length === 0) {
            throw new AppError('Anggota group order tidak ditemukan.', 404);
        }

        await client.query('DELETE FROM group_order_members WHERE id = $1', [targetMemberId]);

        const { groupOrder } = await loadGroupOrderSnapshot(client, groupRow.id);
        return {
            groupOrder,
            removedMemberId: targetMemberId,
        };
    });
}

/**
 * Membatalkan sesi group order yang masih terbuka (khusus host).
 */
async function cancelGroupOrder(groupCode, hostMemberToken) {
    return withTransaction(async (client) => {
        const groupRow = await lockGroupOrder(client, groupCode, { requireOpen: true });
        await resolveGroupMember(client, groupRow.id, hostMemberToken, { requireHost: true });

        await client.query('UPDATE group_orders SET status = $1 WHERE id = $2', [
            GROUP_ORDER_STATUSES.CANCELLED,
            groupRow.id,
        ]);

        const { groupOrder } = await loadGroupOrderSnapshot(client, groupRow.id);
        return groupOrder;
    });
}

/**
 * Melanjutkan group order ke pembayaran sebagai 1 pesanan resmi (khusus host & semua anggota harus ready).
 */
async function checkoutGroupOrder(groupCode, hostMemberToken, payload) {
    return withTransaction(async (client) => {
        const groupRow = await lockGroupOrder(client, groupCode, { requireOpen: true });
        const hostMember = await resolveGroupMember(client, groupRow.id, hostMemberToken, {
            requireHost: true,
        });

        const membersRes = await client.query(
            `SELECT id, name, is_host, is_ready
             FROM group_order_members
             WHERE group_order_id = $1
             ORDER BY is_host DESC, created_at ASC, id ASC`,
            [groupRow.id],
        );
        const members = membersRes.rows;
        const pendingMembers = members.filter((member) => !member.is_ready);

        if (pendingMembers.length > 0) {
            const pendingNames = pendingMembers.map((member) => member.name).join(', ');
            throw new AppError(
                `Semua anggota harus selesai memilih menu sebelum melanjutkan pembayaran (belum selesai: ${pendingNames}).`,
                409,
            );
        }

        const itemsRes = await client.query(
            `SELECT id, member_id, menu_id, variant_name, quantity, note
             FROM group_order_items
             WHERE group_order_id = $1
             ORDER BY created_at ASC, id ASC`,
            [groupRow.id],
        );

        if (itemsRes.rows.length === 0) {
            throw new AppError(
                'Pesanan grup masih kosong. Minimal 1 menu harus dipilih sebelum melanjutkan pembayaran.',
                422,
            );
        }

        const memberNameById = new Map(members.map((member) => [member.id, member.name]));
        const orderItemsInput = itemsRes.rows.map((item) => {
            const memberName = memberNameById.get(item.member_id) || '';
            const trimmedNote = typeof item.note === 'string' ? item.note.trim() : '';
            let formattedNote = trimmedNote;
            if (memberName) {
                formattedNote = trimmedNote ? `[${memberName}] ${trimmedNote}` : `[${memberName}]`;
            }

            return {
                menu_id: item.menu_id,
                variant_name: item.variant_name,
                quantity: Number(item.quantity),
                note: formattedNote,
            };
        });

        const customerName =
            typeof payload.customer_name === 'string' && payload.customer_name.trim()
                ? payload.customer_name.trim()
                : hostMember.name;

        const officialOrder = await createOrderWithClient(client, {
            order_type: ORDER_TYPES.MEJA,
            table_id: groupRow.table_id,
            customer_name: customerName,
            guest_count: Math.max(1, members.length),
            note: typeof payload.note === 'string' ? payload.note.trim() : '',
            packaging_type: null,
            payment_method: payload.payment_method,
            items: orderItemsInput,
        });

        await client.query(
            `UPDATE group_orders
             SET status = $1,
                 order_id = $2
             WHERE id = $3`,
            [GROUP_ORDER_STATUSES.CHECKED_OUT, officialOrder.id, groupRow.id],
        );

        const { groupOrder } = await loadGroupOrderSnapshot(client, groupRow.id);

        return {
            groupOrder,
            order: officialOrder,
        };
    });
}

module.exports = {
    createGroupOrder,
    getGroupOrderByCode,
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
