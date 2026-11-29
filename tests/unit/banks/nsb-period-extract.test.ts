import { extractNsbPeriodText } from '@/banks/nsb/nsb-parser';
import { parsePeriod } from '@/parsing/period/period-engine';

describe('NSB period phrase extraction', () => {
  it('isolates valid-only-on dates from long cashback T&C blobs', () => {
    const blob = [
      'The detailed specifications of the cash back offer are tabled below.',
      'Category Eligible Channel Promotion Time Cash back Offer Fuel Payments',
      '8:00:00 AM – 8:59:59 AM & 4:00:00 PM – 4:59:59 PM 10% (Max Rs. 500 per card)',
      'Promotion valid only on 31st October 2025 during the specified hours.',
      'NSB Debit ATM Card terms and conditions apply.',
    ].join(' ');

    const phrase = extractNsbPeriodText(null, blob);
    expect(phrase.toLowerCase()).toContain('valid only on 31st october 2025');

    const periods = parsePeriod(phrase, { today: '2026-11-27', fallbackYear: 2025 });
    expect(periods[0]?.validTo).toBe('2025-10-31');
    expect(periods[0]?.validFrom).toBe('2025-10-31');
  });

  it('prefers labeled promo-period field when present', () => {
    const phrase = extractNsbPeriodText('10th to 31st December 2025', 'long irrelevant body');
    expect(phrase).toBe('10th to 31st December 2025');
  });
});
