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
const { createCalendarDateParser, validateDateRange } = require('./common-validator');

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
