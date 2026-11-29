# Consumer engagement: banners + submit-offer prompt

Stage 1 stays clean by default: no banners are active, and the submit-offer prompt is **disabled** with a **high threshold** (`100000`). Flip flags via admin API when traction justifies it — no code deploy required.

Shape is Firebase-friendly (flat JSON). Web/mobile can later mirror the same keys in Remote Config / Firestore if desired.

## Admin API (mutations = network guard)

Base: admin API (port 3002 by default).

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/banners` | List banners (`?placement=&includeInactive=false`) |
| `POST` | `/api/banners` | Create (defaults `isActive: false`) |
| `PATCH` | `/api/banners/:id` | Update fields |
| `DELETE` | `/api/banners/:id` | Delete |
| `GET` | `/api/submit-offer-prompt` | Read config + current published count |
| `PATCH` | `/api/submit-offer-prompt` | Update config |

Placements: `homepage-hero`, `top-bar`, `mobile-drawer`, `offers-list`, `offer-detail`.

`imageUrl` is a string only (external URL or existing image pipeline). No image hosting in this feature.

### Turn on submit-offer prompt later

```http
PATCH /api/submit-offer-prompt
Content-Type: application/json

{
  "enabled": true,
  "threshold": 5000,
  "thresholdMetric": "published_offer_count",
  "title": "Promote your offer with us",
  "body": "…",
  "ctaText": "Submit your offer",
  "ctaUrl": "https://forms.example/submit-offer",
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

**Preferred (public consumer API / `backend-api`):**

| Method | Path | Returns |
|---|---|---|
| `GET` | `/api/banners/active?placement=homepage-hero` | `{ items, total }` — active + in date window, priority ASC |

**Still available on admin (backward compatible):**

| Method | Path | Returns |
|---|---|---|
| `GET` | `/api/public/banners?placement=homepage-hero` | `{ items, total }` |
| `GET` | `/api/public/submit-offer-prompt` | `{ show, title, body, ctaText, ctaUrl, cooldownDays, … }` |

`Cache-Control: public, max-age=60, stale-while-revalidate=120`.

`show` is true only when `enabled` **and** current metric ≥ `threshold`.
Published count uses `db_status = 'PUBLISHED'` and unexpired (Asia/Colombo), same as consumer offer lists.

**Banner image upload (admin):** `POST /api/banners/upload-image` (multipart field `image`) → Firebase Storage → `{ imageUrl }`.

## Web (Next.js) / mobile (Flutter)

**Banners (preferred):** call public API `GET /api/banners/active`. Postgres is the source of truth (admin CRUD). Firebase Remote Config remains an optional mirror — see [`firebase/README.md`](../../../firebase/README.md).

**Submit-offer prompt:** keep calling admin `GET /api/public/submit-offer-prompt` when you need server-side published-count gating.

1. On load, fetch active banners from the public API. Prefer empty UI when `items` is empty.
2. If `show === true` for submit-offer, present a drawer / bottom sheet. Honor `cooldownDays` with local storage (no accounts).
3. CTA opens `ctaUrl`. No business registration flow in Stage 1.

Push notifications: see [`notifications.md`](./notifications.md).

## Schema

Migration `007_consumer_engagement.sql` → tables `consumer_banners`, `submit_offer_prompt_config`.
Also reflected in `schema.sql` for PGlite / clean init.

Do **not** apply to Neon main without approval; use a branch or local DB.
