# Admin API architecture

Private control plane for Lanka Offers: scrape ten banks, normalize/validate, stage for review, and publish into the shared Neon database that `backend-api` reads.

## Boundaries

- **This repo** owns scrapers, parsing, validation, staging, review APIs, publishing, scheduler, and privileged DB access.
- **`backend-api`** owns the public read-only contract (`PUBLISHED` + unexpired only).
- **`admin/dashboard`** is the operator UI over this API (no DB credentials).
- Consumer web/mobile talk only to `backend-api`. Never import across repositories.

## Layout

```
src/
  api/             Express routes, middleware, server boot
  application/     Scrape-run, validation, geo, jobs, publication, engagement
  banks/           One adapter per bank
  parsing/         Period / address / normalization
  domain/          Lifecycle, effective offer, diff, location scope, duplicates
  geo/             Dual-lock geospatial engine
  validation/      Rules + Zod (no orchestration)
  infrastructure/  DB, LLM, browser, HTTP, Firebase, storage, cache
  cli/             Thin argv → application entrypoints
```

## Pipeline

`scrape → normalize → deterministic validation (+ optional LLM, content-hash gated) → duplicates → quality → staging → human review → publish`

Dry-run, staging import, publish, and scheduled runs are separate operations. Unattended scrape / auto-approve / auto-publish stay off unless explicitly enabled.

## Invariants

1. Never mutate or delete `offers.raw_offer`.
2. Scrapes never overwrite `offers.manual_override`; published updates go to `pending_candidate`.
3. Public readers only see `db_status = 'PUBLISHED'` and unexpired offers.
4. No invented coordinates for `ONLINE`, `NATIONWIDE`, `SELECTED_OUTLETS`, or `UNRESOLVED`.
5. Reuse LLM scores when `llm_validated_content_hash` is unchanged.

See also [data-model.md](./data-model.md), [scraping.md](./scraping.md), [admin-workflow.md](./admin-workflow.md).
