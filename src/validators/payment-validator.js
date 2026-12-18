const Joi = require('joi');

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
});

module.exports = {
    cashierOrderConfirmSchema,
    cashierTableConfirmSchema,
};
