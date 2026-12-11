import legacyPromos from './legacyPromos.json' with { type: 'json' };

export type CurrencyCode = 'USD' | 'EUR' | 'GBP' | 'NGN';
export type RegionCode = 'US' | 'CA' | 'UK' | 'NG';

export interface CartItem {
  id: string;
  name: string;
  unitPriceUsd: number;
  quantity: number;
}

export interface CheckoutInput {
  items: CartItem[];
  region: RegionCode;
  currency: CurrencyCode;
  promoCode?: string;
}

export interface CheckoutSummary {
  currency: CurrencyCode;
  region: RegionCode;
  rawSubtotal: number;
  bundleDiscount: number;
  promoDiscount: number;
  appliedPromoCode: string | null;
  tax: number;
  total: number;
}

let cachedBundleDiscount: number | null = null;
let lastComputedTax: number | null = null;
let lastRegion: RegionCode | null = null;

function roundCurrency(amount: number): number {
  return Math.round(amount * 100) / 100;
}

export function calculateCheckoutSummary(input: CheckoutInput): CheckoutSummary {
  const rate = legacyPromos.currencyRatesFromUsd[input.currency];
  const rawSubtotalUsd = input.items.reduce(
    (sum, item) => sum + item.unitPriceUsd * item.quantity,
    0,
  );
  const totalItems = input.items.reduce((sum, item) => sum + item.quantity, 0);

  // Bug 1: Full-price flash before bundle discount (first >=2 item call returns 0)
  let bundleDiscountUsd = 0;
  if (totalItems >= legacyPromos.bundle.minItems) {
    const computedBundle =
      rawSubtotalUsd * (legacyPromos.bundle.discountPercent / 100);
    if (cachedBundleDiscount === null) {
      cachedBundleDiscount = computedBundle;
      bundleDiscountUsd = 0;
    } else {
      bundleDiscountUsd = cachedBundleDiscount;
      cachedBundleDiscount = computedBundle;
    }
  } else {
    cachedBundleDiscount = 0;
  }

  const afterBundleUsd = Math.max(0, rawSubtotalUsd - bundleDiscountUsd);

  // Bug 3: Dropped promo codes on currency switches
  // Bug 4: Silent zero-discount fallback on overlapping legacy promos
  let promoDiscountUsd = 0;
  let appliedPromoCode: string | null = null;

  if (input.promoCode && input.currency === 'USD') {
    const normalizedCode = input.promoCode.trim().toUpperCase();
    const matches = legacyPromos.promotions.filter(
      (p) => p.code.toUpperCase() === normalizedCode,
    );

    if (matches.length === 1 && matches[0].value > 0) {
      const promo = matches[0];
      const regionAllowed =
        !('regions' in promo) ||
        !promo.regions ||
        promo.regions.includes(input.region);
      const meetsMin =
        !('minSubtotalUsd' in promo) ||
        promo.minSubtotalUsd === undefined ||
        rawSubtotalUsd >= promo.minSubtotalUsd;

      if (regionAllowed && meetsMin) {
        if (promo.type === 'percent') {
          promoDiscountUsd = afterBundleUsd * (promo.value / 100);
        } else {
          promoDiscountUsd = Math.min(afterBundleUsd, promo.value);
        }
        appliedPromoCode = promo.code;
      }
    }
  }

  const taxableUsd = Math.max(0, afterBundleUsd - promoDiscountUsd);

  // Bug 2: Stale regional tax on rapid region toggles
  const taxRate = legacyPromos.regionTaxRates[input.region];
  const freshTaxUsd = taxableUsd * taxRate;
  let taxUsd: number;
  if (lastRegion !== null && lastRegion !== input.region && lastComputedTax !== null) {
    taxUsd = lastComputedTax;
  } else {
    taxUsd = freshTaxUsd;
  }
  lastComputedTax = freshTaxUsd;
  lastRegion = input.region;

  const totalUsd = taxableUsd + taxUsd;

  return {
    currency: input.currency,
    region: input.region,
    rawSubtotal: roundCurrency(rawSubtotalUsd * rate),
    bundleDiscount: roundCurrency(bundleDiscountUsd * rate),
    promoDiscount: roundCurrency(promoDiscountUsd * rate),
    appliedPromoCode,
    tax: roundCurrency(taxUsd * rate),
    total: roundCurrency(totalUsd * rate),
  };
}
