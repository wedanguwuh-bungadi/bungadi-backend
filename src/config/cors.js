function getAllowedOrigins() {
    return (process.env.CORS_ORIGIN || '')
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean);
}

/**
 * Validator origin CORS bersama untuk Express REST API dan Socket.io server.
 */
function createCorsOriginValidator() {
    return (origin, callback) => {
        const allowedOrigins = getAllowedOrigins();
        if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) {
            return callback(null, true);
        }
        return callback(null, false);
    };
}

module.exports = {
    getAllowedOrigins,
    createCorsOriginValidator,
};
