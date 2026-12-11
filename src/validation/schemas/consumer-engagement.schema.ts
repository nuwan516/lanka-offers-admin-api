import { z } from 'zod';
import {
  BANNER_PLACEMENTS,
  BANNER_TYPES,
  DEFAULT_SUBMIT_OFFER_THRESHOLD,
  FEATURED_MODES,
  SUBMIT_OFFER_THRESHOLD_METRICS,
} from '@/domain/consumer-engagement';

/** Empty string → null; omitted → undefined (so PATCH can leave columns alone). */
const optionalTrimmed = z
  .union([z.string().trim(), z.null()])
  .optional()
  .transform((v) => (v === '' ? null : v));

/** Absolute or pipeline-relative URL; empty → null. Not restricted to https. */
const optionalImageOrCtaUrl = z
  .union([z.string().trim().max(2000), z.null()])
  .optional()
  .transform((v) => (v === '' ? null : v));

const uuidList = z
  .array(z.string().uuid())
  .max(20)
  .optional()
  .default([]);

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

const optionalHexColor = z
  .union([z.string().trim().regex(HEX_COLOR_RE, 'Must be a valid hex color (e.g. #8f0a22)'), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === '' ? null : v));

const patchNullableHexColor = z.preprocess(
  (v) => (v === '' ? null : v),
  z.union([z.string().trim().regex(HEX_COLOR_RE, 'Must be a valid hex color (e.g. #8f0a22)'), z.null()]).optional()
);

function refineFeaturedBanner<T extends {
  bannerType?: string;
  featuredMode?: string | null;
}>(data: T, ctx: z.RefinementCtx) {
  if (
    (data.bannerType === 'FEATURED_OFFERS' || data.bannerType === 'MIXED') &&
    (data.featuredMode == null || data.featuredMode === '')
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `featuredMode is required when bannerType is ${data.bannerType}`,
      path: ['featuredMode'],
    });
  }
}

export const CreateBannerSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    subtitle: optionalTrimmed,
    imageUrl: optionalImageOrCtaUrl,
    ctaText: optionalTrimmed,
    ctaUrl: optionalImageOrCtaUrl,
    placement: z.enum(BANNER_PLACEMENTS),
    activeFrom: z.string().datetime().nullable().optional(),
    activeTo: z.string().datetime().nullable().optional(),
    priority: z.number().int().min(0).max(10_000).optional().default(100),
    isActive: z.boolean().optional().default(false),
    targetAudience: optionalTrimmed,
    bannerType: z.enum(BANNER_TYPES).optional().default('PROMOTIONAL'),
    badgeText: optionalTrimmed,
    featuredMode: z.enum(FEATURED_MODES).nullable().optional(),
    featuredOfferIds: uuidList,
    featuredLimit: z.number().int().min(1).max(5).optional().default(5),
    backgroundColor: optionalHexColor,
    textColor: optionalHexColor,
  })
  .superRefine(refineFeaturedBanner);

/** Input shape (defaults applied in repository / after safeParse). */
export type CreateBannerInput = z.input<typeof CreateBannerSchema>;

/**
 * Explicit optional fields — avoid CreateBannerSchema.partial() inheriting .default()
 * values on empty PATCH. Empty string → null via preprocess so omitted keys stay optional.
 */
const patchNullableString = z.preprocess(
  (v) => (v === '' ? null : v),
  z.union([z.string().trim(), z.null()]).optional()
);

const patchNullableUrl = z.preprocess(
  (v) => (v === '' ? null : v),
  z.union([z.string().trim().max(2000), z.null()]).optional()
);

export const UpdateBannerSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    subtitle: patchNullableString,
    imageUrl: patchNullableUrl,
    ctaText: patchNullableString,
    ctaUrl: patchNullableUrl,
    placement: z.enum(BANNER_PLACEMENTS).optional(),
    activeFrom: z.string().datetime().nullable().optional(),
    activeTo: z.string().datetime().nullable().optional(),
    priority: z.number().int().min(0).max(10_000).optional(),
    isActive: z.boolean().optional(),
    targetAudience: patchNullableString,
    bannerType: z.enum(BANNER_TYPES).optional(),
    badgeText: patchNullableString,
    featuredMode: z.enum(FEATURED_MODES).nullable().optional(),
    featuredOfferIds: z.array(z.string().uuid()).max(20).optional(),
    featuredLimit: z.number().int().min(1).max(5).optional(),
    backgroundColor: patchNullableHexColor,
    textColor: patchNullableHexColor,
  })
  .superRefine(refineFeaturedBanner);

export type UpdateBannerInput = z.infer<typeof UpdateBannerSchema>;

export const UpdateSubmitOfferPromptSchema = z.object({
  enabled: z.boolean().optional(),
  threshold: z.number().int().min(0).optional(),
  thresholdMetric: z.enum(SUBMIT_OFFER_THRESHOLD_METRICS).optional(),
  manualTractionScore: z.number().int().min(0).optional(),
  title: z.string().trim().min(1).max(200).optional(),
  body: z.string().trim().min(1).max(2000).optional(),
  ctaText: z.string().trim().min(1).max(100).optional(),
  ctaUrl: z.string().trim().max(2000).optional(),
  cooldownDays: z.number().int().min(0).nullable().optional(),
});

export type UpdateSubmitOfferPromptInput = z.infer<typeof UpdateSubmitOfferPromptSchema>;

export const DEFAULT_SUBMIT_OFFER_PROMPT_SEED = {
  enabled: false,
  threshold: DEFAULT_SUBMIT_OFFER_THRESHOLD,
  thresholdMetric: 'published_offer_count' as const,
  manualTractionScore: 0,
  title: 'Promote your offer with us',
  body: 'Reach shoppers looking for deals across Sri Lanka. Tell us about your promotion and we will help you get listed.',
  ctaText: 'Submit your offer',
  ctaUrl: '',
  cooldownDays: null as number | null,
};
