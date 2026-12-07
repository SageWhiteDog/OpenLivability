import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Scale } from 'lucide-react';
import { getLandmarksForCity } from './data/cityLandmarks';
import { AppleMapView } from './components/AppleMapView';
import { DatasetCatalogModal } from './components/DatasetCatalogModal';
import { LeftPanel } from './components/LeftPanel';
import { McpInfoModal } from './components/McpInfoModal';
import { PKCompareModal } from './components/PKCompareModal';
import { RightInspector } from './components/RightInspector';
import { TopBar } from './components/TopBar';
import {
  AdvisorContext,
  AdvisorMessage,
  AdvisorRecommendation,
  AiMapAction,
  CityAtmosphereLens,
  CityFilters,
  CustomSpotInspection,
  HsrOrigin,
  HzDeepData,
  MetroStation,
  MultimodalRouteResult,
  PKEntry,
  ProvinceFilters,
  ProvinceGoal,
  RealPoiItem,
  RentalCompound,
  RouteMode,
  SelectedMetroStationView,
  ShortlistFunnelFilters,
  SpotlightLayerToggles,
  SpotlightPoiCategory,
  SpotlightRadiusMode,
  UserApiConfig,
  ViewScale,
  WorkHub,
  ZjCityRentalData,
  ZjLivabilityData,
} from './types';
import { gcj02ToWgs84 } from './utils/coordTransform';
import { fetchMultimodalRoutes, fetchNearbyRealPois } from './utils/amapClient';
import {
  computeCommuteMap,
  computeCompoundSpotlight,
  computeMetroStationView,
  findCountyAtPoint,
  haversineKm,
  inferCompoundHousingProfile,
} from './utils/spatialEngine';

const FAVORITES_STORAGE_KEY = 'openlivability_favorites_v3';
const USER_API_STORAGE_KEY = 'openlivability_byok_v1';

const DEFAULT_USER_API_CONFIG: UserApiConfig = {
  apiKey: '',
  baseUrl: 'https://api.deepseek.com/v1/chat/completions',
  model: 'deepseek-chat',
};

function loadInitialUserApiConfig(): UserApiConfig {
  try {
    const raw = window.localStorage.getItem(USER_API_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_USER_API_CONFIG };
    const parsed = JSON.parse(raw);
    return {
      apiKey: typeof parsed?.apiKey === 'string' ? parsed.apiKey : '',
      baseUrl: typeof parsed?.baseUrl === 'string' && parsed.baseUrl.trim() ? parsed.baseUrl : DEFAULT_USER_API_CONFIG.baseUrl,
      model: typeof parsed?.model === 'string' && parsed.model.trim() ? parsed.model : DEFAULT_USER_API_CONFIG.model,
    };
  } catch {
    return { ...DEFAULT_USER_API_CONFIG };
  }
}

function normalizeChatCompletionsUrl(raw: string): string {
  const cleaned = (raw || DEFAULT_USER_API_CONFIG.baseUrl).trim().replace(/\/+$/, '');
  if (!cleaned) return DEFAULT_USER_API_CONFIG.baseUrl;
  if (/\/chat\/completions$/i.test(cleaned)) return cleaned;
  if (/\/v1$/i.test(cleaned)) return `${cleaned}/chat/completions`;
  return `${cleaned}/v1/chat/completions`;
}

const DEFAULT_PROVINCE_FILTERS: ProvinceFilters = {
  quiet52: true,
  goodWater: true,
  hasForest: true,
  hasGrade3: false,
  hsrHz60: false,
  hsrSh90: false,
  highSavings: false,
};

const DEFAULT_CITY_FILTERS: CityFilters = {
  useCommute: false,
  maxCommuteMin: 35,
  maxRent: 6000,
  selectedCountyAdcode: null,
  sortBy: 'recommended',
  onlyElevator: false,
  onlyInBudget: false,
};

const DEFAULT_SPOTLIGHT_LAYERS: SpotlightLayerToggles = {
  dining: true,
  malls: true,
  transit: true,
  amenities: true,
};

const DEFAULT_FUNNEL: ShortlistFunnelFilters = {
  onlyElevator: false,
  metro10Min: false,
  highTakeout: false,
  quiet525: false,
  hasMall15: false,
};

function loadInitialFavorites(): string[] {
  try {
    const raw = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [zjData, setZjData] = useState<ZjLivabilityData | null>(null);
  const [hzDeep, setHzDeep] = useState<HzDeepData | null>(null);
  const [rentalRaw, setRentalRaw] = useState<ZjCityRentalData | null>(null);
  const [calibratedRents, setCalibratedRents] = useState<{
    rentsById?: Record<string, any>;
    extraCompounds?: RentalCompound[];
  } | null>(null);
  const [beikeSnapshot, setBeikeSnapshot] = useState<any | null>(null);
  const [amapProxyReady, setAmapProxyReady] = useState(true);
  const [serverAdvisorReady, setServerAdvisorReady] = useState(false);
  const [userApiConfig, setUserApiConfig] = useState<UserApiConfig>(loadInitialUserApiConfig);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [scale, setScale] = useState<ViewScale>('province');
  const [activeCityCode, setActiveCityCode] = useState('330100');
  const [selectedCountyCode, setSelectedCountyCode] = useState<string | null>(null);
  const [selectedCompound, setSelectedCompound] = useState<RentalCompound | null>(null);
  const [customSpot, setCustomSpot] = useState<CustomSpotInspection | null>(null);
  const [selectedMetroStation, setSelectedMetroStation] = useState<SelectedMetroStationView | null>(null);

  const [leftOpen, setLeftOpen] = useState(true);
  const [leftTab, setLeftTab] = useState<'filter' | 'advisor' | 'wishlist'>('filter');
  const [datasetModalOpen, setDatasetModalOpen] = useState(false);
  const [mcpModalOpen, setMcpModalOpen] = useState(false);

  const [provinceGoal, setProvinceGoal] = useState<ProvinceGoal>('sojourn');
  const [hsrOrigin, setHsrOrigin] = useState<HsrOrigin>('hangzhou');
  const [provinceFilters, setProvinceFilters] = useState<ProvinceFilters>({ ...DEFAULT_PROVINCE_FILTERS });

  const [workAnchor, setWorkAnchor] = useState<{ name: string; lon: number; lat: number; isCustom?: boolean }>({
    name: '滨江高新·大厂区',
    lon: 120.1932,
    lat: 30.2054,
  });
  const [pickingWorkHub, setPickingWorkHub] = useState(false);
  const [cityFilters, setCityFilters] = useState<CityFilters>({ ...DEFAULT_CITY_FILTERS });
  const [atmosphereLens, setAtmosphereLens] = useState<CityAtmosphereLens>('clean');
  const [showPricePills, setShowPricePills] = useState(true);

  const [spotlightRadiusMode, setSpotlightRadiusMode] = useState<SpotlightRadiusMode>('auto');
  const [spotlightLayers, setSpotlightLayers] = useState<SpotlightLayerToggles>({ ...DEFAULT_SPOTLIGHT_LAYERS });
  const [spotlightPoiCategory, setSpotlightPoiCategory] = useState<SpotlightPoiCategory>('overview');
  const [spotlightRealPois, setSpotlightRealPois] = useState<RealPoiItem[]>([]);
  const [realPoisLoading, setRealPoisLoading] = useState(false);
  const [selectedRealPoi, setSelectedRealPoi] = useState<RealPoiItem | null>(null);

  const [sampledHeightsMap, setSampledHeightsMap] = useState<Record<string, number[]>>({});

  // Multimodal Route State inside Inspector
  const [routeTarget, setRouteTarget] = useState<{ name: string; lon: number; lat: number }>({
    name: '滨江高新·大厂区',
    lon: 120.1932,
    lat: 30.2054,
  });
  const [activeRouteMode, setActiveRouteMode] = useState<RouteMode>('transit');
  const [activeTransitPlanIdx, setActiveTransitPlanIdx] = useState(0);
  const [multimodalRoute, setMultimodalRoute] = useState<MultimodalRouteResult | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);

  // Favorites & Funnel Shortlist & Multi-turn Advisor Context
  const [favoriteIdsList, setFavoriteIdsList] = useState<string[]>(loadInitialFavorites);
  const [shortlistIdsList, setShortlistIdsList] = useState<string[]>([]);
  const [shortlistFunnel, setShortlistFunnel] = useState<ShortlistFunnelFilters>({ ...DEFAULT_FUNNEL });
  const [advisorContext, setAdvisorContext] = useState<AdvisorContext>({});
  const [aiAction, setAiAction] = useState<AiMapAction | null>(null);
  const [messages, setMessages] = useState<AdvisorMessage[]>([]);
  const [advisorLoading, setAdvisorLoading] = useState(false);

  const [pkList, setPkList] = useState<PKEntry[]>([]);
  const [pkModalOpen, setPkModalOpen] = useState(false);

  const [flyRequest, setFlyRequest] = useState<{
    lon: number;
    lat: number;
    zoom: number;
    pitch: number;
    bearing: number;
    ts: number;
  } | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(favoriteIdsList));
    } catch {
      // Ignore storage quota errors
    }
  }, [favoriteIdsList]);

  useEffect(() => {
    let alive = true;
    Promise.all([
      fetch('./data/zj_livability.json').then((r) => r.json()),
      fetch('./data/hz_deep.json').then((r) => r.json()),
      fetch('./data/zj_city_rental.json').then((r) => r.json()),
      fetch('./data/v3_calibrated_rents.json').then((r) => r.json()).catch(() => null),
      fetch('/api/health').then((r) => (r.ok ? r.json() : { amapProxyReady: false })).catch(() => ({ amapProxyReady: false })),
      fetch('/api/beike/hz-snapshot').then((r) => (r.ok ? r.json() : { ready: false })).catch(() => ({ ready: false })),
    ])
      .then(([zj, hz, rt, cal, health, snap]: [ZjLivabilityData, HzDeepData, ZjCityRentalData, any, any, any]) => {
        if (!alive) return;
        setZjData(zj);
        setHzDeep(hz);
        setRentalRaw(rt);
        if (cal) setCalibratedRents(cal);
        setAmapProxyReady(Boolean(health?.amapProxyReady));
        setServerAdvisorReady(Boolean(health?.deepseekConfigured));
        if (snap?.ready && snap.snapshot) {
          setBeikeSnapshot(snap.snapshot);
        }
        const binjiangHub = hz.workHubs.find((w) => w.id === 'binjiang') || hz.workHubs[0];
        if (binjiangHub) {
          const initAnchor = { name: binjiangHub.name, lon: binjiangHub.lon, lat: binjiangHub.lat };
          setWorkAnchor(initAnchor);
          setRouteTarget(initAnchor);
        }
        setLoading(false);
      })
      .catch((err) => {
        if (!alive) return;
        setError(String(err));
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  // Merge 3D building footprints + v3 multi-factor calibrated rents + optional Beike real-rental snapshot
  const rentalData = useMemo<ZjCityRentalData | null>(() => {
    if (!rentalRaw || !hzDeep) return rentalRaw;
    const hzBldMap = new Map<string, RentalCompound['buildings']>();
    for (const c of hzDeep.compounds) {
      if (c.buildings?.length) hzBldMap.set(c.id, c.buildings);
    }

    const calMap = calibratedRents?.rentsById || {};
    const calExtras: RentalCompound[] = calibratedRents?.extraCompounds || [];
    const matchedSnap: Record<string, any> = beikeSnapshot?.matchedCompounds || {};
    const extraSnap: any[] = beikeSnapshot?.extraHotCompounds || [];

    const combinedBase = [...rentalRaw.compounds, ...calExtras];
    const enrichedBase = combinedBase.map((c) => {
      const cal = calMap[c.id];
      const s = matchedSnap[c.id];
      const baseWithCal = cal
        ? {
            ...c,
            estRent: cal.estRent ?? c.estRent,
            rentShared: cal.rentShared ?? c.rentShared,
            rent2b: cal.rent2b ?? c.rent2b,
            hasElevator: cal.hasElevator !== undefined ? cal.hasElevator : c.hasElevator,
            rentBadge: cal.rentBadge,
          }
        : c;

      return {
        ...baseWithCal,
        buildings: c.buildings?.length ? c.buildings : hzBldMap.get(c.id) || [],
        ...(s
          ? {
              estRent: s.estRentReal || baseWithCal.estRent,
              rentShared: s.rentShared || baseWithCal.rentShared,
              rent2b: s.rent2b || baseWithCal.rent2b,
              priceSqm: s.priceSqmReal || baseWithCal.priceSqm,
              buildYear: s.buildYear || baseWithCal.buildYear,
              hasElevator: s.hasElevator !== undefined ? s.hasElevator : baseWithCal.hasElevator,
              buildingType: s.buildingType || baseWithCal.buildingType,
              listingCount: s.listingCount || baseWithCal.listingCount,
              detailUrl: s.detailUrl || baseWithCal.detailUrl,
              rentSource: 'beike-snapshot' as const,
            }
          : { rentSource: c.rentSource || ('gov-calibrated' as const) }),
      };
    });

    const existingNames = new Set(enrichedBase.map((c) => c.name));
    const extras: RentalCompound[] = [];
    extraSnap.forEach((ex, idx) => {
      if (!ex?.name || existingNames.has(ex.name) || !ex.lon || !ex.lat) return;
      const [wLon, wLat] = ex.coordSys === 'WGS-84' ? [ex.lon, ex.lat] : gcj02ToWgs84(ex.lon, ex.lat);
      extras.push({
        id: ex.id || `bk_extra_${idx}`,
        name: ex.name,
        cityCode: '330100',
        adcode: ex.adcode || '330110',
        lon: wLon,
        lat: wLat,
        county: ex.county || '余杭区',
        plate: ex.plate || '热门租房板块',
        estRent: ex.estRentReal || 3200,
        rentShared: ex.rentShared || 1700,
        rent2b: ex.rent2b || 4500,
        priceSqm: ex.priceSqmReal || 36000,
        noiseDb: 52.8,
        livability: 84,
        diningCount18: 36,
        mallCount18: 1,
        nearestMallName: ex.nearestMallName || '区域商圈',
        nearestMallLon: wLon,
        nearestMallLat: wLat,
        nearestMallKm: 1.1,
        metroName: ex.metroName || '近地铁',
        metroLon: wLon,
        metroLat: wLat,
        metroKm: 0.7,
        metroLines: ex.metroLines || [],
        hospName: '区域医院',
        hospLon: wLon,
        hospLat: wLat,
        hospKm: 2.2,
        parkName: '城市公园',
        parkLon: wLon,
        parkLat: wLat,
        parkKm: 1.0,
        libName: '城市书房',
        libLon: wLon,
        libLat: wLat,
        libKm: 1.5,
        marketName: '便民农贸',
        marketLon: wLon,
        marketLat: wLat,
        marketKm: 0.8,
        buildings: [],
        buildYear: ex.buildYear,
        hasElevator: ex.hasElevator,
        buildingType: ex.buildingType,
        listingCount: ex.listingCount,
        detailUrl: ex.detailUrl,
        rentSource: 'beike-snapshot',
      });
    });

    return {
      ...rentalRaw,
      compounds: [...enrichedBase, ...extras],
    };
  }, [rentalRaw, hzDeep, calibratedRents, beikeSnapshot]);

  const activeCity = useMemo(() => {
    if (!zjData) return null;
    return zjData.cities.find((c) => c.code === activeCityCode) || zjData.cities[0];
  }, [zjData, activeCityCode]);

  const activeWorkHubs = useMemo(() => {
    if (!rentalData || !hzDeep) return [];
    return rentalData.workHubsByCity[activeCityCode] || hzDeep.workHubs;
  }, [rentalData, hzDeep, activeCityCode]);

  const allCityCompounds = useMemo(() => {
    if (!rentalData) return [];
    return rentalData.compounds.filter((c) => {
      if (c.cityCode !== activeCityCode) return false;
      if (cityFilters.selectedCountyAdcode && c.adcode !== cityFilters.selectedCountyAdcode) return false;
      return true;
    });
  }, [rentalData, activeCityCode, cityFilters.selectedCountyAdcode]);

  const commute = useMemo(() => {
    if (!zjData || !hzDeep || !rentalData) {
      return {
        stationMinutes: new Float64Array(0),
        cellMinutes: new Map<string, number>(),
        compoundMinutes: new Map<string, number>(),
        isochroneRing: [] as [number, number][],
      };
    }
    const stations = zjData.cityMetros[activeCityCode]?.stations || [];
    const edges = rentalData.metroEdgesByCity[activeCityCode] || [];
    const cells = activeCityCode === '330100' ? hzDeep.gridCells : [];
    return computeCommuteMap(
      workAnchor.lon,
      workAnchor.lat,
      cityFilters.maxCommuteMin,
      stations,
      edges,
      cells,
      allCityCompounds
    );
  }, [zjData, hzDeep, rentalData, activeCityCode, workAnchor, cityFilters.maxCommuteMin, allCityCompounds]);

  const matchedCompounds = useMemo(() => {
    const list = allCityCompounds.filter((c) => {
      if (cityFilters.maxRent < 6000 && c.estRent > cityFilters.maxRent) {
        return false;
      }
      if (cityFilters.onlyElevator) {
        const prof = inferCompoundHousingProfile(c, sampledHeightsMap[c.id]);
        if (!prof.hasElevatorLikely) return false;
      }
      if (cityFilters.useCommute) {
        const mins = commute.compoundMinutes.get(c.id) ?? 99;
        if (mins > cityFilters.maxCommuteMin) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (cityFilters.sortBy === 'vibrant') {
        const va = a.diningCount18 * 1.4 + a.mallCount18 * 22 - a.nearestMallKm * 6;
        const vb = b.diningCount18 * 1.4 + b.mallCount18 * 22 - b.nearestMallKm * 6;
        return vb - va;
      }
      if (cityFilters.sortBy === 'cheapest') return a.estRent - b.estRent;
      if (cityFilters.sortBy === 'transit') return a.metroKm - b.metroKm;
      if (cityFilters.sortBy === 'quiet') return a.noiseDb - b.noiseDb;

      const ma = cityFilters.useCommute ? commute.compoundMinutes.get(a.id) ?? 30 : 0;
      const mb = cityFilters.useCommute ? commute.compoundMinutes.get(b.id) ?? 30 : 0;
      const sa =
        a.livability * 0.72 +
        Math.min(18, a.diningCount18 * 0.16) +
        (a.mallCount18 >= 1 ? 8 : 0) -
        ma * 0.75 -
        a.estRent / 520;
      const sb =
        b.livability * 0.72 +
        Math.min(18, b.diningCount18 * 0.16) +
        (b.mallCount18 >= 1 ? 8 : 0) -
        mb * 0.75 -
        b.estRent / 520;
      return sb - sa;
    });
    return list;
  }, [allCityCompounds, cityFilters, commute, sampledHeightsMap]);

  const favoriteIds = useMemo(() => new Set(favoriteIdsList), [favoriteIdsList]);
  const favoriteCompounds = useMemo(() => {
    if (!rentalData) return [];
    const byId = new Map(rentalData.compounds.map((c) => [c.id, c]));
    return favoriteIdsList.map((id) => byId.get(id)).filter(Boolean) as RentalCompound[];
  }, [rentalData, favoriteIdsList]);

  const shortlistCompounds = useMemo(() => {
    if (!rentalData || shortlistIdsList.length === 0) return [];
    const byId = new Map(rentalData.compounds.map((c) => [c.id, c]));
    return shortlistIdsList
      .map((id) => byId.get(id))
      .filter((c): c is RentalCompound => {
        if (!c) return false;
        if (shortlistFunnel.onlyElevator) {
          const prof = inferCompoundHousingProfile(c, sampledHeightsMap[c.id]);
          if (!prof.hasElevatorLikely) return false;
        }
        if (shortlistFunnel.metro10Min && c.metroKm > 0.8) return false;
        if (shortlistFunnel.highTakeout && c.diningCount18 < 30) return false;
        if (shortlistFunnel.quiet525 && c.noiseDb > 52.5) return false;
        if (shortlistFunnel.hasMall15 && c.nearestMallKm > 1.5) return false;
        return true;
      });
  }, [rentalData, shortlistIdsList, shortlistFunnel, sampledHeightsMap]);

  const shortlistIdSet = useMemo(() => new Set(shortlistCompounds.map((c) => c.id)), [shortlistCompounds]);

  const spotlightAnalysis = useMemo(() => {
    if (!zjData || !rentalData) return null;
    if (selectedCompound) {
      return computeCompoundSpotlight(selectedCompound, spotlightRadiusMode, zjData, rentalData);
    }
    if (customSpot) {
      const proxyComp: RentalCompound = {
        id: '__custom_spot__',
        name: customSpot.title,
        cityCode: customSpot.city.code,
        adcode: customSpot.county?.adcode || '',
        lon: customSpot.lon,
        lat: customSpot.lat,
        county: customSpot.county?.name || customSpot.city.shortName,
        plate: customSpot.subtitle,
        estRent: 2000,
        rentShared: 1100,
        rent2b: 2800,
        priceSqm: 20000,
        noiseDb: customSpot.county?.metrics.noiseDb ?? 53.0,
        livability: 78,
        diningCount18: 0,
        mallCount18: 0,
        nearestMallName: customSpot.nearestMall?.name || '',
        nearestMallLon: customSpot.nearestMall?.lon || customSpot.lon,
        nearestMallLat: customSpot.nearestMall?.lat || customSpot.lat,
        nearestMallKm: customSpot.nearestMall?.km || 1.5,
        metroName: customSpot.nearestMetro?.name || '',
        metroLon: customSpot.nearestMetro?.lon || customSpot.lon,
        metroLat: customSpot.nearestMetro?.lat || customSpot.lat,
        metroKm: customSpot.nearestMetro?.km || 1.5,
        metroLines: customSpot.nearestMetro?.lines || [],
        hospName: customSpot.nearestHosp?.name || '',
        hospLon: customSpot.nearestHosp?.lon || customSpot.lon,
        hospLat: customSpot.nearestHosp?.lat || customSpot.lat,
        hospKm: customSpot.nearestHosp?.km || 2.0,
        parkName: customSpot.nearestPark?.name || '',
        parkLon: customSpot.nearestPark?.lon || customSpot.lon,
        parkLat: customSpot.nearestPark?.lat || customSpot.lat,
        parkKm: customSpot.nearestPark?.km || 1.5,
        libName: customSpot.nearestLib?.name || '',
        libLon: customSpot.nearestLib?.lon || customSpot.lon,
        libLat: customSpot.nearestLib?.lat || customSpot.lat,
        libKm: customSpot.nearestLib?.km || 1.5,
        marketName: customSpot.nearestMarket?.name || '',
        marketLon: customSpot.nearestMarket?.lon || customSpot.lon,
        marketLat: customSpot.nearestMarket?.lat || customSpot.lat,
        marketKm: customSpot.nearestMarket?.km || 1.5,
        buildings: [],
      };
      return computeCompoundSpotlight(proxyComp, spotlightRadiusMode, zjData, rentalData);
    }
    return null;
  }, [zjData, rentalData, selectedCompound, customSpot, spotlightRadiusMode]);

  // Load real Amap 2km Store POIs whenever user switches category in spotlight
  useEffect(() => {
    if (!selectedCompound || !rentalData || spotlightPoiCategory === 'overview') {
      setSpotlightRealPois([]);
      setSelectedRealPoi(null);
      setRealPoisLoading(false);
      return;
    }
    let alive = true;
    setRealPoisLoading(true);
    setSelectedRealPoi(null);
    const rKm = spotlightAnalysis?.effectiveRadiusKm ?? 2.0;
    fetchNearbyRealPois(selectedCompound, spotlightPoiCategory, rKm, rentalData, spotlightAnalysis)
      .then((pois) => {
        if (!alive) return;
        setSpotlightRealPois(pois);
        setRealPoisLoading(false);
      })
      .catch(() => {
        if (!alive) return;
        setSpotlightRealPois([]);
        setRealPoisLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [selectedCompound?.id, spotlightPoiCategory, spotlightAnalysis?.effectiveRadiusKm]);

  // Load real Multimodal Route whenever selectedCompound + routeTarget changes
  useEffect(() => {
    if (!selectedCompound) {
      setMultimodalRoute(null);
      setRouteLoading(false);
      return;
    }
    let alive = true;
    setRouteLoading(true);
    setActiveTransitPlanIdx(0);
    const estMin =
      routeTarget.name === workAnchor.name ? commute.compoundMinutes.get(selectedCompound.id) : undefined;
    fetchMultimodalRoutes(selectedCompound, routeTarget.name, routeTarget.lon, routeTarget.lat, estMin)
      .then((res) => {
        if (!alive) return;
        setMultimodalRoute(res);
        setRouteLoading(false);
      })
      .catch(() => {
        if (!alive) return;
        setRouteLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [selectedCompound?.id, routeTarget.name, routeTarget.lon, routeTarget.lat]);

  const flyTo = useCallback((lon: number, lat: number, zoom: number, pitch = 24, bearing = -4) => {
    setFlyRequest({ lon, lat, zoom, pitch, bearing, ts: Date.now() });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (selectedCompound || customSpot || selectedMetroStation)) {
        setSelectedCompound(null);
        setCustomSpot(null);
        setSelectedMetroStation(null);
        setSpotlightPoiCategory('overview');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedCompound, customSpot, selectedMetroStation]);

  const syncCityDefaultAnchors = (cityCode: string) => {
    const hubs = rentalData?.workHubsByCity[cityCode];
    const lm = getLandmarksForCity(cityCode)[0];
    if (hubs?.length) {
      const a = { name: hubs[0].name, lon: hubs[0].lon, lat: hubs[0].lat };
      setWorkAnchor(a);
      setRouteTarget(lm ? { name: lm.name, lon: lm.lon, lat: lm.lat } : a);
    } else if (lm) {
      const a = { name: lm.name, lon: lm.lon, lat: lm.lat };
      setWorkAnchor(a);
      setRouteTarget(a);
    }
  };

  const handleChangeScale = (nextScale: ViewScale) => {
    setPickingWorkHub(false);
    setScale(nextScale);
    setSelectedCompound(null);
    setCustomSpot(null);
    setSelectedMetroStation(null);
    setSpotlightPoiCategory('overview');
    if (nextScale === 'province') {
      flyTo(119.86, 29.36, 6.86, 16, -3);
    } else if (activeCity) {
      flyTo(activeCity.center[0], activeCity.center[1], activeCity.code === '330100' ? 12.4 : 12.9, 28, -4);
    }
  };

  const handleSelectCity = (cityCode: string) => {
    if (!zjData || !rentalData) return;
    const city = zjData.cities.find((c) => c.code === cityCode);
    if (!city) return;
    setActiveCityCode(cityCode);
    setSelectedCompound(null);
    setCustomSpot(null);
    setSelectedMetroStation(null);
    setSelectedCountyCode(null);
    setSpotlightPoiCategory('overview');
    setAiAction(null);
    setCityFilters((prev) => ({ ...prev, selectedCountyAdcode: null }));
    syncCityDefaultAnchors(cityCode);
    setScale('city');
    flyTo(city.center[0], city.center[1], cityCode === '330100' ? 12.4 : 13.15, 32, -5);
  };

  const handleSelectCounty = (adcode: string, enterCity = false) => {
    if (!zjData || !rentalData) return;
    const co = zjData.counties[adcode];
    if (!co) return;
    setSelectedCountyCode(adcode);
    setSelectedCompound(null);
    setCustomSpot(null);
    setSelectedMetroStation(null);
    if (co.cityCode !== activeCityCode) {
      setActiveCityCode(co.cityCode);
      syncCityDefaultAnchors(co.cityCode);
    }
    if (enterCity) {
      setScale('city');
      setCityFilters((prev) => ({ ...prev, selectedCountyAdcode: adcode }));
      const targetPt = co.urbanCenter || co.center;
      flyTo(targetPt[0], targetPt[1], 13.85, 38, -6);
    }
  };

  const handleFocusCityCounty = (adcode: string | null) => {
    setSelectedCompound(null);
    setCustomSpot(null);
    setSelectedMetroStation(null);
    setCityFilters((prev) => ({ ...prev, selectedCountyAdcode: adcode }));
    if (!adcode && activeCity) {
      setSelectedCountyCode(null);
      flyTo(activeCity.center[0], activeCity.center[1], activeCity.code === '330100' ? 12.4 : 13.15, 30, -4);
      return;
    }
    if (adcode && zjData?.counties[adcode]) {
      const co = zjData.counties[adcode];
      setSelectedCountyCode(adcode);
      const targetPt = co.urbanCenter || co.center;
      flyTo(targetPt[0], targetPt[1], 13.85, 38, -6);
    }
  };

  const handleSelectCompound = (comp: RentalCompound) => {
    if (!zjData || !rentalData) return;
    if (comp.cityCode !== activeCityCode) {
      setActiveCityCode(comp.cityCode);
      syncCityDefaultAnchors(comp.cityCode);
    } else if (cityFilters.useCommute) {
      setRouteTarget({ name: workAnchor.name, lon: workAnchor.lon, lat: workAnchor.lat });
    }
    setSelectedCompound(comp);
    setSelectedMetroStation(null);
    setSelectedCountyCode(null);
    setCustomSpot(null);
    setSpotlightPoiCategory('overview');
    setScale('city');
    const previewAnalysis = computeCompoundSpotlight(comp, spotlightRadiusMode, zjData, rentalData);
    flyTo(comp.lon, comp.lat, previewAnalysis.recommendedZoom, 46, -18);
  };

  const handleSelectMetroStation = (station: MetroStation) => {
    if (!rentalData) return;
    const view = computeMetroStationView(station, activeCityCode, rentalData.compounds);
    setSelectedCompound(null);
    setCustomSpot(null);
    setSpotlightPoiCategory('overview');
    setSelectedMetroStation(view);
    setScale('city');
    flyTo(station.lon, station.lat, 14.1, 34, -8);
  };

  const handleChangeSpotlightRadius = (r: SpotlightRadiusMode) => {
    setSpotlightRadiusMode(r);
    if (selectedCompound && zjData && rentalData) {
      const updated = computeCompoundSpotlight(selectedCompound, r, zjData, rentalData);
      flyTo(selectedCompound.lon, selectedCompound.lat, updated.recommendedZoom, 46, -18);
      return;
    }
    if (customSpot) {
      const targetR = r === 'auto' ? 1.8 : r;
      const z = targetR <= 1.85 ? 14.32 : targetR <= 2.9 ? 13.78 : 13.36;
      flyTo(customSpot.lon, customSpot.lat, z, 46, -18);
    }
  };

  const handleExitSpotlight = () => {
    const cityPt =
      selectedCountyCode && zjData?.counties[selectedCountyCode]?.urbanCenter
        ? zjData.counties[selectedCountyCode].urbanCenter!
        : activeCity?.center;
    setSelectedCompound(null);
    setCustomSpot(null);
    setSpotlightPoiCategory('overview');
    if (cityPt) {
      flyTo(cityPt[0], cityPt[1], selectedCountyCode ? 13.6 : 12.85, 30, -4);
    }
  };

  const handleInspectSpot = useCallback(
    (lon: number, lat: number) => {
      if (!zjData || !rentalData) return;
      const co = findCountyAtPoint(lon, lat, zjData.counties);
      const city = zjData.cities.find((c) => c.code === (co?.cityCode || activeCityCode)) || zjData.cities[0];
      if (city.code !== activeCityCode) setActiveCityCode(city.code);

      const metro = zjData.cityMetros[city.code]?.stations || [];
      const nearestMetroObj = metro.length
        ? metro.reduce<{ name: string; lon: number; lat: number; km: number; lines: string[] }>(
            (best, st) => {
              const km = haversineKm(lon, lat, st.lon, st.lat);
              return km < best.km
                ? { name: st.name, lon: st.lon, lat: st.lat, km: Number(km.toFixed(2)), lines: st.lines }
                : best;
            },
            { name: '', lon: 0, lat: 0, km: Infinity, lines: [] }
          )
        : null;

      const nearestOf = (arr: { name: string; lon: number; lat: number; exact?: boolean }[]) => {
        if (!arr.length) return null;
        let best = arr[0];
        let bestKm = Infinity;
        for (const p of arr) {
          const km = haversineKm(lon, lat, p.lon, p.lat);
          if (km < bestKm) {
            bestKm = km;
            best = p;
          }
        }
        return { name: best.name, lon: best.lon, lat: best.lat, km: Number(bestKm.toFixed(2)), exact: best.exact };
      };

      const mallMatch = nearestOf(rentalData.malls);
      const spot: CustomSpotInspection = {
        title: co ? `${co.name}街区实测` : `${city.shortName}街区实测`,
        subtitle: co ? `${co.cityName} · ${co.name}` : city.name,
        lon,
        lat,
        city,
        county: co,
        nearestMetro: nearestMetroObj && nearestMetroObj.km <= 5.0 ? nearestMetroObj : null,
        nearestMall: mallMatch ? { ...mallMatch, kind: '商超综合体' } : null,
        nearestLib: nearestOf(zjData.provincialPois.libraries),
        nearestHosp: nearestOf(zjData.provincialPois.hospitals),
        nearestPark: nearestOf(zjData.provincialPois.parks),
        nearestMarket: nearestOf(rentalData.markets),
        nearestBike: nearestOf(zjData.provincialPois.bikeHubs),
      };

      setSelectedCompound(null);
      setSelectedMetroStation(null);
      setSelectedCountyCode(co?.adcode || null);
      setCustomSpot(spot);
      setScale('city');
      flyTo(lon, lat, 14.32, 46, -18);
    },
    [zjData, rentalData, activeCityCode, flyTo]
  );

  const handleSelectWorkHub = (hub: WorkHub) => {
    setPickingWorkHub(false);
    const anchor = { name: hub.name, lon: hub.lon, lat: hub.lat };
    setWorkAnchor(anchor);
    setRouteTarget(anchor);
    setCityFilters((prev) => ({ ...prev, useCommute: true }));
    setScale('city');
    flyTo(hub.lon, hub.lat, 12.6, 26, -5);
  };

  const handleSetCustomWorkAnchor = (anchor: { name: string; lon: number; lat: number }) => {
    const a = { ...anchor, isCustom: true };
    setPickingWorkHub(false);
    setWorkAnchor(a);
    setRouteTarget(anchor);
    setCityFilters((prev) => ({ ...prev, useCommute: true }));
    setScale('city');
    flyTo(anchor.lon, anchor.lat, 13.0, 28, -5);
  };

  const handlePickWorkLocation = (lon: number, lat: number) => {
    handleSetCustomWorkAnchor({ name: '自定义工作地', lon, lat });
  };

  const handleToggleFavorite = (compoundId: string) => {
    setFavoriteIdsList((prev) =>
      prev.includes(compoundId) ? prev.filter((id) => id !== compoundId) : [compoundId, ...prev]
    );
  };

  const handleTogglePK = (entry: PKEntry) => {
    setPkList((prev) => {
      if (prev.some((p) => p.id === entry.id)) return prev.filter((p) => p.id !== entry.id);
      const next = prev.length >= 2 ? [prev[1], entry] : [...prev, entry];
      if (next.length === 2) setPkModalOpen(true);
      return next;
    });
  };

  const handleSaveUserApiConfig = (cfg: UserApiConfig) => {
    setUserApiConfig(cfg);
    try {
      if (cfg.apiKey.trim()) {
        window.localStorage.setItem(USER_API_STORAGE_KEY, JSON.stringify(cfg));
      } else {
        window.localStorage.removeItem(USER_API_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }
  };

  const handleSendAdvisor = async (query: string) => {
    const userMsg: AdvisorMessage = { id: `u_${Date.now()}`, role: 'user', text: query };
    setMessages((prev) => [...prev, userMsg]);
    setAdvisorLoading(true);
    setLeftTab('advisor');
    setLeftOpen(true);

    // Deterministic in-browser spatial solver over the 40 public datasets (shared by BYOK LLM & offline fallback)
    const runLocalSpatialSolver = () => {
      if (!zjData || !rentalData) return null;
      const q = query.trim();
      const isProv =
        /浙江|全省|县城|旅居|高铁|对比|康养|森林|水质/.test(q) && !/小区|租房|月租|地铁|电梯|上班|西湖/.test(q);
      if (isProv) {
        const allCounties = Object.values(zjData.counties);
        const wantQuiet = /安静|静|噪声|噪音/.test(q);
        const wantHsr = /高铁|1小时|1h/.test(q);
        const sorted = [...allCounties]
          .filter((co) => (!wantQuiet || co.metrics.noiseDb <= 52.5) && (!wantHsr || co.hsr.toHangzhouMin <= 65))
          .sort((a, b) => b.scores.sojourn - a.scores.sojourn);
        const top = (sorted.length >= 3 ? sorted : [...allCounties].sort((a, b) => b.scores.sojourn - a.scores.sojourn)).slice(0, 3);
        const recs: AdvisorRecommendation[] = top.map((co) => ({
          id: co.adcode,
          kind: 'county',
          label: `${co.cityName.replace('市', '')} · ${co.name}`,
          cityCode: co.cityCode,
          adcode: co.adcode,
          lon: co.center[0],
          lat: co.center[1],
          score: co.scores.sojourn,
          subtitle: `高铁${co.hsr.toHangzhouMin}min · ${co.metrics.noiseDb}dB · 结余${co.metrics.savingsRate}%`,
        }));
        setScale('province');
        setSelectedCompound(null);
        setCustomSpot(null);
        if (recs[0]) {
          setSelectedCountyCode(recs[0].adcode);
          flyTo(119.86, 29.36, 6.86, 16, -3);
        }
        const dossier = top
          .map(
            (co, i) =>
              `${i + 1}. ${co.cityName.replace('市', '')}·${co.name}（${co.verdict.headline}）：噪声 ${co.metrics.noiseDb}dB，水质 ${co.metrics.waterLabel}，森林公园 ${co.metrics.forestParks} 处，高铁至杭州 ${co.hsr.toHangzhouMin} 分钟，可支配结余率 ${co.metrics.savingsRate}%，旅居评分 ${co.scores.sojourn}。`
          )
          .join('\n');
        const fallbackReply =
          '已由免费内置空间引擎在地图上高亮推荐区县：\n\n' +
          top
            .map(
              (co, i) =>
                `**${i + 1}. ${co.cityName.replace('市', '')} · ${co.name}**（${co.verdict.headline}）\n- 实测：噪声 **${co.metrics.noiseDb} dB**，${co.metrics.waterLabel}，森林公园 **${co.metrics.forestParks}** 处，高铁至杭州约 **${co.hsr.toHangzhouMin} 分钟**。`
            )
            .join('\n\n') +
          '\n\n💡 当前未配置个人大模型 Key，由浏览器本地空间引擎即时计算；点上方「配置个人 API」可接入自己的 DeepSeek / OpenAI 模型进行深度对话。';
        return {
          recs,
          shortlistIds: undefined as string[] | undefined,
          suggestedFollowUps: ['高铁到杭州 1 小时内、更安静的地方', '看杭州未来科技城4000以内电梯房', '看宁波南部商务区附近小区'],
          dossier,
          fallbackReply,
          modeLabel: '浙江全省 90 区县山海选城',
        };
      } else {
        const matchedCity = zjData.cities.find((c) => q.includes(c.shortName));
        const targetCity = matchedCity?.code || activeCityCode || '330100';
        const rentMatch = q.match(/(\d{3,4})/);
        const maxRent = rentMatch && Number(rentMatch[1]) >= 800 && Number(rentMatch[1]) <= 9000 ? Number(rentMatch[1]) : undefined;
        const onlyEl = /电梯|不要步梯|次新/.test(q);
        const wantQuiet = /安静|不吵/.test(q);
        const wantVibrant = /夜宵|外卖|吃|商场|热闹/.test(q);
        let pool = rentalData.compounds.filter((c) => c.cityCode === targetCity);
        if (maxRent) {
          const sub = pool.filter((c) => c.estRent <= maxRent);
          if (sub.length >= 3) pool = sub;
        }
        if (onlyEl) {
          const sub = pool.filter((c) => inferCompoundHousingProfile(c, sampledHeightsMap[c.id]).hasElevatorLikely);
          if (sub.length >= 3) pool = sub;
        }
        pool = [...pool].sort((a, b) => {
          let sa = a.livability + (wantVibrant ? a.diningCount18 * 0.2 : 0) - (wantQuiet ? a.noiseDb * 2 : 0);
          let sb = b.livability + (wantVibrant ? b.diningCount18 * 0.2 : 0) - (wantQuiet ? b.noiseDb * 2 : 0);
          if (/未来科技城|阿里|余杭/.test(q)) {
            sa += a.county.includes('余杭') ? 35 : 0;
            sb += b.county.includes('余杭') ? 35 : 0;
          } else if (/滨江|网易|海康/.test(q)) {
            sa += a.county.includes('滨江') ? 35 : 0;
            sb += b.county.includes('滨江') ? 35 : 0;
          } else if (/西湖|黄龙/.test(q)) {
            sa += a.county.includes('西湖') ? 35 : 0;
            sb += b.county.includes('西湖') ? 35 : 0;
          }
          return sb - sa;
        });
        const shortlist = pool.slice(0, 10);
        const top = shortlist.slice(0, 3);
        setActiveCityCode(targetCity);
        setScale('city');
        setShortlistIdsList(shortlist.map((c) => c.id));
        if (maxRent || onlyEl) {
          setCityFilters((prev) => ({ ...prev, maxRent: maxRent ?? prev.maxRent, onlyElevator: onlyEl || prev.onlyElevator }));
        }
        if (top[0]) handleSelectCompound(top[0]);
        const recs: AdvisorRecommendation[] = top.map((c) => ({
          id: c.id,
          kind: 'compound',
          label: c.name,
          cityCode: c.cityCode,
          adcode: c.adcode,
          lon: c.lon,
          lat: c.lat,
          score: c.livability,
          subtitle: `${c.county} · ¥${c.estRent}/月 · ${c.nearestMallName} ${c.nearestMallKm}km`,
        }));
        const dossier = top
          .map((c, i) => {
            const prof = inferCompoundHousingProfile(c, sampledHeightsMap[c.id]);
            return `${i + 1}. ${c.name}（${c.county}，参考整租 ¥${c.estRent}/月，${prof.elevatorBadge}）：1.8km餐饮 ${c.diningCount18} 处，近 ${c.metroName}（${c.metroKm}km），近商超 ${c.nearestMallName}（${c.nearestMallKm}km），噪声 ${c.noiseDb}dB，宜居分 ${c.livability}。`;
          })
          .join('\n');
        const fallbackReply =
          '已由免费内置空间引擎开启 3D 聚光灯并更新 10 进 2 缩圈池，重点推荐：\n\n' +
          top
            .map(
              (c, i) =>
                `**${i + 1}. ${c.name}**（${c.county} · 参考整租 ¥${c.estRent}/月）\n- 实测：1.8km 餐饮约 **${c.diningCount18} 处**，近 **${c.metroName}**（${c.metroKm}km），噪声 **${c.noiseDb} dB**。`
            )
            .join('\n\n') +
          '\n\n💡 当前未配置个人大模型 Key，由浏览器本地空间引擎即时计算；点上方「配置个人 API」可接入自己的 DeepSeek / OpenAI 模型进行深度对话。';
        return {
          recs,
          shortlistIds: shortlist.map((c) => c.id),
          suggestedFollowUps: ['只看有电梯的小区', '预算3000以内', '换安静点靠公园的', '杭州西湖附近小区'],
          dossier,
          fallbackReply,
          modeLabel: '浙江城市 3D 聚光灯选房',
        };
      }
    };

    try {
      // Priority 1: Visitor configured their own BYOK API Key (direct from browser, never hits author's key)
      if (userApiConfig.apiKey.trim()) {
        const local = runLocalSpatialSolver();
        if (!local) throw new Error('空间数据尚未就绪');
        const endpoint = normalizeChatCompletionsUrl(userApiConfig.baseUrl);
        const modelName = userApiConfig.model.trim() || 'deepseek-chat';
        try {
          const llmResp = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${userApiConfig.apiKey.trim()}`,
            },
            body: JSON.stringify({
              model: modelName,
              temperature: 0.35,
              max_tokens: 460,
              messages: [
                {
                  role: 'system',
                  content:
                    '你是「栖居浙里 · OpenLivability」空间选城与租房买手顾问。只能依据下方提供的浙江省 40 套公共数据空间实测档案回答，严禁编造任何未给出的小区名、租金、距离或噪声数字。输出简洁友好的 Markdown 列表（260 字以内），点出每个候选最打动用户的优势与一个客观权衡点。',
                },
                {
                  role: 'user',
                  content: `场景：${local.modeLabel}\n用户需求：${query}\n\n空间引擎已锁定候选实测档案：\n${local.dossier}`,
                },
              ],
            }),
          });
          const llmJson = await llmResp.json().catch(() => ({}));
          if (!llmResp.ok) {
            throw new Error(llmJson?.error?.message || `HTTP ${llmResp.status}`);
          }
          const content = llmJson?.choices?.[0]?.message?.content?.trim();
          if (!content) throw new Error('模型未返回有效文本');
          setMessages((prev) => [
            ...prev,
            {
              id: `a_${Date.now()}`,
              role: 'assistant',
              text: content,
              engine: `byok:${modelName}`,
              recommendations: local.recs,
              shortlistIds: local.shortlistIds,
              suggestedFollowUps: local.suggestedFollowUps,
            },
          ]);
        } catch (byokErr: any) {
          const reason = byokErr?.message || '网络或 CORS 拦截';
          setMessages((prev) => [
            ...prev,
            {
              id: `a_${Date.now()}`,
              role: 'assistant',
              text: `⚠️ 个人 API 调用失败（${reason}），已自动回退至免费本地空间引擎并为你点亮地图：\n\n${local.fallbackReply}`,
              engine: 'browser-spatial-engine',
              recommendations: local.recs,
              shortlistIds: local.shortlistIds,
              suggestedFollowUps: local.suggestedFollowUps,
            },
          ]);
        }
        return;
      }

      // Priority 2: Local backend server /api/advisor (uses host server-side key when running locally)
      const resp = await fetch('/api/advisor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, scale, activeCityCode, context: advisorContext }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.success) throw new Error(data.error || 'AI 服务调用失败');

      const action: AiMapAction | null = data.mapAction || null;
      const recs: AdvisorRecommendation[] = data.recommendations || [];
      setAiAction(action);
      if (data.resolvedContext) setAdvisorContext(data.resolvedContext);
      if (Array.isArray(data.shortlistIds) && data.shortlistIds.length > 0) {
        setShortlistIdsList(data.shortlistIds);
      }

      if ((action?.mode === 'hangzhou' || action?.mode === 'city') && rentalData) {
        const targetCity = action.targetCityCode || (action.mode === 'hangzhou' ? '330100' : activeCityCode);
        setActiveCityCode(targetCity);
        setScale('city');

        if (action.destination) {
          const destAnchor = { name: action.destination.name, lon: action.destination.lon, lat: action.destination.lat };
          setWorkAnchor(destAnchor);
          setRouteTarget(destAnchor);
        }
        if (data.filters?.maxRent || data.filters?.onlyElevator !== undefined) {
          setCityFilters((prev) => ({
            ...prev,
            maxRent: data.filters?.maxRent ?? prev.maxRent,
            onlyElevator: data.filters?.onlyElevator ?? prev.onlyElevator,
          }));
        }

        const firstCompRec = recs.find((r) => r.kind === 'compound');
        const matchedCp = firstCompRec
          ? rentalData.compounds.find((c) => c.id === firstCompRec.id || c.name === firstCompRec.label)
          : null;
        if (matchedCp) {
          handleSelectCompound(matchedCp);
        } else {
          setSelectedCompound(null);
          setCustomSpot(null);
          if (action.targetAdcode && zjData?.counties[action.targetAdcode]) {
            handleSelectCounty(action.targetAdcode, true);
          } else {
            handleSelectCity(targetCity);
          }
        }
      } else {
        setScale('province');
        setSelectedCompound(null);
        setCustomSpot(null);
        if (recs[0]) {
          setSelectedCountyCode(recs[0].adcode);
          flyTo(119.86, 29.36, 6.86, 16, -3);
        }
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: data.reply,
          engine: data.engine,
          recommendations: recs,
          shortlistIds: data.shortlistIds,
          suggestedFollowUps: data.suggestedFollowUps,
          mapAction: action,
        },
      ]);
    } catch {
      // Priority 3: Static public demo fallback (zero API key required)
      const local = runLocalSpatialSolver();
      if (local) {
        setMessages((prev) => [
          ...prev,
          {
            id: `a_${Date.now()}`,
            role: 'assistant',
            text: local.fallbackReply,
            engine: 'browser-spatial-engine',
            recommendations: local.recs,
            shortlistIds: local.shortlistIds,
            suggestedFollowUps: local.suggestedFollowUps,
          },
        ]);
      }
    } finally {
      setAdvisorLoading(false);
    }
  };

  const handleSelectRecommendation = (rec: AdvisorRecommendation) => {
    if (rec.kind === 'compound' && rentalData) {
      const comp = rentalData.compounds.find((c) => c.id === rec.id || c.name === rec.label);
      if (comp) {
        handleSelectCompound(comp);
        return;
      }
    }
    handleSelectCounty(rec.adcode, true);
  };

  if (loading || !zjData || !hzDeep || !rentalData || !activeCity) {
    return (
      <div className="w-full h-full bg-[#F5F4F0] flex flex-col items-center justify-center gap-3 text-[#1D1D1F]">
        <Loader2 className="w-7 h-7 text-[#007AFF] animate-spin" />
        <div className="text-base font-bold">正在载入栖居浙里 · OpenLivability v3 空间引擎…</div>
        <div className="text-xs text-[#6E6E73]">
          浙江 11 市 90 区县全量数据 · 1,633 个小区价格胶囊与高德实景工作台 · 原生 MCP
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="w-full h-full bg-[#F5F4F0] flex items-center justify-center p-6">
        <div className="apple-glass rounded-3xl p-6 max-w-md text-center space-y-2">
          <div className="text-base font-bold text-[#E5484D]">数据载入失败</div>
          <p className="text-xs text-[#6E6E73]">{error}</p>
        </div>
      </div>
    );
  }

  const selectedCounty = selectedCountyCode ? zjData.counties[selectedCountyCode] || null : null;
  const rightOpen = Boolean(
    selectedCompound || customSpot || selectedMetroStation || (scale === 'province' && selectedCounty)
  );
  const currentPKId = selectedCompound ? selectedCompound.id : selectedCounty?.adcode || '';
  const inPK = Boolean(currentPKId && pkList.some((p) => p.id === currentPKId));

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#F5F4F0]">
      <AppleMapView
        zjData={zjData}
        hzDeep={hzDeep}
        rentalData={rentalData}
        scale={scale}
        activeCityCode={activeCityCode}
        selectedCountyCode={selectedCountyCode}
        selectedCompound={selectedCompound}
        customSpot={customSpot}
        spotlightAnalysis={spotlightAnalysis}
        spotlightRadiusMode={spotlightRadiusMode}
        spotlightLayers={spotlightLayers}
        spotlightPoiCategory={spotlightPoiCategory}
        spotlightRealPois={spotlightRealPois}
        realPoisLoading={realPoisLoading}
        selectedRealPoi={selectedRealPoi}
        selectedMetroStation={selectedMetroStation}
        showPricePills={showPricePills}
        favoriteIds={favoriteIds}
        shortlistIds={shortlistIdSet}
        sampledHeightsMap={sampledHeightsMap}
        multimodalRoute={multimodalRoute}
        activeRouteMode={activeRouteMode}
        activeTransitPlanIdx={activeTransitPlanIdx}
        provinceGoal={provinceGoal}
        hsrOrigin={hsrOrigin}
        provinceFilters={provinceFilters}
        workAnchor={workAnchor}
        pickingWorkHub={pickingWorkHub}
        cityFilters={cityFilters}
        atmosphereLens={atmosphereLens}
        commute={commute}
        allCityCompounds={allCityCompounds}
        matchedCompounds={matchedCompounds}
        aiAction={aiAction}
        flyRequest={flyRequest}
        leftOpen={leftOpen}
        rightOpen={rightOpen}
        onSelectCounty={handleSelectCounty}
        onSelectCompound={handleSelectCompound}
        onSelectMetroStation={handleSelectMetroStation}
        onExitMetroStation={() => setSelectedMetroStation(null)}
        onPickWorkLocation={handlePickWorkLocation}
        onInspectSpot={handleInspectSpot}
        onChangeSpotlightRadius={handleChangeSpotlightRadius}
        onToggleSpotlightLayer={(k) => setSpotlightLayers((prev) => ({ ...prev, [k]: !prev[k] }))}
        onChangeSpotlightPoiCategory={setSpotlightPoiCategory}
        onSelectRealPoi={(poi) => {
          setSelectedRealPoi(poi);
          if (poi) flyTo(poi.lon, poi.lat, 15.1, 46, -12);
        }}
        onSampledCompoundHeights={(cid, heights) =>
          setSampledHeightsMap((prev) => (prev[cid]?.length ? prev : { ...prev, [cid]: heights }))
        }
        onSelectLandmarkAsTarget={(lm) => {
          const anchor = { name: lm.name, lon: lm.lon, lat: lm.lat };
          setWorkAnchor(anchor);
          setRouteTarget(anchor);
          setCityFilters((prev) => ({ ...prev, useCommute: true }));
          flyTo(lm.lon, lm.lat, 13.4, 30, -4);
        }}
        onExitSpotlight={handleExitSpotlight}
      />

      <TopBar
        scale={scale}
        activeCity={activeCity}
        cities={zjData.cities}
        counties={zjData.counties}
        compounds={rentalData.compounds}
        malls={rentalData.malls}
        datasetCount={zjData.datasetCatalog?.length || 40}
        favoriteCount={favoriteIdsList.length}
        onChangeScale={handleChangeScale}
        onSelectCity={handleSelectCity}
        onSelectCounty={handleSelectCounty}
        onSelectCompound={handleSelectCompound}
        onOpenDatasetCatalog={() => setDatasetModalOpen(true)}
        onOpenMcpModal={() => setMcpModalOpen(true)}
        onOpenWishlist={() => {
          setLeftOpen(true);
          setLeftTab('wishlist');
        }}
      />

      <LeftPanel
        open={leftOpen}
        activeTab={leftTab}
        scale={scale}
        activeCity={activeCity}
        counties={zjData.counties}
        selectedCountyCode={selectedCountyCode}
        provinceGoal={provinceGoal}
        hsrOrigin={hsrOrigin}
        provinceFilters={provinceFilters}
        workHubs={activeWorkHubs}
        workAnchor={workAnchor}
        pickingWorkHub={pickingWorkHub}
        cityFilters={cityFilters}
        atmosphereLens={atmosphereLens}
        showPricePills={showPricePills}
        commute={commute}
        matchedCompounds={matchedCompounds}
        selectedCompoundId={selectedCompound?.id || null}
        favoriteCompounds={favoriteCompounds}
        favoriteIds={favoriteIds}
        shortlistCompounds={shortlistCompounds}
        shortlistFunnel={shortlistFunnel}
        sampledHeightsMap={sampledHeightsMap}
        messages={messages}
        advisorLoading={advisorLoading}
        userApiConfig={userApiConfig}
        serverAdvisorReady={serverAdvisorReady}
        onSaveUserApiConfig={handleSaveUserApiConfig}
        onToggleOpen={setLeftOpen}
        onChangeTab={setLeftTab}
        onChangeGoal={setProvinceGoal}
        onChangeHsrOrigin={setHsrOrigin}
        onChangeProvinceFilters={(f) => {
          setAiAction(null);
          setProvinceFilters(f);
        }}
        onResetProvinceFilters={() => {
          setAiAction(null);
          setProvinceFilters({ ...DEFAULT_PROVINCE_FILTERS });
        }}
        onSelectCounty={handleSelectCounty}
        onFocusCityCounty={handleFocusCityCounty}
        onSelectWorkHub={handleSelectWorkHub}
        onSetCustomWorkAnchor={handleSetCustomWorkAnchor}
        onTogglePickWorkHub={() => setPickingWorkHub((v) => !v)}
        onChangeCityFilters={(f) => {
          setAiAction(null);
          setCityFilters(f);
        }}
        onChangeAtmosphereLens={setAtmosphereLens}
        onTogglePricePills={() => setShowPricePills((v) => !v)}
        onSelectCompound={handleSelectCompound}
        onToggleFavorite={handleToggleFavorite}
        onSeedShortlistFromMatched={() => setShortlistIdsList(matchedCompounds.slice(0, 10).map((c) => c.id))}
        onClearShortlist={() => {
          setShortlistIdsList([]);
          setShortlistFunnel({ ...DEFAULT_FUNNEL });
        }}
        onChangeShortlistFunnel={setShortlistFunnel}
        onTogglePK={handleTogglePK}
        onSendAdvisor={handleSendAdvisor}
        onSelectRecommendation={handleSelectRecommendation}
      />

      <RightInspector
        county={scale === 'province' ? selectedCounty : null}
        compound={selectedCompound}
        customSpot={customSpot}
        selectedMetroStation={selectedMetroStation}
        spotlightAnalysis={spotlightAnalysis}
        spotlightPoiCategory={spotlightPoiCategory}
        spotlightRealPois={spotlightRealPois}
        realPoisLoading={realPoisLoading}
        selectedRealPoi={selectedRealPoi}
        sampledHeights={selectedCompound ? sampledHeightsMap[selectedCompound.id] : undefined}
        multimodalRoute={multimodalRoute}
        routeLoading={routeLoading}
        activeRouteMode={activeRouteMode}
        activeTransitPlanIdx={activeTransitPlanIdx}
        routeTarget={routeTarget}
        commuteMin={
          selectedCompound && cityFilters.useCommute ? commute.compoundMinutes.get(selectedCompound.id) : undefined
        }
        workAnchor={workAnchor}
        provinceGoal={provinceGoal}
        inPK={inPK}
        isFavorite={Boolean(selectedCompound && favoriteIds.has(selectedCompound.id))}
        favoriteIds={favoriteIds}
        onClose={() => {
          if (selectedCompound || customSpot) {
            handleExitSpotlight();
          } else if (selectedMetroStation) {
            setSelectedMetroStation(null);
          } else {
            setSelectedCountyCode(null);
          }
        }}
        onEnterCountyCity={(co) => handleSelectCounty(co.adcode, true)}
        onSelectCompound={handleSelectCompound}
        onSelectMetroStation={handleSelectMetroStation}
        onChangeSpotlightPoiCategory={setSpotlightPoiCategory}
        onSelectRealPoi={(poi) => {
          setSelectedRealPoi(poi);
          if (poi) flyTo(poi.lon, poi.lat, 15.1, 46, -12);
        }}
        onSelectRouteTarget={(t) => setRouteTarget(t)}
        onChangeRouteMode={setActiveRouteMode}
        onChangeTransitPlanIdx={setActiveTransitPlanIdx}
        onToggleFavorite={handleToggleFavorite}
        onTogglePK={handleTogglePK}
      />

      {pkList.length > 0 && (
        <button
          type="button"
          onClick={() => pkList.length >= 2 && setPkModalOpen(true)}
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-4 py-2 rounded-full apple-glass text-xs font-bold text-[#1D1D1F] shadow-lg"
        >
          <Scale className="w-3.5 h-3.5 text-[#007AFF]" />
          <span>对比栏（{pkList.length}/2）：{pkList.map((p) => p.title).join(' vs ')}</span>
          {pkList.length === 2 && <span className="text-[#007AFF]">点击查看</span>}
        </button>
      )}

      {pkModalOpen && (
        <PKCompareModal
          items={pkList}
          onRemove={(id) => {
            setPkList((prev) => prev.filter((p) => p.id !== id));
            setPkModalOpen(false);
          }}
          onClose={() => setPkModalOpen(false)}
        />
      )}

      {datasetModalOpen && zjData.datasetCatalog && (
        <DatasetCatalogModal catalog={zjData.datasetCatalog} onClose={() => setDatasetModalOpen(false)} />
      )}

      {mcpModalOpen && <McpInfoModal amapProxyReady={amapProxyReady} onClose={() => setMcpModalOpen(false)} />}
    </div>
  );
}
