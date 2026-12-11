import * as cheerio from 'cheerio';
import { BankCategory } from '@/config/banks';
import { HttpClient } from '@/infrastructure/http/http-client';
import { ImageOfferExtractor, VisionOfferExtraction } from '@/infrastructure/llm/image-offer-extractor';
import { NSBDetailPage, NSBListItem, NSBRawOffer } from './nsb-parser';

const BASE_URL = 'https://www.nsb.lk';

const GENERIC_BANNER_RE = /banner-nsb-media-center|logo|placeholder/i;

export interface VisionExtractorLike {
  readonly isConfigured: boolean;
  extractFromUrl(imageUrl: string, titleHint?: string): Promise<VisionOfferExtraction | null>;
}

/**
 * Returns true when an NSB detail page has little/no text (e.g. only "..." or a poster image)
 * or lacks any recognizable validity period text — the exact cases where the offer terms and
 * dates live inside the promotional image.
 */
export function isSparseNsbDetail(detail: NSBDetailPage | null, excerpt = ''): boolean {
  const combinedText = [
    excerpt,
    ...(detail?.paragraphs ?? []),
    ...(detail?.listItems ?? []),
    detail?.fullText ?? '',
  ]
    .join(' ')
    .replace(/\.{2,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (combinedText.length < 40) return true;
  if (detail?.promoPeriod && detail.promoPeriod.trim().length > 0) return false;

  const hasDateHint =
    /\b(?:valid|promo|offer\s+period|duration|until|till|\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\d{4})\b/i.test(
      combinedText,
    );
  return !hasDateHint;
}

/**
 * NSB Bank promotions — WordPress site, listing at /category/card-offers/
 * paginated via /category/card-offers/page/N/. Verified live 2026-07-19
 * against the selectors this fetcher uses.
 */
export class NSBFetcher {
  private readonly visionExtractor: VisionExtractorLike;

  constructor(
    private readonly http: HttpClient,
    private readonly fetchDetails = true,
    private readonly maxPages = 30,
    visionExtractor?: VisionExtractorLike,
  ) {
    this.visionExtractor = visionExtractor ?? new ImageOfferExtractor();
  }

  async fetchList(category: BankCategory): Promise<NSBListItem[]> {
    const items: NSBListItem[] = [];
    const seen = new Set<string>();

    for (let page = 1; page <= this.maxPages; page++) {
      const url = page === 1 ? category.url : `${category.url.replace(/\/$/, '')}/page/${page}/`;

      let html: string;
      try {
        ({ data: html } = await this.http.getHTML(url));
      } catch {
        break; // out-of-range pages 404
      }

      const $ = cheerio.load(html);
      const pageItems = this.parseListingPage($);
      if (pageItems.length === 0) break;

      const newItems = pageItems.filter((item) => !item.detailUrl || !seen.has(item.detailUrl));
      if (newItems.length === 0) break; // WP redirects out-of-range pages back to page 1

      for (const item of newItems) {
        if (item.detailUrl) seen.add(item.detailUrl);
        items.push({ ...item, _categoryName: category.name, _categoryId: category.id });
      }
    }

    return items;
  }

  async fetchDetail(item: NSBListItem): Promise<NSBRawOffer> {
    if (!this.fetchDetails || !item.detailUrl) return { listing: item, detail: null };

    try {
      const { data: html } = await this.http.getHTML(item.detailUrl);
      const detail = this.parseDetailPage(html);

      const visionEnabled = process.env.NSB_VISION_OCR_ENABLED !== 'false';
      const posterImage = detail.images[0] || item.thumbnailUrl;

      if (
        visionEnabled &&
        this.visionExtractor.isConfigured &&
        posterImage &&
        !GENERIC_BANNER_RE.test(posterImage) &&
        isSparseNsbDetail(detail, item.excerpt)
      ) {
        const visionExtraction = await this.visionExtractor.extractFromUrl(
          ensureAbsolute(posterImage),
          detail.title || item.title,
        );
        if (visionExtraction) {
          detail.visionExtraction = visionExtraction;
        }
      }

      return { listing: item, detail };
    } catch {
      return { listing: item, detail: null };
    }
  }

  private parseListingPage($: cheerio.Root): NSBListItem[] {
    const items: NSBListItem[] = [];
    $('.media-center-item').each((_, el) => {
      const $item = $(el);
      const title = $item.find('h5.mb-3.mt-0.col-md-12').first().text().trim();
      const excerpt = $item.find('.media-center-content p').first().text().trim();
      const thumbnailUrl = $item.find('.media-center-img img').first().attr('src') ?? null;
      const detailUrl =
        $item.find('.media-center-content a.btn-1').attr('href') ??
        $item.find('a.btn-1').attr('href') ??
        null;

      if (!title && !detailUrl) return;
      items.push({ title, excerpt, thumbnailUrl, detailUrl: detailUrl ? ensureAbsolute(detailUrl) : null });
    });
    return items;
  }

  private parseDetailPage(html: string): NSBDetailPage {
    const $ = cheerio.load(html);
    const item = $('.media-center-item').first();
    const content = item.find('.media-center-content').first();

    const title = item.find('h5.mb-3.mt-0.col-md-12').first().text().trim();

    // At least one live post duplicates its entire description+T&C block
    // twice within the same page DOM (confirmed 2026-08-01) — dedupe by
    // exact text so that doesn't double every paragraph/list item.
    const paragraphs = [...new Set(
      content.find('> p').toArray()
        .map((p) => $(p).clone().find('img').remove().end().text().trim())
        .filter(Boolean),
    )];

    const listItems = [...new Set(
      content.find('li').toArray()
        .map((li) => $(li).text().replace(/\s+/g, ' ').trim())
        .filter(Boolean),
    )];

    const imageSet = new Set<string>();
    const addImage = (src?: string | null) => {
      const trimmed = src?.trim();
      if (!trimmed || GENERIC_BANNER_RE.test(trimmed)) return;
      imageSet.add(ensureAbsolute(trimmed));
    };

    content.find('img').each((_, img) => addImage($(img).attr('src')));
    item.find('.media-center-img img').each((_, img) => addImage($(img).attr('src')));
    $('article img, .wp-post-image').each((_, img) => addImage($(img).attr('src')));
    addImage($('meta[property="og:image"]').attr('content'));

    const images = [...imageSet];

    const fullText = content.text().replace(/\s+/g, ' ').trim();
    // Label varies: "Promo period –", "Offer Period –", "Promo Period:",
    // and the labelled-fields body style's "Duration:" field.
    const periodMatch = [...listItems, ...paragraphs].join(' | ')
      .match(/(?:promo|offer)\s*period[^\-–:]*[-–:]\s*([^|]+)|duration\s*[-–:]\s*([^|]+)/i);

    return {
      title,
      paragraphs,
      listItems,
      images,
      promoPeriod: periodMatch ? (periodMatch[1] ?? periodMatch[2]).trim() : null,
      fullText,
    };
  }
}

function ensureAbsolute(url: string): string {
  return url.startsWith('http') ? url : `${BASE_URL}${url.startsWith('/') ? '' : '/'}${url}`;
}
