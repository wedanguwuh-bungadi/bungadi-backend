const Joi = require('joi');

const tableCodeParamSchema = Joi.object({
    code: Joi.string().trim().uppercase().min(1).max(20).required().messages({
        'string.empty': 'Kode meja wajib diisi.',
        'string.max': 'Kode meja maksimal 20 karakter.',
        'any.required': 'Kode meja wajib diisi.',
    }),
});

const listTablesQuerySchema = Joi.object({
    is_active: Joi.boolean().messages({
        'boolean.base': 'is_active harus berupa boolean (true/false).',
    }),
});

const createTableSchema = Joi.object({
    code: Joi.string()
        .trim()
        .uppercase()
        .min(1)
        .max(20)
        .pattern(/^[A-Z0-9_-]+$/)
        .required()
        .messages({
            'string.empty': 'Kode meja wajib diisi.',
            'string.max': 'Kode meja maksimal 20 karakter.',
            'string.pattern.base': 'Kode meja hanya boleh berisi huruf, angka, tanda hubung, atau garis bawah.',
            'any.required': 'Kode meja wajib diisi.',
        }),
    name: Joi.string().trim().min(1).max(100).required().messages({
        'string.empty': 'Nama meja wajib diisi.',
        'string.max': 'Nama meja maksimal 100 karakter.',
        'any.required': 'Nama meja wajib diisi.',
    }),
    is_active: Joi.boolean().default(true).messages({
        'boolean.base': 'is_active harus berupa boolean.',
    }),
});

const updateTableSchema = Joi.object({
    name: Joi.string().trim().min(1).max(100).messages({
        'string.empty': 'Nama meja tidak boleh kosong.',
        'string.max': 'Nama meja maksimal 100 karakter.',
    }),
    is_active: Joi.boolean().messages({
        'boolean.base': 'is_active harus berupa boolean.',
    }),
})
    .min(1)
    .messages({
        'object.min': 'Minimal satu field meja (name atau is_active) harus diisi.',
    });

const tableQrQuerySchema = Joi.object({
    format: Joi.string()
        .trim()
        .lowercase()
        .valid('json', 'png')
        .default('json')
        .messages({
            'any.only': "Format QR tidak valid. Gunakan 'json' atau 'png'.",
        }),
});

module.exports = {
    tableCodeParamSchema,
    listTablesQuerySchema,
    createTableSchema,
    updateTableSchema,
    tableQrQuerySchema,
};
