import { Product, Category, WebsiteSetting } from '../models/index.js';
import { productPathSlug } from '../utils/slugify.js';
import {
  getShippingConfig,
  returnPolicySummary,
  shippingPolicySummary,
  validGtinOrNull,
} from '../utils/storePolicy.js';

const SITE = (process.env.PUBLIC_SITE_URL || 'https://www.ibelievethis.us')
  .replace(/\/$/, '')
  .replace('://ibelievethis.us', '://www.ibelievethis.us');

const CACHE_MS = 5 * 60 * 1000;
let cache = { xml: '', skipped: [], at: 0 };

const xmlEscape = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

function moneyUsd(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return `${n.toFixed(2)} USD`;
}

function productPrice(product) {
  const sale = Number(product.discount_price);
  const regular = Number(product.price);
  if (Number.isFinite(sale) && sale > 0 && (!Number.isFinite(regular) || sale < regular)) return sale;
  return Number.isFinite(regular) ? regular : null;
}

function productImages(product) {
  const list = [
    ...(Array.isArray(product.images) ? product.images.filter(Boolean) : []),
    product.image_url,
  ].filter(Boolean);
  return [...new Set(list)];
}

async function loadSettingsMap() {
  const rows = await WebsiteSetting.findAll();
  const map = {};
  rows.forEach((r) => {
    map[r.key] = r.value;
  });
  return map;
}

export function buildMerchantItemXml(product, settings) {
  const title = String(product.name || '').trim();
  const slug = productPathSlug(product);
  const link = slug ? `${SITE}/product/${slug}` : '';
  const images = productImages(product);
  const image = images[0] || '';
  const price = moneyUsd(productPrice(product));
  const stockQty = Number(product.stock_quantity);
  const availability = Number.isFinite(stockQty)
    ? stockQty > 0
      ? 'in_stock'
      : 'out_of_stock'
    : '';
  const missing = [];
  if (!title) missing.push('title');
  if (!link) missing.push('link');
  if (!image) missing.push('image');
  if (!price) missing.push('price');
  if (!availability) missing.push('availability');
  if (missing.length) {
    return { xml: '', skip: { id: product.id, name: title || '(no title)', missing } };
  }

  const shipping = getShippingConfig(settings);
  const brand = String(product.brand || '').trim() || 'IBelieveThis';
  const description = String(product.description || title)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 5000);
  const gtin = validGtinOrNull(product.barcode);
  const extraImages = images
    .slice(1, 11)
    .map((src) => `      <g:additional_image_link>${xmlEscape(src)}</g:additional_image_link>`)
    .join('\n');

  const xml = `    <item>
      <g:id>${xmlEscape(String(product.id))}</g:id>
      <title>${xmlEscape(title)}</title>
      <description>${xmlEscape(description)}</description>
      <link>${xmlEscape(link)}</link>
      <g:image_link>${xmlEscape(image)}</g:image_link>
${extraImages ? `${extraImages}\n` : ''}      <g:availability>${availability}</g:availability>
      <g:price>${xmlEscape(price)}</g:price>
      <g:condition>new</g:condition>
      <g:brand>${xmlEscape(brand)}</g:brand>
      ${
        gtin
          ? `<g:gtin>${xmlEscape(gtin)}</g:gtin>`
          : '<g:identifier_exists>no</g:identifier_exists>'
      }
      <g:shipping>
        <g:country>US</g:country>
        <g:service>Standard</g:service>
        <g:price>${xmlEscape(`${Number(shipping.schemaRate).toFixed(2)} USD`)}</g:price>
        <g:min_handling_time>${shipping.handlingDays.min}</g:min_handling_time>
        <g:max_handling_time>${shipping.handlingDays.max}</g:max_handling_time>
      </g:shipping>
    </item>`;

  return { xml, skip: null };
}

export async function buildMerchantFeedXml({ force = false } = {}) {
  const now = Date.now();
  if (!force && cache.xml && now - cache.at < CACHE_MS) {
    return cache;
  }

  const settings = await loadSettingsMap();
  const products = await Product.findAll({
    where: { is_active: true },
    include: [{ model: Category, as: 'category_relation', attributes: ['id', 'name'] }],
    order: [['id', 'ASC']],
  });

  const skipped = [];
  const items = [];
  for (const row of products) {
    const product = typeof row.toJSON === 'function' ? row.toJSON() : row;
    const built = buildMerchantItemXml(product, settings);
    if (built.skip) skipped.push(built.skip);
    else items.push(built.xml);
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
  <channel>
    <title>IBelieveThis</title>
    <link>${xmlEscape(SITE)}</link>
    <description>${xmlEscape(`${shippingPolicySummary(settings)} ${returnPolicySummary(settings)}`)}</description>
${items.join('\n')}
  </channel>
</rss>
`;

  cache = { xml, skipped, at: now };
  return cache;
}
