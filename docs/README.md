# Admin API docs

Living operator and engineering docs for this repository. One-off audit dumps belong in local `reports/` (gitignored), not here.

| Doc | Purpose |
|---|---|
| [architecture.md](./architecture.md) | Control-plane layout, pipeline stages, repo boundaries |
| [data-model.md](./data-model.md) | Tables, lifecycle statuses, immutable evidence rules |
| [scraping.md](./scraping.md) | Bank adapters, scrape CLI, dry-run vs write path |
| [validation.md](./validation.md) | Deterministic rules, LLM gate, quality decisions |
| [admin-workflow.md](./admin-workflow.md) | Staging → review → approve → publish |
| [operations.md](./operations.md) | Scheduler, leases, recovery, day-2 ops |
| [deployment.md](./deployment.md) | Env, migrate, boot safety |
| [security.md](./security.md) | Bind address, admin token, secrets |
| [testing.md](./testing.md) | Jest / PGlite suites and how to run them |
| [consumer-engagement.md](./consumer-engagement.md) | Banners, submit-offer prompt, site effects (admin CRUD) |
| [notifications.md](./notifications.md) | Device registration / notification admin surface |
| [cutover-neon.md](./cutover-neon.md) | Neon cutover / branch notes |

### Merchants (Phase 1)

See [merchants.md](./merchants.md). Migration `010_merchants.sql`; seed via `scripts/seed-merchants-and-bank-logos.ts`.

Start with the root [README](../README.md) for setup and commands.
