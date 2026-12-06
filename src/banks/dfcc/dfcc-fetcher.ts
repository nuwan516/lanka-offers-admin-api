import * as cheerio from 'cheerio';
import { BankCategory } from '@/config/banks';
import { BrowserClient } from '@/infrastructure/browser/browser-client';
import { HttpClient } from '@/infrastructure/http/http-client';
import { PdfTextExtractor } from '@/infrastructure/pdf/pdf-text-extractor';
import { DFCCDetailPage, DFCCListItem, DFCCRawOffer } from './dfcc-parser';

export class DFCCFetcher {
  private readonly pdfExtractor: PdfTextExtractor | null;
  private readonly http?: HttpClient;

  constructor(
    private readonly browser?: BrowserClient,
    private readonly fetchDetails = true,
    http?: HttpClient,
  ) {
    this.http = http;
    this.pdfExtractor = http ? new PdfTextExtractor(http) : null;
  }

  async fetchList(category: BankCategory): Promise<DFCCListItem[]> {
    let rawItems: DFCCListItem[] = [];

    // 1. Fast HTTP fetch with Cheerio
    if (this.http) {
      try {
        const res = await this.http.getHTML(category.url);
        if (res.data && typeof res.data === 'string' && !res.data.includes('Page Not Found')) {
          rawItems = extractDFCCPromotionsFromHtml(res.data);
        }
      } catch {
        // Fall back to browser if available
      }
    }

    // 2. Fall back to headless browser automation if HTTP returned nothing
    if (rawItems.length === 0 && this.browser) {
      try {
        rawItems = await this.browser.extract<DFCCListItem[]>(
          category.url,
          extractDFCCPromotionsFromListing,
          {
            waitUntil: 'domcontentloaded',
            waitForSelector: 'a.cardd, a[href*="cards-promotions"], .promotion-item, article',
          },
        );
      } catch {
        rawItems = [];
      }
    }

    const seen = new Set<string>();
    const uniqueItems: DFCCListItem[] = [];
    for (const item of rawItems) {
      const key = `${item.detailUrl || ''}|${item.cardType}|${item.offerText}`.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      uniqueItems.push({
        ...item,
        _categoryName: category.name,
        _categoryId: category.id,
        _sourceUrl: category.url,
      });
    }

    return uniqueItems;
  }

  // Detail pages were dead (client 404) as of 2026-08-01, so fetching was
  // disabled. Confirmed live again 2026-12-06: Visa Offers detail pages
  // render Location + Terms accordion (e.g. hyatt-regency-bangkok). Still
  // guard against Page Not Found shells so dead slugs stay listing-only.
  private readonly detailPagesAreLive = true;

  async fetchDetail(item: DFCCListItem): Promise<DFCCRawOffer> {
    if (!this.fetchDetails || !item.detailUrl || !this.detailPagesAreLive) {
      return { listing: item, detail: null };
    }

    if (!this.browser) {
      return { listing: item, detail: null };
    }

    try {
      let detail = await this.browser.extract<DFCCDetailPage>(
        item.detailUrl,
        extractDFCCPromotionDetail,
        {
          waitUntil: 'networkidle2',
          waitForSelector: 'body',
          waitForSelectorTimeoutMs: 20_000,
        },
      );

      if (!detail || isDfccDetailNotFound(detail)) {
        return { listing: item, detail: null };
      }

      if (detail.termsAndConditionsPdfUrl && this.pdfExtractor && PdfTextExtractor.isAvailable()) {
        const pdf = await this.pdfExtractor.extract(detail.termsAndConditionsPdfUrl);
        if (pdf.extracted && pdf.text) {
          detail = { ...detail, rawText: [detail.rawText, pdf.text].filter(Boolean).join('\n\n') };
        }
      }

      return { listing: item, detail };
    } catch {
      return { listing: item, detail: null };
    }
  }
}

function isDfccDetailNotFound(detail: DFCCDetailPage): boolean {
  const blob = `${detail.title}\n${detail.description}\n${detail.rawText}`.toLowerCase();
  if (/page not found\s*\(404\)|page not found/.test(blob) && detail.termsAndConditions.length === 0) {
    return true;
  }
  // Empty shell with no offer substance
  return (
    !detail.description &&
    detail.termsAndConditions.length === 0 &&
    !detail.location &&
    (detail.title === '' || /^visa offers$/i.test(detail.title.trim()))
  );
}

export function extractDFCCPromotionsFromHtml(html: string): DFCCListItem[] {
  const $ = cheerio.load(html);
  const items: DFCCListItem[] = [];

  $('a[href*="/cards/cards-promotions/"]').each((_, el) => {
    const href = $(el).attr('href') || '';
    if (href.endsWith('credit-card-offers') || href.endsWith('today-promotions') || href.endsWith('cards-promotions')) return;

    const cardContainer = $(el).closest('.cardd, [class*="card"], div.bIRM').parent();
    const offerText = cardContainer.find('.cardOfferText, .card-title, h4, h5, p')
      .filter((_, p) => $(p).text().length > 15)
      .first()
      .text().trim().replace(/\s+/g, ' ');

    const validityText = cardContainer.find('.cardOfferValid, [class*="valid" i]').text().trim().replace(/\s+/g, ' ');
    const discountBadge = cardContainer.find('.Offerpercentage, .discount-badgee, [class*="discount-badge" i]').text().trim().replace(/\s+/g, ' ');

    let img = '';
    let alt = '';
    cardContainer.find('img').each((_, im) => {
      const src = $(im).attr('src') || '';
      const a = $(im).attr('alt') || '';
      if (!src.endsWith('.svg') && !src.includes('arrow') && !a.toLowerCase().includes('relivenet')) {
        img = src;
        alt = a;
      }
    });

    const fullDetailUrl = href.startsWith('http') ? href : `https://www.dfcc.lk${href}`;

    if (offerText || href) {
      items.push({
        cardType: cardContainer.find('.tag, .card-tags p, [class*="tag"], .badge').text().trim(),
        offerText,
        validityText,
        discountBadge,
        imageUrl: img.startsWith('http') ? img : img ? `https://www.dfcc.lk${img}` : '',
        imageAlt: alt,
        detailUrl: fullDetailUrl,
      });
    }
  });

  return items;
}

function extractDFCCPromotionsFromListing(): DFCCListItem[] {
  const doc = globalThis.document;

  // Fallback chain mirrors the tested legacy scraper: prefer the current
  // a.cardd markup, but degrade gracefully if a category page is still on
  // an older/different template.
  let cards = Array.from(doc.querySelectorAll('a.cardd'));
  if (cards.length === 0) cards = Array.from(doc.querySelectorAll('a[href*="cards-promotions"]'));
  if (cards.length === 0) cards = Array.from(doc.querySelectorAll('.promotion-item'));
  if (cards.length === 0) {
    cards = Array.from(doc.querySelectorAll('article, [class*="card"][class*="offer"], [class*="promo"]'));
  }

  return cards.map((card) => {
    const link = card.tagName === 'A' ? card : card.querySelector('a[href*="cards-promotions"], a[href*="promotion"], a');
    const detailUrl = link?.getAttribute('href') || '';
    const img = card.querySelector<HTMLImageElement>('.offerMainImage, img, figure img');
    return {
      cardType: card.querySelector('.tag, .card-tags p, [class*="tag"], .badge')?.textContent?.trim() ?? '',
      offerText: card.querySelector('.cardOfferText, .card-title, h4, h5')?.textContent?.trim() ?? '',
      validityText: card.querySelector('.cardOfferValid, [class*="valid" i]')?.textContent?.trim() ?? '',
      discountBadge: card.querySelector('.Offerpercentage, .discount-badgee, [class*="discount-badge" i]')?.textContent?.trim() ?? '',
      imageUrl: img?.src ?? '',
      imageAlt: img?.alt ?? '',
      detailUrl: detailUrl.startsWith('http') ? detailUrl : `https://www.dfcc.lk${detailUrl}`,
    };
  }).filter((item) => item.offerText || item.detailUrl);
}

function extractDFCCPromotionDetail(): DFCCDetailPage {
  const doc = globalThis.document;

  // Expand the Terms accordion when present (content often hidden until click).
  for (const el of Array.from(doc.querySelectorAll('button, [role="button"], a, h5, summary'))) {
    const label = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (/^Terms and Conditions$/i.test(label)) {
      try {
        (el as HTMLElement).click();
      } catch {
        // ignore
      }
    }
  }

  const listTexts = Array.from(doc.querySelectorAll('li'))
    .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
    .filter((text) => text.length > 8 && text.length < 600);

  const offerLine = listTexts.find((t) => /^Offer:\s*/i.test(t));
  const locationLine = listTexts.find((t) => /^Location:\s*/i.test(t));
  const specialLine = listTexts.find((t) => /^Special Terms/i.test(t));

  const terms = listTexts
    .filter((text) =>
      /valid for all DFCC|full payment needs to be settled|cannot be exchanged for cash|reserves the right|accepts no liability|any dispute arises|commercial use purchases|excess discount value|not eligible to receive the cashback|General Credit Card Terms/i.test(
        text,
      ),
    )
    .filter((text) => !/^Offer:/i.test(text) && !/^Location:/i.test(text) && !/^Offer Period:/i.test(text));

  // Fallback: scrape paragraphs under a Terms heading when list items are missing.
  if (terms.length === 0) {
    const body = doc.body?.innerText ?? '';
    const match = body.match(
      /Terms and Conditions\s+([\s\S]*?)(?:Apply now|Interested to Know more|Product Name)/i,
    );
    if (match?.[1]) {
      for (const para of match[1].split(/\n+/)) {
        const t = para.replace(/\s+/g, ' ').trim();
        if (t.length > 20 && t.length < 500) terms.push(t);
      }
    }
  }

  const descriptionFromOffer = offerLine?.replace(/^Offer:\s*/i, '').trim() ?? '';
  const description =
    descriptionFromOffer ||
    doc.querySelector('.pageMainBlock-description p')?.textContent?.trim() ||
    '';

  const pdfLink = doc.querySelector<HTMLAnchorElement>('a[href$=".pdf"], a[href*=".pdf"]');
  const pageTitle =
    doc.title?.trim() ||
    doc.querySelector('h1')?.textContent?.trim() ||
    doc.querySelector('.pageMainBlock-main-title-1')?.textContent?.trim() ||
    '';

  return {
    title: pageTitle,
    description,
    image: doc.querySelector<HTMLImageElement>('.pageMainBlock-image-block img, main img')?.src ?? '',
    termsAndConditions: Array.from(new Set(terms)).slice(0, 30),
    location: locationLine?.replace(/^Location:\s*/i, '').trim() || null,
    specialConditions: specialLine
      ? [specialLine.replace(/^Special Terms\s*(?:&|and)?\s*Conditions:\s*/i, '').trim()]
      : [],
    rawText: doc.querySelector('main')?.textContent?.trim() ?? doc.body?.innerText ?? '',
    termsAndConditionsPdfUrl: pdfLink?.href ?? null,
  };
}
