const express = require('express');
const healthRoutes = require('./health-routes');
const authRoutes = require('./auth-routes');
const userRoutes = require('./user-routes');
const menuRoutes = require('./menu-routes');
const tableRoutes = require('./table-routes');
const orderRoutes = require('./order-routes');
const paymentRoutes = require('./payment-routes');
const analyticsRoutes = require('./analytics-routes');

const router = express.Router();

router.use('/health', healthRoutes);
router.use('/auth', authRoutes);
router.use('/users', userRoutes);
router.use('/menus', menuRoutes);
router.use('/tables', tableRoutes);
router.use('/orders', orderRoutes);
router.use('/payments', paymentRoutes);
router.use('/analytics', analyticsRoutes);

module.exports = router;
