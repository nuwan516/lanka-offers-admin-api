import { extractSeylanPeriodText } from '@/banks/seylan/seylan-parser';
import { parsePeriod } from '@/parsing/period/period-engine';

describe('Seylan period phrase extraction', () => {
  it('pulls until-date phrases out of mixed validity copy', () => {
    const validity =
      '25% Off for Credit Cards Offer valid until 31st December 2026 Maximum transaction limit Rs.50,000/-';
    const phrase = extractSeylanPeriodText(validity, '25% off on Total Bill');
    expect(phrase.toLowerCase()).toContain('valid until 31st december 2026');

    const periods = parsePeriod(phrase, { today: '2026-11-27', fallbackYear: 2026 });
    expect(periods[0]?.validTo).toBe('2026-12-31');
  });

  it('returns validity text unchanged when no date is present', () => {
    const validity = 'Offer valid at All Cool Planet outlets Promo Code SEY25';
    expect(extractSeylanPeriodText(validity, '25% off')).toBe(validity);
  });

  it('prefers the year-bearing headline span over tier discount copy', () => {
    const offerText =
      'Up to 25% off Details / Promotions 15th November - 25th December 2026 Terms Valid at Tea Avenue from 15-Nov to 30-Nov 25% from 01-Dec to 25-Dec';
    const phrase = extractSeylanPeriodText('', offerText);
    expect(phrase.toLowerCase()).toContain('15th november - 25th december 2026');

    const periods = parsePeriod(phrase, { today: '2026-11-28', fallbackYear: 2026 });
    expect(periods[0]?.validFrom).toBe('2026-11-15');
    expect(periods[0]?.validTo).toBe('2026-12-25');
  });

  it('keeps compact from-to windows when no year headline exists', () => {
    const offerText =
      '15% off from 15-Nov to 30-Nov 25% off from 01-Dec to 25-Dec Minimum bill Rs.5000';
    const phrase = extractSeylanPeriodText('', offerText);
    const periods = parsePeriod(phrase, { today: '2026-11-28', fallbackYear: 2026 });
    expect(periods.map((p) => [p.validFrom, p.validTo])).toEqual([
      ['2026-11-15', '2026-11-30'],
      ['2026-12-01', '2026-12-25'],
    ]);
  });
});
