/**
 * PGlite coverage for push notification CRUD + mock FCM send.
 */
import { RealPostgresHarness } from './support/real-postgres-harness';

let harness: RealPostgresHarness;
let poolAdapter: ReturnType<RealPostgresHarness['getPoolAdapter']>;

process.env.FIREBASE_ADMIN_MOCK = 'true';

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

import { pushNotificationsRepository } from '@/infrastructure/db/push-notifications.repository';
import { sendPushNotification } from '@/infrastructure/firebase/fcm-send.service';
import { uploadEngagementImage } from '@/infrastructure/firebase/storage-upload.service';

describe('push notifications (PGlite)', () => {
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

  it('creates draft and marks sent after mock FCM send', async () => {
    const created = await pushNotificationsRepository.create({
      title: 'Dining week',
      body: 'New dining offers near you',
      imageUrl: null,
      deepLink: '/offers?category=Dining',
      audienceType: 'all',
      audienceValues: [],
      status: 'draft',
      scheduledAt: null,
    });

    expect(created.status).toBe('draft');

    const locked = await pushNotificationsRepository.markSending(created.id);
    expect(locked?.status).toBe('sending');

    const result = await sendPushNotification(locked!);
    expect(result.success).toBe(true);

    const sent = await pushNotificationsRepository.markSent(created.id, result.messageId);
    expect(sent?.status).toBe('sent');
    expect(sent?.fcmMessageId).toContain(created.id);
  });

  it('lists due scheduled notifications', async () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    await pushNotificationsRepository.create({
      title: 'Scheduled',
      body: 'Due now',
      imageUrl: null,
      deepLink: null,
      audienceType: 'banks',
      audienceValues: ['hnb'],
      status: 'scheduled',
      scheduledAt: past,
    });

    const due = await pushNotificationsRepository.listDueScheduled();
    expect(due).toHaveLength(1);
    expect(due[0].title).toBe('Scheduled');
  });

  it('mock-uploads engagement images', async () => {
    const uploaded = await uploadEngagementImage({
      folder: 'banners',
      buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
      contentType: 'image/jpeg',
      originalName: 'hero.jpg',
    });
    expect(uploaded.imageUrl).toContain('/banners/');
    expect(uploaded.contentType).toBe('image/jpeg');
  });
});
