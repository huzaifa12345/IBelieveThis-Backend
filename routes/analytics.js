import express from 'express';
import { collectAnalytics, getAnalyticsSummary } from '../controllers/AnalyticsController.js';
import { authenticateToken, requireAdmin } from '../middleware/auth.js';

const router = express.Router();

router.post('/collect', collectAnalytics);
router.get('/summary', authenticateToken, requireAdmin, getAnalyticsSummary);

export default router;
