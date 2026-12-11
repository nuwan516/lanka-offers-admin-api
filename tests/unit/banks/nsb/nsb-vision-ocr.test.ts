import { isSparseNsbDetail, NSBFetcher, VisionExtractorLike } from '@/banks/nsb/nsb-fetcher';
import { parseNSBOffer, NSBDetailPage, NSBListItem } from '@/banks/nsb/nsb-parser';
import { normalizeVisionExtraction, VisionOfferExtraction } from '@/infrastructure/llm/image-offer-extractor';
import type { HttpClient } from '@/infrastructure/http/http-client';

describe('NSB Vision OCR extraction', () => {
  it('detects sparse / image-only NSB detail pages', () => {
    const emptyDetail: NSBDetailPage = {
      title: 'Enjoy a 15% off at Spring & Summer with your NSB Debit Card!',
      paragraphs: [],
      listItems: [],
      images: ['https://www.nsb.lk/wp-content/uploads/2025/03/IMG-20250315-WA00121.jpg'],
      promoPeriod: null,
      fullText: '',
    };
    expect(isSparseNsbDetail(emptyDetail, '...')).toBe(true);

    const richDetail: NSBDetailPage = {
      title: 'Enjoy 20% off at Kelly Felder',
      paragraphs: ['Discount: 20% Off for Debit & Credit Cards. Offer Period: 1st to 31st December 2026.'],
      listItems: ['Valid at Colombo 03 and Nugegoda outlets'],
      images: ['https://www.nsb.lk/wp-content/uploads/2026/12/kf.jpg'],
      promoPeriod: '1st to 31st December 2026',
      fullText: 'Discount: 20% Off for Debit & Credit Cards. Offer Period: 1st to 31st December 2026.',
    };
    expect(isSparseNsbDetail(richDetail, 'Discount: 20% Off')).toBe(false);
  });

  it('merges visionExtraction dates, terms, locations, and description into parseNSBOffer', () => {
    const vision: VisionOfferExtraction = {
      rawText: '15% OFF at Spring & Summer. Valid from 15th to 31st December 2026. Min bill Rs. 5,000.',
      discountPercentage: 15,
      isUpTo: false,
      validFrom: '2026-12-15',
      validTo: '2026-12-31',
      periodText: '15th to 31st December 2026',
      cardTypes: ['Debit Card'],
      networks: ['Mastercard'],
      merchantName: 'Spring & Summer',
      locations: ['Colombo 03', 'Nugegoda'],
      minSpend: 5000,
      maxDiscount: 3000,
      terms: ['Minimum bill Rs. 5,000', 'Not valid with other promotions'],
    };

    const offer = parseNSBOffer({
      listing: {
        title: 'Enjoy a 15% off at Spring & Summer with your NSB Debit Card!',
        excerpt: '...',
        thumbnailUrl: 'https://www.nsb.lk/wp-content/uploads/2025/03/IMG-20250315-WA00121.jpg',
        detailUrl: 'https://www.nsb.lk/enjoy-a-15-off-at-spring-summer-with-your-nsb-debit-card/',
      },
      detail: {
        title: 'Enjoy a 15% off at Spring & Summer with your NSB Debit Card!',
        paragraphs: [],
        listItems: [],
        images: ['https://www.nsb.lk/wp-content/uploads/2025/03/IMG-20250315-WA00121.jpg'],
        promoPeriod: null,
        fullText: '',
        visionExtraction: vision,
      },
    });

    expect(offer).not.toBeNull();
    expect(offer!.offer.discountPercentage).toBe(15);
    expect(offer!.validityPeriods[0]?.validFrom).toBe('2026-12-15');
    expect(offer!.validityPeriods[0]?.validTo).toBe('2026-12-31');
    expect(offer!.cardEligibility.cardTypes).toContain('Debit Card');
    expect(offer!.cardEligibility.networks).toContain('Mastercard');
    expect(offer!.transactionRange.min).toBe(5000);
    expect(offer!.offer.generalTerms).toContain('Minimum bill Rs. 5,000');
    expect(offer!.offer.description).toContain('15th to 31st December 2026');
  });

  it('invokes visionExtractor only for sparse NSB detail pages with a poster image', async () => {
    const extractFromUrl = jest.fn().mockResolvedValue({
      rawText: 'Valid until 31 Dec 2026',
      discountPercentage: 15,
      isUpTo: false,
      validFrom: null,
      validTo: '2026-12-31',
      periodText: 'Valid until 31 Dec 2026',
      cardTypes: ['Debit Card'],
      networks: [],
      merchantName: 'Spring & Summer',
      locations: [],
      minSpend: null,
      maxDiscount: null,
      terms: [],
    });

    const mockExtractor: VisionExtractorLike = {
      isConfigured: true,
      extractFromUrl,
    };

    const sparseHtml = `
      <div class="media-center-item">
        <h5 class="mb-3 mt-0 col-md-12">Enjoy a 15% off at Spring &amp; Summer</h5>
        <div class="media-center-content">
          <img src="/wp-content/uploads/2025/03/flyer.jpg" />
        </div>
      </div>
    `;

    const mockHttp = {
      getHTML: jest.fn().mockResolvedValue({ data: sparseHtml }),
    } as unknown as HttpClient;

    const fetcher = new NSBFetcher(mockHttp, true, 1, mockExtractor);
    const item: NSBListItem = {
      title: 'Enjoy a 15% off at Spring & Summer',
      excerpt: '...',
      thumbnailUrl: 'https://www.nsb.lk/wp-content/uploads/2025/03/flyer.jpg',
      detailUrl: 'https://www.nsb.lk/spring-summer/',
    };

    const result = await fetcher.fetchDetail(item);
    expect(extractFromUrl).toHaveBeenCalledTimes(1);
    expect(extractFromUrl).toHaveBeenCalledWith(
      'https://www.nsb.lk/wp-content/uploads/2025/03/flyer.jpg',
      'Enjoy a 15% off at Spring & Summer',
    );
    expect(result.detail?.visionExtraction?.validTo).toBe('2026-12-31');
  });

  it('normalizes empty vision JSON safely to null', () => {
    expect(normalizeVisionExtraction({})).toBeNull();
    expect(normalizeVisionExtraction({ rawText: '', terms: [] })).toBeNull();
  });
});
