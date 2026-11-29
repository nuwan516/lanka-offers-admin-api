# Pipeline functional self-tests

Hands-on quality checks against real dry-run artifacts (not unit tests).

| Script | Purpose |
|---|---|
| `probe.ts` | Offline bank dry-run coverage, date fixtures, geo pin invariants, holdout rules |
| `geo-date-extras.ts` | Weekend recurrence + location-scope + geo-cache probe |
| `validate-fresh.ts` | Rule-validate a sample of the latest dry-run offers per bank |
| `selftest-deepseek.ts` | Live DeepSeek LLM sample + content-hash reuse check |

Outputs land in `reports/pipeline-functional-test/`. Summary report: `reports/pipeline-functional-test.md`.

```bash
npx ts-node -r tsconfig-paths/register scripts/pipeline-functional/probe.ts
npx ts-node -r tsconfig-paths/register scripts/pipeline-functional/selftest-deepseek.ts
```

DeepSeek self-test sets process-local:
`LLM_PRIMARY_PROVIDER=deepseek`, `ALLOW_PAID_LLM_FALLBACK=true`, `DEEPSEEK_MONTHLY_REQUEST_LIMIT=50`.
