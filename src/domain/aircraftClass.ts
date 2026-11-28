/**
 * Aircraft classes drive the icon silhouette and, for the simulation, flight performance.
 * Figures are typical published values (cruise TAS, service ceiling, still-air range).
 */

export type IconClass = 'narrow' | 'wide' | 'jumbo' | 'regional' | 'turboprop' | 'bizjet' | 'light' | 'heli';

export interface Performance {
  cruiseKt: number;
  ceilingFt: number;
  rangeKm: number;
  climbFpm: number;
  descentFpm: number;
  icon: IconClass;
  /** ADS-B emitter category this class normally transmits. */
  category: string;
}

const P = (
  cruiseKt: number,
  ceilingFt: number,
  rangeKm: number,
  icon: IconClass,
  category: string,
  climbFpm = 2400,
  descentFpm = 2200,
): Performance => ({ cruiseKt, ceilingFt, rangeKm, climbFpm, descentFpm, icon, category });

export const PERFORMANCE: Readonly<Record<string, Performance>> = {
  // Airbus narrowbodies
  A318: P(447, 41000, 5700, 'narrow', 'A3'),
  A319: P(447, 39000, 6900, 'narrow', 'A3'),
  A320: P(447, 39000, 6100, 'narrow', 'A3'),
  A321: P(450, 39000, 5900, 'narrow', 'A3'),
  A19N: P(450, 39800, 6900, 'narrow', 'A3'),
  A20N: P(450, 39800, 6300, 'narrow', 'A3'),
  A21N: P(450, 39800, 7400, 'narrow', 'A3'),
  // Boeing narrowbodies
  B737: P(450, 41000, 5600, 'narrow', 'A3'),
  B738: P(453, 41000, 5400, 'narrow', 'A3'),
  B739: P(453, 41000, 5000, 'narrow', 'A3'),
  B37M: P(453, 41000, 6500, 'narrow', 'A3'),
  B38M: P(453, 41000, 6500, 'narrow', 'A3'),
  B39M: P(453, 41000, 6500, 'narrow', 'A3'),
  B3XM: P(453, 41000, 6100, 'narrow', 'A3'),
  B752: P(461, 42000, 7200, 'narrow', 'A4'),
  B753: P(461, 42000, 6300, 'narrow', 'A4'),
  BCS1: P(447, 41000, 5700, 'narrow', 'A3'),
  BCS3: P(447, 41000, 6200, 'narrow', 'A3'),
  C919: P(450, 39800, 5500, 'narrow', 'A3'),
  MD88: P(437, 37000, 3800, 'narrow', 'A3'),
  MD90: P(437, 37000, 3900, 'narrow', 'A3'),
  // Widebodies
  A306: P(460, 40000, 7500, 'wide', 'A5'),
  A310: P(460, 41000, 9500, 'wide', 'A5'),
  A332: P(470, 41000, 13400, 'wide', 'A5'),
  A333: P(470, 41000, 11700, 'wide', 'A5'),
  A338: P(470, 41450, 15100, 'wide', 'A5'),
  A339: P(470, 41450, 13300, 'wide', 'A5'),
  A359: P(488, 43100, 15000, 'wide', 'A5'),
  A35K: P(488, 43100, 16100, 'wide', 'A5'),
  B762: P(459, 43000, 7200, 'wide', 'A5'),
  B763: P(459, 43000, 11000, 'wide', 'A5'),
  B764: P(459, 43000, 10400, 'wide', 'A5'),
  B772: P(490, 43100, 9700, 'wide', 'A5'),
  B77L: P(490, 43100, 15800, 'wide', 'A5'),
  B77W: P(490, 43100, 13600, 'wide', 'A5'),
  B773: P(490, 43100, 11100, 'wide', 'A5'),
  B778: P(490, 43100, 16100, 'wide', 'A5'),
  B779: P(490, 43100, 13500, 'wide', 'A5'),
  B788: P(488, 43000, 13600, 'wide', 'A5'),
  B789: P(488, 43000, 14000, 'wide', 'A5'),
  B78X: P(488, 41000, 11900, 'wide', 'A5'),
  MD11: P(480, 43000, 12600, 'wide', 'A5'),
  // Four-engine heavies
  A388: P(488, 43000, 15000, 'jumbo', 'A5'),
  B744: P(490, 45000, 13400, 'jumbo', 'A5'),
  B748: P(493, 43100, 14300, 'jumbo', 'A5'),
  A343: P(470, 41000, 13500, 'jumbo', 'A5'),
  A346: P(480, 41000, 14600, 'jumbo', 'A5'),
  // Regional jets
  E170: P(430, 41000, 3900, 'regional', 'A3', 2800),
  E75L: P(430, 41000, 4000, 'regional', 'A3', 2800),
  E75S: P(430, 41000, 4000, 'regional', 'A3', 2800),
  E190: P(447, 41000, 4500, 'regional', 'A3', 2800),
  E195: P(447, 41000, 4200, 'regional', 'A3', 2800),
  E290: P(450, 41000, 5300, 'regional', 'A3', 2800),
  E295: P(450, 41000, 4900, 'regional', 'A3', 2800),
  CRJ2: P(430, 41000, 3000, 'regional', 'A2', 2800),
  CRJ7: P(447, 41000, 2600, 'regional', 'A3', 2800),
  CRJ9: P(447, 41000, 2900, 'regional', 'A3', 2800),
  CRJX: P(447, 41000, 3000, 'regional', 'A3', 2800),
  SU95: P(447, 40000, 4500, 'regional', 'A3', 2800),
  AJ27: P(430, 39000, 3700, 'regional', 'A3', 2600),
  // Turboprops
  AT43: P(270, 25000, 1300, 'turboprop', 'A2', 1600, 1500),
  AT45: P(270, 25000, 1500, 'turboprop', 'A2', 1600, 1500),
  AT72: P(275, 25000, 1500, 'turboprop', 'A2', 1500, 1500),
  AT75: P(275, 25000, 1500, 'turboprop', 'A2', 1500, 1500),
  AT76: P(275, 25000, 1500, 'turboprop', 'A2', 1500, 1500),
  DH8A: P(270, 25000, 1700, 'turboprop', 'A2', 1700, 1500),
  DH8C: P(285, 25000, 1700, 'turboprop', 'A2', 1700, 1500),
  DH8D: P(310, 27000, 2000, 'turboprop', 'A2', 1800, 1600),
  SF34: P(270, 25000, 1700, 'turboprop', 'A2', 1700, 1500),
  JS41: P(260, 25000, 1400, 'turboprop', 'A2', 1700, 1500),
  B190: P(270, 25000, 1100, 'turboprop', 'A2', 1600, 1500),
  PC12: P(270, 30000, 3300, 'turboprop', 'A1', 1500, 1500),
  C208: P(180, 25000, 1700, 'light', 'A1', 900, 1000),
  DHC6: P(170, 25000, 1400, 'turboprop', 'A1', 1300, 1200),
  // Business jets
  C25A: P(400, 45000, 2500, 'bizjet', 'A1', 3000, 2600),
  C56X: P(430, 45000, 3500, 'bizjet', 'A2', 3500, 2600),
  C68A: P(440, 45000, 5500, 'bizjet', 'A2', 3500, 2600),
  CL35: P(470, 45000, 5900, 'bizjet', 'A2', 3500, 2600),
  CL60: P(460, 41000, 7400, 'bizjet', 'A2', 3500, 2600),
  GLF5: P(488, 51000, 11000, 'bizjet', 'A2', 3500, 2600),
  GLF6: P(488, 51000, 12900, 'bizjet', 'A2', 3500, 2600),
  GLEX: P(488, 51000, 11000, 'bizjet', 'A2', 3500, 2600),
  LJ45: P(450, 51000, 3700, 'bizjet', 'A1', 3500, 2600),
  E55P: P(430, 45000, 3700, 'bizjet', 'A1', 3500, 2600),
  // Light aircraft and helicopters
  C172: P(110, 14000, 1200, 'light', 'A1', 700, 700),
  C182: P(140, 18000, 1700, 'light', 'A1', 900, 800),
  P28A: P(115, 14000, 1200, 'light', 'A1', 700, 700),
  SR22: P(180, 17500, 1900, 'light', 'A1', 1200, 1000),
  EC35: P(130, 15000, 600, 'heli', 'A7', 1500, 1200),
  EC45: P(130, 15000, 600, 'heli', 'A7', 1500, 1200),
  A139: P(155, 20000, 1000, 'heli', 'A7', 1500, 1200),
  R44: P(110, 14000, 550, 'heli', 'A7', 1000, 1000),
  S76: P(150, 15000, 800, 'heli', 'A7', 1500, 1200),
  B06: P(110, 13000, 550, 'heli', 'A7', 1000, 1000),
};

/** Display names for common types (the ICAO 8643 list carries many marketing variants). */
export const TYPE_NAMES: Readonly<Record<string, string>> = {
  A318: 'Airbus A318', A319: 'Airbus A319', A320: 'Airbus A320', A321: 'Airbus A321',
  A19N: 'Airbus A319neo', A20N: 'Airbus A320neo', A21N: 'Airbus A321neo',
  A306: 'Airbus A300-600', A310: 'Airbus A310', A332: 'Airbus A330-200', A333: 'Airbus A330-300',
  A338: 'Airbus A330-800neo', A339: 'Airbus A330-900neo', A343: 'Airbus A340-300', A346: 'Airbus A340-600',
  A359: 'Airbus A350-900', A35K: 'Airbus A350-1000', A388: 'Airbus A380-800',
  B737: 'Boeing 737-700', B738: 'Boeing 737-800', B739: 'Boeing 737-900', B37M: 'Boeing 737 MAX 7',
  B38M: 'Boeing 737 MAX 8', B39M: 'Boeing 737 MAX 9', B3XM: 'Boeing 737 MAX 10', B752: 'Boeing 757-200',
  B753: 'Boeing 757-300', B762: 'Boeing 767-200', B763: 'Boeing 767-300', B764: 'Boeing 767-400',
  B772: 'Boeing 777-200', B77L: 'Boeing 777-200LR / 777F', B77W: 'Boeing 777-300ER', B773: 'Boeing 777-300',
  B778: 'Boeing 777-8', B779: 'Boeing 777-9', B788: 'Boeing 787-8 Dreamliner', B789: 'Boeing 787-9 Dreamliner',
  B78X: 'Boeing 787-10 Dreamliner', B744: 'Boeing 747-400', B748: 'Boeing 747-8', MD11: 'McDonnell Douglas MD-11',
  MD88: 'McDonnell Douglas MD-88', MD90: 'McDonnell Douglas MD-90', BCS1: 'Airbus A220-100', BCS3: 'Airbus A220-300',
  C919: 'COMAC C919', AJ27: 'COMAC ARJ21', SU95: 'Sukhoi Superjet 100',
  E170: 'Embraer E170', E75L: 'Embraer E175', E75S: 'Embraer E175', E190: 'Embraer E190', E195: 'Embraer E195',
  E290: 'Embraer E190-E2', E295: 'Embraer E195-E2', CRJ2: 'Bombardier CRJ200', CRJ7: 'Bombardier CRJ700',
  CRJ9: 'Bombardier CRJ900', CRJX: 'Bombardier CRJ1000', AT43: 'ATR 42-300', AT45: 'ATR 42-500',
  AT72: 'ATR 72', AT75: 'ATR 72-500', AT76: 'ATR 72-600', DH8A: 'De Havilland Dash 8-100',
  DH8C: 'De Havilland Dash 8-300', DH8D: 'De Havilland Dash 8-400', SF34: 'Saab 340', JS41: 'BAe Jetstream 41',
  B190: 'Beechcraft 1900', PC12: 'Pilatus PC-12', C208: 'Cessna 208 Caravan', DHC6: 'De Havilland Twin Otter',
  C25A: 'Cessna Citation CJ2', C56X: 'Cessna Citation Excel', C68A: 'Cessna Citation Latitude',
  CL35: 'Bombardier Challenger 350', CL60: 'Bombardier Challenger 600', GLF5: 'Gulfstream G550',
  GLF6: 'Gulfstream G650', GLEX: 'Bombardier Global Express', LJ45: 'Learjet 45', E55P: 'Embraer Phenom 300',
  C172: 'Cessna 172 Skyhawk', C182: 'Cessna 182 Skylane', P28A: 'Piper PA-28 Cherokee', SR22: 'Cirrus SR22',
  EC35: 'Airbus H135', EC45: 'Airbus H145', A139: 'Leonardo AW139', R44: 'Robinson R44', S76: 'Sikorsky S-76',
  B06: 'Bell 206 JetRanger',
};

const CATEGORY_ICON: Readonly<Record<string, IconClass>> = {
  A1: 'light',
  A2: 'regional',
  A3: 'narrow',
  A4: 'narrow',
  A5: 'wide',
  A6: 'bizjet',
  A7: 'heli',
};

/**
 * Picks the icon for an aircraft from the best evidence available: the ICAO type
 * designator first (exact), then the type's wake category / species, then the ADS-B
 * emitter category, then a neutral default.
 */
export function iconClassFor(
  type: string | null | undefined,
  category: string | null | undefined,
  typeInfo?: { species?: string; wtc?: string; engineType?: string; engines?: string },
): IconClass {
  if (type) {
    const known = PERFORMANCE[type];
    if (known) return known.icon;
    if (typeInfo) {
      if (typeInfo.species === 'H') return 'heli';
      if (typeInfo.wtc === 'H' || typeInfo.wtc === 'J') return Number(typeInfo.engines) >= 4 ? 'jumbo' : 'wide';
      if (typeInfo.engineType === 'T') return 'turboprop';
      if (typeInfo.engineType === 'P' || typeInfo.wtc === 'L') return 'light';
      if (typeInfo.engineType === 'J') return 'narrow';
    }
  }
  if (category && CATEGORY_ICON[category]) return CATEGORY_ICON[category];
  return 'narrow';
}
