# Consumer engagement: banners + feedback prompt

Stage 1 stays clean by default: no banners are active, and the feedback prompt is **disabled** with a **high threshold** (`100000`). Flip flags via admin API when traction justifies it — no code deploy required.

The floating “vote” drawer collects **in-app questionnaire answers** (`POST /api/feedback`). It does **not** open the Play Store.

Shape is Firebase-friendly (flat JSON). Web/mobile can later mirror the same keys in Remote Config / Firestore if desired.

## Admin API (mutations = network guard)

Base: admin API (port 3002 by default).

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/banners` | List banners (`?placement=&includeInactive=false`) |
| `POST` | `/api/banners` | Create (defaults `isActive: false`, `bannerType: PROMOTIONAL`) |
| `PATCH` | `/api/banners/:id` | Update fields |
| `DELETE` | `/api/banners/:id` | Delete |

Banner types (homepage hero carousel):

| `bannerType` | Behaviour |
|---|---|
| `PROMOTIONAL` | Image + title/subtitle/CTA (optional `badgeText`) |
| `FEATURED_OFFERS` | Requires `featuredMode`: `MANUAL` (ordered `featuredOfferIds`), `HIGHEST_DISCOUNT`, or `RECENTLY_PUBLISHED`. Public API resolves up to `featuredLimit` (1–5) published unexpired offers. |

Display order = `priority` ASC. Optional `activeFrom` / `activeTo` for seasonal windows.
| `GET` | `/api/submit-offer-prompt` | Read config + current published count |
| `PATCH` | `/api/submit-offer-prompt` | Update config (copy only; CTA URL is ignored by clients) |
| `GET` | `/api/feedback` | List anonymous feedback responses |

Placements: `homepage-hero`, `top-bar`, `mobile-drawer`, `offers-list`, `offer-detail`.

`imageUrl` is a string only (external URL or existing image pipeline). No image hosting in this feature.

### Turn on feedback prompt later

```http
PATCH /api/submit-offer-prompt
Content-Type: application/json

{
  "enabled": true,
  "threshold": 5000,
  "thresholdMetric": "published_offer_count",
  "title": "Help us improve Lanka Offers",
  "body": "Answer a few quick questions — your feedback shapes what we build next.",
  "ctaText": "Share feedback",
  "ctaUrl": "",
  "cooldownDays": 14
}
```

Or use a manual score (ignore offer counts):

```json
{
  "enabled": true,
  "thresholdMetric": "manual_traction_score",
  "manualTractionScore": 1,
  "threshold": 1
}
```

## Public API (unauthenticated, cacheable)

Consumer reads are **only** on `backend-api` (not admin-api):

| Method | Path | Returns |
|---|---|---|
| `GET` | `/api/banners/active?placement=homepage-hero` | `{ items, total }` — active + in date window, priority ASC; FEATURED_OFFERS include resolved `offers[]` |
| `GET` | `/api/notifications` | recent sent notifications |
| `POST` | `/api/devices/register` | upsert anonymous FCM token |
| `GET` | `/api/submit-offer-prompt` | `{ show, title, body, ctaText, ctaUrl: '', cooldownDays, mode: 'feedback', questions: […] }` |
| `GET` | `/api/feedback/questions` | Fixed questionnaire definition |
| `POST` | `/api/feedback` | `{ answers, source?, locale? }` → stores row (public role: INSERT only) |

Admin-api no longer mounts `/api/public/*` engagement GETs.

`Cache-Control` on banner reads: `public, max-age=60, stale-while-revalidate=120` (public API).

Feedback prompt `show` is true only when `enabled` **and** current metric ≥ `threshold`.
Published count uses `db_status = 'PUBLISHED'` and unexpired (Asia/Colombo).
Public responses always include `mode: 'feedback'` and the fixed `questions` list; `ctaUrl` is cleared.

**Banner image upload (admin):** `POST /api/banners/upload-image` (multipart field `image`) → storage → `{ imageUrl }`.

## Web (Next.js) / mobile (Flutter)

**Banners:** call public API `GET /api/banners/active`. Postgres is the source of truth (admin CRUD). Firebase Remote Config remains an optional mirror — see [`firebase/README.md`](../../../firebase/README.md).

**Feedback prompt:** call public API `GET /api/submit-offer-prompt`. Do not call admin `/api/public/*`.

1. On load, fetch active banners from the public API. Prefer empty UI when `items` is empty.
2. If `show === true`, present a drawer / bottom sheet with `questions`. Honor `cooldownDays` with local storage (no accounts).
3. Submit answers via `POST /api/feedback`. Do **not** open Play Store or any external `ctaUrl`.

Push notifications: see [`notifications.md`](./notifications.md).

## Schema

Migration `007_consumer_engagement.sql` → tables `consumer_banners`, `submit_offer_prompt_config`.
Migration `012_consumer_feedback.sql` → `consumer_feedback_responses` (+ prompt copy reset).
Also reflected in `schema.sql` for PGlite / clean init.

Do **not** apply to Neon main without approval; use a branch or local DB.
