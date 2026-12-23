import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import cors from 'cors';
import { sequelize } from './models/index.js'; // Ensure this points to your db.js logic

// Import routes
import authRoutes from './routes/auth.js';
import productRoutes from './routes/products.js';
import categoryRoutes from './routes/categories.js';
import orderRoutes from './routes/orders.js';
import uploadRoutes from './routes/upload.js';
import tempAdminRoutes from './routes/tempAdmin.js';
import reviewRoutes from './routes/reviewRoutes.js';
import sizeRoutes from './routes/sizeRoutes.js';
import stockRoutes from './routes/stock.js';
import websiteSetting from './routes/websiteSettings.js';
import paymentRoutes from './routes/payments.js';
import shippingRoutes from './routes/shipping.js';
import { handleStripeWebhook } from './controllers/PaymentController.js';
import { ensureShippingSettings } from './services/shippingSettingsService.js';
import { ensureBrandSettings } from './services/websiteBrandSettingsService.js';
import { ensureStoreContentSettings } from './services/storeContentSettingsService.js';
import contactRoutes from './routes/contact.js';
import analyticsRoutes from './routes/analytics.js';
import { ensureFailedEmailTimestamps } from './scripts/fixFailedEmailTimestamps.js';
import { getSitemap, rebuildSitemap } from './controllers/SitemapController.js';
import { getMerchantFeed } from './controllers/MerchantFeedController.js';
import { authenticateToken, requireAdmin } from './middleware/auth.js';
import { refreshSitemapAsync } from './services/sitemapService.js';
import { startReviewRequestScheduler } from './services/reviewRequestService.js';

const app = express();

const PORT = process.env.PORT || 10004;
const CANONICAL_HOST = 'www.ibelievethis.us';

// Request logging middleware
app.use((req, res, next) => {
  console.log(`${req.method} ${req.url}`);
  next();
});

/**
 * Force HTTPS + www for public storefront hosts.
 * Relies on x-forwarded-proto from Render/proxies. If HTTP to apex/www times out
 * before reaching this app, also enable HTTPS redirects on the DNS/CDN/custom-domain
 * provider (Render → Custom Domains → redirect HTTP→HTTPS; apex→www).
 */
app.use((req, res, next) => {
  const host = String(req.headers.host || '').split(':')[0].toLowerCase();
  if (host !== 'ibelievethis.us' && host !== 'www.ibelievethis.us') {
    return next();
  }
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const needsHttps = proto === 'http';
  const needsWww = host === 'ibelievethis.us';
  if (needsHttps || needsWww) {
    return res.redirect(301, `https://${CANONICAL_HOST}${req.originalUrl || '/'}`);
  }
  return next();
});

// Middleware
app.use(cors({ 
  origin: [
    'https://ibelievethis.us',
    'https://www.ibelievethis.us',
    'https://charlie-bells.vercel.app',
    'https://www.charlie-bells.com',
    'https://i-believe-this-frontend-h8bolfam6.vercel.app',
    'http://localhost:5173',
    'http://localhost:3000',
  ],
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Stripe-Signature']
}));
app.options(/(.*)/, cors());
app.use((req, res, next) => {
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

// Stripe webhooks need the raw body for signature verification
app.post('/api/payments/webhook', express.raw({ type: 'application/json' }), handleStripeWebhook);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// HSTS — browsers should only use HTTPS (enable after HTTPS works on apex + www)
app.use((req, res, next) => {
  res.setHeader(
    'Strict-Transport-Security',
    'max-age=31536000; includeSubDomains; preload'
  );
  next();
});

 
app.use('/uploads', express.static('uploads'));

// Routes  
app.use('/api/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/temp-admin', tempAdminRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/sizes', sizeRoutes);
app.use('/api/stock', stockRoutes);
app.use('/api/website-settings', websiteSetting);
app.use('/api/payments', paymentRoutes);
app.use('/api/shipping', shippingRoutes);
app.use('/api/contact', contactRoutes);
app.use('/api/analytics', analyticsRoutes);

// Live SEO sitemap (DB-driven — new products appear automatically)
app.get('/sitemap.xml', getSitemap);
app.get('/api/sitemap.xml', getSitemap);
app.post('/api/sitemap/rebuild', authenticateToken, requireAdmin, rebuildSitemap);
app.get('/feeds/google-merchant.xml', getMerchantFeed);
app.get('/api/feeds/google-merchant.xml', getMerchantFeed);

// Lightweight warm / uptime ping (also at /health for cron convenience)
const healthHandler = (req, res) => {
  const resendFrom = process.env.RESEND_FROM || '';
  const resendKey = process.env.RESEND_API_KEY || '';
  const ownerRaw = (process.env.ORDER_NOTIFICATION_EMAIL || process.env.GMAIL_USER || '').trim();
  const ownerHint = ownerRaw.includes('@')
    ? `${ownerRaw.slice(0, 3)}***@${ownerRaw.split('@')[1]}`
    : null;
  res.json({
    status: 'OK',
    message: 'IBelieveThis E-commerce API is running',
    timestamp: new Date().toISOString(),
    email: {
      resend_key: Boolean(resendKey),
      resend_key_suffix: resendKey ? resendKey.slice(-6) : null,
      resend_from: resendFrom || null,
      resend_testing_mode: /onboarding@resend\.dev/i.test(resendFrom) || !resendFrom,
      gmail_smtp: Boolean(process.env.GMAIL_USER && process.env.GMAIL_PASS),
      owner_notify: Boolean(ownerRaw),
      owner_email_hint: ownerHint,
    },
  });
};
app.get('/api/health', healthHandler);
app.get('/health', healthHandler);

// Error handling middleware
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Something went wrong!' });
});

// Database sync and server start
const startServer = async () => {
  try {
    // 1. Connection check
    await sequelize.authenticate();
    console.log('Database connection has been established successfully.');

    // Normalize failed_emails timestamps BEFORE sync({ alter }) — otherwise
    // Sequelize tries ADD COLUMN created_at NOT NULL and crashes on existing rows.
    // Safe when table is missing (fresh Render DB) — sync creates it.
    await ensureFailedEmailTimestamps();
    console.log('Failed email table timestamps ready.');

    // Create / alter tables FIRST — fresh DBs have no website_settings yet
    await sequelize.sync({ alter: true });
    console.log('Database synchronized successfully. Tables are ready!');

    // Seed defaults only after tables exist
    await ensureShippingSettings();
    console.log('Shipping settings ready.');
    await ensureBrandSettings();
    await ensureStoreContentSettings();
    console.log('Logo & hero slider settings ready.');

    // Warm sitemap file on boot so Frontend/public stays in sync for local/static hosts
    refreshSitemapAsync();
    
    app.listen(PORT, () => {
      console.log(`Server is running on port ${PORT}`);
    });
    startReviewRequestScheduler();
  } catch (error) {
    console.error('Unable to connect to the database:', error);
    process.exit(1); // Error ki surat mein process band kar dein
  }
};

startServer();