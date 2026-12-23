/**
 * Shared shipping + return policy config for backend feeds.
 * Keep in sync with Frontend/src/utils/storePolicy.js.
 */

export const DEFAULT_SHIPPING_COST_USD = 0;
export const DEFAULT_RETURN_WINDOW_DAYS = 7;
export const HANDLING_DAYS = { min: 0, max: 3 };
export const TRANSIT_DAYS = null;

const DEFAULT_RETURN_SHIPPING_RULE =
  'If the item is defective, damaged, or incorrect, we pay return shipping. If the return is for a change of mind, the customer pays return shipping unless we state otherwise in writing.';

function readSetting(settings, key) {
  if (!settings) return '';
  const value = settings[key];
  return value == null ? '' : String(value).trim();
}

function parseMoney(value, fallback) {
  if (value === '' || value == null) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.round(n * 100) / 100;
}

function parseDays(value, fallback) {
  if (value === '' || value == null) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.round(n);
}

export function getShippingConfig(settings = {}) {
  const standardCost = parseMoney(
    settings.standard_cost ?? readSetting(settings, 'shipping_standard_cost'),
    DEFAULT_SHIPPING_COST_USD
  );
  const freeThreshold = parseMoney(
    settings.free_threshold ?? readSetting(settings, 'shipping_free_threshold'),
    0
  );
  const alwaysFree = standardCost === 0 || freeThreshold === 0;
  const schemaRate = alwaysFree ? 0 : standardCost;

  return {
    standard_cost: standardCost,
    free_threshold: freeThreshold,
    currency: 'USD',
    country: 'US',
    alwaysFree,
    schemaRate,
    handlingDays: HANDLING_DAYS,
    transitDays: TRANSIT_DAYS,
  };
}

export function getReturnConfig(settings = {}) {
  const days = parseDays(readSetting(settings, 'return_window_days'), DEFAULT_RETURN_WINDOW_DAYS);
  const storedRule = readSetting(settings, 'return_shipping_rule');
  return {
    days,
    country: 'US',
    shippingRule: storedRule || DEFAULT_RETURN_SHIPPING_RULE,
  };
}

export function shippingPolicySummary(settings = {}) {
  const shipping = getShippingConfig(settings);
  const processDays = shipping.handlingDays?.max;
  const processLine =
    Number.isFinite(processDays) && processDays >= 0
      ? ` Orders are processed within ${processDays} days, and a tracking number is sent by email.`
      : ' A tracking number is sent by email.';
  if (shipping.alwaysFree || shipping.schemaRate === 0) {
    return `Shipping is free on every US order.${processLine}`;
  }
  return `US shipping is $${shipping.schemaRate.toFixed(2)} unless the order meets the free-shipping threshold in store settings.${processLine}`;
}

export function returnPolicySummary(settings = {}) {
  const returns = getReturnConfig(settings);
  return `Returns are accepted within ${returns.days} days. Contact us first; we provide the return address after approval. We pay return shipping when the item is defective, damaged, or incorrect. The customer pays return shipping for change-of-mind returns unless we state otherwise in writing.`;
}

/** GS1 check — feed omits gtin unless this passes. */
export function isValidGtinCheckDigit(digits) {
  const s = String(digits ?? '');
  if (!/^\d{8}$|^\d{12}$|^\d{13}$|^\d{14}$/.test(s)) return false;
  const body = s.slice(0, -1);
  const check = Number(s.slice(-1));
  let sum = 0;
  const reversed = body.split('').reverse();
  for (let i = 0; i < reversed.length; i += 1) {
    const n = Number(reversed[i]);
    sum += i % 2 === 0 ? n * 3 : n;
  }
  return ((10 - (sum % 10)) % 10) === check;
}

export function validGtinOrNull(barcode) {
  const digits = String(barcode ?? '').trim();
  return isValidGtinCheckDigit(digits) ? digits : null;
}
