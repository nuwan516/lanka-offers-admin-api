# Pipeline functional test

**Date:** 2026-11-27  
**Isolation:** `--cache --dry-run` scrapes (no DB writes), offline fixtures/probes, local API smoke against Neon **read** paths only (`AUTO_MIGRATE` off, scheduler paused, expiry reconciliation off).  
**Artifacts:** `reports/pipeline-functional-test/` (`probe-results.json`, `fresh-dryrun-manifests.json`, `fresh-rule-validation.json`, `geo-date-extras.json`, `api-smoke.json`, `limited-scrape-summary.json`, `selftest-deepseek.json`)

## Verdict

Core scrape → parse → date → location-scope → rule-validation path works for all 10 banks on cached HTML. Field coverage is strong for title/merchant/discount. Remaining weak spots after fixes: **NSB/Seylan missing `validTo`**, **migration 007** for engagement tables, and **stale/expired fixtures**.

**Hands-on DeepSeek self-test (not unit tests):** 8 live LLM validations completed with `LLM_PRIMARY_PROVIDER=deepseek`. Scores 58–78; model correctly flagged hallucinations (fake addresses, invented validity, malformed card fields). Content-hash reuse path verified (`reuseOk: true`).

### Fixes applied (2026-11-27 follow-up)

| Issue | Fix |
|---|---|
| `GET /api/offers` → `could not determine data type of parameter $1` | Cast `LIMIT`/`OFFSET` as `::int`; admin API defaults `scope=admin` |
| DFCC `cardType` / `includedCards` = `"25%"` | Sanitize discount badges; fall back to Credit/Debit keywords |
| DFCC empty location | Venue hint from merchant name (e.g. mall suffix) without inventing address pins |
| HNB T&C prose in `addresses` | AddressEngine noise rejects Conditions/Eligibility/holders-of-card blocks |
| Synthetic `Merchant, Sri Lanka` (Peoples/NDB/HNB/BOC) | Bank parsers set `fallbackToMerchant: false` |
| PABC marketing sentence as merchant/title | Detect bank-wide installment copy → merchant `Pan Asia Bank` |
| Ad-hoc scripts sprawl | Moved to `scripts/pipeline-functional/` (+ README) |

Re-verified: focused unit tests green; live `GET /api/offers?limit=3` returns 200 (`total=2224`).

---

## 1. Scrapers & parsers (all banks)

Limited run: `npm run scrape -- --bank=<bank> --cache --dry-run --max-categories=1 --no-validate` for all 10 adapters. All exited **0** (~9–93s each).

| Bank | Fresh dry-run (limited) | Title / merchant / discount | validTo | Location signal | Notes |
|---|---|---|---|---|---|
| boc | 40 / 40 | 100% | 100% | 100% | Clean |
| combank | 78 / 78 | 100% | 100% | 97.4% | A few digital/promo offers lack location |
| dfcc | 73 / 73 | 100% | 100% | **0%** | Venue lives in title; `merchant.location` / `addresses` / terms empty |
| hnb | 98 / 98 | 100% | 100% | 100% | Clean (1 category slice) |
| ndb | 1 / 1 | 100% | **0%** | 100% | `max-categories=1` yielded a Visa promo without dates |
| nsb | 22 / 22 | 100% | **45.5%** | **45.5%** | Many debit-card blurbs missing dates/locations |
| pabc | 104 / 104 | 100% | 94–100%* | **~3%** | Addresses rarely populated on normalized offers |
| peoples | 4 / 4 | 100% | mixed | 100% | Small category slice |
| sampath | 50 / 50 | 100% | 100% | 100% | Clean |
| seylan | 73 / 73 | 100% | **~63%** (full Oct set) / higher on slice | ~90% | Brand-list offers often lack `validTo` |

\*Fresh PABC slice had high `validTo`; Oct full dry-run was 94.1%.

`--no-validate` was used for speed, so fresh manifests mark everything `validHighConfidence`. Disposition from **validated** Oct dry-runs (still on disk) is more realistic:

| Bank (Oct dry-run) | reviewRequired | validWithWarnings | invalid |
|---|---:|---:|---:|
| boc | 85 | 0 | 0 |
| combank | 1 | 65 | 0 |
| dfcc | 0 | 227 | 0 |
| hnb | 976 | 0 | 18 |
| ndb | 123 | 0 | 0 |
| nsb | 1 | 13 | 0 |
| pabc | 1 | 33 | 0 |
| peoples | 190 | 0 | 0 |
| sampath | 103 | 17 | 0 |
| seylan | 190 | 122 | 0 |

No parse crashes or empty bank results in the limited cache run.

---

## 2. Date extraction

Golden fixtures (`tests/unit/parsing/period/fixtures/single-pass-periods.json`): **4/4 pass** (BOC apiTo, PABC mid-sentence until, ComBank stay/booking beside headline).

Extra bank-copy formats:

| Sample | Result |
|---|---|
| `Till 31st December 2026` | `validTo=2026-12-31` |
| `Valid from 01st Jan 2026 to 30th June 2026` | `validTo=2026-06-30` |
| `Valid on weekends only until 31 Dec 2026` | `validTo=2026-12-31`, `recurrenceType=specific_weekdays`, days `saturday,sunday` |
| Inverted `From 31 Dec 2026 to 01 Jan 2026` | Does **not** emit `validFrom > validTo`; keeps a single end date (`2026-12-31`) |

No bank-specific format failures in the fixture set. Production quality gaps are missing dates on source pages (NSB/Seylan/NDB promos), not parser crashes.

---

## 3. Address & geo

Location-scope classifier (`geo-date-extras.json`):

| Case | Scope | `isGeocodableToCoordinates` | Invents pin? |
|---|---|---|---|
| Online / app-only | `ONLINE` | false | No |
| Islandwide | `NATIONWIDE` | false | No |
| Two listed mall addresses | `MULTIPLE_BRANCHES` (not `SELECTED_OUTLETS`) | true | Branch pins allowed; not a fake single nationwide pin |
| Explicit street address | `EXPLICIT_BRANCH` | true | Intended geocodable |

`GeocodingVerifier`: `ONLINE` / `NATIONWIDE` → `isVerifiedExactPin=false`; `EXPLICIT_BRANCH` may pin. Country-centroid rejection (~7.87, 80.77) is present.

`npm run geo:dry-run` (HNB, classify-only): **0 provider calls**, disposition mix approx. **S:195 L:154 C:589 O:57 N:0** over 995 offers.

Local `.geo-cache` has **1303** geocode entries. Hand-picked queries missed cache (key normalization); sample cached rows include good premise hits and **bad queries** (`Softlogic`, `Fuel Cards`, `provided the sing`) resolving to Sri Lanka centroid with `success:false` — verifier should refuse exact pins; still a data-quality smell upstream of verification.

---

## 4. Rule validation

**Fresh dry-run sample** (≤25 offers/bank, `OfferValidator`): **186 pass / 16 fail**.  
Only rejection reason observed: **fully expired** (DFCC 6, NSB 9, Peoples 1).

**Holdout fixture** (`100-holdout-offers.json`): **75 pass / 25 fail**, almost entirely expiry (fixtures aged past 2026-11-27) plus one inverted `validFrom > validTo`.

So rule engine is functioning; “REVIEW_REQUIRED” volume in Oct scrapes is largely pipeline disposition / confidence, while the pure rule validator’s live failures on current samples are expiry-dominated.

---

## 5. LLM validation (DeepSeek primary — live)

Ran `scripts/pipeline-selftest-deepseek.ts` with process-local:

- `LLM_PRIMARY_PROVIDER=deepseek`
- `ALLOW_PAID_LLM_FALLBACK=true`
- `DEEPSEEK_MONTHLY_REQUEST_LIMIT=50`

Provider resolved to **deepseek / deepseek-chat** with API key present. **8 borderline offers** (one per bank where available, with raw evidence).

| Bank | Offer | Score | Notable DeepSeek issues |
|---|---|---:|---|
| boc | breeze-pasikudah | 78 | HALLUCINATED_ADDRESS, INFERRED_RECURRENCE |
| combank | JCB debit cashback | 78 | wrong credit eligibility, merchant=title |
| dfcc | crystal-jade | 72 | MALFORMED_CARD_TYPE (`25%`), OVERLONG_TITLE |
| hnb | Siddhalepa | 78 | HALLUCINATED_ADDRESS (terms fragment), UNSUPPORTED_VALID_FROM |
| ndb | Visa Global | 62 | MISSING_VALIDITY, invented dates/address |
| nsb | Spend and Win | 58 | unsupported merchant/phone/network/image |
| pabc | installment plan | 62 | MALFORMED_TITLE/MERCHANT, VALIDITY_DATE_CONTRADICTION |
| peoples | Spa Ceylon | 78 | HALLUCINATED_ADDRESS (`Spa Ceylon, Sri Lanka`) |

- No invented `%` titles or coordinate guesses in LLM corrections (`inventsMoneyLikeTitle=false`, `inventsCoordsInReasoning=false`).
- **Content-hash reuse:** same-hash fingerprint → reused; changed hash → blocked (`contentHashReuse.ok=true`).
- Note: CostGuard usage counter may increment on Neon for these 8 calls (metering only; no offer mutations).

---

## 6. API smoke (local `127.0.0.1:3012`, temp token)

| Endpoint | Result |
|---|---|
| `GET /api/health` | **200** `degraded` — DB connected; notes missing engagement migration |
| `GET /api/public/banners` | **500** — `consumer_banners` relation missing (migration 007 not applied) |
| `GET /api/public/submit-offer-prompt` | **500** — `submit_offer_prompt_config` missing |
| `GET /api/offers` (no token) | **403** `FORBIDDEN_NETWORK_BOUNDARY` (expected) |
| `GET /api/offers?limit=5` (token) | **Was 500** (param typing); **fixed** — recheck returned 200 with admin scope |
| `GET /api/banks` (token) | **200**, well-formed, no `raw_offer` |
| `GET /api/runs?limit=3` (token) | **200**, well-formed, no `raw_offer` |

Public engagement paths did not return offer payloads (failed before serialize). Protected banks/runs responses did not leak `raw_offer` / `rawOffer`.

---

## Data-quality / next fixes

1. **DFCC (and PABC) location population** — normalize merchant name from title into `merchant.location` / addresses so scope + geo can run.
2. **NSB / Seylan missing `validTo`** — scrape more of detail pages or fall back to category/API expiry when present.
3. **HNB Oct dry-run: 18 invalid + heavy REVIEW_REQUIRED** — worth a targeted quality pass (not re-checked with validation in today’s limited run).
4. **Geo cache pollution** — merchant-name-only / garbage strings caching country centroids; tighten query construction before Places/Geocoding.
5. **Scope naming** — listed outlets classify as `MULTIPLE_BRANCHES`; confirm product/docs don’t assume `SELECTED_OUTLETS` for that shape.
6. ~~Admin `GET /api/offers` SQL param typing~~ — **fixed**.
7. **Apply migration 007** (on a non-prod branch first) before relying on public banners / submit-offer-prompt.
8. **Make DeepSeek operable as primary when desired** — needs `LLM_PRIMARY_PROVIDER=deepseek`, `ALLOW_PAID_LLM_FALLBACK=true`, and `DEEPSEEK_MONTHLY_REQUEST_LIMIT>0`.
9. **Holdout / golden fixtures** — many expired relative to “today”; refresh dates or pin validator “today” in eval harnesses.
10. ~~Parser bugs DeepSeek confirmed (DFCC %, PABC marketing merchant, HNB T&C addresses, synthetic merchant pins)~~ — **fixed in parsers/AddressEngine**; re-scrape dry-runs to refresh artifacts.
11. **NSB / Seylan missing `validTo`** — still open; needs richer detail/date extraction.
12. **DFCC/PABC sparse real addresses** — location hints improved; true street addresses still often absent from bank HTML.
