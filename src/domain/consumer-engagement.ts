/**
 * Traction-triggered consumer engagement (banners + submit-offer prompt).
 * Defaults stay off / high-threshold so Stage 1 UI stays clean until admin flips flags.
 */

export const BANNER_PLACEMENTS = [
  'homepage-hero',
  'top-bar',
  'mobile-drawer',
  'offers-list',
  'offer-detail',
] as const;

export type BannerPlacement = (typeof BANNER_PLACEMENTS)[number];

/** Homepage hero slide kinds — extend later without a new table. */
export const BANNER_TYPES = ['PROMOTIONAL', 'FEATURED_OFFERS', 'MIXED'] as const;
export type BannerType = (typeof BANNER_TYPES)[number];

/** How FEATURED_OFFERS / MIXED banners pick offers at public read time. */
export const FEATURED_MODES = ['MANUAL', 'HIGHEST_DISCOUNT', 'RECENTLY_PUBLISHED', 'NEARBY'] as const;
export type FeaturedMode = (typeof FEATURED_MODES)[number];

/** Cap carousel expansion (promo + featured offer slides). */
export const MAX_HERO_SLIDES = 5;

/** Shared query/path placement parser for admin + public routes. */
export function parseBannerPlacement(
  raw: unknown
): { ok: true; placement: BannerPlacement | undefined } | { ok: false; message: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, placement: undefined };
  }
  if (typeof raw !== 'string' || !(BANNER_PLACEMENTS as readonly string[]).includes(raw)) {
    return {
      ok: false,
      message: `Invalid placement. Allowed: ${BANNER_PLACEMENTS.join(', ')}`,
    };
  }
  return { ok: true, placement: raw as BannerPlacement };
}

export const SUBMIT_OFFER_THRESHOLD_METRICS = [
  'published_offer_count',
  'manual_traction_score',
] as const;

export type SubmitOfferThresholdMetric = (typeof SUBMIT_OFFER_THRESHOLD_METRICS)[number];

/** Default threshold is intentionally high — not hard-coded to 10k. */
export const DEFAULT_SUBMIT_OFFER_THRESHOLD = 100_000;

export interface ConsumerBanner {
  id: string;
  title: string;
  subtitle: string | null;
  imageUrl: string | null;
  ctaText: string | null;
  ctaUrl: string | null;
  placement: BannerPlacement;
  activeFrom: string | null;
  activeTo: string | null;
  priority: number;
  isActive: boolean;
  targetAudience: string | null;
  bannerType: BannerType;
  badgeText: string | null;
  featuredMode: FeaturedMode | null;
  featuredOfferIds: string[];
  featuredLimit: number;
  backgroundColor: string | null;
  textColor: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Public/Firebase-friendly banner payload (no admin-only fields). */
export interface PublicBanner {
  id: string;
  title: string;
  subtitle: string | null;
  imageUrl: string | null;
  ctaText: string | null;
  ctaUrl: string | null;
  placement: BannerPlacement;
  priority: number;
  targetAudience: string | null;
  bannerType: BannerType;
  badgeText: string | null;
  featuredMode: FeaturedMode | null;
  featuredLimit: number;
  backgroundColor: string | null;
  textColor: string | null;
}

export interface SubmitOfferPromptConfig {
  enabled: boolean;
  threshold: number;
  thresholdMetric: SubmitOfferThresholdMetric;
  manualTractionScore: number;
  title: string;
  body: string;
  ctaText: string;
  ctaUrl: string;
  cooldownDays: number | null;
  updatedAt: string;
}

export interface PublicSubmitOfferPrompt {
  show: boolean;
  title: string;
  body: string;
  ctaText: string;
  ctaUrl: string;
  /** Hint for clients that track local dismissals; null means no cooldown. */
  cooldownDays: number | null;
  /** Metric currently used for the threshold check (debug / analytics). */
  thresholdMetric: SubmitOfferThresholdMetric;
  threshold: number;
  currentValue: number;
}

export function resolveSubmitOfferMetricValue(
  config: Pick<SubmitOfferPromptConfig, 'thresholdMetric' | 'manualTractionScore'>,
  publishedOfferCount: number
): number {
  if (config.thresholdMetric === 'manual_traction_score') {
    return config.manualTractionScore;
  }
  return publishedOfferCount;
}

/**
 * Pure show/hide decision for the public submit-offer prompt.
 * Clients may additionally respect cooldownDays via local storage — no accounts.
 */
export function evaluateSubmitOfferPrompt(
  config: SubmitOfferPromptConfig,
  publishedOfferCount: number
): PublicSubmitOfferPrompt {
  const currentValue = resolveSubmitOfferMetricValue(config, publishedOfferCount);
  const show = config.enabled && currentValue >= config.threshold;

  return {
    show,
    title: config.title,
    body: config.body,
    ctaText: config.ctaText,
    // Feedback is collected in-app; never send consumers to Play Store.
    ctaUrl: '',
    cooldownDays: config.cooldownDays,
    thresholdMetric: config.thresholdMetric,
    threshold: config.threshold,
    currentValue,
  };
}

export function toPublicBanner(banner: ConsumerBanner): PublicBanner {
  return {
    id: banner.id,
    title: banner.title,
    subtitle: banner.subtitle,
    imageUrl: banner.imageUrl,
    ctaText: banner.ctaText,
    ctaUrl: banner.ctaUrl,
    placement: banner.placement,
    priority: banner.priority,
    targetAudience: banner.targetAudience,
    bannerType: banner.bannerType,
    badgeText: banner.badgeText,
    featuredMode: banner.featuredMode,
    featuredLimit: banner.featuredLimit,
    backgroundColor: banner.backgroundColor,
    textColor: banner.textColor,
  };
}
