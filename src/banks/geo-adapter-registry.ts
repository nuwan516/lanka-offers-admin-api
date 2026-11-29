import { IGeoAdapter } from './geo-adapter';
import { HNBGeoAdapter } from './hnb/hnb-geo-adapter';
import { SampathGeoAdapter } from './sampath/sampath-geo-adapter';
import { BOCGeoAdapter } from './boc/boc-geo-adapter';
import { PeoplesGeoAdapter } from './peoples/peoples-geo-adapter';
import { SeylanGeoAdapter } from './seylan/seylan-geo-adapter';
import { NDBGeoAdapter } from './ndb/ndb-geo-adapter';
import { NSBGeoAdapter } from './nsb/nsb-geo-adapter';
import { ComBankGeoAdapter } from './combank/combank-geo-adapter';
import { DFCCGeoAdapter } from './dfcc/dfcc-geo-adapter';
import { PABCGeoAdapter } from './pabc/pabc-geo-adapter';
import { listBanksByCapability } from '@/config/banks';

// ─── Registry ─────────────────────────────────────────────────────────────────

const ADAPTERS: Record<string, IGeoAdapter> = {
  hnb: new HNBGeoAdapter(),
  sampath: new SampathGeoAdapter(),
  boc: new BOCGeoAdapter(),
  peoples: new PeoplesGeoAdapter(),
  seylan: new SeylanGeoAdapter(),
  ndb: new NDBGeoAdapter(),
  nsb: new NSBGeoAdapter(),
  combank: new ComBankGeoAdapter(),
  dfcc: new DFCCGeoAdapter(),
  pabc: new PABCGeoAdapter(),
};

/**
 * Get the geo adapter for a specific bank.
 * @throws if the bank is not registered.
 */
export function getGeoAdapter(bankName: string): IGeoAdapter {
  const adapter = ADAPTERS[bankName.toLowerCase()];
  if (!adapter) {
    throw new Error(
      `No geo adapter registered for bank: "${bankName}". Available: ${Object.keys(ADAPTERS).join(', ')}`,
    );
  }
  return adapter;
}

/** List all registered bank names. */
export function listSupportedBanks(): string[] {
  return listBanksByCapability('geocode').filter((bank) => ADAPTERS[bank]);
}
