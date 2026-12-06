/**
 * DFCC fetcher additions (2026-07-19): a fallback selector chain for
 * category pages mid-migration off the a.cardd template (matches the
 * tested legacy scraper's approach), and PDF terms extraction — DFCC
 * categories were flagged pdfRequired in config but nothing consumed it.
 *
 * Detail pages re-enabled 2026-12-06 after Visa Offers detail routes
 * started rendering Location + Terms again.
 */
import * as fs from 'fs';
import * as path from 'path';
import { DFCCFetcher, extractDFCCPromotionsFromHtml } from '@/banks/dfcc/dfcc-fetcher';
import { BrowserClient } from '@/infrastructure/browser/browser-client';
import { HttpClient } from '@/infrastructure/http/http-client';

describe('DFCCFetcher — listing selector fallback chain', () => {
  it('falls back to a[href*="cards-promotions"] when a.cardd is absent', async () => {
    const browser = {
      extract: jest.fn(async (_url: string, extractor: () => unknown) => {
        (globalThis as any).document = makeDoc(`
          <a href="/cards-promotions/laugfs" class="promo-link">
            <h4>10% off at Laugfs</h4>
            <img src="/laugfs.png" alt="Laugfs" />
          </a>
        `);
        return extractor();
      }),
    } as unknown as BrowserClient;

    const fetcher = new DFCCFetcher(browser, true);
    const items = await fetcher.fetchList({ id: 1, name: 'Supermarkets', url: 'https://www.dfcc.lk/x' } as any);

    expect(items).toHaveLength(1);
    expect(items[0].offerText).toBe('10% off at Laugfs');
    expect(items[0].detailUrl).toBe('https://www.dfcc.lk/cards-promotions/laugfs');
    expect(items[0].imageUrl).toBe('/laugfs.png');
    expect(items[0].imageAlt).toBe('Laugfs');
  });
});

describe('DFCCFetcher — listing HTML without a.cardd', () => {
  // Live dining listing (2026-11-17) has no a.cardd. Offer text sits in
  // p.cardOfferText, validity in div.bIRM p.cardOfferValid, and the link is
  // a plain Read More anchor. The HTTP extractor must still read that card.
  it('reads cardOfferText, validity, and the Read More href from the current card', () => {
    const html = fs.readFileSync(
      path.join(__dirname, '__fixtures__/listing-card.html'),
      'utf8',
    );
    const items = extractDFCCPromotionsFromHtml(html);

    expect(items).toHaveLength(1);
    expect(items[0].offerText).toContain('ITC Ratnadipa');
    expect(items[0].validityText).toContain('20th December 2026');
    expect(items[0].detailUrl).toBe('https://www.dfcc.lk/cards/cards-promotions/itc-ratnadipa');
    expect(items[0].discountBadge).toBe('25%');
    expect(items[0].imageAlt).toBe('ITC Ratnadipa');
  });
});

describe('DFCCFetcher — detail pages (live again 2026-12-06)', () => {
  it('extracts location and terms from a rendered detail page', async () => {
    const browser = {
      extract: jest.fn(async (_url: string, extractor: () => unknown) => {
        (globalThis as any).document = makeDetailDoc();
        return extractor();
      }),
    } as unknown as BrowserClient;
    const http = { downloadBuffer: jest.fn() } as unknown as HttpClient;

    const fetcher = new DFCCFetcher(browser, true, http);
    const raw = await fetcher.fetchDetail({
      detailUrl: 'https://www.dfcc.lk/cards/cards-promotions/hyatt-regency-bangkok',
    } as any);

    expect(browser.extract).toHaveBeenCalled();
    expect(raw.detail).not.toBeNull();
    expect(raw.detail?.location).toBe('No. 01, Sukhumvit Soi 3 (BTS Nana), Bangkok');
    expect(raw.detail?.termsAndConditions.length).toBeGreaterThanOrEqual(5);
    expect(raw.detail?.termsAndConditions[0]).toMatch(/valid for all DFCC Visa/i);
    expect(raw.detail?.description).toMatch(/limousine/i);
  });

  it('returns null detail for Page Not Found shells', async () => {
    const browser = {
      extract: jest.fn(async (_url: string, extractor: () => unknown) => {
        (globalThis as any).document = makeDoc(`
          <h1>Page Not Found (404)</h1>
          <main><p>Page Not Found (404)</p></main>
        `);
        Object.defineProperty(globalThis.document, 'title', { value: 'Page Not Found', configurable: true });
        Object.defineProperty(globalThis.document.body, 'innerText', {
          value: 'Page Not Found (404)',
          configurable: true,
        });
        return extractor();
      }),
    } as unknown as BrowserClient;

    const fetcher = new DFCCFetcher(browser, true);
    const raw = await fetcher.fetchDetail({ detailUrl: 'https://www.dfcc.lk/cards/cards-promotions/dead' } as any);
    expect(raw.detail).toBeNull();
  });
});

function makeDetailDoc() {
  const body = `
    <button>Terms and Conditions</button>
    <ul>
      <li>Offer: Enjoy a complimentary one-way limousine when book for 2 nights stay and additional benefits! Offer valid on DFCC Visa Credit Cards.</li>
      <li>Offer Period: Valid till 31st December 2026</li>
      <li>Location: No. 01, Sukhumvit Soi 3 (BTS Nana), Bangkok</li>
      <li>Special Terms & Conditions: Visa Destinations: Offer Details: Enjoy complimentary limousine pick up and breakfast at Hyatt Regency Bangkok</li>
      <li>This offer is valid for all DFCC Visa Credit Cards and Standard Chartered Visa Credit Cards now serviced by DFCC Bank.</li>
      <li>In order to be eligible for the offer, the full payment needs to be settled using a DFCC Visa Credit Card or Standard Chartered Visa Credit Card now serviced by DFCC Bank.</li>
      <li>This offer cannot be exchanged for cash and/or used in conjunction with any other promotional programs or offers provided by the service establishment involved in this promotion.</li>
      <li>DFCC Bank reserves the right to withdraw, modify or change all or any of the rules, terms & conditions applicable to this promotion at any given time without prior notice.</li>
      <li>DFCC Bank accepts no liability for the quality of goods and services provided by the service establishment involved in this promotion.</li>
      <li>The promotion will not be applicable for commercial use purchases.</li>
    </ul>
  `;
  const doc = makeDoc(body);
  Object.defineProperty(doc, 'title', { value: 'HYATT Regency Bangkok', configurable: true });
  Object.defineProperty(doc.body, 'innerText', {
    value: 'Terms and Conditions\nThis offer is valid for all DFCC Visa Credit Cards',
    configurable: true,
  });
  return doc;
}

function makeDoc(bodyHtml: string) {
  const cheerio = require('cheerio');
  const $ = cheerio.load(`<html><body>${bodyHtml}</body></html>`);
  // Minimal DOM shim matching what the extractor functions call.
  const bodyEl = wrapEl($, $('body').get(0));
  return {
    title: '',
    body: bodyEl,
    querySelector: (sel: string) => {
      const found = $(sel).first();
      if (found.length === 0) return null;
      return wrapEl($, found.get(0));
    },
    querySelectorAll: (sel: string) => {
      const found = $(sel).toArray();
      return found.map((el: any) => wrapEl($, el));
    },
  };
}

function wrapEl($: any, el: any) {
  const $el = $(el);
  return {
    tagName: (el.tagName ?? '').toUpperCase(),
    getAttribute: (name: string) => $el.attr(name) ?? null,
    querySelector: (sel: string) => {
      const found = $el.find(sel).first();
      if (found.length === 0) return null;
      return wrapEl($, found.get(0));
    },
    querySelectorAll: (sel: string) => {
      const found = $el.find(sel).toArray();
      return found.map((c: any) => wrapEl($, c));
    },
    click() {},
    get textContent() {
      return $el.text();
    },
    get src() {
      return $el.attr('src') ?? '';
    },
    get alt() {
      return $el.attr('alt') ?? '';
    },
    get href() {
      return $el.attr('href') ?? '';
    },
  };
}
