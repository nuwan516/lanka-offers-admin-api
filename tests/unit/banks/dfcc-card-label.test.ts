import { parseDFCCOffer } from '@/banks/dfcc/dfcc-parser';

describe('DFCC card label / location sanitization', () => {
  it('does not treat a discount percentage badge as cardType or includedCards', () => {
    const offer = parseDFCCOffer({
      listing: {
        cardType: '25%',
        offerText:
          '25% Savings at Crystal Jade - One Galle Face Mall. Offer valid on DFCC Credit Cards.',
        validityText: 'Every Tuesday from 03rd to 24th November 2026',
        discountBadge: '25%',
        imageUrl: '',
        imageAlt: '',
        detailUrl: 'https://www.dfcc.lk/cards/cards-promotions/crystal-jade',
        _categoryName: 'Dining',
      },
      detail: null,
    });

    expect(offer).not.toBeNull();
    expect(offer!.cardType).not.toMatch(/%/);
    expect(offer!.cardEligibility.includedCards).not.toContain('25%');
    expect(offer!.cardEligibility.cardTypes).toContain('Credit Card');
    expect(offer!.merchant.name).toMatch(/Crystal Jade/i);
    expect(offer!.merchant.location).toBeTruthy();
    expect(offer!.merchant.addresses).toEqual([]);
  });
});
