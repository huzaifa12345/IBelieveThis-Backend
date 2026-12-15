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
    });

    return res.status(204).end();
  } catch (error) {
    console.error('Analytics collect error:', error.message);
    return res.status(204).end(); // never break the storefront
  }
};

/** Admin — realtime + today summary */
export const getAnalyticsSummary = async (req, res) => {
  try {
    const now = new Date();
    const mins = (n) => new Date(now.getTime() - n * 60 * 1000);
    const startOfDay = new Date(now);
    startOfDay.setHours(0, 0, 0, 0);

    const since5 = mins(5);
    const since15 = mins(15);
    const since30 = mins(30);

    const [
      activeNow,
      views5,
      views15,
      viewsToday,
      byCountry,
      topPages,
      recent,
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
        where: { event_type: 'page_view', createdAt: { [Op.gte]: startOfDay } },
      }),
      AnalyticsEvent.findAll({
        attributes: [
          'country',
          [fn('COUNT', col('id')), 'views'],
          [fn('COUNT', fn('DISTINCT', col('session_id'))), 'visitors'],
        ],
        where: {
          event_type: 'page_view',
          createdAt: { [Op.gte]: startOfDay },
        },
        group: ['country'],
        order: [[literal('views'), 'DESC']],
        limit: 25,
        raw: true,
      }),
      AnalyticsEvent.findAll({
        attributes: ['path', [fn('COUNT', col('id')), 'views']],
        where: {
          event_type: 'page_view',
          createdAt: { [Op.gte]: startOfDay },
        },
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
          'createdAt',
        ],
        where: { createdAt: { [Op.gte]: since30 } },
        order: [['createdAt', 'DESC']],
        limit: 40,
      }),
    ]);

    const visitorsToday = await AnalyticsEvent.count({
      distinct: true,
      col: 'session_id',
      where: { createdAt: { [Op.gte]: startOfDay } },
    });

    res.set('Cache-Control', 'private, no-store');
    res.json({
      ok: true,
      generated_at: now.toISOString(),
      live: {
        active_visitors_5m: activeNow,
        page_views_5m: views5,
        page_views_15m: views15,
      },
      today: {
        page_views: viewsToday,
        visitors: visitorsToday,
      },
      by_country: (byCountry || []).map((r) => ({
        country: r.country || 'Unknown',
        views: Number(r.views) || 0,
        visitors: Number(r.visitors) || 0,
      })),
      top_pages: (topPages || []).map((r) => ({
        path: r.path,
        views: Number(r.views) || 0,
      })),
      recent: (recent || []).map((e) => ({
        id: e.id,
        event_type: e.event_type,
        path: e.path,
        title: e.title,
        country: e.country || 'Unknown',
        city: e.city,
        referrer: e.referrer,
        at: e.createdAt,
      })),
    });
  } catch (error) {
    console.error('Analytics summary error:', error);
    res.status(500).json({ error: 'Failed to load analytics' });
  }
};
