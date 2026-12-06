import {
  CardEligibility,
  ImageInfo,
  InstallmentPlan,
  Merchant,
  Offer,
  OfferDetails,
  TransactionRange,
} from '@/domain/offers';
import { PeriodType } from '@/domain/offers';
import { parsePeriod } from '@/parsing/period/period-engine';
import { AddressEngine } from '@/parsing/address/address-engine';
import { stableHash, stableOfferId } from '@/parsing/normalization/offer-normalizer';
import { stripHtml } from '@/parsing/text/html';
import { applyRegexRule, applyKeywordRule, applyTransactionRule } from '@/banks/bank-rules-loader';
import { extractStructuredTransactionRange } from '@/parsing/transaction/transaction-parser';

export interface DFCCListItem {
  cardType: string;
  offerText: string;
  /** Separate date-validity line from the card (.cardOfferValid) — the only
   *  source of real validity data since detail pages are dead (see fetcher). */
  validityText?: string;
  /** Structured percentage badge (.discount-badgee), distinct from cardType. */
  discountBadge?: string;
  imageUrl: string;
  imageAlt: string;
  detailUrl: string;
  _categoryName?: string;
  _categoryId?: number;
  _sourceUrl?: string;
}

export interface DFCCDetailPage {
  title: string;
  description: string;
  image: string;
  termsAndConditions: string[];
  /** Outlet address from detail "Location:" line when present (no invented coords). */
  location?: string | null;
  specialConditions?: string[];
  rawText: string;
  termsAndConditionsPdfUrl?: string | null;
}

export interface DFCCRawOffer {
  listing: DFCCListItem;
  detail: DFCCDetailPage | null;
}

const addressEngine = new AddressEngine({ country: 'Sri Lanka', fallbackToMerchant: false });

/** Filename / CMS junk that DFCC editors paste as image alt (Bing screenshots etc.). */
export function isJunkImageAlt(value: string | undefined | null): boolean {
  const title = (value ?? '').replace(/\s+/g, ' ').trim();
  if (!title) return true;
  if (/^Screenshot\b/i.test(title)) return true;
  if (/\bwww\.bing\.com\b/i.test(title)) return true;
  if (/\b(google|yahoo|duckduckgo)\.(com|lk)\b/i.test(title)) return true;
  if (/^Image\s*\(\d+\)\s*$/i.test(title)) return true;
  if (/\.(png|jpe?g|webp|gif|svg)\b/i.test(title)) return true;
  if (/^IMG[-_]?\d+$/i.test(title)) return true;
  if (/^www$/i.test(title)) return true;
  return false;
}

export function parseDFCCOffer(raw: DFCCRawOffer): Offer | null {
  const listing = raw.listing;
  const detail = raw.detail;
  const sourceTitle = selectSourceTitle(listing, detail);

  const description = buildDescription(listing, detail);
  const merchantName = extractMerchantName(sourceTitle, description, listing);
  const title = buildOfferTitle(sourceTitle, merchantName, description);
  if (!title) return null;
  const detailLocation = cleanDetailLocation(detail?.location);
  const addresses = [
    ...(detailLocation ? [detailLocation] : []),
    ...addressEngine.extract(description, merchantName),
  ].filter((addr, index, all) => all.indexOf(addr) === index);
  const logo = buildImage(detail?.image || listing.imageUrl, title);
  // Listing badges often capture the discount ("25%") via overly-broad CSS —
  // never treat a percentage as a card product label.
  const cardLabel = sanitizeDfccCardLabel(listing.cardType);
  const cardText = `${cardLabel} ${description}`;

  const merchant: Merchant = {
    name: merchantName,
    // Prefer a real extracted address; otherwise keep the venue name as a
    // non-geocoded location signal (do NOT invent "Merchant, Sri Lanka" pins).
    // Never store screenshot/Bing junk as a place.
    location:
      detailLocation ??
      addresses[0]?.split(',')[0]?.trim() ??
      venueLocationHint(merchantName),
    addresses,
    phone: extractPhones(description),
    email: [],
    website: null,
    logo,
  };

  const ruleContext = {
    bank: 'dfcc',
    category: listing._categoryName ?? 'General',
    sourceType: 'html-http',
    rawOffer: { ...listing, ...(detail ?? {}) } as Record<string, unknown>,
  };

  const discountRaw = applyRegexRule('dfcc', 'discount_pct', listing.discountBadge || description, /(\d+(?:\.\d+)?)\s*%/, ruleContext);
  const offer: OfferDetails = {
    description,
    discountPercentage: discountRaw ? parseFloat(discountRaw) : null,
    applicableCards: extractCardTypes(cardText),
    bookingRequired: applyKeywordRule('dfcc', 'booking_required', description, /booking|reservation/i, ruleContext),
    restrictions: extractRestrictions(description),
    specialConditions: detail?.specialConditions ?? [],
    generalTerms: detail?.termsAndConditions ?? [],
  };

  const cardEligibility: CardEligibility = {
    includedCards: cardLabel ? [cardLabel] : extractCardTypes(cardText),
    excludedCards: [],
    cardTypes: [
      ...(applyKeywordRule('dfcc', 'card_types', cardText, /credit/i, ruleContext) ? ['Credit Card'] : []),
      ...(/debit/i.test(cardText) ? ['Debit Card'] : []),
    ],
    networks: extractNetworks(cardText),
    restrictions: [],
  };

  const sourceId = sourceIdFromUrl(listing.detailUrl) ?? stableHash(['dfcc', listing.detailUrl, cardLabel || listing.discountBadge || '']);

  return {
    uniqueId: stableOfferId({
      source: 'dfcc',
      sourceId,
      sourceUrl: listing.detailUrl,
      merchantName,
      title,
      category: listing._categoryName,
      address: addresses[0],
    }),
    source: 'dfcc',
    sourceId,
    sourceUrl: listing.detailUrl || listing._sourceUrl || null,
    title,
    category: listing._categoryName ?? 'General',
    categoryId: listing._categoryId ?? null,
    cardType: cardLabel || cardEligibility.cardTypes.join(', '),
    scrapedAt: new Date().toISOString(),
    merchant,
    offer,
    installmentPlans: extractInstallmentPlans(description),
    transactionRange: extractTransactionRange(description, ruleContext),
    cardEligibility,
    images: { logo, gallery: [], images: logo ? [logo] : [] },
    // .cardOfferValid is the real validity line; description (the offer
    // sentence) rarely carries a date at all and is only a fallback.
    validityPeriods: parsePeriod(listing.validityText || description, { defaultPeriodType: PeriodType.OFFER }),
    contentHash: stableHash(['dfcc', title, description, cardLabel], 64),
    // rawText includes appended PDF terms text when a T&C PDF was found and
    // extracted — full evidence for both parsing and LLM validation.
    rawHtml: [JSON.stringify(listing), detail?.rawText].filter(Boolean).join('\n\n'),
  };
}

function buildImage(url: string | undefined, alt: string): ImageInfo | null {
  return url ? { url, alt, type: 'logo' } : null;
}

function sourceIdFromUrl(url: string): string | null {
  return url.replace(/[?#].*$/, '').replace(/\/$/, '').split('/').filter(Boolean).at(-1) ?? null;
}

function selectSourceTitle(listing: DFCCListItem, detail: DFCCDetailPage | null): string {
  const detailTitle = stripHtml(detail?.title ?? '').trim();
  const genericDetailTitle = detailTitle && detailTitle.toLowerCase() === listing._categoryName?.toLowerCase();
  if (detailTitle && !genericDetailTitle && !isWeakTitle(detailTitle)) return detailTitle;

  // Prefer real offer copy over CMS image alt. DFCC Visa Offers often store
  // Windows/Bing screenshot filenames in img[alt] (e.g. "Screenshot … www.bing.com").
  const offerText = stripHtml(listing.offerText).trim();
  if (offerText && !isWeakTitle(offerText)) return offerText;

  const candidate = stripHtml(listing.imageAlt || '').trim();
  if (candidate && !isWeakTitle(candidate)) return candidate;

  return offerText;
}

function buildOfferTitle(sourceTitle: string, merchantName: string, description: string): string {
  const usableSource =
    Boolean(sourceTitle) &&
    !isWeakTitle(sourceTitle) &&
    !isLessSpecificThanMerchant(sourceTitle, merchantName);

  const discountText = description.match(/(\d+(?:\.\d+)?)\s*%\s*(?:Savings|off)?/i)?.[0] ?? null;
  const compact =
    discountText && merchantName && merchantName !== 'Unknown Merchant'
      ? `${discountText.replace(/\s+/g, ' ').trim()} at ${merchantName}`.trim()
      : null;

  // Prefer compact "N% at Merchant" when listing copy is a long conditions sentence.
  if (
    compact &&
    usableSource &&
    (sourceTitle.length > compact.length + 10 ||
      /\bfor bills\b|\bwith DFCC\b|\bMinimum Spend\b|\bOffer valid\b/i.test(sourceTitle))
  ) {
    return compact;
  }

  if (usableSource && sourceTitle.length <= 100) {
    return sourceTitle;
  }

  if (compact) return compact;

  if (usableSource) {
    const firstSentence = sourceTitle.split(/(?<=[.!?])\s+/)[0]?.trim() ?? sourceTitle;
    if (firstSentence.length <= 140) return firstSentence;
    return `${firstSentence.slice(0, 137).trim()}…`;
  }

  if (merchantName && merchantName !== 'Unknown Merchant') {
    return `Offer at ${merchantName}`;
  }

  const fromDescription = description.split(/(?<=[.!?])\s+/)[0]?.trim() ?? '';
  if (fromDescription && !isWeakTitle(fromDescription)) {
    return fromDescription.length <= 140 ? fromDescription : `${fromDescription.slice(0, 137).trim()}…`;
  }

  return 'DFCC Offer';
}

function isWeakTitle(title: string): boolean {
  const t = title.replace(/\s+/g, ' ').trim();
  if (!t || /^\d+$/.test(t)) return true;
  if (isJunkImageAlt(t)) return true;
  // Standalone CMS placeholders only — do not reject "Kelly Felder logo".
  if (/^(banner|logo|web\s*banners?|arrow|relivenet|read\s*more|view\s*more|go\s*to)$/i.test(t)) {
    return true;
  }
  if (/\b(web\s*banners?|relivenet)\b/i.test(t)) return true;
  if (/^(read\s*more|view\s*more|go\s*to)\b/i.test(t) && t.length < 24) return true;
  return false;
}

function isLessSpecificThanMerchant(title: string, merchantName: string): boolean {
  const normalizedTitle = title.toLowerCase();
  const normalizedMerchant = merchantName.toLowerCase();
  return normalizedMerchant.startsWith(normalizedTitle) && normalizedMerchant.length > normalizedTitle.length + 3;
}

function buildDescription(listing: DFCCListItem, detail: DFCCDetailPage | null): string {
  // Keep T&Cs out of description — they belong in generalTerms only.
  return [listing.offerText, detail?.description]
    .filter((text): text is string => Boolean(text))
    .map((text) => stripHtml(text).trim())
    .filter((text) => text && !/About Us|Investor|Media Center|Corporate Information/i.test(text))
    .filter((text, index, all) => all.indexOf(text) === index)
    .join('\n');
}

function cleanDetailLocation(value: string | null | undefined): string | null {
  const text = (value ?? '').replace(/\s+/g, ' ').trim();
  if (!text || isJunkImageAlt(text)) return null;
  return text.replace(/^Location:\s*/i, '').trim() || null;
}

function extractMerchantName(title: string, description: string, listing: DFCCListItem): string {
  const domainMerchant = extractDomainMerchant(description);
  if (domainMerchant) return domainMerchant;

  // Do not terminate on "." — that truncated "www.kellyfelder.com" to "www".
  const atMatch = description.match(
    /\bat\s+(.+?)(?=\s+for\s+bills?|\s+above\s+Rs|\s+over\s+Rs|\s+with\s+DFCC|\s+Offer\s+valid|,?\s*valid\b|\s+now\s+serviced|\n|$)/i,
  );
  const textMerchant = atMatch?.[1] ? cleanMerchantName(atMatch[1]) : '';
  if (textMerchant && isUsableMerchant(textMerchant)) return textMerchant;

  const altMerchant = cleanMerchantName(listing.imageAlt);
  if (altMerchant && isUsableMerchant(altMerchant)) return altMerchant;

  const slugMerchant = merchantFromDetailUrl(listing.detailUrl);
  if (slugMerchant && isUsableMerchant(slugMerchant)) return slugMerchant;

  const fromTitle = cleanMerchantName(title.split(/[-|]/)[0]);
  if (fromTitle && isUsableMerchant(fromTitle)) return fromTitle;

  return slugMerchant || 'Unknown Merchant';
}

/** Online offers: "at www.kellyfelder.com …" → kellyfelder.com */
function extractDomainMerchant(description: string): string | null {
  const match = description.match(
    /\bat\s+((?:https?:\/\/)?(?:www\.)?[a-z0-9][a-z0-9.-]*\.[a-z]{2,})(?=[\s/.,;!?]|$)/i,
  );
  if (!match?.[1]) return null;
  return cleanDomainMerchant(match[1]);
}

function cleanDomainMerchant(raw: string): string {
  return raw
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/.*$/, '')
    .trim()
    .toLowerCase();
}

function merchantFromDetailUrl(url: string): string {
  const slug = sourceIdFromUrl(url);
  if (!slug) return '';
  let s = slug.replace(/-\d+$/, '');
  const domainSlug = s.match(/^(?:www-)?(.+)-(com|lk|co|net|org)$/i);
  if (domainSlug) {
    const brand = domainSlug[1].replace(/-/g, '');
    return `${brand}.${domainSlug[2].toLowerCase()}`;
  }
  s = s.replace(/^www-/, '');
  return s
    .split('-')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function isUsableMerchant(name: string): boolean {
  if (!name || name === 'Unknown Merchant') return false;
  if (isJunkImageAlt(name)) return false;
  if (/^www$/i.test(name)) return false;
  if (name.length > 80) return false;
  // Bare prepositions / fragments from "at the BAR, …"
  if (/^(the|a|an|bar|valid)$/i.test(name)) return false;
  if (/^the\s+bar\b/i.test(name)) return false;
  return true;
}

function cleanMerchantName(value: string | undefined | null): string {
  if (!value) return '';
  return value
    .replace(/\s+/g, ' ')
    .replace(/^\s*all\s+/i, '')
    .replace(/\s+outlets?$/i, '')
    .replace(/\s+logo$/i, '')
    // "Urban Kitchen. Minimum Spend: Rs. 7,500" → "Urban Kitchen"
    .replace(/\.\s*(?:Minimum|Maximum|Offer|Valid|Subject|Terms)\b.*$/i, '')
    .replace(/\s*,\s*$/i, '')
    .replace(/[.:;]+$/g, '')
    .trim();
}

/** Drop discount badges / savings chips that the listing CSS mislabels as card tags. */
function sanitizeDfccCardLabel(raw: string | undefined | null): string {
  const text = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (/^\d+(\.\d+)?\s*%/.test(text)) return '';
  if (/\b(?:savings?|off)\b/i.test(text) && /\d/.test(text) && !/\b(?:credit|debit|visa|master|amex|card)\b/i.test(text)) {
    return '';
  }
  return text;
}

/** Soft location signal from a venue-style merchant name (mall/hotel/city suffix). */
function venueLocationHint(merchantName: string): string | null {
  if (!merchantName || merchantName === 'Unknown Merchant') return null;
  if (isJunkImageAlt(merchantName)) return null;
  if (/\.[a-z]{2,}$/i.test(merchantName)) return null; // online domain
  const afterDash = merchantName.split(/\s[-–—]\s/).map((p) => p.trim()).filter(Boolean);
  if (afterDash.length >= 2) {
    const hint = afterDash[afterDash.length - 1];
    if (hint.length >= 3 && !/^\d+%/.test(hint) && !isJunkImageAlt(hint)) return hint;
  }
  return merchantName;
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
  return [...new Set((text.match(/(?:\+94|0)?[\d\s/-]{7,}/g) ?? []).map((phone) => phone.replace(/\s+/g, ' ').trim()))];
}

function extractRestrictions(text: string): string[] {
  const restrictions: string[] = [];
  if (/subject to availability/i.test(text)) restrictions.push('Subject to availability');
  if (/minimum\s+(?:spend|bill|transaction)/i.test(text)) restrictions.push('Minimum spend required');
  return restrictions;
}

function extractTransactionRange(text: string, context?: Record<string, unknown>): TransactionRange {
  const structured = extractStructuredTransactionRange(text).transactionRange;
  const txMin = applyTransactionRule('dfcc', 'transaction_min', text,
    /minimum\s+(?:spend|bill|transaction)(?:\s+value)?\s*[:-]?\s*(?:Rs\.?|LKR)?\s*([\d,]+)/i, context) ?? structured.min;
  let txMax = applyTransactionRule('dfcc', 'transaction_max', text,
    /maximum\s+(?:bill|transaction|spend)(?:\s+value)?\s*[:-]?\s*(?:Rs\.?|LKR)?\s*([\d,]+)/i, context) ?? structured.max;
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
