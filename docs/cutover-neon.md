# Neon cutover: legacy → rewrite (lanka-offers)

**Project:** `lanka-offers` (`small-queen-93152447`)  
**Rule:** never apply rewrite DDL or ETL to **main** without explicit approval. Rehearse on a Neon **branch**.

## Why

Live main is still the legacy schema (`review_status`, `is_in_production`, `locations`).  
Admin API rewrite expects `db_status`, immutable `raw_offer`, `manual_override`, `pending_candidate`, and PostGIS `offer_branches`.

## Target model

| Concern | Legacy | Rewrite |
|---|---|---|
| Publish control | `review_status` + `is_in_production` + `status` | `db_status` (+ Stage 1 manual publish) |
| Evidence | flat columns | `raw_offer` JSONB (immutable) |
| Overrides | ad-hoc edits | `manual_override` / `pending_candidate` |
| Nearby geo | `locations` | `offer_branches` (GIST); never invent coords |
| Enums | unconstrained TEXT | CHECK constraints (migration 005) |

## Migrations (code)

| File | Role |
|---|---|
| `001_schema_migrations.sql` | Bookkeeping table |
| `002_legacy_quarantine.sql` | Move legacy tables to `legacy.*` |
| `003_rewrite_core.sql` | Rewrite `public.offers` (+ related) |
| `004_offer_branches_postgis.sql` | `offer_branches` + GIST |
| `005_enum_checks.sql` | Domain enum CHECKs |
| `006_legacy_cutover_helpers.sql` | Cutover helper views |
| `007_consumer_engagement.sql` | Banners + submit-offer prompt config (post-cutover safe) |

ETL: the one-shot `scripts/cutover-legacy-to-rewrite.ts` was removed after greenfield cleanup.
Historical migrations `002`/`006` remain for already-applied branches. Do **not** invent a new ETL against main.

## Branch rehearsal status (2026-11-26)

- Branch: `rewrite-cutover` (`br-curly-mountain-a1kdx352`)
- Verified: legacy 1277 offers / 2155 locations → rewrite 1277 offers / 1821 branches; `online_with_branches = 0`
- Main remains legacy (`raw_offer` absent, no `offer_branches`)

## Branch rehearsal steps

1. Create Neon branch `rewrite-cutover` from main (copies legacy data).
2. Point `DATABASE_URL_UNPOOLED` at the **branch** connection string.
3. Run migrations:
   ```bash
   npm run migrate
   ```
   Applies `001`–`007`: quarantine legacy → `legacy.*`, create rewrite `public.*`, enum CHECKs, cutover views, consumer engagement tables.
4. ~~Run ETL~~ — cutover ETL script removed; `rewrite-cutover` already rehearsed. Fresh ETL needs a new approved script.
5. Verify (examples):
   ```sql
   SELECT COUNT(*) FROM legacy.offers;
   SELECT COUNT(*) FROM public.offers;
   SELECT db_status, COUNT(*) FROM public.offers GROUP BY 1;
   SELECT COUNT(*) FROM public.offer_branches ob
     JOIN public.offers o ON o.id = ob.offer_id
     WHERE o.location_scope = 'ONLINE';  -- must be 0
   SELECT COUNT(*) FROM public.offers
     WHERE db_status = 'PUBLISHED'
       AND (valid_to IS NULL OR valid_to >= CURRENT_DATE);
   -- Engagement (007): tables exist + singleton prompt row
   SELECT to_regclass('public.consumer_banners') IS NOT NULL AS banners_ok;
   SELECT id, enabled, threshold FROM public.submit_offer_prompt_config WHERE id = 'default';
   ```
6. Leave **main** untouched. Dropping `legacy.*` is a later, approved step only.

## Mapping notes

- `is_in_production = true` AND `status = 'active'` → `db_status = 'PUBLISHED'` (preserves prior consumer visibility).
- Everything else defaults to `REVIEW_REQUIRED` / `APPROVED` / `EXPIRED` / `DISABLED` conservatively.
- `raw_offer` is a minimal JSON bag built from legacy columns (not a full scrape payload).
- Branch pins copy only successful lat/lng inside Sri Lanka bounds; skip ONLINE/`NONE` and island centroid.

## Rollback

Keep `legacy.*` tables. Rewrite `public.offers` can be truncated on the branch; recreate via ETL. Main is unaffected.

## Pre-cutover checklist (production)

Do **not** start this until explicitly approved. Code + docs only until then.

1. **Freeze writers** — disable scrapers/scheduler and any admin publish/merge that writes to main.
2. **Fresh branch from latest main** — create a new Neon branch (or reset rehearsal) so data matches live legacy.
3. **Point unpooled URL at the branch** — never at main for migrate/ETL.
4. **Re-run migrate** — `npm run migrate` on the branch only. ETL script is gone; do not apply rewrite DDL to main without approval.
5. **Verify counts**
   - `legacy.offers` count ≈ `public.offers` count (expect 1:1 after ETL).
   - `online_with_branches = 0` (ONLINE scope must not have `offer_branches` rows).
   - Published filter: `db_status = 'PUBLISHED'` and unexpired (`valid_to` null or ≥ Asia/Colombo today).
   - Spot-check nearby: public/geo paths read `offer_branches` with GIST, not inventing coords.
6. **Consumer query contract** — public list/detail helpers force `PUBLISHED` + unexpired; nearby uses `offer_branches`.
7. **Switch connection strings** — admin API + public API to rewrite DB only after verification.
8. **Monitor** — then, only with separate approval, drop `legacy` schema.

## Remaining cutover (after approval)

Follow the pre-cutover checklist above; keep main untouched until the switch is intentional and verified.

## System audit must-fix (addressed in working tree — re-verify on branch)

Do **not** treat these as done on Neon until a branch rehearsal confirms them against rewrite data.

| # | Item | Where |
|---|---|---|
| 1 | Safe web image URL resolver (relative + HTTPS; no throw on bad input) | `frontend/web` |
| 2 | Public API never returns `raw_offer`; mobile maps normalized fields | `backend-api`, `frontend/mobile` |
| 3 | Nearby response cache disabled (`NEARBY_RESPONSE_CACHE_ENABLED = false`) | `backend-api` |
| 4 | Admin `X-Admin-Token` / `ADMIN_ACCESS_TOKEN` (health + public engagement exempt) | `admin/api`, `admin/dashboard` |
| 5 | Immutable `raw_offer` (insert-only; rescrape → `pending_candidate`; review snapshots) | `admin/api` |

Deferred should-fix items live in issues / git history — do not reintroduce dated status reports under `docs/`.

## Full-stack branch rehearsal checklist (docs only — do not run against Neon main)

1. **Create a fresh Neon branch** from latest **main** (legacy copy). Never migrate main.
2. **Point both APIs at the branch**
   - Admin: `DATABASE_URL` / `DATABASE_URL_UNPOOLED` → branch.
   - Public `backend-api`: `DATABASE_PUBLIC_URL` → rewrite public role on the **same branch** (after migrations create the role / grants as documented for cutover).
3. **Migrate + ETL (admin/api only)** — `npm run migrate` then cutover ETL script. Confirm counts / `online_with_branches = 0` / engagement tables (steps above).
4. **Public API smoke** — list, detail, nearby against rewrite schema; responses must omit `raw_offer`; nearby reflects current DB visibility (no stale cache).
5. **Web image resolver** — offer cards/detail load relative and absolute HTTPS `image_url` values from the public API without client crashes.
6. **Admin token guard** — with `ADMIN_ACCESS_TOKEN` set (≥32 chars): unauthenticated mutation/sensitive GET → 403; only `GET /api/health` succeeds without token; dashboard sends `X-Admin-Token` from session storage. Consumer banners/prompt live on `backend-api`.
7. **Leave main untouched** — drop rehearsal branch when done; production switch only after explicit approval.
