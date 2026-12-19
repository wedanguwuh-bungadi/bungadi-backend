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

/**
 * Membuat parser Joi untuk tanggal kalender YYYY-MM-DD (menolak tanggal tidak valid seperti 2026-02-30).
 */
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

/**
 * Validator custom Joi untuk memastikan start_date <= end_date.
 */
function validateDateRange(value, helpers) {
    if (value.start_date && value.end_date && value.start_date > value.end_date) {
        return helpers.message('start_date tidak boleh lebih besar dari end_date.');
    }
    return value;
}

module.exports = {
    uuidParamSchema,
    isValidUuid,
    createCalendarDateParser,
    validateDateRange,
};
