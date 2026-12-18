const Joi = require('joi');
const {
    AI_HORIZONS,
    VALID_AI_HORIZONS,
    DEFAULT_PREDICTION_LIMIT,
    MAX_PREDICTION_LIMIT,
    DEFAULT_HISTORY_PAGE,
    DEFAULT_HISTORY_LIMIT,
    MAX_HISTORY_LIMIT,
} = require('../constants/ai');

const stringListSchema = (fieldLabel) =>
    Joi.array()
        .items(
            Joi.string()
                .trim()
                .min(1)
                .max(60)
                .messages({
                    'string.base': `Setiap item ${fieldLabel} harus berupa teks.`,
                    'string.empty': `Item ${fieldLabel} tidak boleh kosong.`,
                    'string.min': `Item ${fieldLabel} tidak boleh kosong.`,
                    'string.max': `Setiap item ${fieldLabel} maksimal 60 karakter.`,
                }),
        )
        .max(15)
        .default([])
        .messages({
            'array.base': `${fieldLabel} harus berupa array teks.`,
            'array.max': `${fieldLabel} maksimal berisi 15 item.`,
        });

const assistantRequestSchema = Joi.object({
    table_id: Joi.string().trim().guid().allow(null).default(null).messages({
        'string.guid': 'table_id harus berupa UUID yang valid.',
        'string.base': 'table_id harus berupa teks UUID.',
    }),
    prompt: Joi.string().trim().min(3).max(500).required().messages({
        'string.base': 'prompt harus berupa teks.',
        'string.empty': 'prompt wajib diisi.',
        'string.min': 'prompt minimal 3 karakter.',
        'string.max': 'prompt maksimal 500 karakter.',
        'any.required': 'prompt wajib diisi.',
    }),
    people: Joi.number().integer().min(1).max(100).allow(null).default(null).messages({
        'number.base': 'people harus berupa angka.',
        'number.integer': 'people harus berupa bilangan bulat.',
        'number.min': 'people minimal 1 orang.',
        'number.max': 'people maksimal 100 orang.',
    }),
    budget: Joi.number().integer().min(0).max(50000000).allow(null).default(null).messages({
        'number.base': 'budget harus berupa angka.',
        'number.integer': 'budget harus berupa bilangan bulat.',
        'number.min': 'budget tidak boleh negatif.',
        'number.max': 'budget melebihi batas maksimal yang didukung.',
    }),
    preferences: stringListSchema('preferences'),
    excluded: stringListSchema('excluded'),
});

const horizonField = Joi.string()
    .trim()
    .lowercase()
    .valid(...VALID_AI_HORIZONS)
    .default(AI_HORIZONS.ONE_MONTH)
    .messages({
        'any.only': `horizon harus salah satu dari: ${VALID_AI_HORIZONS.join(', ')}.`,
    });

const predictionTopMenusQuerySchema = Joi.object({
    horizon: horizonField,
    limit: Joi.number()
        .integer()
        .min(1)
        .max(MAX_PREDICTION_LIMIT)
        .default(DEFAULT_PREDICTION_LIMIT)
        .messages({
            'number.base': 'limit harus berupa angka.',
            'number.integer': 'limit harus berupa bilangan bulat.',
            'number.min': 'limit minimal 1.',
            'number.max': `limit maksimal ${MAX_PREDICTION_LIMIT}.`,
        }),
});

const predictionBusyHoursQuerySchema = Joi.object({
    horizon: horizonField,
});

const assistantHistoryQuerySchema = Joi.object({
    page: Joi.number().integer().min(1).default(DEFAULT_HISTORY_PAGE).messages({
        'number.base': 'page harus berupa angka.',
        'number.integer': 'page harus berupa bilangan bulat.',
        'number.min': 'page minimal 1.',
    }),
    limit: Joi.number()
        .integer()
        .min(1)
        .max(MAX_HISTORY_LIMIT)
        .default(DEFAULT_HISTORY_LIMIT)
        .messages({
            'number.base': 'limit harus berupa angka.',
            'number.integer': 'limit harus berupa bilangan bulat.',
            'number.min': 'limit minimal 1.',
            'number.max': `limit maksimal ${MAX_HISTORY_LIMIT}.`,
        }),
    is_fallback: Joi.boolean().messages({
        'boolean.base': 'is_fallback harus berupa boolean (true/false).',
    }),
});

module.exports = {
    assistantRequestSchema,
    predictionTopMenusQuerySchema,
    predictionBusyHoursQuerySchema,
    assistantHistoryQuerySchema,
};
