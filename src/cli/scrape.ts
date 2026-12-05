import { runScrape } from '@/application/scrape-run';
export { scrapeBank } from '@/application/scrape-run';

if (require.main === module) {
  runScrape().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
