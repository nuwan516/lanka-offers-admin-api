import {
  canSendNotification,
  topicsForAudience,
} from '@/domain/push-notifications';

describe('push-notifications domain', () => {
  it('maps audience to FCM topics', () => {
    expect(topicsForAudience('all', [])).toEqual(['audience_all']);
    expect(topicsForAudience('banks', ['HNB', 'boc'])).toEqual(['bank_hnb', 'bank_boc']);
    expect(topicsForAudience('categories', ['Dining'])).toEqual(['category_dining']);
  });

  it('allows send only from draft/scheduled/failed', () => {
    expect(canSendNotification('draft')).toBe(true);
    expect(canSendNotification('scheduled')).toBe(true);
    expect(canSendNotification('failed')).toBe(true);
    expect(canSendNotification('sent')).toBe(false);
    expect(canSendNotification('sending')).toBe(false);
    expect(canSendNotification('cancelled')).toBe(false);
  });
});
