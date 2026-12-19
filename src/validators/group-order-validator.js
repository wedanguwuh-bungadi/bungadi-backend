const Joi = require('joi');
const { VALID_PUBLIC_PAYMENT_METHODS } = require('../constants/order');

const groupCodeField = Joi.string()
    .trim()
    .uppercase()
    .min(4)
    .max(30)
    .pattern(/^[A-Z0-9_-]+$/)
    .required()
    .messages({
        'string.empty': 'group_code wajib diisi.',
        'string.min': 'Format group_code tidak valid.',
        'string.max': 'group_code maksimal 30 karakter.',
        'string.pattern.base': 'Format group_code tidak valid.',
        'any.required': 'group_code wajib diisi.',
    });

const groupCodeParamSchema = Joi.object({
    group_code: groupCodeField,
});

const groupItemIdParamSchema = Joi.object({
    group_code: groupCodeField,
    item_id: Joi.string().trim().guid().required().messages({
        'string.guid': 'item_id harus berupa UUID yang valid.',
        'any.required': 'item_id wajib diisi.',
    }),
});

const groupMemberIdParamSchema = Joi.object({
    group_code: groupCodeField,
    member_id: Joi.string().trim().guid().required().messages({
        'string.guid': 'member_id harus berupa UUID yang valid.',
        'any.required': 'member_id wajib diisi.',
    }),
});

const createGroupOrderSchema = Joi.object({
    table_id: Joi.string().trim().guid().messages({
        'string.guid': 'table_id harus berupa UUID yang valid.',
        'string.empty': 'table_id tidak boleh kosong.',
    }),
    table_code: Joi.string().trim().uppercase().min(1).max(20).messages({
        'string.empty': 'table_code tidak boleh kosong.',
        'string.max': 'table_code maksimal 20 karakter.',
    }),
    host_name: Joi.string().trim().min(1).max(100).required().messages({
        'string.base': 'host_name harus berupa teks.',
        'string.empty': 'Nama pembuat group order wajib diisi.',
        'string.min': 'Nama pembuat group order wajib diisi.',
        'string.max': 'Nama pembuat group order maksimal 100 karakter.',
        'any.required': 'Nama pembuat group order wajib diisi.',
    }),
})
    .or('table_id', 'table_code')
    .messages({
        'object.missing': 'table_id atau table_code wajib diisi untuk membuat group order.',
    });

const joinGroupOrderSchema = Joi.object({
    name: Joi.string().trim().min(1).max(100).required().messages({
        'string.base': 'name harus berupa teks.',
        'string.empty': 'Nama anggota wajib diisi.',
        'string.min': 'Nama anggota wajib diisi.',
        'string.max': 'Nama anggota maksimal 100 karakter.',
        'any.required': 'Nama anggota wajib diisi.',
    }),
});

const groupItemBaseFields = {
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
};

const addGroupItemSchema = Joi.object({
    ...groupItemBaseFields,
    is_ready: Joi.boolean().optional().messages({
        'boolean.base': 'is_ready harus berupa boolean (true/false).',
    }),
});

const replaceMyGroupItemsSchema = Joi.object({
    items: Joi.array().items(Joi.object(groupItemBaseFields)).required().messages({
        'array.base': 'items harus berupa array.',
        'any.required': 'items wajib diisi.',
    }),
    is_ready: Joi.boolean().optional().messages({
        'boolean.base': 'is_ready harus berupa boolean (true/false).',
    }),
});

const updateGroupItemSchema = Joi.object({
    variant_name: Joi.string().trim().max(60).allow('', null).messages({
        'string.base': 'variant_name harus berupa teks.',
        'string.max': 'variant_name maksimal 60 karakter.',
    }),
    quantity: Joi.number().integer().min(1).max(500).messages({
        'number.base': 'quantity harus berupa angka.',
        'number.integer': 'quantity harus berupa bilangan bulat.',
        'number.min': 'quantity minimal 1.',
        'number.max': 'quantity maksimal 500 per item.',
    }),
    note: Joi.string().trim().max(300).allow('', null).messages({
        'string.base': 'Catatan item harus berupa teks.',
        'string.max': 'Catatan item maksimal 300 karakter.',
    }),
})
    .min(1)
    .messages({
        'object.min': 'Minimal satu field item (variant_name, quantity, atau note) harus diisi.',
    });

const updateMemberReadySchema = Joi.object({
    is_ready: Joi.boolean().required().messages({
        'boolean.base': 'is_ready harus berupa boolean (true/false).',
        'any.required': 'is_ready wajib diisi.',
    }),
});

const checkoutGroupOrderSchema = Joi.object({
    payment_method: Joi.string()
        .trim()
        .lowercase()
        .valid(...VALID_PUBLIC_PAYMENT_METHODS)
        .required()
        .messages({
            'any.only': `payment_method harus salah satu dari: ${VALID_PUBLIC_PAYMENT_METHODS.join(', ')}.`,
            'any.required': 'payment_method wajib diisi.',
        }),
    customer_name: Joi.string().trim().max(100).allow('', null).default('').messages({
        'string.base': 'customer_name harus berupa teks.',
        'string.max': 'customer_name maksimal 100 karakter.',
    }),
    note: Joi.string().trim().max(500).allow('', null).default('').messages({
        'string.base': 'Catatan pesanan harus berupa teks.',
        'string.max': 'Catatan pesanan maksimal 500 karakter.',
    }),
});

module.exports = {
    groupCodeParamSchema,
    groupItemIdParamSchema,
    groupMemberIdParamSchema,
    createGroupOrderSchema,
    joinGroupOrderSchema,
    addGroupItemSchema,
    replaceMyGroupItemsSchema,
    updateGroupItemSchema,
    updateMemberReadySchema,
    checkoutGroupOrderSchema,
};
