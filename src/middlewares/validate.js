const AppError = require('../utils/app-error');

const SOURCE_ERROR_CONFIG = {
    query: {
        statusCode: 400,
        message: 'Parameter query tidak valid.',
    },
    params: {
        statusCode: 400,
        message: 'Format parameter atau ID tidak valid.',
    },
};

function formatJoiDetails(err) {
    return err.details.map((detail) => ({
        field: detail.path.join('.'),
        message: detail.message,
    }));
}

/**
 * Middleware validasi Joi untuk body, query, atau params.
 * Hasil sanitasi disimpan di req.validated[source] agar aman di Express 5.
 */
function validate(schema, source = 'body') {
    return (req, _res, next) => {
        const target = req[source] ?? {};
        const { error, value } = schema.validate(target, {
            abortEarly: false,
            convert: true,
        });

        if (error) {
            if (SOURCE_ERROR_CONFIG[source]) {
                const { statusCode, message } = SOURCE_ERROR_CONFIG[source];
                return next(new AppError(message, statusCode, formatJoiDetails(error)));
            }
            return next(error);
        }

        req.validated = {
            ...(req.validated || {}),
            [source]: value,
        };

        return next();
    };
}

module.exports = validate;
