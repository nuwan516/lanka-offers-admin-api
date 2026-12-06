import { evaluateSiteEffect, type SiteEffectsConfig } from '@/domain/site-effects';

const base: SiteEffectsConfig = {
  enabled: true,
  effectType: 'snow',
  intensity: 'medium',
  scope: 'homepage',
  label: 'Christmas 2026',
  activeFrom: null,
  activeTo: null,
  updatedAt: '2026-12-01T00:00:00.000Z',
};

describe('evaluateSiteEffect', () => {
  it('shows when enabled with a non-none effect and open window', () => {
    const result = evaluateSiteEffect(base, new Date('2026-12-06T10:00:00.000Z'));
    expect(result).toEqual({
      show: true,
      effectType: 'snow',
      intensity: 'medium',
      scope: 'homepage',
      label: 'Christmas 2026',
    });
  });

  it('hides when disabled', () => {
    const result = evaluateSiteEffect(
      { ...base, enabled: false },
      new Date('2026-12-06T10:00:00.000Z')
    );
    expect(result.show).toBe(false);
    expect(result.effectType).toBe('none');
  });

  it('hides when effectType is none', () => {
    const result = evaluateSiteEffect(
      { ...base, effectType: 'none' },
      new Date('2026-12-06T10:00:00.000Z')
    );
    expect(result.show).toBe(false);
    expect(result.effectType).toBe('none');
  });

  it('respects activeFrom / activeTo window', () => {
    const config: SiteEffectsConfig = {
      ...base,
      activeFrom: '2026-12-01T00:00:00.000Z',
      activeTo: '2027-01-07T00:00:00.000Z',
    };
    expect(evaluateSiteEffect(config, new Date('2026-11-30T23:59:59.000Z')).show).toBe(false);
    expect(evaluateSiteEffect(config, new Date('2026-12-25T12:00:00.000Z')).show).toBe(true);
    expect(evaluateSiteEffect(config, new Date('2027-01-08T00:00:00.000Z')).show).toBe(false);
  });
});
