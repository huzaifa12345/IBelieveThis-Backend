import { buildMerchantFeedXml } from '../services/merchantFeedService.js';

export const getMerchantFeed = async (_req, res) => {
  try {
    const { xml, skipped } = await buildMerchantFeedXml();
    if (skipped.length) {
      console.warn(
        '[merchant-feed] skipped products:',
        skipped.map((s) => `${s.id}:${(s.missing || []).join('+')}`).join(', ')
      );
    }
    res.set('Content-Type', 'application/xml; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=300');
    res.send(xml);
  } catch (error) {
    console.error('Merchant feed error:', error);
    res.status(500).type('text/plain').send('Unable to generate merchant feed');
  }
};
