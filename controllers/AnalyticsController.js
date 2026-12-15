import crypto from 'crypto';
import { Op, fn, col, literal } from 'sequelize';
import AnalyticsEvent from '../models/AnalyticsEvent.js';

const BOT_UA =
  /bot|crawl|spider|slurp|facebookexternalhit|facebot|twitterbot|linkedinbot|whatsapp|telegram|preview|headless|lighthouse|pagespeed|pingdom|gtmetrix|semrush|ahrefs|yandex|baidu|duckduck|bytespider|gptbot|claudebot|anthropic|openai|curl|wget|python-requests|scrapy/i;

const rateBuckets = new Map(); // ip -> { count, resetAt }
const geoCache = new Map(); // ip -> { country, region, city, at }

function clientIp(req) {
  const xf = String(req.headers['x-forwarded-for'] || '')
    .split(',')[0]
    .trim();
  return xf || req.ip || req.socket?.remoteAddress || '';
}

function hashIp(ip) {
  if (!ip) return null;
  return crypto.createHash('sha256').update(String(ip)).digest('hex').slice(0, 32);
}

function isBotUa(ua) {
  return !ua || BOT_UA.test(ua);
}

function rateLimitOk(ip) {
  const key = ip || 'unknown';
  const now = Date.now();
  let b = rateBuckets.get(key);
  if (!b || now > b.resetAt) {
    b = { count: 0, resetAt: now + 60_000 };
    rateBuckets.set(key, b);
  }
  b.count += 1;
  return b.count <= 90; // max 90 events / minute / IP
}

function countryFromHeaders(req) {
  const h = req.headers;
  const code =
    h['cf-ipcountry'] ||
    h['cloudfront-viewer-country'] ||
    h['x-vercel-ip-country'] ||
    h['x-country-code'] ||
    h['x-geo-country'];
  if (!code || String(code).length > 3 || String(code).toUpperCase() === 'XX') return null;
  return String(code).toUpperCase();
}

async function lookupGeo(ip) {
  if (!ip || ip === '::1' || ip.startsWith('127.') || ip.startsWith('10.') || ip.startsWith('192.168.')) {
    return { country: 'LOCAL', region: null, city: null };
  }
  const cached = geoCache.get(ip);
  if (cached && Date.now() - cached.at < 24 * 60 * 60 * 1000) {
    return cached;
  }
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 2500);
    const res = await fetch(`https://ipapi.co/${encodeURIComponent(ip)}/json/`, {
      signal: ctrl.signal,
      headers: { Accept: 'application/json' },
    });
    clearTimeout(t);
    if (!res.ok) throw new Error(`geo ${res.status}`);
    const data = await res.json();
    if (data?.error) throw new Error(data.reason || 'geo error');
    const out = {
      country: data.country_code || null,
      region: data.region || null,
      city: data.city || null,
      at: Date.now(),
    };
    geoCache.set(ip, out);
    return out;
  } catch {
    const out = { country: null, region: null, city: null, at: Date.now() };
    geoCache.set(ip, out);
    return out;
  }
}

function normalizePath(path) {
  let p = String(path || '/').trim() || '/';
  if (!p.startsWith('/')) p = `/${p}`;
  if (p.length > 500) p = p.slice(0, 500);
  return p;
}

/** Public — storefront beacon (bots rejected). */
export const collectAnalytics = async (req, res) => {
  try {
    const ua = String(req.headers['user-agent'] || '');
    if (isBotUa(ua)) {
      return res.status(204).end();
    }
    if (req.body?.is_bot === true || req.body?.webdriver === true) {
      return res.status(204).end();
    }

    const ip = clientIp(req);
    if (!rateLimitOk(ip)) {
      return res.status(429).json({ error: 'Too many events' });
    }

    const eventType = String(req.body?.event_type || 'page_view').slice(0, 40);
    const path = normalizePath(req.body?.path);
    if (path.startsWith('/admin') || path.startsWith('/login')) {
      return res.status(204).end();
    }

    const sessionId = String(req.body?.session_id || '').slice(0, 64);
    if (!sessionId || sessionId.length < 8) {
      return res.status(400).json({ error: 'session_id required' });
    }

    let country = countryFromHeaders(req);
    let region = null;
    let city = null;
    if (!country) {
      const geo = await lookupGeo(ip.replace(/^::ffff:/, ''));
      country = geo.country;
      region = geo.region;
      city = geo.city;
    }

    const rawPid = req.body?.product_id;
    const productId =
      rawPid != null && rawPid !== '' && Number.isFinite(Number(rawPid))
        ? parseInt(rawPid, 10)
        : null;

    await AnalyticsEvent.create({
      event_type: eventType,
      path,
      title: req.body?.title ? String(req.body.title).slice(0, 300) : null,
      referrer: req.body?.referrer ? String(req.body.referrer).slice(0, 500) : null,
      session_id: sessionId,
      country: country || null,
      region,
      city,
      ip_hash: hashIp(ip),
      product_id: productId,
    });

    return res.status(204).end();
  } catch (error) {
    console.error('Analytics collect error:', error.message);
    return res.status(204).end(); // never break the storefront
  }
};

function startOfLocalDay(d = new Date()) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function endOfLocalDay(d = new Date()) {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
}

function startOfWeekMonday(d = new Date()) {
  const x = startOfLocalDay(d);
  const day = x.getDay(); // 0 Sun
  const diff = day === 0 ? 6 : day - 1;
  x.setDate(x.getDate() - diff);
  return x;
}

function parseRange(query = {}) {
  const now = new Date();
  const range = String(query.range || 'today').toLowerCase();
  let from = startOfLocalDay(now);
  let to = now;
  let label = 'Today';

  if (range === '7d' || range === '7days') {
    from = startOfLocalDay(new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000));
    label = 'Last 7 days';
  } else if (range === 'week') {
    from = startOfWeekMonday(now);
    label = 'This week';
  } else if (range === 'month') {
    from = startOfLocalDay(new Date(now.getFullYear(), now.getMonth(), 1));
    label = 'This month';
  } else if (range === 'custom') {
    const fromRaw = query.from ? new Date(query.from) : null;
    const toRaw = query.to ? new Date(query.to) : null;
    if (fromRaw && !Number.isNaN(fromRaw.getTime())) from = startOfLocalDay(fromRaw);
    if (toRaw && !Number.isNaN(toRaw.getTime())) to = endOfLocalDay(toRaw);
    if (to > now) to = now;
    if (from > to) from = startOfLocalDay(to);
    label = 'Custom range';
  } else {
    // today
    from = startOfLocalDay(now);
    label = 'Today';
  }

  // Cap custom/lookback at 90 days
  const minFrom = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
  if (from < minFrom) from = minFrom;

  return { range: range === '7days' ? '7d' : range, from, to, label };
}

/** Admin — realtime + period summary (?range=today|7d|week|month|custom&from=&to=) */
export const getAnalyticsSummary = async (req, res) => {
  try {
    const now = new Date();
    const mins = (n) => new Date(now.getTime() - n * 60 * 1000);
    const { range, from, to, label } = parseRange(req.query);
    const periodWhere = { createdAt: { [Op.gte]: from, [Op.lte]: to } };

    const since5 = mins(5);
    const since15 = mins(15);

    const [
      activeNow,
      views5,
      views15,
      viewsPeriod,
      visitorsPeriod,
      byCountry,
      topPages,
      recent,
      addsPeriod,
      checkoutsPeriod,
      purchasesPeriod,
      cartSessions,
      purchaseSessions,
      topCartProducts,
    ] = await Promise.all([
      AnalyticsEvent.count({
        distinct: true,
        col: 'session_id',
        where: { createdAt: { [Op.gte]: since5 } },
      }),
      AnalyticsEvent.count({
        where: { event_type: 'page_view', createdAt: { [Op.gte]: since5 } },
      }),
      AnalyticsEvent.count({
        where: { event_type: 'page_view', createdAt: { [Op.gte]: since15 } },
      }),
      AnalyticsEvent.count({
        where: { event_type: 'page_view', ...periodWhere },
      }),
      AnalyticsEvent.count({
        distinct: true,
        col: 'session_id',
        where: { ...periodWhere },
      }),
      AnalyticsEvent.findAll({
        attributes: [
          'country',
          [fn('COUNT', col('id')), 'views'],
          [fn('COUNT', fn('DISTINCT', col('session_id'))), 'visitors'],
        ],
        where: { event_type: 'page_view', ...periodWhere },
        group: ['country'],
        order: [[literal('views'), 'DESC']],
        limit: 25,
        raw: true,
      }),
      AnalyticsEvent.findAll({
        attributes: ['path', [fn('COUNT', col('id')), 'views']],
        where: { event_type: 'page_view', ...periodWhere },
        group: ['path'],
        order: [[literal('views'), 'DESC']],
        limit: 15,
        raw: true,
      }),
      AnalyticsEvent.findAll({
        attributes: [
          'id',
          'event_type',
          'path',
          'title',
          'country',
          'city',
          'referrer',
          'session_id',
          'product_id',
          'createdAt',
        ],
        where: { ...periodWhere },
        order: [['createdAt', 'DESC']],
        limit: 50,
      }),
      AnalyticsEvent.count({
        where: { event_type: 'add_to_cart', ...periodWhere },
      }),
      AnalyticsEvent.count({
        where: { event_type: 'begin_checkout', ...periodWhere },
      }),
      AnalyticsEvent.count({
        where: { event_type: 'purchase', ...periodWhere },
      }),
      AnalyticsEvent.findAll({
        attributes: [[fn('DISTINCT', col('session_id')), 'session_id']],
        where: { event_type: 'add_to_cart', ...periodWhere },
        raw: true,
      }),
      AnalyticsEvent.findAll({
        attributes: [[fn('DISTINCT', col('session_id')), 'session_id']],
        where: { event_type: 'purchase', ...periodWhere },
        raw: true,
      }),
      AnalyticsEvent.findAll({
        attributes: ['title', 'path', [fn('COUNT', col('id')), 'adds']],
        where: { event_type: 'add_to_cart', ...periodWhere },
        group: ['title', 'path'],
        order: [[literal('adds'), 'DESC']],
        limit: 10,
        raw: true,
      }),
    ]);

    const purchaseSet = new Set((purchaseSessions || []).map((r) => r.session_id));
    const abandonedSessions = (cartSessions || []).filter(
      (r) => r.session_id && !purchaseSet.has(r.session_id)
    ).length;

    const period = {
      page_views: viewsPeriod,
      visitors: visitorsPeriod,
      add_to_cart: addsPeriod,
      begin_checkout: checkoutsPeriod,
      purchases: purchasesPeriod,
      cart_sessions: (cartSessions || []).length,
      abandoned_carts: abandonedSessions,
    };

    res.set('Cache-Control', 'private, no-store');
    res.json({
      ok: true,
      generated_at: now.toISOString(),
      range: {
        key: range,
        label,
        from: from.toISOString(),
        to: to.toISOString(),
      },
      live: {
        active_visitors_5m: activeNow,
        page_views_5m: views5,
        page_views_15m: views15,
      },
      // keep `today` key for older clients; same as period
      today: period,
      period,
      by_country: (byCountry || []).map((r) => ({
        country: r.country || 'Unknown',
        views: Number(r.views) || 0,
        visitors: Number(r.visitors) || 0,
      })),
      top_pages: (topPages || []).map((r) => ({
        path: r.path,
        views: Number(r.views) || 0,
      })),
      top_cart_products: (topCartProducts || []).map((r) => ({
        title: r.title || r.path,
        path: r.path,
        adds: Number(r.adds) || 0,
      })),
      recent: (recent || []).map((e) => ({
        id: e.id,
        event_type: e.event_type,
        path: e.path,
        title: e.title,
        country: e.country || 'Unknown',
        city: e.city,
        referrer: e.referrer,
        product_id: e.product_id || null,
        at: e.createdAt,
      })),
    });
  } catch (error) {
    console.error('Analytics summary error:', error);
    res.status(500).json({ error: 'Failed to load analytics' });
  }
};
