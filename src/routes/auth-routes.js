const express = require('express');
const validate = require('../middlewares/validate');
const { authenticate } = require('../middlewares/auth');
const { loginSchema } = require('../validators/auth-validator');
const authController = require('../controllers/auth-controller');

const router = express.Router();

router.post('/login', validate(loginSchema, 'body'), authController.login);
router.get('/me', authenticate, authController.getMe);

module.exports = router;
