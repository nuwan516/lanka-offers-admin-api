import { parsePABCOffer } from '@/banks/pabc/pabc-parser';

describe('PABC bank-wide promo merchant extraction', () => {
  it('does not use marketing prose as merchant.name for installment promos', () => {
    const offer = parsePABCOffer({
      imageUrl: 'https://example.com/x.jpg',
      imageAlt: 'Avatar',
      discount: '0% Installment Plans',
      validityDate: '22-06-2026',
      description:
        'Shop smarter with Pan Asia Bank Credit Cards and convert any purchase above Rs. 25,000 into convenient 12 or 24-month 0% installment plans. Enjoy seamless spending anytime, anywhere. Processing fee applicable. T&Cs Apply.',
      _categoryName: 'Card Offers',
      _sourceUrl: 'https://www.pabcbank.com/card-offers/',
    });

    expect(offer).not.toBeNull();
    expect(offer!.merchant.name).toBe('Pan Asia Bank');
    expect(offer!.title.toLowerCase()).not.toContain('shop smarter');
    expect(offer!.title).toMatch(/Pan Asia Bank/i);
  });
});
