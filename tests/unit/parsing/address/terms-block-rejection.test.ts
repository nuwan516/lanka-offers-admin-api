import { AddressEngine } from '@/parsing/address/address-engine';

describe('AddressEngine rejects T&C / eligibility prose', () => {
  const engine = new AddressEngine({ country: 'Sri Lanka', fallbackToMerchant: false });

  it('keeps Location city but drops Conditions blocks that mention Mastercard', () => {
    const text = [
      'Location: Mt. Lavinia',
      'Conditions: The promotions are open to all holders of Mastercard and Visa Credit Cards issued by Hatton National Bank PLC.',
    ].join('\n');

    const addresses = engine.extract(text, 'Siddhalepa Ayurveda Hospital');
    expect(addresses).toEqual(['Mt. Lavinia, Sri Lanka']);
    expect(addresses.join(' ')).not.toMatch(/Conditions:/i);
    expect(addresses.join(' ')).not.toMatch(/holders of Mastercard/i);
  });
});
