import { pool } from './db-client';
import type {
  BannerPlacement,
  BannerType,
  ConsumerBanner,
  FeaturedMode,
  SubmitOfferPromptConfig,
  SubmitOfferThresholdMetric,
} from '@/domain/consumer-engagement';
import type {
  CreateBannerInput,
  UpdateBannerInput,
  UpdateSubmitOfferPromptInput,
} from '@/validation/schemas/consumer-engagement.schema';

interface BannerRow {
  id: string;
  title: string;
  subtitle: string | null;
  image_url: string | null;
  cta_text: string | null;
  cta_url: string | null;
  placement: BannerPlacement;
  active_from: Date | string | null;
  active_to: Date | string | null;
  priority: number;
  is_active: boolean;
  target_audience: string | null;
  banner_type: BannerType;
  badge_text: string | null;
  featured_mode: FeaturedMode | null;
  featured_offer_ids: string[] | null;
  featured_limit: number;
  background_color: string | null;
  text_color: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface PromptRow {
  enabled: boolean;
  threshold: number;
  threshold_metric: SubmitOfferThresholdMetric;
  manual_traction_score: number;
  title: string;
  body: string;
  cta_text: string;
  cta_url: string;
  cooldown_days: number | null;
  updated_at: Date | string;
}

function toIso(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  return new Date(value).toISOString();
}

function mapBanner(row: BannerRow): ConsumerBanner {
  return {
    id: row.id,
    title: row.title,
    subtitle: row.subtitle,
    imageUrl: row.image_url,
    ctaText: row.cta_text,
    ctaUrl: row.cta_url,
    placement: row.placement,
    activeFrom: toIso(row.active_from),
    activeTo: toIso(row.active_to),
    priority: row.priority,
    isActive: row.is_active,
    targetAudience: row.target_audience,
    bannerType: row.banner_type ?? 'PROMOTIONAL',
    badgeText: row.badge_text,
    featuredMode: row.featured_mode,
    featuredOfferIds: row.featured_offer_ids ?? [],
    featuredLimit: row.featured_limit ?? 5,
    backgroundColor: row.background_color ?? null,
    textColor: row.text_color ?? null,
    createdAt: toIso(row.created_at) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updated_at) ?? new Date(0).toISOString(),
  };
}

function mapPrompt(row: PromptRow): SubmitOfferPromptConfig {
  return {
    enabled: row.enabled,
    threshold: row.threshold,
    thresholdMetric: row.threshold_metric,
    manualTractionScore: row.manual_traction_score,
    title: row.title,
    body: row.body,
    ctaText: row.cta_text,
    ctaUrl: row.cta_url,
    cooldownDays: row.cooldown_days,
    updatedAt: toIso(row.updated_at) ?? new Date(0).toISOString(),
  };
}

export class ConsumerEngagementRepository {
  public async listBanners(filters?: {
    placement?: BannerPlacement;
    includeInactive?: boolean;
  }): Promise<ConsumerBanner[]> {
    const result = await pool.query<BannerRow>(
      `SELECT *
       FROM consumer_banners
       WHERE ($1::TEXT IS NULL OR placement = $1)
         AND ($2::BOOLEAN = TRUE OR is_active = TRUE)
       ORDER BY priority ASC, updated_at DESC`,
      [filters?.placement ?? null, filters?.includeInactive === true]
    );
    return result.rows.map(mapBanner);
  }

  /** Active + within date window, sorted by priority (public). */
  public async listActivePublicBanners(placement?: BannerPlacement): Promise<ConsumerBanner[]> {
    const result = await pool.query<BannerRow>(
      `SELECT *
       FROM consumer_banners
       WHERE is_active = TRUE
         AND ($1::TEXT IS NULL OR placement = $1)
         AND (active_from IS NULL OR active_from <= NOW())
         AND (active_to IS NULL OR active_to >= NOW())
       ORDER BY priority ASC, updated_at DESC`,
      [placement ?? null]
    );
    return result.rows.map(mapBanner);
  }

  public async createBanner(input: CreateBannerInput): Promise<ConsumerBanner> {
    const bannerType = input.bannerType ?? 'PROMOTIONAL';
    const featuredMode =
      bannerType === 'FEATURED_OFFERS' || bannerType === 'MIXED'
        ? (input.featuredMode ?? null)
        : (input.featuredMode ?? null);
    const result = await pool.query<BannerRow>(
      `INSERT INTO consumer_banners (
         title, subtitle, image_url, cta_text, cta_url, placement,
         active_from, active_to, priority, is_active, target_audience,
         banner_type, badge_text, featured_mode, featured_offer_ids, featured_limit,
         background_color, text_color
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::UUID[],$16,$17,$18)
       RETURNING *`,
      [
        input.title,
        input.subtitle ?? null,
        input.imageUrl ?? null,
        input.ctaText ?? null,
        input.ctaUrl ?? null,
        input.placement,
        input.activeFrom ?? null,
        input.activeTo ?? null,
        input.priority ?? 100,
        input.isActive ?? false,
        input.targetAudience ?? null,
        bannerType,
        input.badgeText ?? null,
        featuredMode,
        input.featuredOfferIds ?? [],
        input.featuredLimit ?? 5,
        input.backgroundColor ?? null,
        input.textColor ?? null,
      ]
    );
    return mapBanner(result.rows[0]);
  }

  public async updateBanner(id: string, input: UpdateBannerInput): Promise<ConsumerBanner | null> {
    const result = await pool.query<BannerRow>(
      `UPDATE consumer_banners SET
         title              = COALESCE($2, title),
         subtitle           = CASE WHEN $3::BOOLEAN THEN $4 ELSE subtitle END,
         image_url          = CASE WHEN $5::BOOLEAN THEN $6 ELSE image_url END,
         cta_text           = CASE WHEN $7::BOOLEAN THEN $8 ELSE cta_text END,
         cta_url            = CASE WHEN $9::BOOLEAN THEN $10 ELSE cta_url END,
         placement          = COALESCE($11, placement),
         active_from        = CASE WHEN $12::BOOLEAN THEN $13::TIMESTAMPTZ ELSE active_from END,
         active_to          = CASE WHEN $14::BOOLEAN THEN $15::TIMESTAMPTZ ELSE active_to END,
         priority           = COALESCE($16, priority),
         is_active          = COALESCE($17, is_active),
         target_audience    = CASE WHEN $18::BOOLEAN THEN $19 ELSE target_audience END,
         banner_type        = COALESCE($20, banner_type),
         badge_text         = CASE WHEN $21::BOOLEAN THEN $22 ELSE badge_text END,
         featured_mode      = CASE WHEN $23::BOOLEAN THEN $24 ELSE featured_mode END,
         featured_offer_ids = CASE WHEN $25::BOOLEAN THEN $26::UUID[] ELSE featured_offer_ids END,
         featured_limit     = COALESCE($27, featured_limit),
         background_color   = CASE WHEN $28::BOOLEAN THEN $29 ELSE background_color END,
         text_color         = CASE WHEN $30::BOOLEAN THEN $31 ELSE text_color END,
         updated_at         = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        id,
        input.title ?? null,
        input.subtitle !== undefined,
        input.subtitle ?? null,
        input.imageUrl !== undefined,
        input.imageUrl ?? null,
        input.ctaText !== undefined,
        input.ctaText ?? null,
        input.ctaUrl !== undefined,
        input.ctaUrl ?? null,
        input.placement ?? null,
        input.activeFrom !== undefined,
        input.activeFrom ?? null,
        input.activeTo !== undefined,
        input.activeTo ?? null,
        input.priority ?? null,
        input.isActive ?? null,
        input.targetAudience !== undefined,
        input.targetAudience ?? null,
        input.bannerType ?? null,
        input.badgeText !== undefined,
        input.badgeText ?? null,
        input.featuredMode !== undefined,
        input.featuredMode ?? null,
        input.featuredOfferIds !== undefined,
        input.featuredOfferIds ?? [],
        input.featuredLimit ?? null,
        input.backgroundColor !== undefined,
        input.backgroundColor ?? null,
        input.textColor !== undefined,
        input.textColor ?? null,
      ]
    );
    return result.rows[0] ? mapBanner(result.rows[0]) : null;
  }

  public async deleteBanner(id: string): Promise<boolean> {
    const result = await pool.query(`DELETE FROM consumer_banners WHERE id = $1`, [id]);
    return (result.rowCount ?? 0) > 0;
  }

  public async getSubmitOfferPromptConfig(): Promise<SubmitOfferPromptConfig> {
    const result = await pool.query<PromptRow>(
      `SELECT enabled, threshold, threshold_metric, manual_traction_score,
              title, body, cta_text, cta_url, cooldown_days, updated_at
       FROM submit_offer_prompt_config
       WHERE id = 'default'`
    );
    if (!result.rows[0]) {
      throw new Error('submit_offer_prompt_config row missing — run migration 007');
    }
    return mapPrompt(result.rows[0]);
  }

  public async updateSubmitOfferPromptConfig(
    input: UpdateSubmitOfferPromptInput
  ): Promise<SubmitOfferPromptConfig> {
    const result = await pool.query<PromptRow>(
      `UPDATE submit_offer_prompt_config SET
         enabled               = COALESCE($1, enabled),
         threshold             = COALESCE($2, threshold),
         threshold_metric      = COALESCE($3, threshold_metric),
         manual_traction_score = COALESCE($4, manual_traction_score),
         title                 = COALESCE($5, title),
         body                  = COALESCE($6, body),
         cta_text              = COALESCE($7, cta_text),
         cta_url               = COALESCE($8, cta_url),
         cooldown_days         = CASE WHEN $9::BOOLEAN THEN $10 ELSE cooldown_days END,
         updated_at            = NOW()
       WHERE id = 'default'
       RETURNING enabled, threshold, threshold_metric, manual_traction_score,
                 title, body, cta_text, cta_url, cooldown_days, updated_at`,
      [
        input.enabled ?? null,
        input.threshold ?? null,
        input.thresholdMetric ?? null,
        input.manualTractionScore ?? null,
        input.title ?? null,
        input.body ?? null,
        input.ctaText ?? null,
        input.ctaUrl ?? null,
        input.cooldownDays !== undefined,
        input.cooldownDays ?? null,
      ]
    );
    if (!result.rows[0]) {
      throw new Error('submit_offer_prompt_config row missing — run migration 007');
    }
    return mapPrompt(result.rows[0]);
  }

  /** Published + unexpired (Asia/Colombo), same contract as consumer offer lists. */
  public async countPublishedUnexpiredOffers(): Promise<number> {
    const result = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::TEXT AS count
       FROM offers
       WHERE db_status = 'PUBLISHED'
         AND (valid_to IS NULL OR valid_to >= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Colombo')::date)`
    );
    return parseInt(result.rows[0]?.count ?? '0', 10);
  }
}

export const consumerEngagementRepository = new ConsumerEngagementRepository();
