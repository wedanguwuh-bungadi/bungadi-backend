const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const pool = require("../src/config/db");

const BATCH_SIZE = 500;

/**
 * Membangun placeholder SQL multi-baris, mis. ($1, $2), ($3, $4).
 */
function buildValuesClause(rowCount, colCount) {
    const groups = [];
    let paramIndex = 1;
    for (let r = 0; r < rowCount; r += 1) {
        const placeholders = [];
        for (let c = 0; c < colCount; c += 1) {
            placeholders.push(`$${paramIndex}`);
            paramIndex += 1;
        }
        groups.push(`(${placeholders.join(", ")})`);
    }
    return groups.join(", ");
}
d1b0fff48daf;
function loadHistoricalOrders() {
    const filePath = path.join(__dirname, "data", "historical-orders.json.gz");
    const compressed = fs.readFileSync(filePath);
    const jsonText = zlib.gunzipSync(compressed).toString("utf-8");
    return JSON.parse(jsonText);
}

async function loadLookups(client) {
    const tableRes = await client.query("SELECT id, code FROM tables");
    const menuRes = await client.query("SELECT id, name FROM menus");

    if (tableRes.rows.length === 0 || menuRes.rows.length === 0) {
        throw new Error(
            'Master tables/menus masih kosong. Jalankan "npm run db:seed" terlebih dahulu.',
        );
    }

    const tableByCode = new Map(tableRes.rows.map((row) => [row.code, row.id]));
    const menuByName = new Map(menuRes.rows.map((row) => [row.name, row.id]));
    return { tableByCode, menuByName };
}

async function insertOrderBatch(client, batch, tableByCode) {
    const params = [];
    for (const order of batch) {
        const tableId =
            order.tp === "meja" ? (tableByCode.get(order.m) ?? null) : null;
        const paymentStatus = order.st === "selesai" ? "lunas" : "belum_bayar";
        const paidAt = paymentStatus === "lunas" ? order.at : null;
        const totalAmount = order.it.reduce(
            (sum, item) => sum + item[2] * item[3],
            0,
        );
        const statusHistory = JSON.stringify([
            { status: order.st, at: order.at },
        ]);

        params.push(
            order.c,
            tableId,
            order.tp,
            order.g,
            order.pm,
            paymentStatus,
            order.st,
            totalAmount,
            statusHistory,
            "sintetis",
            order.sn,
            paidAt,
            order.at,
            order.at,
        );
    }

    const valuesSql = buildValuesClause(batch.length, 14);
    const result = await client.query(
        `INSERT INTO orders (
            order_code,
            table_id,
            order_type,
            guest_count,
            payment_method,
            payment_status,
            order_status,
            total_amount,
            status_history,
            data_source,
            season,
            paid_at,
            created_at,
            updated_at
         )
         VALUES ${valuesSql}
         ON CONFLICT (order_code) DO NOTHING
         RETURNING id, order_code`,
        params,
    );

    return new Map(result.rows.map((row) => [row.order_code, row.id]));
}

async function insertItemBatch(client, batch, insertedOrderIds, menuByName) {
    const params = [];
    let itemCount = 0;

    for (const order of batch) {
        const orderId = insertedOrderIds.get(order.c);
        if (!orderId) continue;

        for (const [menuName, variantName, quantity, unitPrice] of order.it) {
            const menuId = menuByName.get(menuName) ?? null;
            const subtotal = quantity * unitPrice;

            params.push(
                orderId,
                menuId,
                menuName,
                variantName,
                unitPrice,
                quantity,
                subtotal,
                order.at,
            );
            itemCount += 1;
        }
    }

    if (itemCount === 0) return 0;

    const valuesSql = buildValuesClause(itemCount, 8);
    await client.query(
        `INSERT INTO order_items (
            order_id,
            menu_id,
            menu_name,
            variant_name,
            unit_price,
            quantity,
            subtotal,
            created_at
         )
         VALUES ${valuesSql}`,
        params,
    );

    return itemCount;
}

async function main() {
    const orders = loadHistoricalOrders();
    const client = await pool.connect();
    let insertedOrders = 0;
    let insertedItems = 0;

    try {
        const { tableByCode, menuByName } = await loadLookups(client);
        await client.query("BEGIN");

        for (let i = 0; i < orders.length; i += BATCH_SIZE) {
            const batch = orders.slice(i, i + BATCH_SIZE);
            const insertedMap = await insertOrderBatch(
                client,
                batch,
                tableByCode,
            );
            const itemsAdded = await insertItemBatch(
                client,
                batch,
                insertedMap,
                menuByName,
            );
            insertedOrders += insertedMap.size;
            insertedItems += itemsAdded;
        }

        await client.query("COMMIT");
        const skipped = orders.length - insertedOrders;
        console.log(
            `Seed historis selesai: ${insertedOrders} order & ${insertedItems} item ditambahkan (${skipped} order sudah ada sebelumnya).`,
        );
    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Gagal seeding historis:", error.message);
        process.exitCode = 1;
    } finally {
        client.release();
        await pool.end();
    }
}

main();
