import {
  CompoundSpotlightAnalysis,
  MultimodalRoutePlan,
  MultimodalRouteResult,
  RealPoiItem,
  RentalCompound,
  SpotlightPoiCategory,
  WorkHub,
  ZjCityRentalData,
} from '../types';
import { CityLandmark } from '../data/cityLandmarks';
import { gcj02PathToWgs84, gcj02ToWgs84, wgs84ToGcj02 } from './coordTransform';
import { haversineKm } from './spatialEngine';

declare global {
  interface Window {
    AMap?: any;
    __amapDisabled?: boolean;
    __loadOpenLivabilityAmap?: () => Promise<any>;
  }
}

const CITY_NAME_BY_CODE: Record<string, string> = {
  '330100': '杭州市',
  '330200': '宁波市',
  '330300': '温州市',
  '330400': '嘉兴市',
  '330500': '湖州市',
  '330600': '绍兴市',
  '330700': '金华市',
  '330800': '衢州市',
  '330900': '舟山市',
  '331000': '台州市',
  '331100': '丽水市',
};

let bootPromise: Promise<any> | null = null;

/** Load /api/amap/boot.js once and resolve with window.AMap (or null if disabled). */
export async function ensureAmapSdk(): Promise<any | null> {
  if (typeof window === 'undefined') return null;
  if (window.AMap?.PlaceSearch) return window.AMap;
  if (window.__amapDisabled) return null;
  if (!bootPromise) {
    bootPromise = new Promise((resolve) => {
      if (window.__loadOpenLivabilityAmap) {
        window.__loadOpenLivabilityAmap().then(resolve).catch(() => resolve(null));
        return;
      }
      const s = document.createElement('script');
      s.src = '/api/amap/boot.js';
      s.async = true;
      s.onload = () => {
        if (window.__loadOpenLivabilityAmap) {
          window.__loadOpenLivabilityAmap().then(resolve).catch(() => resolve(null));
        } else {
          resolve(null);
        }
      };
      s.onerror = () => resolve(null);
      document.head.appendChild(s);
    });
  }
  return bootPromise;
}

let staticCachePromise: Promise<Record<string, any>> | null = null;
function loadStaticAmapCache(): Promise<Record<string, any>> {
  if (!staticCachePromise) {
    staticCachePromise = fetch('./data/amap_enrichment_cache.json')
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}));
  }
  return staticCachePromise;
}

async function readCache<T>(key: string): Promise<T | null> {
  try {
    const r = await fetch(`/api/amap/cache?key=${encodeURIComponent(key)}`);
    if (r.ok) {
      const j = await r.json();
      return j.hit ? (j.data as T) : null;
    }
  } catch {
    // Fall through to static bundled cache when running without backend
  }
  try {
    const sc = await loadStaticAmapCache();
    return key in sc ? (sc[key] as T) : null;
  } catch {
    return null;
  }
}

async function writeCache(key: string, data: unknown): Promise<void> {
  try {
    await fetch('/api/amap/cache', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, data }),
    });
  } catch {
    // Non-fatal cache write error
  }
}

function parseAmapLngLat(loc: any): [number, number] | null {
  if (!loc) return null;
  if (typeof loc.getLng === 'function' && typeof loc.getLat === 'function') {
    return [Number(loc.getLng()), Number(loc.getLat())];
  }
  if (typeof loc.lng === 'number' && typeof loc.lat === 'number') {
    return [loc.lng, loc.lat];
  }
  if (Array.isArray(loc) && loc.length >= 2) {
    return [Number(loc[0]), Number(loc[1])];
  }
  return null;
}

function buildSpatialFallbackPois(
  compound: RentalCompound,
  category: SpotlightPoiCategory,
  radiusKm: number,
  rentalData: ZjCityRentalData,
  spotlight: CompoundSpotlightAnalysis | null
): RealPoiItem[] {
  const items: RealPoiItem[] = [];
  if (category === 'malls_supermarket') {
    const malls = (spotlight?.nearbyMalls || []).length
      ? spotlight!.nearbyMalls
      : rentalData.malls
          .filter((m) => m.cityCode === compound.cityCode)
          .map((m) => ({ ...m, km: haversineKm(compound.lon, compound.lat, m.lon, m.lat) }))
          .filter((m) => m.km <= radiusKm + 0.6)
          .sort((a, b) => a.km - b.km)
          .slice(0, 12);
    malls.forEach((m, i) => {
      const dm = Math.round(m.km * 1000);
      items.push({
        id: `fb_mall_${i}_${m.name}`,
        name: m.name,
        category,
        typeLabel: m.kind || '商业综合体',
        address: `${compound.county}核心商圈`,
        lon: m.lon,
        lat: m.lat,
        distanceM: dm,
        walkMin: Math.max(2, Math.round(dm / 72)),
      });
    });
  }
  return items;
}

/**
 * Fetch real POIs inside a spotlight circle using Amap JS API 2.0 via /_AMapService proxy,
 * converting inputs WGS-84 -> GCJ-02 and outputs GCJ-02 -> WGS-84 BEFORE caching or rendering.
 */
export async function fetchNearbyRealPois(
  compound: RentalCompound,
  category: SpotlightPoiCategory,
  radiusKm: number,
  rentalData: ZjCityRentalData,
  spotlight: CompoundSpotlightAnalysis | null
): Promise<RealPoiItem[]> {
  if (category === 'overview') return [];

  const cacheKey = `poi:${compound.id}:${category}:v1`;
  const cached = await readCache<RealPoiItem[]>(cacheKey);
  if (cached && cached.length > 0) {
    return cached;
  }

  const AMap = await ensureAmapSdk();
  if (!AMap?.PlaceSearch) {
    return buildSpatialFallbackPois(compound, category, radiusKm, rentalData, spotlight);
  }

  const [gcjLon, gcjLat] = wgs84ToGcj02(compound.lon, compound.lat);
  const radiusM = Math.min(2800, Math.round(Math.max(radiusKm, 2.0) * 1000));
  const cityName = CITY_NAME_BY_CODE[compound.cityCode] || '杭州市';

  const typeCfg: Record<Exclude<SpotlightPoiCategory, 'overview'>, { type: string; kw: string }> = {
    dining_all: { type: '餐饮服务', kw: '' },
    takeout_night: { type: '快餐厅|中餐厅|休闲餐饮场所', kw: '小吃 快餐 面 烧烤' },
    coffee_tea: { type: '咖啡厅|茶艺馆|冷饮店', kw: '' },
    malls_supermarket: { type: '购物中心|商场|超级市场|便利店', kw: '' },
  };
  const cfg = typeCfg[category];

  const livePois = await new Promise<RealPoiItem[]>((resolve) => {
    const timer = window.setTimeout(() => resolve([]), 6500);
    try {
      const ps = new AMap.PlaceSearch({
        city: cityName,
        type: cfg.type,
        pageSize: 18,
        pageIndex: 1,
        extensions: 'all',
      });
      ps.searchNearBy(cfg.kw, [gcjLon, gcjLat], radiusM, (status: string, result: any) => {
        window.clearTimeout(timer);
        if (status !== 'complete' || !result?.poiList?.pois) {
          resolve([]);
          return;
        }
        const parsed: RealPoiItem[] = [];
        for (const p of result.poiList.pois) {
          const gcjPt = parseAmapLngLat(p.location);
          if (!gcjPt) continue;
          const [wgsLon, wgsLat] = gcj02ToWgs84(gcjPt[0], gcjPt[1]);
          const distM = Number(p.distance) > 0
            ? Math.round(Number(p.distance))
            : Math.round(haversineKm(compound.lon, compound.lat, wgsLon, wgsLat) * 1000);
          const rawType = String(p.type || '').split(';').filter(Boolean).pop() || '生活服务';
          parsed.push({
            id: String(p.id || `amap_${parsed.length}`),
            name: String(p.name || '实景门店'),
            category,
            typeLabel: rawType,
            address: String(p.address || compound.county),
            lon: wgsLon,
            lat: wgsLat,
            distanceM: distM,
            walkMin: Math.max(2, Math.round(distM / 72)),
            rating: p.biz_ext?.rating && Number(p.biz_ext.rating) > 0 ? String(p.biz_ext.rating) : undefined,
            cost: p.biz_ext?.cost && Number(p.biz_ext.cost) > 0 ? String(Math.round(Number(p.biz_ext.cost))) : undefined,
          });
        }
        parsed.sort((a, b) => a.distanceM - b.distanceM);
        resolve(parsed);
      });
    } catch {
      window.clearTimeout(timer);
      resolve([]);
    }
  });

  if (livePois.length > 0) {
    void writeCache(cacheKey, livePois);
    return livePois;
  }

  return buildSpatialFallbackPois(compound, category, radiusKm, rentalData, spotlight);
}

/** Search work places or landmarks inside the active city using Amap + local fallback. */
export async function searchWorkDestinations(
  keyword: string,
  cityCode: string,
  workHubs: WorkHub[],
  landmarks: CityLandmark[]
): Promise<{ name: string; address: string; lon: number; lat: number }[]> {
  const q = keyword.trim();
  if (!q) return [];

  const localHits: { name: string; address: string; lon: number; lat: number }[] = [];
  for (const hub of workHubs) {
    if (hub.name.includes(q) || hub.desc.includes(q)) {
      localHits.push({ name: hub.name, address: hub.desc, lon: hub.lon, lat: hub.lat });
    }
  }
  for (const lm of landmarks) {
    if (lm.name.includes(q) || lm.shortName.includes(q)) {
      localHits.push({ name: lm.name, address: lm.tip, lon: lm.lon, lat: lm.lat });
    }
  }

  const AMap = await ensureAmapSdk();
  if (!AMap?.PlaceSearch) return localHits;

  const cityName = CITY_NAME_BY_CODE[cityCode] || '杭州市';
  const amapHits = await new Promise<{ name: string; address: string; lon: number; lat: number }[]>((resolve) => {
    const timer = window.setTimeout(() => resolve([]), 5500);
    try {
      const ps = new AMap.PlaceSearch({ city: cityName, citylimit: true, pageSize: 8 });
      ps.search(q, (status: string, result: any) => {
        window.clearTimeout(timer);
        if (status !== 'complete' || !result?.poiList?.pois) {
          resolve([]);
          return;
        }
        const out: { name: string; address: string; lon: number; lat: number }[] = [];
        for (const p of result.poiList.pois) {
          const pt = parseAmapLngLat(p.location);
          if (!pt) continue;
          const [wgsLon, wgsLat] = gcj02ToWgs84(pt[0], pt[1]);
          out.push({
            name: String(p.name),
            address: String(p.address || cityName),
            lon: wgsLon,
            lat: wgsLat,
          });
        }
        resolve(out);
      });
    } catch {
      window.clearTimeout(timer);
      resolve([]);
    }
  });

  const merged = [...amapHits, ...localHits];
  const seen = new Set<string>();
  return merged.filter((m) => {
    if (seen.has(m.name)) return false;
    seen.add(m.name);
    return true;
  }).slice(0, 8);
}

function downsamplePath(pts: [number, number][], maxPts = 220): [number, number][] {
  if (pts.length <= maxPts) return pts;
  const step = Math.ceil(pts.length / maxPts);
  const out: [number, number][] = [];
  for (let i = 0; i < pts.length; i += step) out.push(pts[i]);
  const last = pts[pts.length - 1];
  if (out[out.length - 1] !== last) out.push(last);
  return out;
}

function extractGcjPolylineToWgs84(arr: any[]): [number, number][] {
  const raw: [number, number][] = [];
  for (const pt of arr || []) {
    const parsed = parseAmapLngLat(pt);
    if (parsed) raw.push(parsed);
  }
  return downsamplePath(gcj02PathToWgs84(raw));
}

function buildFallbackRoute(
  compound: RentalCompound,
  targetName: string,
  targetLon: number,
  targetLat: number,
  estMetroMin?: number
): MultimodalRouteResult {
  const straightKm = haversineKm(compound.lon, compound.lat, targetLon, targetLat);
  const roadKm = Number(Math.max(0.5, straightKm * 1.28).toFixed(2));
  const rideMin = Math.max(4, Math.round(roadKm * 3.8 + 2));
  const driveMin = Math.max(4, Math.round(roadKm * 2.25 + 4));
  const trMin = estMetroMin ?? Math.max(8, Math.round(roadKm * 3.5 + 8));
  const directPath: [number, number][] = [
    [compound.lon, compound.lat],
    [(compound.lon + targetLon) / 2, (compound.lat + targetLat) / 2],
    [targetLon, targetLat],
  ];

  return {
    targetName,
    targetLon,
    targetLat,
    source: 'spatial-est',
    transit: {
      plans: [
        {
          label: '空间估算方案',
          timeMin: trMin,
          walkM: Math.round(compound.metroKm * 1000),
          summary: `${compound.metroName}方向轨交/公交接驳估算`,
          segments: [`步行约 ${Math.round(compound.metroKm * 1000)}m 至 ${compound.metroName}`, `乘地铁/公交前往 ${targetName}`],
          path: directPath,
        },
      ],
    },
    riding: { timeMin: rideMin, distanceKm: roadKm, path: directPath },
    driving: { timeMin: driveMin, distanceKm: roadKm, path: directPath },
  };
}

/**
 * Compute real multimodal routes (Transit + Riding + Driving) via Amap JS API 2.0 /_AMapService proxy,
 * with WGS-84 <-> GCJ-02 correction & persistent backend cache.
 */
export async function fetchMultimodalRoutes(
  compound: RentalCompound,
  targetName: string,
  targetLon: number,
  targetLat: number,
  estMetroMin?: number
): Promise<MultimodalRouteResult> {
  const targetSlug = `${targetLon.toFixed(3)}_${targetLat.toFixed(3)}`;
  const cacheKey = `route:${compound.id}:${targetSlug}:v1`;
  const cached = await readCache<MultimodalRouteResult>(cacheKey);
  if (cached && cached.transit?.plans?.length) {
    return cached;
  }

  const AMap = await ensureAmapSdk();
  if (!AMap?.Transfer || !AMap?.Driving || !AMap?.Riding) {
    return buildFallbackRoute(compound, targetName, targetLon, targetLat, estMetroMin);
  }

  const originGcj = wgs84ToGcj02(compound.lon, compound.lat);
  const destGcj = wgs84ToGcj02(targetLon, targetLat);
  const cityName = CITY_NAME_BY_CODE[compound.cityCode] || '杭州市';

  const fallback = buildFallbackRoute(compound, targetName, targetLon, targetLat, estMetroMin);

  const transitPromise = new Promise<MultimodalRoutePlan[]>((resolve) => {
    const timer = window.setTimeout(() => resolve([]), 7000);
    try {
      const tr = new AMap.Transfer({
        city: cityName,
        cityd: cityName,
        policy: AMap.TransferPolicy?.LEAST_TIME ?? 0,
      });
      tr.search(originGcj, destGcj, (status: string, result: any) => {
        window.clearTimeout(timer);
        if (status !== 'complete' || !result?.plans?.length) {
          resolve([]);
          return;
        }
        const plans: MultimodalRoutePlan[] = result.plans.slice(0, 3).map((pl: any, idx: number) => {
          const segments: string[] = [];
          const fullGcj: any[] = [];
          for (const seg of pl.segments || []) {
            if (seg.transit_mode === 'WALK') {
              const dm = Math.round(Number(seg.distance || 0));
              if (dm >= 80) segments.push(`步行 ${dm}m`);
              if (seg.path) fullGcj.push(...seg.path);
            } else if (seg.transit?.lines?.length) {
              const ln = String(seg.transit.lines[0].name || '公交/地铁').split('(')[0].trim();
              const onSt = seg.transit.on_station?.name || '';
              const offSt = seg.transit.off_station?.name || '';
              segments.push(`${ln}${onSt && offSt ? `(${onSt}→${offSt})` : ''}`);
              if (seg.transit?.path) fullGcj.push(...seg.transit.path);
            } else if (seg.instruction) {
              segments.push(String(seg.instruction));
              if (seg.path) fullGcj.push(...seg.path);
            }
          }
          const pathWgs = extractGcjPolylineToWgs84(fullGcj);
          return {
            label: idx === 0 ? '推荐方案 1' : `备选方案 ${idx + 1}`,
            timeMin: Math.max(1, Math.round(Number(pl.time || 0) / 60)),
            walkM: Math.round(Number(pl.walking_distance || 0)),
            costYuan: pl.cost !== undefined ? Number(pl.cost) : undefined,
            summary: segments.filter((s) => !s.startsWith('步行') || segments.length <= 2).join(' → ') || '公交地铁组合',
            segments: segments.length ? segments : ['公交地铁直达/换乘'],
            path: pathWgs.length >= 2 ? pathWgs : fallback.transit.plans[0].path,
          };
        });
        resolve(plans);
      });
    } catch {
      window.clearTimeout(timer);
      resolve([]);
    }
  });

  const ridingPromise = new Promise<MultimodalRouteResult['riding'] | null>((resolve) => {
    const timer = window.setTimeout(() => resolve(null), 6500);
    try {
      const rid = new AMap.Riding({});
      rid.search(originGcj, destGcj, (status: string, result: any) => {
        window.clearTimeout(timer);
        const rt = result?.routes?.[0];
        if (status !== 'complete' || !rt) {
          resolve(null);
          return;
        }
        const gcjPts: any[] = [];
        for (const r of rt.rides || []) {
          if (r.path) gcjPts.push(...r.path);
        }
        const pathWgs = extractGcjPolylineToWgs84(gcjPts);
        resolve({
          timeMin: Math.max(2, Math.round(Number(rt.time || 0) / 60)),
          distanceKm: Number((Number(rt.distance || 0) / 1000).toFixed(2)),
          path: pathWgs.length >= 2 ? pathWgs : fallback.riding.path,
        });
      });
    } catch {
      window.clearTimeout(timer);
      resolve(null);
    }
  });

  const drivingPromise = new Promise<MultimodalRouteResult['driving'] | null>((resolve) => {
    const timer = window.setTimeout(() => resolve(null), 6500);
    try {
      const drv = new AMap.Driving({ policy: AMap.DrivingPolicy?.LEAST_TIME ?? 0 });
      drv.search(originGcj, destGcj, (status: string, result: any) => {
        window.clearTimeout(timer);
        const rt = result?.routes?.[0];
        if (status !== 'complete' || !rt) {
          resolve(null);
          return;
        }
        const gcjPts: any[] = [];
        for (const st of rt.steps || []) {
          if (st.path) gcjPts.push(...st.path);
        }
        const pathWgs = extractGcjPolylineToWgs84(gcjPts);
        resolve({
          timeMin: Math.max(2, Math.round(Number(rt.time || 0) / 60)),
          distanceKm: Number((Number(rt.distance || 0) / 1000).toFixed(2)),
          taxiYuan: result.taxi_cost ? Math.round(Number(result.taxi_cost)) : undefined,
          path: pathWgs.length >= 2 ? pathWgs : fallback.driving.path,
        });
      });
    } catch {
      window.clearTimeout(timer);
      resolve(null);
    }
  });

  const [plans, riding, driving] = await Promise.all([transitPromise, ridingPromise, drivingPromise]);
  const hasLive = plans.length > 0 || Boolean(riding) || Boolean(driving);
  const finalResult: MultimodalRouteResult = {
    targetName,
    targetLon,
    targetLat,
    source: hasLive ? 'amap-live' : 'spatial-est',
    transit: { plans: plans.length > 0 ? plans : fallback.transit.plans },
    riding: riding || fallback.riding,
    driving: driving || fallback.driving,
  };

  if (hasLive) {
    void writeCache(cacheKey, finalResult);
  }
  return finalResult;
}
