const Joi = require('joi');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const uuidParamSchema = Joi.object({
    id: Joi.string().trim().guid().required().messages({
        'string.guid': 'ID harus berupa UUID yang valid.',
        'any.required': 'ID wajib diisi.',
    }),
});

/**
 * Mengecek apakah string merupakan format UUID yang valid.
 */
function isValidUuid(value) {
    return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

module.exports = {
    uuidParamSchema,
    isValidUuid,
};
