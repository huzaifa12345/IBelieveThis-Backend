import { Op } from 'sequelize';
import { Order, OrderItem, Product, User } from '../models/index.js';
import { sendEmail } from './emailService.js';
import { getSettingMap } from './storeContentSettingsService.js';
import { productPathSlug } from '../utils/slugify.js';

const SITE = (process.env.PUBLIC_SITE_URL || 'https://www.ibelievethis.us')
  .replace(/\/$/, '')
  .replace('://ibelievethis.us', '://www.ibelievethis.us');

function customerEmail(order) {
  const ship = order.shipping_address || {};
  const bill = order.billing_address || {};
  return String(ship.email || ship.Email || bill.email || bill.Email || order.user?.email || '')
    .trim()
    .toLowerCase();
}

function delayDaysFromSettings(map) {
  const raw = String(map.review_request_delay_days || '').trim();
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) return null;
  return n;
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function isVerifiedBuyer({ email, productId }) {
  const needle = String(email || '')
    .trim()
    .toLowerCase();
  if (!needle || !productId) return false;

  const orders = await Order.findAll({
    where: {
      payment_status: 'paid',
      status: { [Op.ne]: 'cancelled' },
    },
    include: [
      {
        model: OrderItem,
        as: 'order_items',
        where: { product_id: productId },
        required: true,
      },
      { model: User, as: 'user', required: false, attributes: ['email'] },
    ],
  });

  return orders.some((order) => {
    const ship = order.shipping_address || {};
    const bill = order.billing_address || {};
    const emails = [ship.email, ship.Email, bill.email, bill.Email, order.user?.email]
      .map((value) => String(value || '').trim().toLowerCase())
      .filter(Boolean);
    return emails.includes(needle);
  });
}

function reviewEmailHtml(order, items) {
  const links = items
    .map((item) => {
      const product = item.product;
      if (!product) return '';
      const href = `${SITE}/product/${productPathSlug(product)}?review=1`;
      return `<li><a href="${href}">${escapeHtml(product.name)}</a></li>`;
    })
    .filter(Boolean)
    .join('');

  return `
    <div style="font-family:system-ui,-apple-system,sans-serif;font-size:14px;color:#111827;">
      <p>Thank you for your IBelieveThis order <strong>${order.order_number}</strong>.</p>
      <p>If you have a moment, please leave a review for the gear you bought. Use the same email address from checkout so we can confirm you are a verified buyer.</p>
      <ul>${links}</ul>
      <p>Approved reviews appear on the product page.</p>
    </div>
  `;
}

export async function processReviewRequestEmails() {
  const settings = await getSettingMap(['review_request_delay_days']);
  const delayDays = delayDaysFromSettings(settings);
  if (delayDays == null) {
    return { skipped: true, reason: 'review_request_delay_days empty', sent: 0 };
  }

  const cutoff = new Date(Date.now() - delayDays * 24 * 60 * 60 * 1000);
  const orders = await Order.findAll({
    where: {
      payment_status: 'paid',
      status: { [Op.in]: ['shipped', 'delivered'] },
      review_request_sent_at: null,
      fulfilled_at: { [Op.ne]: null, [Op.lte]: cutoff },
    },
    include: [
      { model: User, as: 'user', required: false, attributes: ['email'] },
      {
        model: OrderItem,
        as: 'order_items',
        include: [{ model: Product, as: 'product', attributes: ['id', 'name', 'slug'] }],
      },
    ],
    limit: 25,
  });

  let sent = 0;
  for (const order of orders) {
    const to = customerEmail(order);
    const items = order.order_items || [];
    if (!to || !items.length) continue;

    const result = await sendEmail({
      to,
      subject: `How was your IBelieveThis order ${order.order_number}?`,
      html: reviewEmailHtml(order, items),
    });

    if (result?.success) {
      await order.update({ review_request_sent_at: new Date() });
      sent += 1;
    }
  }

  return { skipped: false, sent, checked: orders.length };
}

export function startReviewRequestScheduler() {
  const hour = 60 * 60 * 1000;
  const run = () => {
    processReviewRequestEmails().catch((err) => {
      console.warn('Review request job failed:', err.message);
    });
  };
  setTimeout(run, 30 * 1000);
  setInterval(run, hour);
}
