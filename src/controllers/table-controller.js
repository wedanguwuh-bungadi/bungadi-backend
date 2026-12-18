const tableService = require('../services/table-service');
const { sendSuccess } = require('../utils/response');

async function validateTableByCode(req, res, next) {
    try {
        const { code } = req.validated?.params || req.params;
        const table = await tableService.validateTableByCode(code);

        return sendSuccess(res, {
            message: 'Meja valid dan aktif.',
            data: table,
        });
    } catch (err) {
        return next(err);
    }
}

async function getTables(req, res, next) {
    try {
        const filters = req.validated?.query || {};
        const data = await tableService.listTables(filters);

        return sendSuccess(res, {
            message: 'Daftar meja berhasil diambil.',
            data,
        });
    } catch (err) {
        return next(err);
    }
}

async function createTable(req, res, next) {
    try {
        const payload = req.validated?.body || req.body;
        const table = await tableService.createTable(payload);

        return sendSuccess(res, {
            statusCode: 201,
            message: 'Meja berhasil ditambahkan.',
            data: table,
        });
    } catch (err) {
        return next(err);
    }
}

async function updateTable(req, res, next) {
    try {
        const { id } = req.validated?.params || req.params;
        const payload = req.validated?.body || req.body;
        const table = await tableService.updateTable(id, payload);

        return sendSuccess(res, {
            message: 'Data meja berhasil diperbarui.',
            data: table,
        });
    } catch (err) {
        return next(err);
    }
}

async function getTableQr(req, res, next) {
    try {
        const { id } = req.validated?.params || req.params;
        const { format = 'json' } = req.validated?.query || {};
        const result = await tableService.generateTableQr(id, format);

        if (result.format === 'png') {
            res.set('Content-Type', 'image/png');
            res.set('Content-Disposition', `inline; filename="qr-${result.tableCode}.png"`);
            return res.status(200).send(result.buffer);
        }

        return sendSuccess(res, {
            message: 'QR Code meja berhasil dibuat.',
            data: result.payload,
        });
    } catch (err) {
        return next(err);
    }
}

module.exports = {
    validateTableByCode,
    getTables,
    createTable,
    updateTable,
    getTableQr,
};
