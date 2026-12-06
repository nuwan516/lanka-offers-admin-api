import { parseDFCCOffer } from '@/banks/dfcc/dfcc-parser';
import { RecurrenceType } from '@/domain/offers';

describe('parseDFCCOffer', () => {
  // Confirmed live 2026-08-01: every "Read More" link 200s at the HTTP
  // level but client-side-routes to "Page Not Found (404)" — there is no
  // working detail page on this site at all. All real data (including the
  // validity date, which is NOT in the offer sentence) must come from the
  // listing card alone: offerText + the separate .cardOfferValid line +
  // the structured .discount-badgee percentage.
  it('parses a complete offer from listing-only data (detail is always null in practice)', () => {
    const offer = parseDFCCOffer({
      listing: {
        cardType: 'Credit Card',
        offerText: '20% Savings on dine-in at Cinnamon Grand Colombo with DFCC Credit Cards.',
        validityText: 'Monday, Tuesday and Wednesday from 1 July to 29 July 2026',
        discountBadge: '20%',
        imageUrl: 'https://www.dfcc.lk/cinnamon.jpg',
        imageAlt: 'Cinnamon grand colombo',
        detailUrl: 'https://www.dfcc.lk/cards/cards-promotions/cinnamon-grand-colombo',
        _categoryName: 'Dining',
        _categoryId: 2,
      },
      detail: null,
    });

    expect(offer).not.toBeNull();
    expect(offer?.merchant.name).toBe('Cinnamon Grand Colombo');
    expect(offer?.offer.discountPercentage).toBe(20);
    expect(offer?.validityPeriods[0].validFrom).toBe('2026-07-01');
    expect(offer?.validityPeriods[0].validTo).toBe('2026-07-29');
    expect(offer?.validityPeriods[0].recurrenceType).toBe(RecurrenceType.SPECIFIC_WEEKDAYS);
    expect(offer?.validityPeriods[0].recurrenceDays).toEqual(
      expect.arrayContaining(['monday', 'tuesday', 'wednesday']),
    );
  });

  it('falls back to scanning offerText for a date when validityText is empty', () => {
    const offer = parseDFCCOffer({
      listing: {
        cardType: 'Credit Card',
        offerText: '15% off at Some Shop valid until 31st December 2026.',
        validityText: '',
        discountBadge: '',
        imageUrl: '',
        imageAlt: 'Some Shop',
        detailUrl: 'https://www.dfcc.lk/cards/cards-promotions/some-shop',
        _categoryName: 'Other',
        _categoryId: 24,
      },
      detail: null,
    });
    expect(offer?.validityPeriods[0].validTo).toBe('2026-12-31');
  });
  it('normalizes DFCC listing and detail data into an Offer', () => {
    const offer = parseDFCCOffer({
      listing: {
        cardType: 'Credit Card',
        offerText: '30% off at Urban Kitchen. Minimum Spend: Rs. 7,500.',
        imageUrl: 'https://www.dfcc.lk/listing.jpg',
        imageAlt: 'Urban Kitchen',
        detailUrl: 'https://www.dfcc.lk/promotions/urban-kitchen',
        _categoryName: 'Dining',
        _categoryId: 2,
      },
      detail: {
        title: 'Urban Kitchen DFCC Offer',
        description: 'Valid until 30 April 2026. Subject to availability.',
        image: 'https://www.dfcc.lk/detail.jpg',
        termsAndConditions: ['Minimum Spend: Rs. 7,500'],
        rawText: 'Urban Kitchen DFCC Offer',
      },
    });

    expect(offer).not.toBeNull();
    expect(offer).toMatchObject({
      source: 'dfcc',
      title: 'Urban Kitchen DFCC Offer',
      category: 'Dining',
      categoryId: 2,
    });
    expect(offer?.offer.discountPercentage).toBe(30);
    expect(offer?.merchant.name).toBe('Urban Kitchen');
    expect(offer?.transactionRange.min).toBe(7500);
    expect(offer?.cardEligibility.cardTypes).toContain('Credit Card');
    expect(offer?.validityPeriods[0].validTo).toBe('2026-04-30');
  });

  it('stops live supermarket merchant extraction before bill conditions', () => {
    const offer = parseDFCCOffer({
      listing: {
        cardType: 'Credit Card',
        offerText: '10% Savings on the Total Bill at Laugfs Super for bills over Rs. 5,000/- with DFCC Credit Cards.',
        imageUrl: 'https://www.dfcc.lk/laugfs.png',
        imageAlt: 'Laugfs',
        detailUrl: 'https://www.dfcc.lk/cards/cards-promotions/laugfs-promotion',
        _categoryName: 'Supermarkets',
        _categoryId: 1,
      },
      detail: {
        title: 'Supermarkets',
        description: 'About Us Corporate Information',
        image: '',
        termsAndConditions: ['Investor Reports', 'Valid until 31 December 2026.'],
        rawText: 'About Us Investor Media Center',
      },
    });

    expect(offer?.title).toBe('10% Savings at Laugfs Super');
    expect(offer?.merchant.name).toBe('Laugfs Super');
    expect(offer?.offer.description).not.toContain('About Us');
  });

  it('ignores Bing screenshot filenames in imageAlt and uses offer text + URL slug', () => {
    const offer = parseDFCCOffer({
      listing: {
        cardType: 'Visa Offers',
        offerText:
          'Enjoy a complimentary one-way limousine when book for 2 nights stay and additional benefits! Offer valid on DFCC Visa Credit Cards and Standard Chartered Visa Credit Cards now serviced by DFCC Bank.',
        validityText: 'Valid till 31st December 2026',
        discountBadge: '',
        imageUrl: 'https://properties.dfcc.lk/Screenshot_26-6-2026_www.b.jpg',
        imageAlt: 'Screenshot 26 6 2026 145618 www.bing.com',
        detailUrl: 'https://www.dfcc.lk/cards/cards-promotions/hyatt-regency-bangkok',
        _categoryName: 'Visa Offers',
        _categoryId: 13,
      },
      detail: null,
    });

    expect(offer).not.toBeNull();
    expect(offer?.title).not.toMatch(/Screenshot|bing\.com/i);
    expect(offer?.merchant.name).toBe('Hyatt Regency Bangkok');
    expect(offer?.title.toLowerCase()).toContain('limousine');
    expect(offer?.merchant.location).not.toMatch(/Screenshot|bing\.com/i);
  });

  it('stores detail Location and Terms without putting T&Cs into description', () => {
    const offer = parseDFCCOffer({
      listing: {
        cardType: 'Visa Offers',
        offerText:
          'Enjoy a complimentary one-way limousine when book for 2 nights stay and additional benefits! Offer valid on DFCC Visa Credit Cards.',
        validityText: 'Valid till 31st December 2026',
        discountBadge: '',
        imageUrl: '',
        imageAlt: 'Screenshot 26 6 2026 145618 www.bing.com',
        detailUrl: 'https://www.dfcc.lk/cards/cards-promotions/hyatt-regency-bangkok',
        _categoryName: 'Visa Offers',
        _categoryId: 13,
      },
      detail: {
        title: 'HYATT Regency Bangkok',
        description:
          'Enjoy a complimentary one-way limousine when book for 2 nights stay and additional benefits! Offer valid on DFCC Visa Credit Cards.',
        image: '',
        location: 'No. 01, Sukhumvit Soi 3 (BTS Nana), Bangkok',
        specialConditions: [
          'Visa Destinations: Offer Details: Enjoy complimentary limousine pick up and breakfast at Hyatt Regency Bangkok',
        ],
        termsAndConditions: [
          'This offer is valid for all DFCC Visa Credit Cards and Standard Chartered Visa Credit Cards now serviced by DFCC Bank.',
          'The promotion will not be applicable for commercial use purchases.',
        ],
        rawText: 'HYATT Regency Bangkok',
      },
    });

    expect(offer?.merchant.location).toBe('No. 01, Sukhumvit Soi 3 (BTS Nana), Bangkok');
    expect(offer?.merchant.addresses[0]).toBe('No. 01, Sukhumvit Soi 3 (BTS Nana), Bangkok');
    expect(offer?.offer.generalTerms).toHaveLength(2);
    expect(offer?.offer.description).not.toContain('commercial use purchases');
    expect(offer?.offer.specialConditions?.[0]).toMatch(/Visa Destinations/i);
  });

  it('extracts online merchant domains instead of truncating to www', () => {
    const offer = parseDFCCOffer({
      listing: {
        cardType: 'Credit Card',
        offerText:
          '20% Savings at www.kellyfelder.com for bills above Rs. 5,000/-. Offer valid on DFCC Credit Cards and Standard Chartered Credit Cards now serviced by DFCC Bank.',
        validityText: 'Valid till 31 December 2026',
        discountBadge: '20%',
        imageUrl: 'https://www.dfcc.lk/kelly.png',
        imageAlt: 'Kelly Felder logo',
        detailUrl: 'https://www.dfcc.lk/cards/cards-promotions/www-kellyfelder-com',
        _categoryName: 'Fashion',
        _categoryId: 5,
      },
      detail: null,
    });

    expect(offer?.merchant.name).toBe('kellyfelder.com');
    expect(offer?.title).toBe('20% Savings at kellyfelder.com');
  });

  it('strictly preserves discount cap without confusing it with maximum spend', () => {
    const offer = parseDFCCOffer({
      listing: {
        cardType: 'Credit Card',
        offerText: '25% off on dine-in. Minimum bill Rs. 2,500. Maximum discount Rs. 1,000.',
        validityText: 'Valid till 31 December 2026',
        discountBadge: '25%',
        imageUrl: '',
        imageAlt: 'Pizza Point',
        detailUrl: 'https://www.dfcc.lk/cards/cards-promotions/pizza-point',
        _categoryName: 'Dining',
        _categoryId: 2,
      },
      detail: null,
    });

    expect(offer).not.toBeNull();
    expect(offer?.transactionRange.min).toBe(2500);
    expect(offer?.transactionRange.max).toBeNull(); // Must not be 1000!
  });
});
