import { pushNotificationsRepository } from '@/infrastructure/db/push-notifications.repository';
import { sendPushNotification } from '@/infrastructure/firebase/fcm-send.service';

/**
 * Lightweight poller for due scheduled push notifications.
 * Mirrors scraper-scheduler interval style; disabled unless ENABLE_NOTIFICATION_SCHEDULER=true.
 */
class NotificationSchedulerService {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  public start(): void {
    if (process.env.ENABLE_NOTIFICATION_SCHEDULER !== 'true') {
      console.log('[Notifications] Scheduler disabled (set ENABLE_NOTIFICATION_SCHEDULER=true to enable).');
      return;
    }
    if (this.timer) return;
    const intervalMs = Number(process.env.NOTIFICATION_SCHEDULER_INTERVAL_MS ?? 60_000);
    console.log(`[Notifications] Scheduler enabled (every ${intervalMs}ms).`);
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref();
    void this.tick();
  }

  public shutdown(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let sent = 0;
    try {
      const due = await pushNotificationsRepository.listDueScheduled();
      for (const item of due) {
        const locked = await pushNotificationsRepository.markSending(item.id);
        if (!locked) continue;
        const result = await sendPushNotification(locked);
        if (result.success) {
          await pushNotificationsRepository.markSent(item.id, result.messageId);
          sent += 1;
        } else {
          await pushNotificationsRepository.markFailed(
            item.id,
            result.errorMessage ?? 'FCM send failed'
          );
        }
      }
    } catch (err) {
      console.warn('[Notifications] Scheduler tick error:', err);
    } finally {
      this.running = false;
    }
    return sent;
  }
}

export const notificationScheduler = new NotificationSchedulerService();
