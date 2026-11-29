import { runScrape } from '@/api/services/scrape.service';
export { scrapeBank } from '@/api/services/scrape.service';

if (require.main === module) {
  runScrape().catch((err) => {
    console.error('\n  ❌ Fatal error:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
