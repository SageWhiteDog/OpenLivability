export type ViewScale = 'province' | 'city';

export type ProvinceGoal = 'sojourn' | 'career' | 'wellness' | 'costValue';

export type HsrOrigin = 'hangzhou' | 'shanghai';

export type CityAtmosphereLens = 'clean' | 'dining' | 'malls' | 'dual';

export type CitySortMode = 'recommended' | 'vibrant' | 'cheapest' | 'transit' | 'quiet';

export type SpotlightRadiusMode = 'auto' | 1.8 | 2.8 | 3.8;

export type SpotlightPoiCategory =
  | 'overview'
  | 'dining_all'
  | 'takeout_night'
  | 'coffee_tea'
  | 'malls_supermarket';

export type RouteMode = 'transit' | 'riding' | 'driving';

export interface SpotlightLayerToggles {
  dining: boolean;
  malls: boolean;
  transit: boolean;
  amenities: boolean;
}

export interface ProvinceFilters {
  quiet52: boolean;
  goodWater: boolean;
  hasForest: boolean;
  hasGrade3: boolean;
  hsrHz60: boolean;
  hsrSh90: boolean;
  highSavings: boolean;
}

export interface CityFilters {
  useCommute: boolean;
  maxCommuteMin: number;
  maxRent: number;
  selectedCountyAdcode: string | null;
  sortBy: CitySortMode;
  onlyElevator?: boolean;
  onlyInBudget?: boolean;
}

export interface ShortlistFunnelFilters {
  onlyElevator: boolean;
  metro10Min: boolean;
  highTakeout: boolean;
  quiet525: boolean;
  hasMall15: boolean;
}

export interface CityInfo {
  code: string;
  name: string;
  shortName: string;
  center: [number, number];
  bbox: [number, number, number, number];
  mode: 'deep' | 'standard' | 'unified';
  hasMetro: boolean;
  countyCodes: string[];
  rings: [number, number][][];
}

export interface CountyInfo {
  adcode: string;
  name: string;
  cityCode: string;
  cityName: string;
  center: [number, number];
  urbanCenter?: [number, number];
  bbox: [number, number, number, number];
  rings: [number, number][][];
  hsr: {
    nearestStation: string;
    stationDistKm: number;
    toHangzhouMin: number;
    toShanghaiMin: number;
    directHsr: boolean;
    corridor: string;
  };
  scores: {
    sojourn: number;
    career: number;
    wellness: number;
    costValue: number;
  };
  metrics: {
    population: number;
    communities: number;
    residentialQuarters: number;
    noiseDb: number;
    waterGrade: number;
    waterLabel: string;
    forestParks: number;
    forestAreaHa: number;
    grade3Hospitals: number;
    hospitals: number;
    schools: number;
    libraries: number;
    museums: number;
    heritageCount: number;
    farmersMarkets: number;
    greenHotels: number;
    publicHousing: number;
    sportsVenues: number;
    bikeStations: number;
    parkingLots: number;
    evStations: number;
    eldercareCenters: number;
    eldercareBeds: number;
    urbanIncome: number;
    urbanConsumption: number;
    savingsRate: number;
    highTechCount: number;
    techSmeCount: number;
    listedCompanies: number;
    marketEntities: number;
    trustedMerchants: number;
    hzSecondHandPrice: number;
    estMonthlyLivingCost: number;
  };
  highlights: {
    forestParkNames: string[];
    museumNames: string[];
    townNames: { name: string; industry: string }[];
    heritageSamples: string[];
    priceTrend: { ym: string; price: number }[];
  };
  verdict: {
    headline: string;
    pros: string[];
    cons: string[];
  };
}

export interface HsrStation {
  name: string;
  lon: number;
  lat: number;
  toHzMin: number;
  toShMin: number;
  direct: boolean;
  corridor: string;
}

export interface MetroLine {
  name: string;
  color: string;
  coords: [number, number][];
}

export interface MetroStation {
  name: string;
  lon: number;
  lat: number;
  lines: string[];
  busLinesCount?: number;
}

export interface MetroNetwork {
  lines: MetroLine[];
  stations: MetroStation[];
}

export interface PoiPoint {
  name: string;
  lon: number;
  lat: number;
  adcode: string;
  cityCode: string;
  level?: string;
  type?: string;
  docks?: number;
  exact?: boolean;
}

export interface MallPoi {
  name: string;
  kind: string;
  lon: number;
  lat: number;
  adcode: string;
  cityCode: string;
}

export interface DiningCluster {
  lon: number;
  lat: number;
  cnt: number;
  cityCode: string;
  adcode: string;
}

export interface MarketPoi {
  name: string;
  lon: number;
  lat: number;
  adcode: string;
  cityCode: string;
}

export interface DatasetCatalogItem {
  name: string;
  category: string;
  layer: string;
  usage: string;
  fileCount: number;
  records: number;
  status: string;
}

export interface ZjLivabilityData {
  cities: CityInfo[];
  counties: Record<string, CountyInfo>;
  hsrStations: HsrStation[];
  hsrLines: { name: string; coords: [number, number][] }[];
  cityMetros: Record<string, MetroNetwork>;
  provincialPois: {
    libraries: PoiPoint[];
    bikeHubs: PoiPoint[];
    hospitals: PoiPoint[];
    parks: PoiPoint[];
  };
  datasetCatalog?: DatasetCatalogItem[];
}

export interface WorkHub {
  id: string;
  name: string;
  desc: string;
  lon: number;
  lat: number;
  nearestMetro: string;
  metroLines: string[];
}

export interface HzGridCell {
  id: string;
  lon: number;
  lat: number;
  county: string;
  plate: string;
  estRent: number;
  priceSqm: number;
  noiseDb: number;
  livability: number;
  nearestMetro: string;
  distMetroKm: number;
  distHospKm: number;
  distParkKm: number;
  libMin: number;
}

export interface RentalCompound {
  id: string;
  name: string;
  cityCode: string;
  adcode: string;
  lon: number;
  lat: number;
  county: string;
  plate: string;
  estRent: number;
  rentShared: number;
  rent2b: number;
  priceSqm: number;
  noiseDb: number;
  livability: number;
  diningCount18: number;
  mallCount18: number;
  nearestMallName: string;
  nearestMallLon: number;
  nearestMallLat: number;
  nearestMallKm: number;
  metroName: string;
  metroLon: number;
  metroLat: number;
  metroKm: number;
  metroLines: string[];
  transitKind?: 'metro' | 'hsr';
  hospName: string;
  hospLon: number;
  hospLat: number;
  hospKm: number;
  parkName: string;
  parkLon: number;
  parkLat: number;
  parkKm: number;
  libName: string;
  libLon: number;
  libLat: number;
  libKm: number;
  marketName: string;
  marketLon: number;
  marketLat: number;
  marketKm: number;
  buildings: { h: number; ring: [number, number][] }[];
  // Optional WorkBuddy / Beike snapshot enrichment fields
  buildYear?: number;
  buildingType?: string;
  hasElevator?: boolean;
  listingCount?: number;
  rentSource?: 'beike-snapshot' | 'gov-calibrated';
  rentBadge?: string;
  detailUrl?: string;
}

export type HzCompound = RentalCompound;

export interface HzDeepData {
  radiusKm: number;
  workHubs: WorkHub[];
  metroEdges: [number, number, number][];
  gridCells: HzGridCell[];
  compounds: RentalCompound[];
}

export interface ZjCityRentalData {
  workHubsByCity: Record<string, WorkHub[]>;
  metroEdgesByCity: Record<string, [number, number, number][]>;
  malls: MallPoi[];
  diningClusters: DiningCluster[];
  markets: MarketPoi[];
  compounds: RentalCompound[];
}

export interface RealPoiItem {
  id: string;
  name: string;
  category: SpotlightPoiCategory;
  typeLabel: string;
  address: string;
  lon: number;
  lat: number;
  distanceM: number;
  walkMin: number;
  rating?: string;
  cost?: string;
}

export interface CompoundHousingProfile {
  elevatorType: '高层电梯' | '小高层电梯' | '多层步梯' | '混合住宅';
  elevatorBadge: '🛗电梯' | '🪜步梯' | '🏢住宅';
  hasElevatorLikely: boolean;
  floorsLabel: string;
  eraLabel: string;
  buildYear?: number;
  takeoutLabel: string;
  provenance: string;
}

export interface MultimodalRoutePlan {
  label: string;
  timeMin: number;
  walkM: number;
  costYuan?: number;
  summary: string;
  segments: string[];
  path: [number, number][];
}

export interface MultimodalRouteResult {
  targetName: string;
  targetLon: number;
  targetLat: number;
  source: 'amap-live' | 'spatial-est';
  transit: {
    plans: MultimodalRoutePlan[];
  };
  riding: {
    timeMin: number;
    distanceKm: number;
    path: [number, number][];
  };
  driving: {
    timeMin: number;
    distanceKm: number;
    taxiYuan?: number;
    path: [number, number][];
  };
}

export interface SelectedMetroStationView {
  station: MetroStation;
  cityCode: string;
  nearbyCompounds800m: (RentalCompound & { walkM: number; walkMin: number })[];
  nearbyCompounds1500m: (RentalCompound & { walkM: number; walkMin: number })[];
}

export interface CustomSpotInspection {
  title: string;
  subtitle: string;
  lon: number;
  lat: number;
  city: CityInfo;
  county: CountyInfo | null;
  nearestMetro?: { name: string; lon: number; lat: number; km: number; lines: string[] } | null;
  nearestMall?: { name: string; kind: string; lon: number; lat: number; km: number } | null;
  nearestLib?: { name: string; lon: number; lat: number; km: number } | null;
  nearestHosp?: { name: string; lon: number; lat: number; km: number; exact?: boolean } | null;
  nearestPark?: { name: string; lon: number; lat: number; km: number; exact?: boolean } | null;
  nearestMarket?: { name: string; lon: number; lat: number; km: number } | null;
  nearestBike?: { name: string; lon: number; lat: number; km: number; docks?: number } | null;
}

export interface CompoundSpotlightAnalysis {
  effectiveRadiusKm: 1.8 | 2.8 | 3.8;
  autoExpanded: boolean;
  diagnosisLine: string;
  nearbyMalls: (MallPoi & { km: number })[];
  nearbyMetros: (MetroStation & { km: number; walkMin: number })[];
  activeMetroLineNames: string[];
  nearbyParks: (PoiPoint & { km: number })[];
  nearestHosp: { name: string; lon: number; lat: number; km: number } | null;
  nearestLib: { name: string; lon: number; lat: number; km: number } | null;
  nearestMarket: { name: string; lon: number; lat: number; km: number } | null;
  diningPointsInCircle: DiningCluster[];
  diningTotalCount: number;
  diningLevel: '烟火极旺' | '餐饮丰富' | '日常配套' | '清静居住区';
  recommendedZoom: number;
}

export interface AdvisorRecommendation {
  id: string;
  kind: 'county' | 'compound';
  label: string;
  cityCode: string;
  adcode: string;
  lon: number;
  lat: number;
  score: number;
  subtitle?: string;
}

export interface AiMapAction {
  mode: 'province' | 'city' | 'hangzhou';
  summary: string;
  targetCityCode?: string | null;
  targetAdcode?: string | null;
  highlightAdcodes: string[];
  highlightCompounds: string[];
  highlightMetroLines: string[];
  destination?: { name: string; lon: number; lat: number } | null;
}

export interface AdvisorContext {
  targetCityCode?: string | null;
  targetAdcode?: string | null;
  maxRent?: number | null;
  destination?: { name: string; lon: number; lat: number } | null;
  metroLines?: string[];
  needQuiet?: boolean;
  needVibrant?: boolean;
  needForest?: boolean;
  onlyElevator?: boolean;
}

export interface AdvisorMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  engine?: string;
  recommendations?: AdvisorRecommendation[];
  shortlistIds?: string[];
  suggestedFollowUps?: string[];
  mapAction?: AiMapAction | null;
}

export interface UserApiConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface PKEntry {
  id: string;
  kind: 'county' | 'compound';
  title: string;
  subtitle: string;
  county?: CountyInfo;
  compound?: RentalCompound;
  commuteMin?: number;
}
