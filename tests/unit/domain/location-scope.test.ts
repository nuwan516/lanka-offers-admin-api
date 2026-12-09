import {
  determineLocationScope,
  LocationScope,
} from '@/domain/location-scope';

describe('Location Scope Domain Service', () => {
  it('identifies ONLINE scope from URL, app or web purchase evidence', () => {
    const res = determineLocationScope({
      title: '20% off on Daraz.lk with HNB credit cards',
      description: 'Visit www.daraz.lk or download the mobile app to redeem.',
      location: null,
      merchantName: 'Daraz',
    });
    expect(res.scope).toBe(LocationScope.ONLINE);
    expect(res.isGeocodableToCoordinates).toBe(false);
  });

  it('identifies NATIONWIDE scope for all outlets islandwide', () => {
    const res = determineLocationScope({
      title: 'Enjoy 15% off at all outlets islandwide',
      description: 'Offer valid at all supermarket outlets across Sri Lanka.',
      location: null,
      merchantName: 'Keells',
    });
    expect(res.scope).toBe(LocationScope.NATIONWIDE);
    expect(res.isGeocodableToCoordinates).toBe(false);
  });

  it('identifies SELECTED_OUTLETS and refuses to expand to all branches', () => {
    const res = determineLocationScope({
      title: 'Special discount at selected outlets',
      description: 'Available only at participating merchant outlets. Contact merchant for details.',
      location: 'selected outlets',
      merchantName: 'Pizza Hut',
    });
    expect(res.scope).toBe(LocationScope.SELECTED_OUTLETS);
    expect(res.scope).not.toBe(LocationScope.NATIONWIDE);
    expect(res.scope).not.toBe(LocationScope.EXPLICIT_BRANCH);
    expect(res.isGeocodableToCoordinates).toBe(false);
  });

  it('identifies EXPLICIT_BRANCH when a concrete branch is named', () => {
    const res = determineLocationScope({
      title: 'Valid at Kandy City Centre branch',
      description: 'Level 2, Kandy City Centre, Dalada Veediya, Kandy',
      location: 'Level 2, Kandy City Centre, Kandy',
      merchantName: 'Abans',
    });
    expect(res.scope).toBe(LocationScope.EXPLICIT_BRANCH);
    expect(res.isGeocodableToCoordinates).toBe(true);
  });

  it('identifies MULTIPLE_BRANCHES when several branches are explicitly listed', () => {
    const res = determineLocationScope({
      title: 'Dining discount in Colombo and Kandy',
      description: 'Valid at Colombo 03 branch and Kandy branch.',
      location: null,
      merchantName: 'The Manhattan Fish Market',
    });
    expect(res.scope).toBe(LocationScope.MULTIPLE_BRANCHES);
    expect(res.isGeocodableToCoordinates).toBe(true);
  });

  it('identifies DISTRICT_REGION scope for district-level restrictions', () => {
    const res = determineLocationScope({
      title: 'Exclusive offer for Colombo district',
      description: 'Valid across participating stores in the Colombo district.',
      location: null,
      merchantName: 'Damro',
    });
    expect(res.scope).toBe(LocationScope.DISTRICT_REGION);
    expect(res.region).toBe('Colombo');
    expect(res.isGeocodableToCoordinates).toBe(false);
  });

  it('does not geocode when island-wide wording and a street address both appear', () => {
    const res = determineLocationScope({
      title: 'Valid islandwide and at No. 10, Galle Road, Colombo 03',
      merchantName: 'Keells',
      addresses: ['No. 10, Galle Road, Colombo 03'],
    });
    expect(res.isGeocodableToCoordinates).toBe(false);
    expect(res.explanation).toMatch(/Ambiguous/i);
  });

  it('reads a street address that is only in the description', () => {
    const res = determineLocationScope({
      title: 'Weekend dining offer',
      description: 'Redeem at No. 45, Duplication Road, Colombo 04.',
      merchantName: 'Barefoot',
    });
    expect(res.scope).toBe(LocationScope.EXPLICIT_BRANCH);
    expect(res.isGeocodableToCoordinates).toBe(true);
  });

  it('preserves UNRESOLVED when evidence is insufficient without guessing coordinates', () => {
    const res = determineLocationScope({
      title: 'Enjoy seasonal savings with credit cards',
      description: 'Terms and conditions apply. General card promo.',
      location: null,
      merchantName: 'Promo Partner',
    });
    expect(res.scope).toBe(LocationScope.UNRESOLVED);
  });

  it('does NOT classify physical venues as ONLINE even if description contains a website URL', () => {
    const res = determineLocationScope({
      title: '20% off at Centauria Wild Udawalawa',
      description: 'Terms apply. Website: http://www.centauriahotels.com or visit https://www.hnb.net',
      location: 'Udawalawa',
      merchantName: 'Centauria Wild - Udawalawa',
      addresses: ['Udawalawa, Sri Lanka'],
    });
    expect(res.scope).not.toBe(LocationScope.ONLINE);
    expect(res.scope).toBe(LocationScope.EXPLICIT_BRANCH);
  });

  it('classifies offer with resolved geoLocations as physical EXPLICIT_BRANCH', () => {
    const res = determineLocationScope({
      title: '30% off at Radisson Hotel Kandy',
      description: 'Dine in promotion. Visit our website for details.',
      location: null,
      merchantName: 'Radisson Hotel Kandy',
      geoLocations: [{ latitude: 7.29, longitude: 80.63 }],
    });
    expect(res.scope).not.toBe(LocationScope.ONLINE);
    expect(res.scope).toBe(LocationScope.EXPLICIT_BRANCH);
  });
});

describe('merchant-name-only addresses', () => {
  it('does not treat "<merchant>, Sri Lanka" as a physical venue', () => {
    const r = determineLocationScope({
      title: 'Daraz 10% off online with promo code',
      merchantName: 'Daraz',
      addresses: ['Daraz, Sri Lanka'],
    });
    expect(r.scope).toBe(LocationScope.ONLINE);
    expect(r.isGeocodableToCoordinates).toBe(false);
  });

  it('still honours a real address', () => {
    const r = determineLocationScope({
      title: 'Dinner offer',
      merchantName: 'Pizza Hut',
      addresses: ['No 10, Galle Road, Colombo 03, Sri Lanka'],
    });
    expect(r.scope).toBe(LocationScope.EXPLICIT_BRANCH);
  });

  it('classifies website-in-title offers like Kiddoz (www.kiddoz.lk) as ONLINE even with stale geoLocations', () => {
    const r = determineLocationScope({
      title: 'Enjoy up to 60% off @ Kiddoz (www.kiddoz.lk) with NSB Debit Card',
      description: '...',
      merchantName: 'Kiddoz',
      location: null,
      geoLocations: [{ latitude: 6.8699, longitude: 79.8768, branchName: 'Kiddoz.lk' }],
    });
    expect(r.scope).toBe(LocationScope.ONLINE);
    expect(r.isGeocodableToCoordinates).toBe(false);
  });

  it('classifies domain-named merchants like tudo.lk and www.absolutebasics.lk as ONLINE', () => {
    const r = determineLocationScope({
      title: 'Great online deals at tudo.lk with ComBank Credit and Debit Cards',
      merchantName: 'tudo.lk',
      location: null,
    });
    expect(r.scope).toBe(LocationScope.ONLINE);
  });
});
