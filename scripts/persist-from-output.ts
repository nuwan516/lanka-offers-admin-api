/**
 * Persist already-scraped bank JSON + validation reports after a schema fix.
 * Usage: npx ts-node -r tsconfig-paths/register scripts/persist-from-output.ts hnb sampath boc
 */
import 'dotenv/config';
import * as fs from 'fs';
import * as path from 'path';
import { decideOfferQuality } from '@/domain/offer-quality-decision';
import type { Offer } from '@/domain/offers';
import type { OfferLifecycleStatus } from '@/domain/lifecycle';
import type { ValidationPipelineReport } from '@/application/validation/validation-pipeline.service';
import { getCostControlConfig } from '@/config/cost-control';
import { closePool } from '@/infrastructure/db/db-client';
import {
  createScrapeRun,
  completeScrapeRun,
  upsertOffer,
  saveValidationReport as saveValidationReportDb,
} from '@/infrastructure/db/offer-repository';

async function persistBank(bank: string): Promise<void> {
  const offersPath = path.join('output', `${bank}_all.json`);
  const validationPath = path.join('output', `${bank}_validation.json`);
  if (!fs.existsSync(offersPath) || !fs.existsSync(validationPath)) {
    throw new Error(`Missing ${offersPath} or ${validationPath}`);
  }

  const offersFile = JSON.parse(fs.readFileSync(offersPath, 'utf8')) as { offers: Offer[] };
  const validationFile = JSON.parse(fs.readFileSync(validationPath, 'utf8')) as {
    reports: ValidationPipelineReport[];
  };
  const reportsById = new Map(validationFile.reports.map((r) => [r.offerId, r]));
  const costConfig = getCostControlConfig();

  const runId = await createScrapeRun(bank, 'persist-from-output', 'manual');

  let dbNew = 0;
  let dbChanged = 0;
  let dbUnchanged = 0;
  let dbErrors = 0;
  let validationWrites = 0;

  console.log(`[${bank}] Persisting ${offersFile.offers.length} offers (run ${runId})…`);

  for (const offer of offersFile.offers) {
    try {
      const report = reportsById.get(offer.uniqueId);
      let lifecycleStatus: OfferLifecycleStatus = 'REVIEW_REQUIRED';

      if (report?.unifiedValidation) {
        const uStatus = report.unifiedValidation.qualityGate.status;
        if (uStatus === 'VALIDATED') lifecycleStatus = 'APPROVED';
        else if (uStatus === 'EXPIRED') lifecycleStatus = 'EXPIRED';
        else if (uStatus === 'INVALID') lifecycleStatus = 'REJECTED';
        else lifecycleStatus = 'REVIEW_REQUIRED';
      } else {
        const quality = decideOfferQuality({
          ruleValid: report?.ruleValidation.valid ?? true,
          ruleErrorCount: report?.ruleValidation.errors.length ?? 0,
          ruleWarningCount: report?.ruleValidation.warnings.length ?? 0,
          llmScore: report?.llmValidation?.extractionScore ?? null,
          llmValid: report?.llmValidation?.isValidOffer ?? null,
          llmStatus: report?.llmValidation?.issues.includes('BUDGET_BLOCKED')
            ? 'skipped_budget'
            : report?.llmValidation?.issues.includes('LLM_VALIDATION_FAILED')
              ? 'review_required'
              : report?.llmValidation
                ? 'validated'
                : null,
        });
        lifecycleStatus =
          quality === 'AUTO_APPROVE' ? 'APPROVED' : quality === 'REJECT' ? 'REJECTED' : 'REVIEW_REQUIRED';
      }

      const stagedOffer = (report?.unifiedValidation?.effectiveOffer as Offer | undefined) ?? offer;
      const result = await upsertOffer(stagedOffer, runId, { lifecycleStatus }, undefined, offer);
      if (result.isNew) dbNew++;
      else if (result.isChanged) dbChanged++;
      else dbUnchanged++;

      if (report) {
        const llmStatus = !report.llmValidation
          ? null
          : report.llmValidation.issues.includes('BUDGET_BLOCKED')
            ? 'skipped_budget'
            : report.llmValidation.issues.includes('LLM_VALIDATION_FAILED')
              ? 'review_required'
              : report.llmReused
                ? 'reused'
                : 'validated';
        await saveValidationReportDb(
          result.id,
          offer.uniqueId,
          runId,
          report,
          {
            contentHash: offer.contentHash,
            promptVersion: costConfig.llm.promptVersion,
            validatorVersion: costConfig.llm.validatorVersion,
            status: llmStatus ?? 'not_run',
          },
          result.staged,
        );
        validationWrites++;
      }
    } catch (e) {
      dbErrors++;
      console.warn(`[${bank}] Failed ${offer.uniqueId}: ${e instanceof Error ? e.message : e}`);
    }
  }

  await completeScrapeRun(runId, {
    found: offersFile.offers.length,
    newCount: dbNew,
    changed: dbChanged,
    unchanged: dbUnchanged,
    errors: dbErrors,
  });

  console.log(
    `[${bank}] Done: new=${dbNew} changed=${dbChanged} unchanged=${dbUnchanged} errors=${dbErrors} validationWrites=${validationWrites}`,
  );
}

async function main(): Promise<void> {
  const banks = process.argv.slice(2);
  if (banks.length === 0) {
    console.error('Usage: persist-from-output.ts <bank> [bank...]');
    process.exit(1);
  }
  for (const bank of banks) {
    await persistBank(bank);
  }
  await closePool().catch(() => {});
}

main().catch(async (err) => {
  console.error(err);
  await closePool().catch(() => {});
  process.exit(1);
});
