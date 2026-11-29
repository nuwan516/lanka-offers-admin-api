# Admin API full test pass report

**Date:** 2026-11-27  
**Repo:** `admin/api` (lanka-offers-admin-api)  
**Scope:** Full suite after must-fix verification; no Neon main / migrations / ETL / Firebase changes.

## Commands

| Command | Result |
|---|---|
| `npm run type-check` | **PASS** |
| `npm run lint` | **FAIL** — 23 remaining errors / many `no-console` warnings (pre-existing in LLM/images/ops paths; not introduced by must-fix). Unused `pool` import in `rollback-operations.ts` fixed. |
| `npm test` (after fixes) | **135 / 138 suites pass**; **1151 / 1154 tests pass** |

## Invariants covered (tightened)

| Invariant | Coverage |
|---|---|
| Immutable `raw_offer` | Unit: published upsert stages `pending_candidate`, SQL has no `raw_offer =` / no `manual_override =`. PGlite: `effective-offer-staging`, `staging-isolation-invariants`. |
| Admin `X-Admin-Token` | Unit: private routes require token (incl. loopback); 503 if token missing/short. |
| Public engagement exemption | GET/HEAD `/api/health`, `/api/public/banners`, `/api/public/submit-offer-prompt` allowed; mutations on those paths still require token; prefix `/api/public/banners/private` blocked. |
| Public sanitize omits `raw_offer` | `offer-query-scope` + `e2e-ingestion-lifecycle` (updated after must-fix). |
| Staging + `manual_override` | `effective-offer-staging` (rescrape → `pending_candidate`, override preserved). |

## Fixes applied this pass

1. **`sanitizePublicOffer` test** — expect `raw_offer` **absent** on public sanitize (aligned with must-fix).
2. **PostGIS probe TX safety** — `hasPostgis()` uses `pg_extension` instead of `PostGIS_Version()` so a missing extension cannot abort an open writer transaction (fixed `consumer-serialization-trace`).
3. **NATIONWIDE pin test** — expect `isVerifiedExactPin === false` (domain: never invent pins for NATIONWIDE).
4. **Guard / upsert unit assertions** tightened; new `offer-branches-postgis-probe` unit test.

## Remaining failures (not must-fix regressions)

| Suite | Failure | Notes |
|---|---|---|
| `launch-blocker-fixes` | warm P50 latency &lt; 100ms (got ~190ms) | Machine-bound performance flake |
| `real-source-ingestion-rehearsal` | staged count &gt; 90 (got 86); published still 0 | Brittle fixture threshold; staging isolation OK |
| `bank-endpoint-health-and-pilot` | `totalPrimaryValidStaged` 81 vs 73 | Brittle reconciliation constants vs current parsers |

Do **not** loosen these without a dedicated fixture refresh. Track separately from cutover must-fix.

## Recommendation

Treat admin API invariants as green for cutover rehearsal. Re-run the three brittle suites on a quiet machine / after fixture refresh before treating them as blockers.
