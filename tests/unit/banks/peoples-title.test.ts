import { buildPeoplesDisplayTitle } from '@/banks/peoples/peoples-parser';

describe('buildPeoplesDisplayTitle', () => {
  it('replaces meal-plan junk titles with discount + merchant + card', () => {
    expect(
      buildPeoplesDisplayTitle({
        rawTitle: '(BB, HB & FB)',
        merchantName: "Joe's Resort (Bentota)",
        discountPercentage: 20,
        discountLabel: '20%',
        cardTypes: ['Debit Card'],
        shortDescription: '(BB, HB & FB)',
      }),
    ).toBe("20% off at Joe's Resort (Bentota) (Debit)");
  });

  it('keeps a merchant-aware title and appends card when needed', () => {
    expect(
      buildPeoplesDisplayTitle({
        rawTitle: "Joe's Resort Bentota 20% offer",
        merchantName: "Joe's Resort (Bentota)",
        discountPercentage: 20,
        cardTypes: ['Credit Card'],
      }),
    ).toBe("Joe's Resort Bentota 20% offer (Credit)");
  });
});
