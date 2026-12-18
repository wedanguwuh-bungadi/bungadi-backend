const Joi = require('joi');
const { VALID_ROLES } = require('../constants/auth');

const listUsersQuerySchema = Joi.object({
    role: Joi.string()
        .trim()
        .lowercase()
        .valid(...VALID_ROLES)
        .messages({
            'any.only': `Role harus salah satu dari: ${VALID_ROLES.join(', ')}.`,
        }),
    is_active: Joi.boolean().messages({
        'boolean.base': 'is_active harus berupa boolean (true/false).',
    }),
    search: Joi.string().trim().allow(''),
});

const userFields = {
    username: Joi.string()
        .trim()
        .lowercase()
        .min(3)
        .max(50)
        .pattern(/^[a-z0-9._-]+$/)
        .messages({
            'string.empty': 'Username wajib diisi.',
            'string.min': 'Username minimal 3 karakter.',
            'string.max': 'Username maksimal 50 karakter.',
            'string.pattern.base': 'Username hanya boleh berisi huruf, angka, titik, tanda hubung, atau garis bawah.',
            'any.required': 'Username wajib diisi.',
        }),
    name: Joi.string().trim().min(2).max(100).messages({
        'string.empty': 'Nama lengkap wajib diisi.',
        'string.min': 'Nama lengkap minimal 2 karakter.',
        'string.max': 'Nama lengkap maksimal 100 karakter.',
        'any.required': 'Nama lengkap wajib diisi.',
    }),
    password: Joi.string().min(6).max(128).messages({
        'string.empty': 'Password wajib diisi.',
        'string.min': 'Password minimal 6 karakter.',
        'string.max': 'Password maksimal 128 karakter.',
        'any.required': 'Password wajib diisi.',
    }),
    role: Joi.string()
        .trim()
        .lowercase()
        .valid(...VALID_ROLES)
        .messages({
            'any.only': `Role harus salah satu dari: ${VALID_ROLES.join(', ')}.`,
            'any.required': 'Role wajib diisi.',
        }),
    is_active: Joi.boolean().messages({
        'boolean.base': 'is_active harus berupa boolean.',
    }),
};

const createUserSchema = Joi.object({
    username: userFields.username.required(),
    name: userFields.name.required(),
    password: userFields.password.required(),
    role: userFields.role.required(),
    is_active: userFields.is_active.default(true),
});

const updateUserSchema = Joi.object({
    name: userFields.name,
    role: userFields.role,
    is_active: userFields.is_active,
    password: userFields.password,
})
    .min(1)
    .messages({
        'object.min': 'Minimal satu field user (name, role, is_active, atau password) harus diisi.',
    });

module.exports = {
    listUsersQuerySchema,
    createUserSchema,
    updateUserSchema,
};
