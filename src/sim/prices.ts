// The prices and tariffs (src/data/prices.json) for the sim, like
// equipment.ts does for the equipment catalog. The UI gets the same data
// in FullState.prices.
import type { PricesData } from '../shared/types';
import pricesJson from '../data/prices.json';

/** Every price and tariff of the game, in rupiah (shared/prices.ts reads it). */
export const PRICES: PricesData = pricesJson;
