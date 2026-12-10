import { Product } from '../models/Product.js';
import { Category } from '../models/Category.js';

const SITE_URL = (process.env.CLIENT_URL || 'https://baapoomart.com')
  .split(',')[0]
  .trim()
  .replace(/\/$/, '') || 'https://baapoomart.com';

const PUBLIC_BASE = SITE_URL.startsWith('http://localhost') || SITE_URL.startsWith('http://127.0.0.1')
  ? 'https://baapoomart.com'
  : SITE_URL;

function escapeXml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export const getRobotsTxt = (req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(
    [
      'User-agent: *',
      'Allow: /',
      'Allow: /products',
      'Allow: /terms',
      'Allow: /privacy',
      'Allow: /refund-policy',
      'Allow: /shipping-policy',
      'Allow: /contact',
      '',
      'Disallow: /admin/',
      'Disallow: /super-admin/',
      'Disallow: /vendor/',
      'Disallow: /customer/',
      'Disallow: /account/',
      'Disallow: /cart',
      'Disallow: /checkout',
      '',
      'Allow: /api/products',
      'Allow: /api/categories',
      'Allow: /api/brands',
      'Allow: /api/cms',
      'Allow: /api/settings',
      'Allow: /api/legal',
      'Allow: /api/reviews',
      'Allow: /api/shops',
      'Disallow: /api/admin/',
      'Disallow: /api/super-admin/',
      'Disallow: /api/vendor/',
      'Disallow: /api/auth/',
      'Disallow: /api/cart',
      'Disallow: /api/orders',
      'Disallow: /api/payments',
      'Disallow: /api/wallet',
      'Disallow: /api/wishlist',
      'Disallow: /api/users/',
      '',
      `Sitemap: ${PUBLIC_BASE}/sitemap.xml`,
    ].join('\n')
  );
};

export const getSitemapXml = async (req, res) => {
  try {
    const [products, categories] = await Promise.all([
      Product.find({ status: { $in: ['APPROVED', 'ACTIVE'] }, isDeleted: false, slug: { $exists: true, $ne: '' } })
        .select('slug updatedAt')
        .sort({ updatedAt: -1 })
        .limit(5000)
        .lean(),
      Category.find({ isActive: true, slug: { $exists: true, $ne: '' } })
        .select('slug updatedAt')
        .limit(500)
        .lean(),
    ]);

    const today = new Date().toISOString().split('T')[0];
    const staticUrls = [
      { loc: `${PUBLIC_BASE}/`, changefreq: 'daily', priority: '1.0', lastmod: today },
      { loc: `${PUBLIC_BASE}/products`, changefreq: 'daily', priority: '0.9', lastmod: today },
      { loc: `${PUBLIC_BASE}/portals`, changefreq: 'monthly', priority: '0.5', lastmod: today },
      { loc: `${PUBLIC_BASE}/terms`, changefreq: 'monthly', priority: '0.4', lastmod: today },
      { loc: `${PUBLIC_BASE}/privacy`, changefreq: 'monthly', priority: '0.4', lastmod: today },
      { loc: `${PUBLIC_BASE}/refund-policy`, changefreq: 'monthly', priority: '0.4', lastmod: today },
      { loc: `${PUBLIC_BASE}/shipping-policy`, changefreq: 'monthly', priority: '0.4', lastmod: today },
      { loc: `${PUBLIC_BASE}/contact`, changefreq: 'monthly', priority: '0.4', lastmod: today },
    ];

    const categoryUrls = categories.map((c) => ({
      loc: `${PUBLIC_BASE}/products?category=${encodeURIComponent(c.slug)}`,
      changefreq: 'weekly',
      priority: '0.7',
      lastmod: c.updatedAt ? new Date(c.updatedAt).toISOString().split('T')[0] : today,
    }));

    const productUrls = products.map((p) => ({
      loc: `${PUBLIC_BASE}/products/${encodeURIComponent(p.slug)}`,
      changefreq: 'weekly',
      priority: '0.8',
      lastmod: p.updatedAt ? new Date(p.updatedAt).toISOString().split('T')[0] : today,
    }));

    const allUrls = [...staticUrls, ...categoryUrls, ...productUrls];

    const xml =
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      allUrls
        .map(
          (u) =>
            `  <url>\n` +
            `    <loc>${escapeXml(u.loc)}</loc>\n` +
            `    <lastmod>${u.lastmod}</lastmod>\n` +
            `    <changefreq>${u.changefreq}</changefreq>\n` +
            `    <priority>${u.priority}</priority>\n` +
            `  </url>`
        )
        .join('\n') +
      '\n</urlset>\n';

    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.status(200).send(xml);
  } catch (err) {
    console.error('[SEO Sitemap Error]', err.message);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    return res
      .status(200)
      .send(
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${escapeXml(
          `${PUBLIC_BASE}/`
        )}</loc><priority>1.0</priority></url>\n</urlset>`
      );
  }
};
