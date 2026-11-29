/**
 * Light PGlite coverage for banners + submit-offer prompt public logic.
 */
import { RealPostgresHarness } from './support/real-postgres-harness';
import {
  evaluateSubmitOfferPrompt,
  toPublicBanner,
} from '@/domain/consumer-engagement';

let harness: RealPostgresHarness;
let poolAdapter: ReturnType<RealPostgresHarness['getPoolAdapter']>;

jest.mock('../../src/infrastructure/db/db-client', () => {
  return {
    get pool() {
      return poolAdapter;
    },
    query: (sql: string, params?: unknown[]) => poolAdapter.query(sql, params),
    getClient: () => poolAdapter.connect(),
    closePool: async () => {},
  };
});

import { consumerEngagementRepository } from '@/infrastructure/db/consumer-engagement.repository';

describe('consumer engagement (PGlite)', () => {
  beforeAll(async () => {
    harness = new RealPostgresHarness();
    poolAdapter = harness.getPoolAdapter();
    await harness.initSchema();
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await harness.cleanAllTables();
  });

  it('keeps inactive banners off the public list until activated in-window', async () => {
    const created = await consumerEngagementRepository.createBanner({
      title: 'Hero promo',
      placement: 'homepage-hero',
      priority: 10,
      isActive: false,
      subtitle: null,
      imageUrl: null,
      ctaText: null,
      ctaUrl: null,
      targetAudience: null,
    });

    expect(created.isActive).toBe(false);
    let publicItems = await consumerEngagementRepository.listActivePublicBanners('homepage-hero');
    expect(publicItems).toHaveLength(0);

    await consumerEngagementRepository.updateBanner(created.id, { isActive: true });
    publicItems = await consumerEngagementRepository.listActivePublicBanners('homepage-hero');
    expect(publicItems).toHaveLength(1);
    expect(toPublicBanner(publicItems[0]).title).toBe('Hero promo');
    expect(toPublicBanner(publicItems[0])).not.toHaveProperty('isActive');
  });

  it('excludes banners outside the active date window', async () => {
    const pastFrom = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const pastTo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    await consumerEngagementRepository.createBanner({
      title: 'Expired banner',
      placement: 'top-bar',
      isActive: true,
      activeFrom: pastFrom,
      activeTo: pastTo,
      priority: 1,
      subtitle: null,
      imageUrl: null,
      ctaText: null,
      ctaUrl: null,
      targetAudience: null,
    });

    const items = await consumerEngagementRepository.listActivePublicBanners('top-bar');
    expect(items).toHaveLength(0);
  });

  it('submit-offer prompt show is false by default and true when enabled + threshold met', async () => {
    const config = await consumerEngagementRepository.getSubmitOfferPromptConfig();
    expect(config.enabled).toBe(false);
    expect(config.threshold).toBe(100_000);

    let published = await consumerEngagementRepository.countPublishedUnexpiredOffers();
    expect(evaluateSubmitOfferPrompt(config, published).show).toBe(false);

    await poolAdapter.query(
      `INSERT INTO offers (
         id, unique_id, bank, title, raw_offer, db_status, change_status, valid_to
       ) VALUES (
         gen_random_uuid(), 'eng-pub-1', 'hnb', 'Published offer',
         '{}'::jsonb, 'PUBLISHED', 'UNCHANGED', NULL
       )`
    );
    published = await consumerEngagementRepository.countPublishedUnexpiredOffers();
    expect(published).toBe(1);

    const enabled = await consumerEngagementRepository.updateSubmitOfferPromptConfig({
      enabled: true,
      threshold: 1,
      thresholdMetric: 'published_offer_count',
    });
    expect(evaluateSubmitOfferPrompt(enabled, published).show).toBe(true);

    const stillHigh = await consumerEngagementRepository.updateSubmitOfferPromptConfig({
      threshold: 50,
    });
    expect(evaluateSubmitOfferPrompt(stillHigh, published).show).toBe(false);
  });
});
