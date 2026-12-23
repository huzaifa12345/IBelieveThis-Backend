import { buildMerchantItemXml } from '../services/merchantFeedService.js';

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const settings = {
  return_window_days: '7',
  shipping_standard_cost: '0',
};

{
  const built = buildMerchantItemXml(
    {
      id: 42,
      name: 'Sample Bell',
      slug: 'sample-bell',
      description: 'A guardian bell.',
      price: 19.99,
      stock_quantity: 3,
      image_url: 'https://example.com/bell.jpg',
      images: ['https://example.com/bell.jpg', 'https://example.com/bell-2.jpg'],
      brand: '',
      barcode: 'T-GL24MX',
      sku: '039',
    },
    settings
  );
  assert(!built.skip, 'complete product should not skip');
  assert(built.xml.includes('<g:id>42</g:id>'), 'id is database id');
  assert(!built.xml.includes('<g:id>039</g:id>'), 'id is not sku');
  assert(built.xml.includes('<g:identifier_exists>no</g:identifier_exists>'), 'no gtin');
  assert(!built.xml.includes('<g:gtin>'), 'gtin omitted');
  assert(built.xml.includes('<g:brand>IBelieveThis</g:brand>'), 'brand fallback');
  assert(built.xml.includes('0.00 USD'), 'free shipping');
  assert(built.xml.includes('<g:max_handling_time>3</g:max_handling_time>'), 'handling 3');
  assert(!built.xml.includes('max_transit_time'), 'no transit');
}

{
  const built = buildMerchantItemXml({ id: 1, name: '', price: 10, stock_quantity: 1 }, settings);
  assert(built.skip, 'missing title/image skipped');
}

console.log('Merchant feed item builder OK');
