const express = require('express');
const validate = require('../middlewares/validate');
const { authenticate, authorize } = require('../middlewares/auth');
const { STAFF_ROLES } = require('../constants/auth');
const { uuidParamSchema } = require('../validators/common-validator');
const {
    listUsersQuerySchema,
    createUserSchema,
    updateUserSchema,
} = require('../validators/user-validator');
const userController = require('../controllers/user-controller');

const router = express.Router();

router.use(authenticate, authorize(STAFF_ROLES.ADMIN));

router.get('/', validate(listUsersQuerySchema, 'query'), userController.getUsers);
router.post('/', validate(createUserSchema, 'body'), userController.createUser);
router.patch(
    '/:id',
    validate(uuidParamSchema, 'params'),
    validate(updateUserSchema, 'body'),
    userController.updateUser,
);

module.exports = router;
