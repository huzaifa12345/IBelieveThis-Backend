/**
 * Indexable static frontend paths that return HTTP 200 after prerender.
 * Keep in sync with Frontend/scripts/publicStaticPaths.mjs.
 * Terms aliases are frontend 301s and must not appear in the sitemap.
 */
export const PUBLIC_INDEXABLE_STATIC_PAGES = [
  { path: '/', priority: '1.0', changefreq: 'daily' },
  { path: '/all-products', priority: '0.9', changefreq: 'daily' },
  { path: '/about', priority: '0.6', changefreq: 'monthly' },
  { path: '/contact', priority: '0.5', changefreq: 'monthly' },
  { path: '/faq', priority: '0.7', changefreq: 'monthly' },
  { path: '/size-guide', priority: '0.7', changefreq: 'monthly' },
  // lastmod on /guides = newest guide dateModified (see Frontend/src/content/guides.js)
  {
    path: '/guides',
    priority: '0.7',
    changefreq: 'monthly',
    lastmod: '2026-07-12',
  },
  {
    path: '/guides/what-is-a-motorcycle-guardian-bell',
    priority: '0.6',
    changefreq: 'monthly',
    lastmod: '2026-07-12',
  },
  {
    path: '/guides/how-to-hang-a-guardian-bell',
    priority: '0.6',
    changefreq: 'monthly',
    lastmod: '2026-07-12',
  },
  {
    path: '/guides/how-to-choose-biker-boots',
    priority: '0.6',
    changefreq: 'monthly',
    lastmod: '2026-07-12',
  },
  { path: '/return-policy', priority: '0.5', changefreq: 'monthly' },
  { path: '/privacy-policy', priority: '0.4', changefreq: 'yearly' },
  { path: '/terms-and-conditions', priority: '0.4', changefreq: 'yearly' },
  { path: '/shipping-policy', priority: '0.5', changefreq: 'monthly' },
];
