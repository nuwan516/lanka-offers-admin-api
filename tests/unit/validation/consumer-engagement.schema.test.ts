import { DEFAULT_SUBMIT_OFFER_THRESHOLD } from '@/domain/consumer-engagement';
import {
  CreateBannerSchema,
  DEFAULT_SUBMIT_OFFER_PROMPT_SEED,
  UpdateBannerSchema,
  UpdateSubmitOfferPromptSchema,
} from '@/validation/schemas/consumer-engagement.schema';

describe('consumer engagement schemas', () => {
  it('seed defaults match Stage-1 SQL (disabled + high threshold, not 10k)', () => {
    expect(DEFAULT_SUBMIT_OFFER_PROMPT_SEED.enabled).toBe(false);
    expect(DEFAULT_SUBMIT_OFFER_PROMPT_SEED.threshold).toBe(DEFAULT_SUBMIT_OFFER_THRESHOLD);
    expect(DEFAULT_SUBMIT_OFFER_PROMPT_SEED.threshold).toBe(100_000);
    expect(DEFAULT_SUBMIT_OFFER_PROMPT_SEED.thresholdMetric).toBe('published_offer_count');
    expect(DEFAULT_SUBMIT_OFFER_PROMPT_SEED.manualTractionScore).toBe(0);
    expect(DEFAULT_SUBMIT_OFFER_PROMPT_SEED.ctaUrl).toBe('');
    expect(DEFAULT_SUBMIT_OFFER_PROMPT_SEED.cooldownDays).toBeNull();
  });

  it('creates banners inactive by default', () => {
    const parsed = CreateBannerSchema.parse({
      title: 'Summer deals',
      placement: 'homepage-hero',
    });
    expect(parsed.isActive).toBe(false);
    expect(parsed.priority).toBe(100);
    expect(parsed.bannerType).toBe('PROMOTIONAL');
  });

  it('requires featuredMode for FEATURED_OFFERS', () => {
    expect(
      CreateBannerSchema.safeParse({
        title: 'Top deals',
        placement: 'homepage-hero',
        bannerType: 'FEATURED_OFFERS',
      }).success
    ).toBe(false);
    const ok = CreateBannerSchema.parse({
      title: 'Top deals',
      placement: 'homepage-hero',
      bannerType: 'FEATURED_OFFERS',
      featuredMode: 'HIGHEST_DISCOUNT',
      featuredLimit: 3,
    });
    expect(ok.featuredMode).toBe('HIGHEST_DISCOUNT');
    expect(ok.featuredLimit).toBe(3);
  });

  it('rejects unknown placements', () => {
    expect(
      CreateBannerSchema.safeParse({ title: 'x', placement: 'sidebar' }).success
    ).toBe(false);
  });

  it('empty PATCH body does not invent default priority/isActive', () => {
    const parsed = UpdateBannerSchema.parse({});
    expect(parsed).toEqual({});
  });

  it('accepts threshold updates without hard-coding 10k', () => {
    const parsed = UpdateSubmitOfferPromptSchema.parse({
      enabled: true,
      threshold: 2500,
      thresholdMetric: 'published_offer_count',
    });
    expect(parsed.threshold).toBe(2500);
  });
});
