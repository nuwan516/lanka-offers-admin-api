/**
 * Compatibility barrel — prefer focused repositories:
 * - scrape-run.repository (runs, fencing, upsert, LLM fingerprints)
 * - geo-cache.repository (geo cache + API usage)
 * - offer-query.repository (list/get/stats)
 */

export * from './scrape-run.repository';
export * from './geo-cache.repository';
export * from './offer-query.repository';
