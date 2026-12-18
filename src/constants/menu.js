const MENU_CATEGORIES = [
    'Makanan',
    'Minuman',
    'Wedang/Minuman',
    'Snack',
    'Kopi',
    'Tambahan',
];

const MENU_GROUPS = {
    makanan: ['Makanan', 'Tambahan'],
    minuman: ['Minuman', 'Wedang/Minuman', 'Kopi'],
    snack: ['Snack'],
};

const SPICY_LEVELS = ['Tidak pedas', 'Sedang', 'Pedas'];
const PORTION_WEIGHTS = ['Berat', 'Ringan'];
const BEST_SELLER_LIMIT = 5;

const CATEGORY_TO_GROUP = Object.entries(MENU_GROUPS).reduce((acc, [group, categories]) => {
    for (const category of categories) {
        acc[category] = group;
    }
    return acc;
}, {});

const CANONICAL_CATEGORY_MAP = MENU_CATEGORIES.reduce((acc, category) => {
    acc[category.toLowerCase()] = category;
    return acc;
}, {});

/**
 * Mengembalikan nama tab grup UI berdasarkan kategori resmi menu di DB.
 */
function getGroupByCategory(category) {
    return CATEGORY_TO_GROUP[category] || null;
}

/**
 * Menormalkan nama kategori (case-insensitive) ke salah satu dari 6 kategori resmi.
 */
function normalizeCategoryName(category) {
    if (typeof category !== 'string') return null;
    return CANONICAL_CATEGORY_MAP[category.trim().toLowerCase()] || null;
}

module.exports = {
    MENU_CATEGORIES,
    MENU_GROUPS,
    SPICY_LEVELS,
    PORTION_WEIGHTS,
    BEST_SELLER_LIMIT,
    getGroupByCategory,
    normalizeCategoryName,
};
