const Joi = require('joi');
const {
    MENU_CATEGORIES,
    MENU_GROUPS,
    SPICY_LEVELS,
    PORTION_WEIGHTS,
    normalizeCategoryName,
} = require('../constants/menu');

const VALID_GROUPS = Object.keys(MENU_GROUPS);

/**
 * Mem-parse query ?category=Minuman,Wedang/Minuman menjadi array kategori resmi.
 */
function parseCategoryList(value, helpers) {
    const rawItems = value.split(',').map((item) => item.trim());
    if (rawItems.some((item) => item.length === 0)) {
        return helpers.message('Format daftar kategori tidak valid.');
    }

    const normalized = [];
    for (const item of rawItems) {
        const canonical = normalizeCategoryName(item);
        if (!canonical) {
            return helpers.message(
                `Kategori "${item}" tidak valid. Pilihan: ${MENU_CATEGORIES.join(', ')}.`,
            );
        }
        if (!normalized.includes(canonical)) {
            normalized.push(canonical);
        }
    }

    return normalized;
}

const listMenusQuerySchema = Joi.object({
    group: Joi.string()
        .trim()
        .lowercase()
        .valid(...VALID_GROUPS)
        .messages({
            'any.only': `Group harus salah satu dari: ${VALID_GROUPS.join(', ')}.`,
        }),
    category: Joi.string().trim().custom(parseCategoryList, 'category list parser'),
    search: Joi.string().trim().allow(''),
    is_available: Joi.boolean().messages({
        'boolean.base': 'is_available harus berupa boolean (true/false).',
    }),
    best_seller_only: Joi.boolean().messages({
        'boolean.base': 'best_seller_only harus berupa boolean (true/false).',
    }),
});

const menuFields = {
    menu_code: Joi.string()
        .trim()
        .uppercase()
        .max(20)
        .pattern(/^[A-Z0-9_-]+$/)
        .messages({
            'string.max': 'Kode menu maksimal 20 karakter.',
            'string.pattern.base': 'Kode menu hanya boleh berisi huruf, angka, tanda hubung, atau garis bawah.',
        }),
    slug: Joi.string()
        .trim()
        .lowercase()
        .max(120)
        .pattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
        .messages({
            'string.max': 'Slug maksimal 120 karakter.',
            'string.pattern.base': 'Slug hanya boleh berisi huruf kecil, angka, dan tanda hubung.',
        }),
    name: Joi.string().trim().min(1).max(120).messages({
        'string.empty': 'Nama menu wajib diisi.',
        'string.min': 'Nama menu wajib diisi.',
        'string.max': 'Nama menu maksimal 120 karakter.',
        'any.required': 'Nama menu wajib diisi.',
    }),
    category: Joi.string()
        .trim()
        .valid(...MENU_CATEGORIES)
        .messages({
            'any.only': `Kategori harus salah satu dari: ${MENU_CATEGORIES.join(', ')}.`,
            'any.required': 'Kategori menu wajib diisi.',
        }),
    price: Joi.number().integer().positive().messages({
        'number.base': 'Harga menu harus berupa angka.',
        'number.integer': 'Harga menu harus berupa bilangan bulat.',
        'number.positive': 'Harga menu harus lebih besar dari 0.',
        'any.required': 'Harga menu wajib diisi.',
    }),
    description: Joi.string().trim().allow('').messages({
        'string.base': 'Deskripsi menu harus berupa teks.',
    }),
    image_url: Joi.string()
        .trim()
        .uri({ scheme: ['http', 'https'] })
        .allow(null, '')
        .messages({
            'string.uri': 'image_url harus berupa URL http/https yang valid.',
        }),
    variants: Joi.array()
        .items(
            Joi.string().trim().min(1).max(60).messages({
                'string.empty': 'Nama varian tidak boleh kosong.',
                'string.max': 'Nama varian maksimal 60 karakter.',
            }),
        )
        .unique()
        .messages({
            'array.base': 'variants harus berupa array teks.',
            'array.unique': 'Daftar varian tidak boleh mengandung duplikat.',
        }),
    is_available: Joi.boolean().messages({
        'boolean.base': 'is_available harus berupa boolean.',
    }),
    portions: Joi.number().integer().positive().messages({
        'number.base': 'Jumlah porsi harus berupa angka.',
        'number.integer': 'Jumlah porsi harus berupa bilangan bulat.',
        'number.positive': 'Jumlah porsi harus lebih besar dari 0.',
    }),
    spicy_level: Joi.string()
        .trim()
        .valid(...SPICY_LEVELS)
        .messages({
            'any.only': `spicy_level harus salah satu dari: ${SPICY_LEVELS.join(', ')}.`,
        }),
    portion_weight: Joi.string()
        .trim()
        .valid(...PORTION_WEIGHTS)
        .messages({
            'any.only': `portion_weight harus salah satu dari: ${PORTION_WEIGHTS.join(', ')}.`,
        }),
    is_group_friendly: Joi.boolean().messages({
        'boolean.base': 'is_group_friendly harus berupa boolean.',
    }),
    is_addon: Joi.boolean().messages({
        'boolean.base': 'is_addon harus berupa boolean.',
    }),
};

const createMenuSchema = Joi.object({
    menu_code: menuFields.menu_code,
    slug: menuFields.slug,
    name: menuFields.name.required(),
    category: menuFields.category.required(),
    price: menuFields.price.required(),
    description: menuFields.description.default(''),
    image_url: menuFields.image_url.default(null),
    variants: menuFields.variants.default([]),
    is_available: menuFields.is_available.default(true),
    portions: menuFields.portions.default(1),
    spicy_level: menuFields.spicy_level.default('Tidak pedas'),
    portion_weight: menuFields.portion_weight.default('Ringan'),
    is_group_friendly: menuFields.is_group_friendly.default(false),
    is_addon: menuFields.is_addon.default(false),
});

const updateMenuSchema = Joi.object(menuFields)
    .min(1)
    .messages({
        'object.min': 'Minimal satu field menu harus dikirim untuk diperbarui.',
    });

const updateMenuAvailabilitySchema = Joi.object({
    is_available: menuFields.is_available.required().messages({
        'any.required': 'is_available wajib diisi.',
    }),
});

module.exports = {
    parseCategoryList,
    listMenusQuerySchema,
    createMenuSchema,
    updateMenuSchema,
    updateMenuAvailabilitySchema,
};
