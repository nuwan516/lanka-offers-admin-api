/**
 * Single source of truth for shared domain enums and string unions.
 * Zod schemas and DB CHECK constraints must derive from these values.
 */

// ─── Location scope ──────────────────────────────────────────────────────────

export enum LocationScope {
  EXPLICIT_BRANCH = 'EXPLICIT_BRANCH',
  MULTIPLE_BRANCHES = 'MULTIPLE_BRANCHES',
  SELECTED_OUTLETS = 'SELECTED_OUTLETS',
  DISTRICT_REGION = 'DISTRICT_REGION',
  NATIONWIDE = 'NATIONWIDE',
  ONLINE = 'ONLINE',
  UNRESOLVED = 'UNRESOLVED',
}

export const LOCATION_SCOPE_VALUES = [
  'EXPLICIT_BRANCH',
  'MULTIPLE_BRANCHES',
  'SELECTED_OUTLETS',
  'DISTRICT_REGION',
  'NATIONWIDE',
  'ONLINE',
  'UNRESOLVED',
] as const;

export type LocationScopeValue = (typeof LOCATION_SCOPE_VALUES)[number];

/** Address quality — distinct from LocationScope. AREA_ONLY lives here only. */
export type AddressQuality =
  | 'EXACT_ADDRESS'
  | 'BRANCH_OR_VENUE_NAME'
  | 'AREA_ONLY'
  | 'ONLINE_ONLY'
  | 'INVALID'
  | 'AMBIGUOUS';

export const ADDRESS_QUALITY_VALUES = [
  'EXACT_ADDRESS',
  'BRANCH_OR_VENUE_NAME',
  'AREA_ONLY',
  'ONLINE_ONLY',
  'INVALID',
  'AMBIGUOUS',
] as const satisfies readonly AddressQuality[];

export type GeoValidationDecision =
  | 'ACCEPT'
  | 'CORRECT'
  | 'REJECT'
  | 'NEEDS_MORE_EVIDENCE'
  | 'REVIEW_REQUIRED';

export const GEO_VALIDATION_DECISION_VALUES = [
  'ACCEPT',
  'CORRECT',
  'REJECT',
  'NEEDS_MORE_EVIDENCE',
  'REVIEW_REQUIRED',
] as const satisfies readonly GeoValidationDecision[];

export type OfferValidationDecision = 'ACCEPT' | 'CORRECT' | 'REVIEW_REQUIRED';

export const OFFER_VALIDATION_DECISION_VALUES = [
  'ACCEPT',
  'CORRECT',
  'REVIEW_REQUIRED',
] as const satisfies readonly OfferValidationDecision[];

// ─── Offer / card enums ──────────────────────────────────────────────────────

export type OfferType =
  | 'PERCENTAGE_DISCOUNT'
  | 'FLAT_DISCOUNT'
  | 'CASHBACK'
  | 'INSTALLMENT'
  | 'BOGO'
  | 'FREE_GIFT'
  | 'VOUCHER'
  | 'TIERED_DISCOUNT'
  | 'SPECIAL_RATE'
  | 'UNKNOWN';

export const OFFER_TYPE_VALUES = [
  'PERCENTAGE_DISCOUNT',
  'FLAT_DISCOUNT',
  'CASHBACK',
  'INSTALLMENT',
  'BOGO',
  'FREE_GIFT',
  'VOUCHER',
  'TIERED_DISCOUNT',
  'SPECIAL_RATE',
  'UNKNOWN',
] as const satisfies readonly OfferType[];

export type CardType = 'Credit Card' | 'Debit Card';

export const CARD_TYPE_VALUES = ['Credit Card', 'Debit Card'] as const satisfies readonly CardType[];

export type CardNetwork = 'Visa' | 'Mastercard' | 'Amex' | 'UnionPay' | 'JCB';

export const CARD_NETWORK_VALUES = [
  'Visa',
  'Mastercard',
  'Amex',
  'UnionPay',
  'JCB',
] as const satisfies readonly CardNetwork[];

export type ConfidenceLevel = 'HIGH' | 'MEDIUM' | 'LOW';

export const CONFIDENCE_LEVEL_VALUES = [
  'HIGH',
  'MEDIUM',
  'LOW',
] as const satisfies readonly ConfidenceLevel[];

export type FieldValidationStatus =
  | 'SUPPORTED'
  | 'UNSUPPORTED'
  | 'AMBIGUOUS'
  | 'NOT_PRESENT'
  | 'OVERRIDDEN';

export const FIELD_VALIDATION_STATUS_VALUES = [
  'SUPPORTED',
  'UNSUPPORTED',
  'AMBIGUOUS',
  'NOT_PRESENT',
  'OVERRIDDEN',
] as const satisfies readonly FieldValidationStatus[];

export type OfferQualityGateStatus =
  | 'VALIDATED'
  | 'PARTIALLY_VALIDATED'
  | 'REVIEW_REQUIRED'
  | 'INVALID';

export const OFFER_QUALITY_GATE_STATUS_VALUES = [
  'VALIDATED',
  'PARTIALLY_VALIDATED',
  'REVIEW_REQUIRED',
  'INVALID',
] as const satisfies readonly OfferQualityGateStatus[];

export type IssueSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export const ISSUE_SEVERITY_VALUES = [
  'LOW',
  'MEDIUM',
  'HIGH',
  'CRITICAL',
] as const satisfies readonly IssueSeverity[];

export type Weekday =
  | 'Monday'
  | 'Tuesday'
  | 'Wednesday'
  | 'Thursday'
  | 'Friday'
  | 'Saturday'
  | 'Sunday';

export const WEEKDAY_VALUES = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const satisfies readonly Weekday[];

// ─── Lifecycle ───────────────────────────────────────────────────────────────

export type OfferLifecycleStatus =
  | 'DISCOVERED'
  | 'VALIDATED'
  | 'REVIEW_REQUIRED'
  | 'APPROVED'
  | 'REJECTED'
  | 'PUBLISHED'
  | 'EXPIRED'
  | 'DISABLED';

export const LIFECYCLE_STATUSES: OfferLifecycleStatus[] = [
  'DISCOVERED',
  'VALIDATED',
  'REVIEW_REQUIRED',
  'APPROVED',
  'REJECTED',
  'PUBLISHED',
  'EXPIRED',
  'DISABLED',
];

export type OfferChangeStatus = 'NEW' | 'CHANGED' | 'UNCHANGED' | 'EXPIRED' | 'DUPLICATE' | 'FAILED';

export const CHANGE_STATUSES: OfferChangeStatus[] = [
  'NEW',
  'CHANGED',
  'UNCHANGED',
  'EXPIRED',
  'DUPLICATE',
  'FAILED',
];

export type OfferReviewAction =
  | 'APPROVE'
  | 'APPROVE_WITH_CORRECTIONS'
  | 'REJECT'
  | 'SEND_BACK'
  | 'DISABLE'
  | 'PUBLISH'
  | 'UNPUBLISH'
  | 'EXPIRE';

export const PUBLIC_LIFECYCLE_STATUSES: OfferLifecycleStatus[] = ['PUBLISHED'];

// ─── Period / geo location type ──────────────────────────────────────────────

export enum PeriodType {
  OFFER = 'offer',
  BOOKING = 'booking',
  STAY = 'stay',
  TRAVEL = 'travel',
  INSTALLMENT = 'installment',
  RESERVATION = 'reservation',
  EVENT = 'event',
}

export enum RecurrenceType {
  DAILY = 'daily',
  SPECIFIC_WEEKDAYS = 'specific_weekdays',
  SPECIFIC_DATES = 'specific_dates',
  MONTHLY_RANGE = 'monthly_range',
}

/** How an offer's merchant is located spatially (geocoding classifier). */
export enum LocationType {
  SINGLE = 'SINGLE',
  LISTED = 'LISTED',
  CHAIN = 'CHAIN',
  ONLINE = 'ONLINE',
  NONE = 'NONE',
}

// ─── AREA_ONLY alias (sole mapping site) ─────────────────────────────────────

/**
 * Legacy LLM/tool outputs used AREA_ONLY as a LocationScope value.
 * Canonical scopes are SELECTED_OUTLETS / DISTRICT_REGION; AREA_ONLY remains
 * AddressQuality only. Map the alias in this function and nowhere else.
 */
export function normalizeLocationScopeAlias(
  input: string,
  opts?: { hasRegionEvidence?: boolean }
): LocationScopeValue {
  if (input === 'AREA_ONLY') {
    return opts?.hasRegionEvidence ? 'DISTRICT_REGION' : 'SELECTED_OUTLETS';
  }
  if ((LOCATION_SCOPE_VALUES as readonly string[]).includes(input)) {
    return input as LocationScopeValue;
  }
  return 'UNRESOLVED';
}

export function isLocationScope(value: string): value is LocationScope {
  return (LOCATION_SCOPE_VALUES as readonly string[]).includes(value);
}

export function isCardType(value: string): value is CardType {
  return (CARD_TYPE_VALUES as readonly string[]).includes(value);
}

export function isCardNetwork(value: string): value is CardNetwork {
  return (CARD_NETWORK_VALUES as readonly string[]).includes(value);
}

export function filterKnownCardTypes(values: unknown[]): CardType[] {
  return values.filter((v): v is CardType => typeof v === 'string' && isCardType(v));
}

export function filterKnownCardNetworks(values: unknown[]): CardNetwork[] {
  return values.filter((v): v is CardNetwork => typeof v === 'string' && isCardNetwork(v));
}

/** Derive offer type from extracted signals; never invent PERCENTAGE_DISCOUNT. */
export function deriveOfferType(signals: {
  isInstallment?: boolean;
  discountPercentage?: number | null;
  flatDiscountAmount?: number | null;
  cashbackAmount?: number | null;
}): OfferType {
  if (signals.isInstallment) return 'INSTALLMENT';
  if (signals.cashbackAmount != null && signals.cashbackAmount > 0) return 'CASHBACK';
  if (signals.flatDiscountAmount != null && signals.flatDiscountAmount > 0) return 'FLAT_DISCOUNT';
  if (signals.discountPercentage != null && !Number.isNaN(signals.discountPercentage)) {
    return 'PERCENTAGE_DISCOUNT';
  }
  return 'UNKNOWN';
}

export function clampDiscountPercentage(value: number | null | undefined): number | null {
  if (value == null || Number.isNaN(value)) return null;
  return Math.min(100, Math.max(0, value));
}
