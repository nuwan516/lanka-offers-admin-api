import {
  DEFAULT_SUBMIT_OFFER_THRESHOLD,
  evaluateSubmitOfferPrompt,
  parseBannerPlacement,
  resolveSubmitOfferMetricValue,
  toPublicBanner,
  type ConsumerBanner,
  type SubmitOfferPromptConfig,
} from '@/domain/consumer-engagement';

function baseConfig(
  overrides: Partial<SubmitOfferPromptConfig> = {}
): SubmitOfferPromptConfig {
  return {
    enabled: false,
    threshold: DEFAULT_SUBMIT_OFFER_THRESHOLD,
    thresholdMetric: 'published_offer_count',
    manualTractionScore: 0,
    title: 'Promote your offer with us',
    body: 'Body copy',
    ctaText: 'Submit your offer',
    ctaUrl: 'https://example.com/submit',
    cooldownDays: 14,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('evaluateSubmitOfferPrompt', () => {
  it('defaults to show=false when disabled even if metric exceeds threshold', () => {
    const result = evaluateSubmitOfferPrompt(
      baseConfig({ enabled: false, threshold: 10 }),
      50_000
    );
    expect(result.show).toBe(false);
    expect(result.currentValue).toBe(50_000);
    expect(result.threshold).toBe(10);
  });

  it('show=false when enabled but published count is below threshold', () => {
    const result = evaluateSubmitOfferPrompt(
      baseConfig({ enabled: true, threshold: 1000 }),
      999
    );
    expect(result.show).toBe(false);
  });

  it('show=true when enabled and published count meets threshold', () => {
    const result = evaluateSubmitOfferPrompt(
      baseConfig({ enabled: true, threshold: 1000 }),
      1000
    );
    expect(result.show).toBe(true);
    expect(result.title).toBe('Promote your offer with us');
    // Feedback is always in-app; Play Store / external CTA URLs are cleared.
    expect(result.ctaUrl).toBe('');
    expect(result.cooldownDays).toBe(14);
  });

  it('does not hard-code 10k — high default threshold keeps Stage 1 quiet', () => {
    expect(DEFAULT_SUBMIT_OFFER_THRESHOLD).toBeGreaterThan(10_000);
    const result = evaluateSubmitOfferPrompt(baseConfig({ enabled: true }), 10_000);
    expect(result.show).toBe(false);
  });

  it('uses manual_traction_score when configured', () => {
    const config = baseConfig({
      enabled: true,
      thresholdMetric: 'manual_traction_score',
      manualTractionScore: 5,
      threshold: 5,
    });
    expect(resolveSubmitOfferMetricValue(config, 999_999)).toBe(5);
    expect(evaluateSubmitOfferPrompt(config, 0).show).toBe(true);
    expect(
      evaluateSubmitOfferPrompt({ ...config, manualTractionScore: 4 }, 0).show
    ).toBe(false);
  });
});

describe('parseBannerPlacement', () => {
  it('accepts canonical placements and empty query', () => {
    expect(parseBannerPlacement(undefined)).toEqual({ ok: true, placement: undefined });
    expect(parseBannerPlacement('homepage-hero')).toEqual({
      ok: true,
      placement: 'homepage-hero',
    });
  });

  it('rejects unknown placements', () => {
    const result = parseBannerPlacement('sidebar');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('homepage-hero');
  });
});

describe('toPublicBanner', () => {
  it('strips admin-only timing fields for the public payload', () => {
    const banner: ConsumerBanner = {
      id: 'b1',
      title: 'Hero',
      subtitle: 'Sub',
      imageUrl: 'https://cdn.example/banner.jpg',
      ctaText: 'Learn more',
      ctaUrl: 'https://example.com',
      placement: 'homepage-hero',
      activeFrom: '2026-01-01T00:00:00.000Z',
      activeTo: null,
      priority: 10,
      isActive: true,
      targetAudience: null,
      bannerType: 'PROMOTIONAL',
      badgeText: 'Up to 50% OFF',
      featuredMode: null,
      featuredOfferIds: [],
      featuredLimit: 5,
      backgroundColor: null,
      textColor: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
    };
    expect(toPublicBanner(banner)).toEqual({
      id: 'b1',
      title: 'Hero',
      subtitle: 'Sub',
      imageUrl: 'https://cdn.example/banner.jpg',
      ctaText: 'Learn more',
      ctaUrl: 'https://example.com',
      placement: 'homepage-hero',
      priority: 10,
      targetAudience: null,
      bannerType: 'PROMOTIONAL',
      badgeText: 'Up to 50% OFF',
      featuredMode: null,
      featuredLimit: 5,
      backgroundColor: null,
      textColor: null,
    });
  });
});
