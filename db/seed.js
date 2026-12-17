const pool = require('../src/config/db');
const menus = require('./data/menus.json');

/**
 * Mengisi 18 meja fisik (M01 s.d. M18) secara idempoten.
 */
async function seedTables(client) {
    for (let i = 1; i <= 18; i += 1) {
        const code = `M${String(i).padStart(2, '0')}`;
        const name = `Meja ${i}`;

        await client.query(
            `INSERT INTO tables (code, name)
             VALUES ($1, $2)
             ON CONFLICT (code) DO NOTHING`,
            [code, name],
        );
    }
    console.log('Seed 18 meja selesai.');
}

/**
 * Mengisi atau memperbarui 68 master menu resmi dari dataset DS.
 */
async function seedMenus(client) {
    for (const menu of menus) {
        await client.query(
            `INSERT INTO menus (
                menu_code,
                slug,
                name,
                category,
                price,
                variants,
                is_available,
                portions,
                spicy_level,
                portion_weight,
                is_group_friendly,
                is_addon,
                reference_sold_count
             )
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12, $13)
             ON CONFLICT (menu_code) DO UPDATE SET
                slug = EXCLUDED.slug,
                name = EXCLUDED.name,
                category = EXCLUDED.category,
                price = EXCLUDED.price,
                variants = EXCLUDED.variants,
                is_available = EXCLUDED.is_available,
                portions = EXCLUDED.portions,
                spicy_level = EXCLUDED.spicy_level,
                portion_weight = EXCLUDED.portion_weight,
                is_group_friendly = EXCLUDED.is_group_friendly,
                is_addon = EXCLUDED.is_addon,
                reference_sold_count = EXCLUDED.reference_sold_count`,
            [
                menu.menu_code,
                menu.slug,
                menu.name,
                menu.category,
                menu.price,
                JSON.stringify(menu.variants),
                menu.is_available,
                menu.portions,
                menu.spicy_level,
                menu.portion_weight,
                menu.is_group_friendly,
                menu.is_addon,
                menu.reference_sold_count,
            ],
        );
    }
    console.log(`Seed ${menus.length} menu selesai.`);
}

async function main() {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await seedTables(client);
        await seedMenus(client);
        await client.query('COMMIT');
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('Gagal seeding:', error.message);
        process.exitCode = 1;
    } finally {
        client.release();
        await pool.end();
    }
}

main();
