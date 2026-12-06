import {
  absolutizeHnbImageUrl,
  parseHNBDetail,
  splitProseTerms,
} from '@/banks/hnb/hnb-parser';

describe('absolutizeHnbImageUrl', () => {
  it('prefixes relative merchant thumbs onto the assets CDN', () => {
    expect(absolutizeHnbImageUrl('merchants/ceylon-city-mart.jpg')).toBe(
      'https://assets.hnb.lk/atdi/merchants/ceylon-city-mart.jpg',
    );
  });

  it('rewrites mis-absolutized www.hnb.lk SPA URLs', () => {
    expect(
      absolutizeHnbImageUrl('https://www.hnb.lk/merchants/ceylon-city-mart.jpg'),
    ).toBe('https://assets.hnb.lk/atdi/merchants/ceylon-city-mart.jpg');
  });

  it('leaves simple assets CDN URLs unchanged', () => {
    const url = 'https://assets.hnb.lk/atdi/merchants/foo.jpg';
    expect(absolutizeHnbImageUrl(url)).toBe(url);
  });

  it('percent-encodes spaces in merchant folder names', () => {
    expect(
      absolutizeHnbImageUrl(
        'merchants/Flawless Diamond Jewellery/FlawlessDiamondJewellery.jpg',
      ),
    ).toBe(
      'https://assets.hnb.lk/atdi/merchants/Flawless%20Diamond%20Jewellery/FlawlessDiamondJewellery.jpg',
    );
  });
});

describe('parseHNBDetail terms + images', () => {
  it('extracts special terms and assets CDN logo from Venus-shaped HTML', () => {
    const offer = parseHNBDetail(
      '4670',
      {
        id: '4670',
        title: '20% off at Ceylon City Mart',
        from: '2026-12-11',
        to: '2026-12-12',
        cardType: 'Debit Card',
        thumb: 'merchants/ceylon-city-mart.jpg',
        content: `
          <p><strong>Merchant: </strong>Ceylon City Mart</p>
          <p><strong>Offer: </strong>20% off</p>
          <p><strong>Period: </strong>11th & 12th December 2026</p>
          <p><strong>Eligibility: </strong>All HNB Debit Cards</p>
          <p><strong>Location: </strong>Galle</p>
          <p><strong>Special Terms and Conditions:</strong></p>
          <ul>
            <li>Valid at Fashion and Retail sections only</li>
            <li>Maximum discount available bill value will be LKR 50,000</li>
          </ul>
          <p><strong>General Terms and Conditions:</strong></p>
          <ul><li>HNB decision is final</li></ul>
        `,
      },
      'Shopping',
      1,
    );

    expect(offer).not.toBeNull();
    expect(offer!.images.logo?.url).toBe(
      'https://assets.hnb.lk/atdi/merchants/ceylon-city-mart.jpg',
    );
    expect(offer!.offer.description).toBe('20% off');
    expect(offer!.offer.description).not.toMatch(/Period:|Eligibility:|HNB INSTALLMENT/i);
    expect(offer!.offer.specialConditions.join(' ')).toMatch(/Fashion and Retail/i);
    expect(offer!.offer.generalTerms.join(' ')).toMatch(/HNB decision is final/i);
    expect(offer!.merchant.location).toMatch(/Galle/i);
  });

  it('keeps installment prose out of description and splits Eg./IMPORTANT terms', () => {
    const offer = parseHNBDetail(
      '996',
      {
        id: '996',
        title: 'Up to 24 months 0% installments at Energywise',
        from: '2025-07-01',
        to: '2026-12-31',
        cardType: 'Credit Card',
        thumb: 'merchants/energywise.jpg',
        content: `
          <p><strong>Merchant: </strong>Energywise</p>
          <p><strong>Offer: </strong>0% + 3, 6 ,12 & 24 months installment plans for every transaction above Rs.10,000 to Rs.2.5 million</p>
          <p><strong>Period: </strong>Till 31st December 2026</p>
          <p><strong>Eligibility: </strong>All HNB Credit Cards (except Corporate, Business & Fuel cards)</p>
          <p><strong>Location: </strong>Horana Website : www.chiq.lk</p>
          <p><strong>HNB INSTALLMENT PROMOTION TERMS AND CONDITIONS:</strong> The card member may perform single purchases. Eg. Transaction performed on 26th December 2026 should be informed on/ or before the 31st December 2026. IMPORTANT – In the event that transactions made 5 days prior to billing cycle are to be converted, they will be converted only during the next billing period.</p>
        `,
      },
      'Electronics',
      1,
    );
    expect(offer!.offer.description).toMatch(/^0%/);
    expect(offer!.offer.description).not.toMatch(/HNB INSTALLMENT|Period:|Website/i);
    expect(offer!.merchant.location).toBe('Horana');
    expect(offer!.offer.generalTerms.some((t) => /^Eg\./i.test(t))).toBe(true);
    expect(offer!.offer.generalTerms.some((t) => /^IMPORTANT/i.test(t))).toBe(true);
    expect(offer!.installmentPlans.map((p) => p.months).sort((a, b) => a - b)).toEqual([3, 6, 12, 24]);
    expect(splitProseTerms('HNB INSTALLMENT PROMOTION TERMS AND CONDITIONS: One sentence. Eg. Example case. IMPORTANT – Final note.').length).toBeGreaterThanOrEqual(3);
  });
});
