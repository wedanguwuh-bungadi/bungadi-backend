const express = require('express');
const validate = require('../middlewares/validate');
const { uuidParamSchema } = require('../validators/common-validator');
const {
    tableCodeParamSchema,
    listTablesQuerySchema,
    createTableSchema,
    updateTableSchema,
    tableQrQuerySchema,
} = require('../validators/table-validator');
const tableController = require('../controllers/table-controller');

const router = express.Router();

// Endpoint staf/admin (proteksi JWT + RBAC akan ditambahkan di milestone [Auth-RBAC])
router.get('/', validate(listTablesQuerySchema, 'query'), tableController.getTables);
router.post('/', validate(createTableSchema, 'body'), tableController.createTable);
router.get(
    '/:id/qr',
    validate(uuidParamSchema, 'params'),
    validate(tableQrQuerySchema, 'query'),
    tableController.getTableQr,
);
router.patch(
    '/:id',
    validate(uuidParamSchema, 'params'),
    validate(updateTableSchema, 'body'),
    tableController.updateTable,
);

// Endpoint publik validasi QR meja
router.get('/:code', validate(tableCodeParamSchema, 'params'), tableController.validateTableByCode);

module.exports = router;
