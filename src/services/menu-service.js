const pool = require('../config/db');
const AppError = require('../utils/app-error');
const {
    MENU_CATEGORIES,
    MENU_GROUPS,
    BEST_SELLER_LIMIT,
    getGroupByCategory,
} = require('../constants/menu');

const MENUS_WITH_SALES_QUERY = `
    WITH completed_sales AS (
        SELECT oi.menu_id, SUM(oi.quantity)::int AS qty
        FROM order_items oi
        INNER JOIN orders o ON o.id = oi.order_id
        WHERE o.order_status = 'selesai'
          AND oi.menu_id IS NOT NULL
        GROUP BY oi.menu_id
    )
    SELECT
        m.id,
        m.menu_code,
        m.slug,
        m.name,
        m.category,
        m.price,
        m.description,
        m.image_url,
        m.variants,
        m.is_available,
        m.portions,
        m.spicy_level,
        m.portion_weight,
        m.is_group_friendly,
        m.is_addon,
        m.created_at,
        m.updated_at,
        (m.reference_sold_count + COALESCE(cs.qty, 0))::int AS sold_count
    FROM menus m
    LEFT JOIN completed_sales cs ON cs.menu_id = m.id
    ORDER BY sold_count DESC, m.name ASC
`;

const UPDATABLE_COLUMNS = [
    'menu_code',
    'slug',
    'name',
    'category',
    'price',
    'description',
    'image_url',
    'variants',
    'is_available',
    'portions',
    'spicy_level',
    'portion_weight',
    'is_group_friendly',
    'is_addon',
];

function slugify(text) {
    const cleaned = String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 110);
    return cleaned || 'menu';
}

function formatMenuRow(row) {
    return {
        id: row.id,
        menu_code: row.menu_code,
        slug: row.slug,
        name: row.name,
        category: row.category,
        price: Number(row.price),
        description: row.description ?? '',
        image_url: row.image_url ?? null,
        variants: Array.isArray(row.variants) ? row.variants : [],
        is_available: Boolean(row.is_available),
        portions: Number(row.portions),
        spicy_level: row.spicy_level,
        portion_weight: row.portion_weight,
        is_group_friendly: Boolean(row.is_group_friendly),
        is_addon: Boolean(row.is_addon),
        sold_count: Number(row.sold_count ?? 0),
        is_best_seller: false,
        best_seller_rank: null,
    };
}

function compareByPopularity(a, b) {
    if (b.sold_count !== a.sold_count) {
        return b.sold_count - a.sold_count;
    }
    return a.name.localeCompare(b.name, 'id');
}

function assignTopBestSellers(items) {
    const ranked = [...items]
        .filter((item) => item.sold_count > 0)
        .sort(compareByPopularity)
        .slice(0, BEST_SELLER_LIMIT);

    ranked.forEach((item, index) => {
        item.is_best_seller = true;
        item.best_seller_rank = index + 1;
    });
}

/**
 * Memberikan label Top 5 menu terlaris per sub-kategori (jika difilter category)
 * atau per grup tab utama (makanan, minuman, snack).
 */
function applyBestSellerRanking(menus, { categoryFilter, groupFilter } = {}) {
    if (Array.isArray(categoryFilter) && categoryFilter.length > 0) {
        const scoped = menus.filter((menu) => {
            if (!categoryFilter.includes(menu.category)) return false;
            if (groupFilter && !MENU_GROUPS[groupFilter].includes(menu.category)) return false;
            return true;
        });
        assignTopBestSellers(scoped);
        return menus;
    }

    const buckets = new Map();
    for (const menu of menus) {
        const group = getGroupByCategory(menu.category);
        if (!group) continue;
        if (!buckets.has(group)) {
            buckets.set(group, []);
        }
        buckets.get(group).push(menu);
    }

    for (const bucket of buckets.values()) {
        assignTopBestSellers(bucket);
    }

    return menus;
}

async function fetchAllMenusWithSales() {
    const result = await pool.query(MENUS_WITH_SALES_QUERY);
    return result.rows.map(formatMenuRow);
}

/**
 * Mengambil daftar menu publik/admin dengan filter grup, kategori, pencarian,
 * ketersediaan, dan peringkat Top 5 best seller.
 */
async function listMenus(filters = {}) {
    const allMenus = await fetchAllMenusWithSales();
    applyBestSellerRanking(allMenus, {
        categoryFilter: filters.category,
        groupFilter: filters.group,
    });

    const searchTerm = typeof filters.search === 'string' ? filters.search.trim().toLowerCase() : '';

    const filtered = allMenus
        .filter((menu) => {
            if (filters.group && !MENU_GROUPS[filters.group].includes(menu.category)) {
                return false;
            }
            if (Array.isArray(filters.category) && !filters.category.includes(menu.category)) {
                return false;
            }
            if (typeof filters.is_available === 'boolean' && menu.is_available !== filters.is_available) {
                return false;
            }
            if (filters.best_seller_only === true && !menu.is_best_seller) {
                return false;
            }
            if (searchTerm) {
                const haystack = `${menu.name} ${menu.description} ${menu.menu_code || ''}`.toLowerCase();
                if (!haystack.includes(searchTerm)) {
                    return false;
                }
            }
            return true;
        })
        .sort(compareByPopularity);

    return {
        groups: MENU_GROUPS,
        categories: MENU_CATEGORIES,
        menus: filtered,
    };
}

/**
 * Mengambil detail satu menu berdasarkan UUID id atau slug.
 */
async function getMenuByIdOrSlug(idOrSlug) {
    const key = String(idOrSlug || '').trim();
    const allMenus = await fetchAllMenusWithSales();
    applyBestSellerRanking(allMenus);

    const found = allMenus.find(
        (menu) => menu.id === key || (menu.slug && menu.slug.toLowerCase() === key.toLowerCase()),
    );

    if (!found) {
        throw new AppError('Menu tidak ditemukan.', 404);
    }

    return found;
}

async function generateNextMenuCode() {
    const res = await pool.query(
        `SELECT COALESCE(MAX(SUBSTRING(menu_code FROM 4)::int), 0) AS max_num
         FROM menus
         WHERE menu_code ~ '^MNU[0-9]+$'`,
    );
    const maxNum = Number(res.rows[0]?.max_num || 0);
    return `MNU${String(maxNum + 1).padStart(3, '0')}`;
}

async function generateUniqueSlug(name) {
    const baseSlug = slugify(name);
    const res = await pool.query(
        'SELECT slug FROM menus WHERE slug = $1 OR slug LIKE $2',
        [baseSlug, `${baseSlug}-%`],
    );
    const existing = new Set(res.rows.map((row) => row.slug.toLowerCase()));

    if (!existing.has(baseSlug)) {
        return baseSlug;
    }

    let suffix = 2;
    while (existing.has(`${baseSlug}-${suffix}`)) {
        suffix += 1;
    }
    return `${baseSlug}-${suffix}`;
}

async function ensureNoMenuConflict({ menuCode, slug, excludeId = null }) {
    if (menuCode) {
        const res = excludeId
            ? await pool.query(
                  'SELECT id FROM menus WHERE UPPER(menu_code) = UPPER($1) AND id <> $2 LIMIT 1',
                  [menuCode, excludeId],
              )
            : await pool.query(
                  'SELECT id FROM menus WHERE UPPER(menu_code) = UPPER($1) LIMIT 1',
                  [menuCode],
              );
        if (res.rows.length > 0) {
            throw new AppError('Kode menu sudah terdaftar.', 409);
        }
    }

    if (slug) {
        const res = excludeId
            ? await pool.query(
                  'SELECT id FROM menus WHERE LOWER(slug) = LOWER($1) AND id <> $2 LIMIT 1',
                  [slug, excludeId],
              )
            : await pool.query(
                  'SELECT id FROM menus WHERE LOWER(slug) = LOWER($1) LIMIT 1',
                  [slug],
              );
        if (res.rows.length > 0) {
            throw new AppError('Slug menu sudah terdaftar.', 409);
        }
    }
}

/**
 * Menambahkan menu baru ke database (auto-generate menu_code dan slug jika tidak dikirim).
 */
async function createMenu(payload) {
    await ensureNoMenuConflict({
        menuCode: payload.menu_code,
        slug: payload.slug,
    });

    const menuCode = payload.menu_code || (await generateNextMenuCode());
    const slug = payload.slug || (await generateUniqueSlug(payload.name));
    const imageUrl = payload.image_url ? payload.image_url : null;

    const result = await pool.query(
        `INSERT INTO menus (
            menu_code,
            slug,
            name,
            category,
            price,
            description,
            image_url,
            variants,
            is_available,
            portions,
            spicy_level,
            portion_weight,
            is_group_friendly,
            is_addon
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13, $14)
        RETURNING *`,
        [
            menuCode,
            slug,
            payload.name,
            payload.category,
            payload.price,
            payload.description,
            imageUrl,
            JSON.stringify(payload.variants || []),
            payload.is_available,
            payload.portions,
            payload.spicy_level,
            payload.portion_weight,
            payload.is_group_friendly,
            payload.is_addon,
        ],
    );

    return formatMenuRow({ ...result.rows[0], sold_count: 0 });
}

/**
 * Memperbarui field menu berdasarkan UUID id.
 */
async function updateMenu(id, payload) {
    const existingRes = await pool.query('SELECT id FROM menus WHERE id = $1 LIMIT 1', [id]);
    if (existingRes.rows.length === 0) {
        throw new AppError('Menu tidak ditemukan.', 404);
    }

    await ensureNoMenuConflict({
        menuCode: payload.menu_code,
        slug: payload.slug,
        excludeId: id,
    });

    const updates = [];
    const values = [];

    for (const column of UPDATABLE_COLUMNS) {
        if (!Object.prototype.hasOwnProperty.call(payload, column)) {
            continue;
        }

        let value = payload[column];
        if (column === 'image_url') {
            value = value ? value : null;
        }

        values.push(column === 'variants' ? JSON.stringify(value) : value);
        const placeholder = column === 'variants' ? `$${values.length}::jsonb` : `$${values.length}`;
        updates.push(`${column} = ${placeholder}`);
    }

    values.push(id);
    await pool.query(
        `UPDATE menus
         SET ${updates.join(', ')}
         WHERE id = $${values.length}
         RETURNING id`,
        values,
    );

    return getMenuByIdOrSlug(id);
}

/**
 * Mengubah status ketersediaan (is_available) suatu menu.
 */
async function updateMenuAvailability(id, isAvailable) {
    const result = await pool.query(
        `UPDATE menus
         SET is_available = $1
         WHERE id = $2
         RETURNING id, menu_code, name, is_available, updated_at`,
        [isAvailable, id],
    );

    if (result.rows.length === 0) {
        throw new AppError('Menu tidak ditemukan.', 404);
    }

    const updatedRow = result.rows[0];
    const menu = await getMenuByIdOrSlug(id);

    return {
        menu,
        socketPayload: {
            menu_id: updatedRow.id,
            menu_code: updatedRow.menu_code,
            name: updatedRow.name,
            is_available: Boolean(updatedRow.is_available),
            updated_at:
                updatedRow.updated_at instanceof Date
                    ? updatedRow.updated_at.toISOString()
                    : updatedRow.updated_at || new Date().toISOString(),
        },
    };
}

/**
 * Menghapus menu berdasarkan UUID id.
 */
async function deleteMenu(id) {
    const result = await pool.query(
        'DELETE FROM menus WHERE id = $1 RETURNING id, menu_code, name',
        [id],
    );

    if (result.rows.length === 0) {
        throw new AppError('Menu tidak ditemukan.', 404);
    }

    return result.rows[0];
}

module.exports = {
    listMenus,
    getMenuByIdOrSlug,
    createMenu,
    updateMenu,
    updateMenuAvailability,
    deleteMenu,
};
