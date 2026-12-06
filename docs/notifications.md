# Push notifications (privacy-first)

Anonymous FCM tokens + topic targeting. No user accounts.

## Tables (migration 008)

- `push_notifications` — campaign rows (`draft` / `scheduled` / `sending` / `sent` / `failed` / `cancelled`)
- `device_tokens` — FCM token, platform, topics
- `notification_reads` — `(device_token_id, notification_id)` unread state

## Admin API (mutations = network guard)

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/notifications` | List campaigns |
| `POST` | `/api/notifications` | Create draft or scheduled |
| `GET/PATCH/DELETE` | `/api/notifications/:id` | Read / update / delete |
| `POST` | `/api/notifications/:id/send` | Send now via FCM |
| `POST` | `/api/notifications/upload-image` | Multipart → configured image storage backend |

Audience: `all` | `banks` | `categories` (+ `audienceValues`).

Topics: `audience_all`, `bank_<code>`, `category_<slug>`.

## Public API (backend-api)

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/notifications` | Recent `sent` (+ optional `X-Device-Token` for read state) |
| `POST` | `/api/notifications/:id/read` | Mark read |
| `POST` | `/api/devices/register` | Upsert anonymous FCM token |

## Upload storage backend (admin-api)

Image uploads use a strategy selected by:

```
ENGAGEMENT_IMAGE_STORAGE_BACKEND=neon # or firebase (paid Storage)
```

### Firebase storage strategy env

```
FIREBASE_PROJECT_ID=lanka-offers
FIREBASE_STORAGE_BUCKET=lanka-offers.firebasestorage.app
FIREBASE_SERVICE_ACCOUNT_JSON={"type":"service_account",...}
# or GOOGLE_APPLICATION_CREDENTIALS=/path/to/sa.json
```

### Neon object storage strategy env

```
NEON_STORAGE_ENDPOINT=https://<branch>.storage.<region>.aws.neon.tech
NEON_STORAGE_REGION=ap-southeast-1
NEON_STORAGE_ACCESS_KEY_ID=<access-key>
NEON_STORAGE_SECRET_ACCESS_KEY=<secret-key>
NEON_STORAGE_BUCKET_BANNERS=banners
NEON_STORAGE_BUCKET_NOTIFICATIONS=notifications
# Optional override for client URL building
NEON_STORAGE_PUBLIC_BASE_URL=https://<branch>.storage.<region>.aws.neon.tech
```

## Firebase FCM env (admin-api)

```
FIREBASE_PROJECT_ID=lanka-offers
FIREBASE_SERVICE_ACCOUNT_JSON={"type":"service_account",...}
# or GOOGLE_APPLICATION_CREDENTIALS=/path/to/sa.json
ENABLE_NOTIFICATION_SCHEDULER=true   # optional due-scheduled poller
FIREBASE_ADMIN_MOCK=true             # local/tests without credentials
```

Do not apply migration 008 to production Neon without explicit approval.
