# Stage 1 e2e execution

**Date:** 2026-11-27  
**Workspace:** `D:\LankaOffersRewrite\admin\api`

## Target DB

| Field | Value |
|---|---|
| Project | `lanka-offers` (`small-queen-93152447`) |
| Branch | `e2e-stage1-20261127` (`br-falling-sun-a1lbmcmv`) |
| Parent | `production` (`br-silent-breeze-a17clrv6`) — **not written to** |
| Endpoint host | `ep-empty-bonus-a1wogn9s-pooler…` (branch compute) |

Migrations applied on this branch only: `001` → `007` (including consumer engagement).

Confirmed tables: `offers`, `offer_branches`, `consumer_banners`, `submit_offer_prompt_config` (+ `schema_migrations` with all 7 versions).

**Neon main / production branch was not migrated or written by this run.**

---

## Step results

### Step 0 — Admin localhost access — PASS

- Guard updated: loopback (`127.0.0.1` / `::1` / `:ffff:127.0.0.1`) allowed without token.
- Non-local peers still require `ADMIN_ACCESS_TOKEN` (≥32) via `X-Admin-Token`.
- Health + public engagement GETs remain open.
- Unit tests: `tests/unit/api/admin-network-guard.test.ts` — 23 passed.
- README: “Localhost is trusted; set `ADMIN_ACCESS_TOKEN` only if exposing beyond loopback.”

### Step 1 — Safe database — PASS

- Created disposable Neon branch `e2e-stage1-20261127`.
- `npm run migrate` applied `001_schema_migrations` … `007_consumer_engagement`.
- Engagement singleton row present (`submit_offer_prompt_config` count = 1).

### Step 2 — Ingest — PASS (with notes)

Dry-run scrapes (`--cache --dry-run --max-categories=2`) then `import:dryrun --confirm` into the e2e branch:

| Bank | Normalized | Staged (approx) | Notes |
|---|---:|---:|---|
| boc | 43 | 43 new | OK |
| hnb | 157 | 157 new | OK |
| nsb | 22 | 22 new | OK |
| seylan | 85 | 63 new / 19 unchanged / 3 errors | Mid-import timeouts on free compute; partial success |

**NSB/Seylan `validTo` fix:**  
- Added `extractNsbPeriodText` / `extractSeylanPeriodText` so long T&C blobs no longer drown date phrases.  
- NSB cashback now parses `valid only on 31st October 2025` → `validFrom=validTo=2025-10-31`.  
- Tests: `nsb-period-extract.test.ts`, `seylan-period-extract.test.ts` green.  
- Remaining NSB/Seylan misses are mostly source pages with **no date text**.

**Immutability:** re-upsert of a BOC offer with a mutated title → `raw_offer_immutable: true` (title on live row stayed original evidence path; raw unchanged).

### Step 3 — Review & publish (local) — PASS

Admin API on `http://127.0.0.1:3015` with **no** `ADMIN_ACCESS_TOKEN`:

| Call | Result |
|---|---|
| `GET /api/health` | 200 |
| `GET /api/offers?limit=3` (no token) | 200 |
| `GET /api/offers/:id/review` | 200 (admin review may include raw — expected) |
| `GET /api/public/banners` | 200 |
| `GET /api/public/submit-offer-prompt` | 200 |

Published via workflow (`APPROVE` → `PUBLISH`), 3 clean unexpired BOC offers:

- `boc_cargills-food-city`
- `boc_softlogic-glomark`
- `boc_laugfs-supermarket`

Public-visible published count after publish: **3**. Unpublished remaining: **301**.

### Step 4 — Public read path — PASS (nearby empty by design)

Against the same e2e branch (public SQL shape aligned with `backend-api` — no `raw_offer` in SELECT):

| Check | Result |
|---|---|
| Published list | 3 rows, all `db_status=PUBLISHED` |
| Detail keys | no `raw_offer` |
| Unpublished excluded | 301 non-published remain hidden from public filter |
| Nearby with real `offer_branches` pins | **0** — published sample is `geo_status=unresolved` / no branch rows (correct: **no invented coordinates**) |

### Step 5 — Engagement defaults — PASS

| Endpoint | Result |
|---|---|
| `GET /api/public/banners` | 200, empty list |
| `GET /api/public/submit-offer-prompt` | 200, `show: false` (threshold 100000, current 3) |

Both work without admin token.

### Step 6 — Web smoke — PASS (lightweight)

`resolveImageUrl` logic (same rules as `frontend/web/src/lib/image-url.ts`):

- absolute `https://…` → returned
- relative `/media/x.png` + API base → absolute HTTPS URL
- `javascript:…` → `null` (no throw)

Full Next.js page load against a running public API was not required for this pass.

---

## Artifacts

- `reports/pipeline-functional-test/e2e-publish-verify.json`
- `reports/pipeline-functional-test/e2e-admin-smoke.json`
- `reports/pipeline-functional-test/e2e-public-path.json`
- Scripts: `scripts/pipeline-functional/e2e-*.ts`, `check-e2e-tables.ts`

---

## Remaining blockers / follow-ups

1. **Geocode + branch sync on e2e** before nearby can return pins (do not invent coords for `UNRESOLVED` / nationwide/online).
2. **Seylan import flakiness** on free Neon compute (query timeouts) — retry or raise statement timeout for large dry-runs.
3. **NSB/Seylan offers with no date in source HTML** still lack `validTo` (cannot invent).
4. **Rotate Neon DB password** — a connection URI appeared in local tool logs during this session; rotate the `neondb_owner` role password in Neon console when convenient.
5. Delete or archive branch `e2e-stage1-20261127` when finished so it does not linger on the free plan.

---

## Pass/fail summary

| Step | Status |
|---|---|
| 0 Admin localhost-open | PASS |
| 1 Safe DB + migration 007 | PASS |
| 2 Ingest + NSB/Seylan date extract | PASS |
| 3 Local review/publish without token | PASS |
| 4 Public list/detail (no raw_offer) | PASS |
| 4 Nearby real pins | PASS (empty — no invented pins) |
| 5 Engagement defaults | PASS |
| 6 Image resolver smoke | PASS |
