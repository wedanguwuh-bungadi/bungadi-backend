const Joi = require('joi');

const createMidtransPaymentSchema = Joi.object({
    order_code: Joi.string().trim().min(1).max(40).required().messages({
        'string.base': 'order_code harus berupa teks.',
        'string.empty': 'order_code wajib diisi.',
        'string.max': 'order_code maksimal 40 karakter.',
        'any.required': 'order_code wajib diisi.',
    }),
});

const cashierOrderConfirmSchema = Joi.object({
    cash_received: Joi.number().integer().min(0).required().messages({
        'number.base': 'cash_received harus berupa angka.',
        'number.integer': 'cash_received harus berupa bilangan bulat Rupiah.',
        'number.min': 'cash_received tidak boleh bernilai negatif.',
        'any.required': 'cash_received wajib diisi.',
    }),
});

const cashierTableConfirmSchema = Joi.object({
    cash_received: Joi.number().integer().min(0).messages({
        'number.base': 'cash_received harus berupa angka.',
        'number.integer': 'cash_received harus berupa bilangan bulat Rupiah.',
        'number.min': 'cash_received tidak boleh bernilai negatif.',
    }),
    include_separate: Joi.boolean().default(false).messages({
        'boolean.base': 'include_separate harus berupa boolean (true/false).',
    }),
});

const groupPaymentCodeParamSchema = Joi.object({
    group_payment_code: Joi.string().trim().min(1).max(60).required().messages({
        'string.empty': 'group_payment_code wajib diisi.',
        'string.max': 'group_payment_code maksimal 60 karakter.',
        'any.required': 'group_payment_code wajib diisi.',
    }),
});

module.exports = {
    createMidtransPaymentSchema,
    groupPaymentCodeParamSchema,
    cashierOrderConfirmSchema,
    cashierTableConfirmSchema,
};
