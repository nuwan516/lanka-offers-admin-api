import {
  CardEligibility,
  ImageInfo,
  InstallmentPlan,
  Merchant,
  Offer,
  OfferDetails,
  PeriodType,
  RecurrenceType,
  TransactionRange,
  Validity,
} from '@/domain/offers';
import { getAddressRejectPatterns } from '@/banks/bank-rules-loader';
import { parsePeriod } from '@/parsing/period/period-engine';
import { AddressEngine, formatPrimaryAddressLocation } from '@/parsing/address/address-engine';
import { stableHash, stableOfferId } from '@/parsing/normalization/offer-normalizer';
import { stripHtml } from '@/parsing/text/html';
import { applyRegexRule, applyKeywordRule, applyTransactionRule } from '@/banks/bank-rules-loader';
import type { VisionOfferExtraction } from '@/infrastructure/llm/image-offer-extractor';

export interface NSBListItem {
  title: string;
  excerpt: string;
  thumbnailUrl: string | null;
  detailUrl: string | null;
  _categoryName?: string;
  _categoryId?: number;
}

export interface NSBDetailPage {
  title: string;
  paragraphs: string[];
  listItems: string[];
  images: string[];
  promoPeriod: string | null;
  fullText: string;
  visionExtraction?: VisionOfferExtraction | null;
}

export interface NSBRawOffer {
  listing: NSBListItem;
  detail: NSBDetailPage | null;
}

const addressEngine = new AddressEngine({ country: 'Sri Lanka', fallbackToMerchant: false, rejectPatterns: () => getAddressRejectPatterns('nsb') });

/**
 * NSB offer pages are much looser than the other banks': no labeled
 * Merchant/Address/Period fields, just a title and free-text paragraphs +
 * bullet terms. Everything is mined from that prose.
 */
export function parseNSBOffer(raw: NSBRawOffer): Offer | null {
  const listing = raw.listing;
  const detail = raw.detail;

  const title = stripHtml(detail?.title || listing.title || '').trim();
  if (!title) return null;

  const vision = detail?.visionExtraction ?? null;
  const htmlBodyParts = [listing.excerpt, ...(detail?.paragraphs ?? []), ...(detail?.listItems ?? [])]
    .map((p) => p?.trim() ?? '')
    .filter((p) => p.length > 0 && !/^\.{2,}$/.test(p));

  if (vision?.rawText) {
    htmlBodyParts.push(vision.rawText);
  }
  const description = stripHtml(htmlBodyParts.join('\n')) || stripHtml(listing.excerpt || '');
  // Card type/network is often only stated in the marketing headline
  // ("... with your NSB Mastercard Debit Card!"), never in the body prose.
  const cardText = `${title} ${description}`;

  const merchantName = extractMerchantName(title, description);
  const extractedAddresses = addressEngine.extract(description, merchantName, title);
  const addresses =
    extractedAddresses.length > 0
      ? extractedAddresses
      : (vision?.locations ?? []);

  const image = listing.thumbnailUrl || detail?.images?.[0] || null;
  const logo: ImageInfo | null = image ? { url: ensureAbsolute(image), alt: title, type: 'logo' } : null;

  let location: string | null = formatPrimaryAddressLocation(addresses);
  if (location && (/^(?:mastercard|visa|credit|debit|all\s+cards?|cards?)$/i.test(location) || location.toLowerCase() === merchantName.toLowerCase() || location.toLowerCase() === title.toLowerCase())) {
    location = null;
  }

  const merchant: Merchant = {
    name: merchantName,
    location,
    addresses,
    phone: extractPhones(description),
    email: [],
    website: null,
    logo,
  };

  const ruleContext = {
    bank: 'nsb',
    category: listing._categoryName ?? 'General',
    sourceType: 'html-http',
    rawOffer: { ...listing, ...(detail ?? {}) } as Record<string, unknown>,
  };

  const isUpTo = /\b(?:up\s*to|upto)\s+\d+%/i.test(cardText) || Boolean(vision?.isUpTo);
  const discountRaw = applyRegexRule('nsb', 'discount_pct', cardText, /(\d+(?:\.\d+)?)\s*%/, ruleContext);
  const parsedDiscount = discountRaw ? parseFloat(discountRaw) : (vision?.discountPercentage ?? null);
  const mergedCardTypes = [...new Set([
    ...extractCardTypes(cardText),
    ...(vision?.cardTypes ?? []),
  ])];
  const mergedTerms = [...new Set([
    ...(detail?.listItems ?? []),
    ...(vision?.terms ?? []),
  ])];

  const offer: OfferDetails = {
    description,
    discountPercentage: parsedDiscount,
    applicableCards: mergedCardTypes,
    bookingRequired: applyKeywordRule('nsb', 'booking_required', description, /booking|reservation/i, ruleContext),
    restrictions: [
      ...extractRestrictions(description),
      ...(isUpTo ? ['Discount is "up to" the stated percentage, may vary by item/venue'] : []),
    ],
    specialConditions: [],
    generalTerms: mergedTerms,
  };

  const cardEligibility: CardEligibility = {
    includedCards: [],
    excludedCards: [],
    cardTypes: [...new Set([
      ...(applyKeywordRule('nsb', 'card_types', cardText, /credit/i, ruleContext) ? ['Credit Card'] : []),
      ...(/debit/i.test(cardText) ? ['Debit Card'] : []),
      ...(vision?.cardTypes ?? []),
    ])],
    networks: [...new Set([...extractNetworks(cardText), ...(vision?.networks ?? [])])],
    restrictions: [],
  };

  // Prefer a short validity phrase — feeding the whole T&C blob into
  // parsePeriod often loses "valid only on <date>" amid hours/noise.
  const periodText = extractNsbPeriodText(
    detail?.promoPeriod ?? vision?.periodText,
    description,
  );
  const uploadYear = extractWpUploadYear([
    listing.thumbnailUrl,
    ...(detail?.images ?? []),
  ]);
  const parsedPeriods = parsePeriod(periodText, {
    defaultPeriodType: PeriodType.OFFER,
    ...(uploadYear ? { fallbackYear: uploadYear } : {}),
  });
  const validityPeriods: Validity[] =
    parsedPeriods.some((p) => p.validTo)
      ? parsedPeriods
      : vision?.validTo || vision?.validFrom
        ? [
            {
              validFrom: vision.validFrom,
              validTo: vision.validTo,
              periodType: PeriodType.OFFER,
              rawPeriodText: vision.periodText ?? `${vision.validFrom ?? ''} - ${vision.validTo ?? ''}`.trim(),
              recurrenceType: RecurrenceType.DAILY,
              recurrenceDays: null,
              timeWindow: null,
              exclusionDays: null,
              blackoutPeriods: null,
              exclusionNotes: null,
            },
          ]
        : parsedPeriods;

  const txRange = extractTransactionRange(description, ruleContext);
  if (txRange.min === null && vision?.minSpend) {
    txRange.min = vision.minSpend;
  }

  const sourceId = sourceIdFromUrl(listing.detailUrl) ?? stableHash(['nsb', title, description]);

  return {
    uniqueId: stableOfferId({
      source: 'nsb',
      sourceId,
      sourceUrl: listing.detailUrl,
      merchantName,
      title,
      category: listing._categoryName,
      address: addresses[0],
    }),
    source: 'nsb',
    sourceId,
    sourceUrl: listing.detailUrl,
    title,
    category: listing._categoryName ?? 'General',
    categoryId: listing._categoryId ?? null,
    cardType: cardEligibility.cardTypes.join(', '),
    scrapedAt: new Date().toISOString(),
    merchant,
    offer,
    installmentPlans: extractInstallmentPlans(description),
    transactionRange: txRange,
    cardEligibility,
    images: { logo, gallery: [], images: logo ? [logo] : [] },
    validityPeriods,
    contentHash: stableHash(['nsb', title, description], 64),
    rawHtml: detail?.fullText || description,
  };
}

function ensureAbsolute(url: string): string {
  return url.startsWith('http') ? url : `https://www.nsb.lk${url.startsWith('/') ? '' : '/'}${url}`;
}

function sourceIdFromUrl(url: string | null): string | null {
  if (!url) return null;
  return url.replace(/[?#].*$/, '').replace(/\/$/, '').split('/').filter(Boolean).at(-1) ?? null;
}

/**
 * Extract the upload year from a WordPress media URL such as
 * `https://www.nsb.lk/wp-content/uploads/2024/12/Card-011.jpg`.
 * Used as `fallbackYear` when a flyer prints "23rd & 24th December" without a year,
 * preventing 2024 seasonal flyers from being misparsed as the current year.
 */
export function extractWpUploadYear(urls: Array<string | null | undefined>): number | undefined {
  for (const url of urls) {
    if (!url) continue;
    const match = url.match(/\/wp-content\/uploads\/(20\d{2})\/(?:0[1-9]|1[0-2])\//i);
    if (match) {
      const year = parseInt(match[1], 10);
      if (year >= 2020 && year <= 2099) return year;
    }
  }
  return undefined;
}

/**
 * Pull a compact validity phrase out of NSB detail prose so the period
 * engine is not drowned by hours tables / T&C paragraphs.
 */
export function extractNsbPeriodText(
  promoPeriod: string | null | undefined,
  description: string,
): string {
  if (promoPeriod && promoPeriod.trim()) return promoPeriod.trim();

  const labeled = description.match(
    /(?:promo|offer)\s*period[^\-–:]*[-–:]\s*([^.(|]{3,90})/i,
  );
  if (labeled?.[1]?.trim()) return labeled[1].trim();

  const onlyOn = description.match(
    /\b(?:promotion\s+)?valid\s+only\s+on\s+(\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+\s+\d{4})/i,
  );
  if (onlyOn?.[1]) return `valid only on ${onlyOn[1]}`;

  const until = description.match(
    /\b(?:offers?\s+)?valid\s+(?:until|till|from)\s+[^.]{5,80}/i,
  );
  if (until) return until[0].trim();

  return description;
}

/**
 * No "Merchant:" label exists at all — titles are marketing headlines
 * ("Spend and Win with your NSB Mastercard Debit Card!"), so the merchant
 * is usually just NSB itself unless the description names a specific
 * external partner ("at <Merchant>").
 */
export function extractMerchantName(title: string, description: string): string {
  // 1. Direct bank promotion check (cashback, savings promos) when no partner in title or description
  if (
    /\b(?:cash\s*back|spend and win|account holders)\b/i.test(title) &&
    !/(?:at|@)\s+/i.test(title) &&
    !/(?:at|@)\s+/i.test(description)
  ) {
    return 'National Savings Bank';
  }

  // 2. Title extraction: check "@" or "at"
  const titleMatch = title.match(/(?:^|\s)(?:at|@)\s+([A-Za-z0-9&'’.\s-]{2,60}?)(?:\s*\([^)]*\))?(?:\s+(?:with|for|on|valid|until|every|by\s+NSB)\b|[!?]|$)/i);
  if (titleMatch && titleMatch[1].trim().length > 1) {
    let candidate = titleMatch[1].trim();
    candidate = candidate.replace(/\s*\([^)]*\)\s*$/, '').trim();
    candidate = candidate.replace(/\s+Online(?:\s*(?:&|and)\s*In\s+store)?/i, '').trim();
    if (!/^(?:selected|all|any|our)\s+outlets?/i.test(candidate) && candidate.length > 0) {
      return candidate;
    }
  }

  // 3. Description extraction
  const descMatch = description.match(/(?:^|\s)(?:at|@)\s+([A-Z][A-Za-z0-9&'’.\s-]{2,60}?)(?:\s+(?:with|for|on|valid|until|every)\b|[!?.,\n]|$)/i);
  if (descMatch && descMatch[1].trim().length > 1) {
    const candidate = descMatch[1].trim();
    if (!/^(?:selected|all|any|our)\s+outlets?/i.test(candidate)) {
      return candidate;
    }
  }

  // 4. Broad title at/@ match
  const broadAt = title.match(/(?:^|\s)(?:at|@)\s+([A-Za-z0-9&'’.\s-]{2,60})/i);
  if (broadAt) {
    const candidate = broadAt[1]
      .replace(/\s+(?:with|for|on|by)\s+(?:your\s+)?NSB\b.*$/i, '')
      .replace(/[!?.]+$/, '')
      .trim();
    if (candidate.length > 1 && !/^(?:selected|all|any|our)\s+outlets?/i.test(candidate)) {
      return candidate;
    }
  }

  // 5. If title itself doesn't contain NSB or bank marketing filler, fall back to title
  if (!/\b(?:nsb|national savings|savings bank|cardholders?)\b/i.test(title)) {
    return title.replace(/[!?.]+$/, '').trim();
  }

  return 'National Savings Bank';
}

function extractCardTypes(text: string): string[] {
  const types: string[] = [];
  if (/credit/i.test(text)) types.push('Credit Card');
  if (/debit/i.test(text)) types.push('Debit Card');
  return [...new Set(types)];
}

function extractNetworks(text: string): string[] {
  const networks: string[] = [];
  if (/visa/i.test(text)) networks.push('Visa');
  if (/mastercard|master\s+card/i.test(text)) networks.push('Mastercard');
  return [...new Set(networks)];
}

function extractPhones(text: string): string[] {
  return [...new Set((text.match(/(?:\+94|0)?[\d\s/-]{7,}/g) ?? []).map((p) => p.replace(/\s+/g, ' ').trim()))];
}

function extractRestrictions(text: string): string[] {
  const restrictions: string[] = [];
  if (/subject to availability/i.test(text)) restrictions.push('Subject to availability');
  if (/minimum\s+(?:spend|bill|transaction)/i.test(text)) restrictions.push('Minimum spend required');
  return restrictions;
}

function extractTransactionRange(text: string, context?: Record<string, unknown>): TransactionRange {
  const txMin = applyTransactionRule('nsb', 'transaction_min', text,
    /minimum\s+(?:spend|bill|transaction)(?:\s+value)?\s*[:-]?\s*Rs\.?\s*([\d,]+)/i, context);
  let txMax = applyTransactionRule('nsb', 'transaction_max', text,
    /maximum\s+(?:bill|transaction|spend)(?:\s+value)?\s*[:-]?\s*Rs\.?\s*([\d,]+)/i, context);
  if (txMin !== null && txMax !== null && txMax < txMin) {
    txMax = null;
  }
  return {
    min: txMin,
    max: txMax,
    currency: 'LKR',
  };
}

function extractInstallmentPlans(text: string): InstallmentPlan[] {
  const plans: InstallmentPlan[] = [];
  for (const match of text.matchAll(/(?:installment|instalment|easy\s+payment).*?(\d{1,2})\s*(?:months?|mths?)/gi)) {
    const months = parseInt(match[1], 10);
    if (!Number.isNaN(months)) plans.push({ months, interestRate: 0, type: 'installment' });
  }
  return plans;
}
