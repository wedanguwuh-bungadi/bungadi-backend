const Joi = require('joi');
const {
    ORDER_TYPES,
    VALID_ORDER_TYPES,
    VALID_PUBLIC_PAYMENT_METHODS,
    ALL_PAYMENT_METHODS,
    VALID_PAYMENT_STATUSES,
    VALID_ORDER_STATUSES,
} = require('../constants/order');
const {
    ANALYTICS_DATA_SOURCES,
    VALID_ANALYTICS_DATA_SOURCES,
} = require('../constants/analytics');
const { createCalendarDateParser, validateDateRange } = require('./common-validator');

function createEnumListParser(validValues, fieldLabel) {
    return (value, helpers) => {
        const rawItems = value.split(',').map((item) => item.trim().toLowerCase());
        if (rawItems.some((item) => item.length === 0)) {
            return helpers.message(`Format daftar ${fieldLabel} tidak valid.`);
        }

        const normalized = [];
        for (const item of rawItems) {
            if (!validValues.includes(item)) {
                return helpers.message(
                    `${fieldLabel} "${item}" tidak valid. Pilihan: ${validValues.join(', ')}.`,
                );
            }
            if (!normalized.includes(item)) {
                normalized.push(item);
            }
        }

        return normalized;
    };
}

const calendarDateParser = createCalendarDateParser('date');

function parseDateFilter(value, helpers) {
    const trimmed = value.trim();
    if (trimmed.toLowerCase() === 'all') {
        return 'all';
    }
    return calendarDateParser(trimmed, helpers);
}

const orderItemSchema = Joi.object({
    menu_id: Joi.string().trim().guid().required().messages({
        'string.guid': 'menu_id harus berupa UUID yang valid.',
        'string.empty': 'menu_id wajib diisi.',
        'any.required': 'menu_id wajib diisi.',
    }),
    variant_name: Joi.string().trim().max(60).allow('', null).default(null).messages({
        'string.base': 'variant_name harus berupa teks.',
        'string.max': 'variant_name maksimal 60 karakter.',
    }),
    quantity: Joi.number().integer().min(1).max(500).required().messages({
        'number.base': 'quantity harus berupa angka.',
        'number.integer': 'quantity harus berupa bilangan bulat.',
        'number.min': 'quantity minimal 1.',
        'number.max': 'quantity maksimal 500 per item.',
        'any.required': 'quantity wajib diisi.',
    }),
    note: Joi.string().trim().max(300).allow('', null).default('').messages({
        'string.base': 'Catatan item harus berupa teks.',
        'string.max': 'Catatan item maksimal 300 karakter.',
    }),
});

const createOrderSchema = Joi.object({
    order_type: Joi.string()
        .trim()
        .lowercase()
        .valid(...VALID_ORDER_TYPES)
        .required()
        .messages({
            'any.only': `order_type harus salah satu dari: ${VALID_ORDER_TYPES.join(', ')}.`,
            'any.required': 'order_type wajib diisi.',
        }),
    table_id: Joi.when('order_type', {
        is: ORDER_TYPES.MEJA,
        then: Joi.string().trim().guid().required().messages({
            'string.guid': 'table_id harus berupa UUID yang valid.',
            'string.empty': 'table_id wajib diisi untuk pesanan meja.',
            'any.required': 'table_id wajib diisi untuk pesanan meja.',
        }),
        otherwise: Joi.any().strip(),
    }),
    customer_name: Joi.string().trim().max(100).allow('', null).default('').messages({
        'string.base': 'customer_name harus berupa teks.',
        'string.max': 'customer_name maksimal 100 karakter.',
    }),
    guest_count: Joi.number().integer().min(1).max(500).default(1).messages({
        'number.base': 'guest_count harus berupa angka.',
        'number.integer': 'guest_count harus berupa bilangan bulat.',
        'number.min': 'guest_count minimal 1.',
        'number.max': 'guest_count maksimal 500.',
    }),
    note: Joi.string().trim().max(500).allow('', null).default('').messages({
        'string.base': 'Catatan pesanan harus berupa teks.',
        'string.max': 'Catatan pesanan maksimal 500 karakter.',
    }),
    packaging_type: Joi.string().trim().max(100).allow('', null).default(null).messages({
        'string.base': 'packaging_type harus berupa teks.',
        'string.max': 'packaging_type maksimal 100 karakter.',
    }),
    payment_method: Joi.string()
        .trim()
        .lowercase()
        .valid(...VALID_PUBLIC_PAYMENT_METHODS)
        .required()
        .messages({
            'any.only': `payment_method harus salah satu dari: ${VALID_PUBLIC_PAYMENT_METHODS.join(', ')}.`,
            'any.required': 'payment_method wajib diisi.',
        }),
    items: Joi.array().min(1).items(orderItemSchema).required().messages({
        'array.base': 'items harus berupa array.',
        'array.min': 'Pesanan minimal harus memiliki 1 item menu.',
        'any.required': 'items pesanan wajib diisi.',
    }),
});

const orderCodeParamSchema = Joi.object({
    order_code: Joi.string().trim().min(1).max(40).required().messages({
        'string.empty': 'Kode pesanan wajib diisi.',
        'string.max': 'Kode pesanan maksimal 40 karakter.',
        'any.required': 'Kode pesanan wajib diisi.',
    }),
});

const listTableOrdersQuerySchema = Joi.object({
    include_completed: Joi.boolean().default(false).messages({
        'boolean.base': 'include_completed harus berupa boolean (true/false).',
    }),
});

const updatePaymentMethodSchema = Joi.object({
    payment_method: Joi.string()
        .trim()
        .lowercase()
        .valid(...VALID_PUBLIC_PAYMENT_METHODS)
        .required()
        .messages({
            'any.only': `payment_method harus salah satu dari: ${VALID_PUBLIC_PAYMENT_METHODS.join(', ')}.`,
            'any.required': 'payment_method wajib diisi.',
        }),
});

const listOrdersQuerySchema = Joi.object({
    order_status: Joi.string()
        .trim()
        .custom(createEnumListParser(VALID_ORDER_STATUSES, 'order_status'), 'order status parser'),
    payment_status: Joi.string()
        .trim()
        .custom(
            createEnumListParser(VALID_PAYMENT_STATUSES, 'payment_status'),
            'payment status parser',
        ),
    payment_method: Joi.string()
        .trim()
        .lowercase()
        .valid(...ALL_PAYMENT_METHODS)
        .messages({
            'any.only': `payment_method harus salah satu dari: ${ALL_PAYMENT_METHODS.join(', ')}.`,
        }),
    table_id: Joi.string().trim().guid().messages({
        'string.guid': 'table_id harus berupa UUID yang valid.',
    }),
    date: Joi.string().trim().custom(parseDateFilter, 'date filter parser'),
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
        .default(ANALYTICS_DATA_SOURCES.LIVE)
        .messages({
            'any.only': `data_source harus salah satu dari: ${VALID_ANALYTICS_DATA_SOURCES.join(', ')}.`,
        }),
    page: Joi.number().integer().min(1).messages({
        'number.base': 'page harus berupa angka.',
        'number.integer': 'page harus berupa bilangan bulat.',
        'number.min': 'page minimal 1.',
    }),
    limit: Joi.number().integer().min(1).max(200).messages({
        'number.base': 'limit harus berupa angka.',
        'number.integer': 'limit harus berupa bilangan bulat.',
        'number.min': 'limit minimal 1.',
        'number.max': 'limit maksimal 200.',
    }),
    sort: Joi.string().trim().lowercase().valid('asc', 'desc').messages({
        'any.only': 'sort harus berupa asc atau desc.',
    }),
    search: Joi.string().trim().allow(''),
}).custom(validateDateRange, 'date range validation');

const updateOrderStatusSchema = Joi.object({
    order_status: Joi.string()
        .trim()
        .lowercase()
        .valid(...VALID_ORDER_STATUSES)
        .required()
        .messages({
            'any.only': `order_status harus salah satu dari: ${VALID_ORDER_STATUSES.join(', ')}.`,
            'any.required': 'order_status wajib diisi.',
        }),
});

module.exports = {
    createOrderSchema,
    orderCodeParamSchema,
    listTableOrdersQuerySchema,
    updatePaymentMethodSchema,
    listOrdersQuerySchema,
    updateOrderStatusSchema,
};
