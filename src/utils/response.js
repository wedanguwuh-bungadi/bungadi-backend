/**
 * Mengirim response sukses sesuai envelope standar API_CONTRACT.md.
 */
function sendSuccess(res, { statusCode = 200, message, data = null }) {
    return res.status(statusCode).json({
        status: 'success',
        message,
        data,
    });
}

module.exports = {
    sendSuccess,
};
