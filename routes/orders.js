import express from 'express';
import {
  createOrder,
  getUserOrders,
  getOrderById,
  updateOrderStatus,
  getAllOrders,
  getOrdersReport,
  cancelOrder,
  retryFailedEmails,
  getFailedEmails,
  retrySingleEmail
} from '../controllers/OrderController.js';
import { authenticateToken, requireAdmin, optionalAuth } from '../middleware/auth.js';

const router = express.Router();

// Guest or logged-in checkout (optionalAuth). Guest orders store user_id = null + shipping email.
router.post('/guest', optionalAuth, createOrder);
router.post('/', optionalAuth, createOrder);
router.get('/my-orders', authenticateToken, getUserOrders);

// Static admin paths MUST be registered before /:id or Express treats them as IDs
router.get('/report', authenticateToken, requireAdmin, getOrdersReport);
router.get('/failed-emails', authenticateToken, requireAdmin, getFailedEmails);
router.post('/retry-emails', authenticateToken, requireAdmin, retryFailedEmails);
router.post('/retry-email/:emailId', authenticateToken, requireAdmin, retrySingleEmail);

// Admin list
router.get('/', authenticateToken, requireAdmin, getAllOrders);

// Param routes last
router.get('/:id', authenticateToken, getOrderById);
router.put('/:id/cancel', authenticateToken, cancelOrder);
router.put('/:id/status', authenticateToken, requireAdmin, updateOrderStatus);

export default router;
