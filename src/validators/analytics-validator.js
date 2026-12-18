const Joi = require('joi');
const {
    ANALYTICS_PERIODS,
    VALID_ANALYTICS_PERIODS,
    ANALYTICS_DATA_SOURCES,
    VALID_ANALYTICS_DATA_SOURCES,
    VALID_ANALYTICS_GRANULARITIES,
    DEFAULT_TOP_MENUS_LIMIT,
    MAX_TOP_MENUS_LIMIT,
} = require('../constants/analytics');
const { parseCategoryList } = require('./menu-validator');

function createCalendarDateParser(fieldName) {
    return (value, helpers) => {
        const trimmed = value.trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
            return helpers.message(`Format ${fieldName} harus 'YYYY-MM-DD'.`);
        }

        const [year, month, day] = trimmed.split('-').map(Number);
        const parsed = new Date(Date.UTC(year, month - 1, day));
        if (
            Number.isNaN(parsed.getTime()) ||
            parsed.getUTCFullYear() !== year ||
            parsed.getUTCMonth() !== month - 1 ||
            parsed.getUTCDate() !== day
        ) {
            return helpers.message(`Tanggal pada parameter ${fieldName} tidak valid.`);
        }

        return trimmed;
    };
}

function validateDateRange(value, helpers) {
    if (value.start_date && value.end_date && value.start_date > value.end_date) {
        return helpers.message('start_date tidak boleh lebih besar dari end_date.');
    }
    return value;
}

const baseAnalyticsFields = {
    period: Joi.string()
        .trim()
        .lowercase()
        .valid(...VALID_ANALYTICS_PERIODS)
        .default(ANALYTICS_PERIODS.ALL)
        .messages({
            'any.only': `period harus salah satu dari: ${VALID_ANALYTICS_PERIODS.join(', ')}.`,
        }),
    start_date: Joi.string()
        .trim()
        .custom(createCalendarDateParser('start_date'), 'start_date parser'),
    end_date: Joi.string()
        .trim()
        .custom(createCalendarDateParser('end_date'), 'end_date parser'),
    data_source: Joi.string()
        .trim()
        .lowercase()
        .valid(...VALID_ANALYTICS_DATA_SOURCES)
        .default(ANALYTICS_DATA_SOURCES.ALL)
        .messages({
            'any.only': `data_source harus salah satu dari: ${VALID_ANALYTICS_DATA_SOURCES.join(', ')}.`,
        }),
};

const analyticsSummaryQuerySchema = Joi.object({
    ...baseAnalyticsFields,
    granularity: Joi.string()
        .trim()
        .lowercase()
        .valid(...VALID_ANALYTICS_GRANULARITIES)
        .messages({
            'any.only': `granularity harus salah satu dari: ${VALID_ANALYTICS_GRANULARITIES.join(', ')}.`,
        }),
}).custom(validateDateRange, 'date range validation');

const analyticsTopMenusQuerySchema = Joi.object({
    ...baseAnalyticsFields,
    category: Joi.string().trim().custom(parseCategoryList, 'category list parser'),
    limit: Joi.number()
        .integer()
        .min(1)
        .max(MAX_TOP_MENUS_LIMIT)
        .default(DEFAULT_TOP_MENUS_LIMIT)
        .messages({
            'number.base': 'limit harus berupa angka.',
            'number.integer': 'limit harus berupa bilangan bulat.',
            'number.min': 'limit minimal 1.',
            'number.max': `limit maksimal ${MAX_TOP_MENUS_LIMIT}.`,
        }),
}).custom(validateDateRange, 'date range validation');

const analyticsBusyHoursQuerySchema = Joi.object({
    ...baseAnalyticsFields,
}).custom(validateDateRange, 'date range validation');

module.exports = {
    analyticsSummaryQuerySchema,
    analyticsTopMenusQuerySchema,
    analyticsBusyHoursQuerySchema,
};
