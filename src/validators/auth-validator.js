const Joi = require('joi');

const loginSchema = Joi.object({
    username: Joi.string().trim().min(1).max(50).required().messages({
        'string.empty': 'Username wajib diisi.',
        'string.min': 'Username wajib diisi.',
        'string.max': 'Username maksimal 50 karakter.',
        'any.required': 'Username wajib diisi.',
    }),
    password: Joi.string().min(1).max(128).required().messages({
        'string.empty': 'Password wajib diisi.',
        'string.min': 'Password wajib diisi.',
        'string.max': 'Password maksimal 128 karakter.',
        'any.required': 'Password wajib diisi.',
    }),
});

module.exports = {
    loginSchema,
};
