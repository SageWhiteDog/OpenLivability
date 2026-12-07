import {
  CompoundHousingProfile,
  CompoundSpotlightAnalysis,
  CountyInfo,
  DiningCluster,
  HzGridCell,
  MallPoi,
  MarketPoi,
  MetroLine,
  MetroStation,
  PoiPoint,
  ProvinceFilters,
  ProvinceGoal,
  RentalCompound,
  SelectedMetroStationView,
  SpotlightRadiusMode,
  ZjCityRentalData,
  ZjLivabilityData,
} from '../types';

export function haversineKm(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const R = 6371;
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dp = ((lat2 - lat1) * Math.PI) / 180;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function geodesicCircle(lon: number, lat: number, radiusMeters: number, steps = 72): [number, number][] {
  const coords: [number, number][] = [];
  const cosLat = Math.cos((lat * Math.PI) / 180);
  for (let i = 0; i <= steps; i++) {
    const ang = (i / steps) * Math.PI * 2;
    const dLon = (Math.cos(ang) * radiusMeters) / (111132 * cosLat);
    const dLat = (Math.sin(ang) * radiusMeters) / 111132;
    coords.push([lon + dLon, lat + dLat]);
  }
  return coords;
}

export function hexPolygon(lon: number, lat: number, radiusKm: number): [number, number][] {
  const cosLat = Math.cos((lat * Math.PI) / 180);
  const dLat = radiusKm / 111.132;
  const dLon = dLat / cosLat;
  const pts: [number, number][] = [];
  for (let k = 0; k < 6; k++) {
    const ang = (Math.PI / 180) * (60 * k - 30);
    pts.push([lon + Math.cos(ang) * dLon, lat + Math.sin(ang) * dLat]);
  }
  pts.push(pts[0]);
  return pts;
}

export function bezierArc(p0: [number, number], p1: [number, number], bend = 0.14, steps = 36): [number, number][] {
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const cx = (p0[0] + p1[0]) / 2 - dy * bend;
  const cy = (p0[1] + p1[1]) / 2 + dx * bend;
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    pts.push([
      u * u * p0[0] + 2 * u * t * cx + t * t * p1[0],
      u * u * p0[1] + 2 * u * t * cy + t * t * p1[1],
    ]);
  }
  return pts;
}

export function pointInRing(pt: [number, number], ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function findCountyAtPoint(lon: number, lat: number, counties: Record<string, CountyInfo>): CountyInfo | null {
  for (const co of Object.values(counties)) {
    const [minLon, minLat, maxLon, maxLat] = co.bbox;
    if (lon < minLon || lon > maxLon || lat < minLat || lat > maxLat) continue;
    for (const r of co.rings) {
      if (pointInRing([lon, lat], r)) return co;
    }
  }
  let best: CountyInfo | null = null;
  let bestD = Infinity;
  for (const co of Object.values(counties)) {
    const cPt = co.urbanCenter || co.center;
    const d = (cPt[0] - lon) ** 2 + (cPt[1] - lat) ** 2;
    if (d < bestD) {
      bestD = d;
      best = co;
    }
  }
  return best;
}

export function matchProvinceCounty(co: CountyInfo, f: ProvinceFilters): boolean {
  const m = co.metrics;
  if (f.quiet52 && m.noiseDb > 52.0) return false;
  if (f.goodWater && m.waterGrade > 2.4) return false;
  if (f.hasForest && m.forestParks < 1) return false;
  if (f.hasGrade3 && m.grade3Hospitals < 1) return false;
  if (f.hsrHz60 && co.hsr.toHangzhouMin > 60) return false;
  if (f.hsrSh90 && co.hsr.toShanghaiMin > 90) return false;
  if (f.highSavings && m.savingsRate < 36) return false;
  return true;
}

export function scoreCountyByGoal(co: CountyInfo, goal: ProvinceGoal): number {
  return co.scores[goal] ?? co.scores.sojourn;
}

export interface CommuteComputation {
  stationMinutes: Float64Array;
  cellMinutes: Map<string, number>;
  compoundMinutes: Map<string, number>;
  isochroneRing: [number, number][];
}

/**
 * Unified 11-city commute computation:
 * - Metro cities (Hangzhou, Ningbo, Wenzhou): exact Dijkstra over city metro graph + e-bike/walk option
 * - Non-metro cities (Jiaxing, Huzhou, Shaoxing, Jinhua, Quzhou, Zhoushan, Taizhou, Lishui):
 *   urban e-bike / arterial bus commute time & smooth radial reach envelope
 */
export function computeCommuteMap(
  anchorLon: number,
  anchorLat: number,
  maxCommuteMin: number,
  stations: MetroStation[],
  edges: [number, number, number][],
  cells: HzGridCell[],
  compounds: RentalCompound[]
): CommuteComputation {
  const n = stations.length;
  const hasMetroGraph = n > 0 && edges.length > 0;

  if (!hasMetroGraph) {
    const cellMinutes = new Map<string, number>();
    const compoundMinutes = new Map<string, number>();
    const estUrban = (lon: number, lat: number) => {
      const km = haversineKm(anchorLon, anchorLat, lon, lat);
      return Math.round(km * 3.8 + 4.0);
    };
    for (const c of cells) cellMinutes.set(c.id, estUrban(c.lon, c.lat));
    for (const cp of compounds) compoundMinutes.set(cp.id, estUrban(cp.lon, cp.lat));
    const rKm = Math.max(1.8, (maxCommuteMin - 4.0) / 3.8);
    return {
      stationMinutes: new Float64Array(0),
      cellMinutes,
      compoundMinutes,
      isochroneRing: geodesicCircle(anchorLon, anchorLat, rKm * 1000, 64),
    };
  }

  const adj: { to: number; w: number }[][] = Array.from({ length: n }, () => []);
  for (const [a, b, w] of edges) {
    if (a < n && b < n) {
      adj[a].push({ to: b, w });
      adj[b].push({ to: a, w });
    }
  }

  const distToAnchor = stations
    .map((s, idx) => ({ idx, km: haversineKm(anchorLon, anchorLat, s.lon, s.lat) }))
    .sort((a, b) => a.km - b.km);

  const dist = new Float64Array(n).fill(Infinity);
  const visited = new Uint8Array(n);
  const queue: { idx: number; d: number }[] = [];

  for (const item of distToAnchor.slice(0, 3)) {
    const walkMin = item.km * 13.5 + 2.5;
    if (walkMin < dist[item.idx]) {
      dist[item.idx] = walkMin;
      queue.push({ idx: item.idx, d: walkMin });
    }
  }

  while (queue.length > 0) {
    let bestPos = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i].d < queue[bestPos].d) bestPos = i;
    }
    const cur = queue.splice(bestPos, 1)[0];
    if (visited[cur.idx]) continue;
    visited[cur.idx] = 1;

    for (const edge of adj[cur.idx]) {
      const nd = cur.d + edge.w;
      if (nd < dist[edge.to]) {
        dist[edge.to] = nd;
        queue.push({ idx: edge.to, d: nd });
      }
    }
  }

  const estimateDoorToDoor = (lon: number, lat: number): number => {
    const directKm = haversineKm(anchorLon, anchorLat, lon, lat);
    const directEbikeMin = directKm * 4.5 + 3.0;

    let bestMetro = Infinity;
    let c1Idx = -1;
    let c1D = Infinity;
    let c2Idx = -1;
    let c2D = Infinity;
    for (let i = 0; i < n; i++) {
      const s = stations[i];
      const d = (s.lon - lon) ** 2 + (s.lat - lat) ** 2;
      if (d < c1D) {
        c2D = c1D;
        c2Idx = c1Idx;
        c1D = d;
        c1Idx = i;
      } else if (d < c2D) {
        c2D = d;
        c2Idx = i;
      }
    }
    for (const stIdx of [c1Idx, c2Idx]) {
      if (stIdx < 0) continue;
      const walkKm = haversineKm(lon, lat, stations[stIdx].lon, stations[stIdx].lat);
      const total = dist[stIdx] + walkKm * 13.5 + 1.5;
      if (total < bestMetro) bestMetro = total;
    }
    return Math.round(Math.min(directEbikeMin, bestMetro));
  };

  const cellMinutes = new Map<string, number>();
  for (const c of cells) cellMinutes.set(c.id, estimateDoorToDoor(c.lon, c.lat));

  const compoundMinutes = new Map<string, number>();
  for (const cp of compounds) compoundMinutes.set(cp.id, estimateDoorToDoor(cp.lon, cp.lat));

  const cosLat = Math.cos((anchorLat * Math.PI) / 180);
  const directRadiusKm = Math.max(1.4, (maxCommuteMin - 3.0) / 4.5);
  const reachablePts: { lon: number; lat: number; rKm: number }[] = [
    { lon: anchorLon, lat: anchorLat, rKm: directRadiusKm },
  ];
  for (let i = 0; i < n; i++) {
    const remMin = maxCommuteMin - dist[i] - 1.5;
    if (remMin > 2) {
      const walkR = Math.min(1.65, remMin / 13.5);
      reachablePts.push({ lon: stations[i].lon, lat: stations[i].lat, rKm: walkR });
    }
  }

  const sectors = 48;
  const rawRadii = new Array<number>(sectors).fill(directRadiusKm);
  for (let s = 0; s < sectors; s++) {
    const ang = (s / sectors) * Math.PI * 2;
    const ux = Math.cos(ang);
    const uy = Math.sin(ang);
    let maxProj = directRadiusKm;
    for (const pt of reachablePts) {
      const dxKm = (pt.lon - anchorLon) * 111.132 * cosLat;
      const dyKm = (pt.lat - anchorLat) * 111.132;
      const d = Math.hypot(dxKm, dyKm);
      if (d < 0.05) {
        maxProj = Math.max(maxProj, pt.rKm);
        continue;
      }
      const dot = (dxKm * ux + dyKm * uy) / d;
      if (dot > 0.78) {
        const proj = d * dot + pt.rKm;
        if (proj > maxProj) maxProj = proj;
      }
    }
    rawRadii[s] = maxProj;
  }

  const smoothRadii = rawRadii.map((_, idx) => {
    const p2 = rawRadii[(idx - 2 + sectors) % sectors];
    const p1 = rawRadii[(idx - 1 + sectors) % sectors];
    const p0 = rawRadii[idx];
    const n1 = rawRadii[(idx + 1) % sectors];
    const n2 = rawRadii[(idx + 2) % sectors];
    return p2 * 0.12 + p1 * 0.22 + p0 * 0.32 + n1 * 0.22 + n2 * 0.12;
  });

  const isochroneRing: [number, number][] = [];
  for (let s = 0; s <= sectors; s++) {
    const idx = s % sectors;
    const ang = (idx / sectors) * Math.PI * 2;
    const rKm = smoothRadii[idx];
    const lon = anchorLon + (Math.cos(ang) * rKm) / (111.132 * cosLat);
    const lat = anchorLat + (Math.sin(ang) * rKm) / 111.132;
    isochroneRing.push([Number(lon.toFixed(5)), Number(lat.toFixed(5))]);
  }

  return { stationMinutes: dist, cellMinutes, compoundMinutes, isochroneRing };
}

function pointToLineSegmentKm(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const kx = 96.4;
  const ky = 111.1;
  const dx = (bx - ax) * kx;
  const dy = (by - ay) * ky;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-8) return Math.hypot((px - ax) * kx, (py - ay) * ky);
  const t = Math.max(0, Math.min(1, ((px - ax) * kx * dx + (py - ay) * ky * dy) / len2));
  const cx = ax * kx + t * dx;
  const cy = ay * ky + t * dy;
  return Math.hypot(px * kx - cx, py * ky - cy);
}

function lineIntersectsRadius(lon: number, lat: number, line: MetroLine, maxKm: number): boolean {
  const pts = line.coords;
  for (let i = 0; i < pts.length - 1; i++) {
    if (pointToLineSegmentKm(lon, lat, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]) <= maxKm) {
      return true;
    }
  }
  return false;
}

/**
 * Adaptive 1.8km -> 2.8km -> 3.8km Spotlight Analysis when user clicks any compound in Zhejiang.
 * Never returns an empty circle: guarantees nearest shopping malls, metro lines/stations,
 * dining density cloud, park, hospital, library & wet market are surfaced.
 */
export function computeCompoundSpotlight(
  compound: RentalCompound,
  radiusMode: SpotlightRadiusMode,
  zjData: ZjLivabilityData,
  rentalData: ZjCityRentalData
): CompoundSpotlightAnalysis {
  const { lon, lat, cityCode } = compound;
  const cityMetro = zjData.cityMetros[cityCode];
  const hasMetro = Boolean(cityMetro && cityMetro.stations.length > 0);

  const cityMalls = rentalData.malls.filter((m) => m.cityCode === cityCode);
  const mallPool = cityMalls.length ? cityMalls : rentalData.malls;
  const mallsWithKm = mallPool
    .map((m) => ({ ...m, km: Number(haversineKm(lon, lat, m.lon, m.lat).toFixed(2)) }))
    .sort((a, b) => a.km - b.km);

  const metrosWithKm = hasMetro && cityMetro
    ? cityMetro.stations
        .map((st) => {
          const km = Number(haversineKm(lon, lat, st.lon, st.lat).toFixed(2));
          return { ...st, km, walkMin: Math.max(2, Math.round(km * 13.5)) };
        })
        .sort((a, b) => a.km - b.km)
    : [];

  let effectiveRadiusKm: 1.8 | 2.8 | 3.8 = radiusMode === 'auto' ? 1.8 : radiusMode;
  let autoExpanded = false;
  let expandMissingLabel = '';

  if (radiusMode === 'auto') {
    const malls18 = mallsWithKm.filter((m) => m.km <= 1.8).length;
    const metros18 = metrosWithKm.filter((m) => m.km <= 1.8).length;
    const needMetro18 = hasMetro && metros18 === 0;
    if (malls18 === 0 || needMetro18) {
      const malls28 = mallsWithKm.filter((m) => m.km <= 2.8).length;
      const metros28 = metrosWithKm.filter((m) => m.km <= 2.8).length;
      if (malls28 > 0 && (!hasMetro || metros28 > 0)) {
        effectiveRadiusKm = 2.8;
        autoExpanded = true;
        expandMissingLabel = malls18 === 0 && needMetro18 ? '大型商场与地铁站' : malls18 === 0 ? '大型商场' : '地铁站';
      } else {
        effectiveRadiusKm = 3.8;
        autoExpanded = true;
        expandMissingLabel = malls18 === 0 ? '大型商圈与交通站' : '核心交通枢纽';
      }
    }
  }

  let nearbyMalls = mallsWithKm.filter((m) => m.km <= effectiveRadiusKm).slice(0, 4);
  if (nearbyMalls.length === 0 && mallsWithKm.length > 0) {
    nearbyMalls = [mallsWithKm[0]];
  }

  let nearbyMetros = metrosWithKm.filter((m) => m.km <= effectiveRadiusKm).slice(0, 4);
  if (nearbyMetros.length === 0 && metrosWithKm.length > 0) {
    nearbyMetros = [metrosWithKm[0]];
  }

  const activeLineSet = new Set<string>();
  for (const m of nearbyMetros) {
    for (const ln of m.lines) activeLineSet.add(ln);
  }
  if (cityMetro) {
    for (const ml of cityMetro.lines) {
      if (lineIntersectsRadius(lon, lat, ml, effectiveRadiusKm + 0.35)) {
        activeLineSet.add(ml.name);
      }
    }
  }
  const activeMetroLineNames = Array.from(activeLineSet);

  const cityDining = rentalData.diningClusters.filter((d) => d.cityCode === cityCode);
  const diningPointsInCircle = cityDining.filter((d) => haversineKm(lon, lat, d.lon, d.lat) <= effectiveRadiusKm + 0.35);
  const osmDiningSum = diningPointsInCircle.reduce((acc, d) => acc + d.cnt, 0);
  const diningTotalCount = Math.max(osmDiningSum, compound.diningCount18 || 0);

  let diningLevel: CompoundSpotlightAnalysis['diningLevel'] = '清静居住区';
  if (diningTotalCount >= 55) diningLevel = '烟火极旺';
  else if (diningTotalCount >= 22) diningLevel = '餐饮丰富';
  else if (diningTotalCount >= 8) diningLevel = '日常配套';

  const parkPool = zjData.provincialPois.parks.filter((p) => p.cityCode === cityCode);
  const parksWithKm = (parkPool.length ? parkPool : zjData.provincialPois.parks)
    .map((p) => ({ ...p, km: Number(haversineKm(lon, lat, p.lon, p.lat).toFixed(2)) }))
    .sort((a, b) => a.km - b.km);
  let nearbyParks = parksWithKm.filter((p) => p.km <= effectiveRadiusKm + 0.4).slice(0, 2);
  if (!nearbyParks.length && parksWithKm.length) nearbyParks = [parksWithKm[0]];

  const hospPool = zjData.provincialPois.hospitals.filter((h) => h.cityCode === cityCode);
  const hospBest = (hospPool.length ? hospPool : zjData.provincialPois.hospitals)
    .map((h) => ({ name: h.name, lon: h.lon, lat: h.lat, km: Number(haversineKm(lon, lat, h.lon, h.lat).toFixed(2)) }))
    .sort((a, b) => a.km - b.km)[0] || null;

  const libPool = zjData.provincialPois.libraries.filter((l) => l.cityCode === cityCode);
  const libBest = (libPool.length ? libPool : zjData.provincialPois.libraries)
    .map((l) => ({ name: l.name, lon: l.lon, lat: l.lat, km: Number(haversineKm(lon, lat, l.lon, l.lat).toFixed(2)) }))
    .sort((a, b) => a.km - b.km)[0] || null;

  const mkPool = rentalData.markets.filter((mk) => mk.cityCode === cityCode);
  const mkBest = (mkPool.length ? mkPool : rentalData.markets)
    .map((mk) => ({ name: mk.name, lon: mk.lon, lat: mk.lat, km: Number(haversineKm(lon, lat, mk.lon, mk.lat).toFixed(2)) }))
    .sort((a, b) => a.km - b.km)[0] || null;

  const transitSummary = hasMetro
    ? `${activeMetroLineNames.length || 1}条地铁(${nearbyMetros.length}站)`
    : `${compound.metroName} ${compound.metroKm}km`;

  const inCircleMallsCount = mallsWithKm.filter((m) => m.km <= effectiveRadiusKm).length;
  const diagnosisLine = autoExpanded
    ? `🚲 1.8km内缺少${expandMissingLabel}，已自动扩至 ${effectiveRadiusKm}km 圈为您框住 ${inCircleMallsCount} 座商场 · ${transitSummary}`
    : `✨ ${effectiveRadiusKm}km 日常圈：覆盖 ${inCircleMallsCount} 座商场 · ${diningLevel} · ${transitSummary}`;

  const recommendedZoom = effectiveRadiusKm <= 1.85 ? 14.32 : effectiveRadiusKm <= 2.9 ? 13.78 : 13.36;

  return {
    effectiveRadiusKm,
    autoExpanded,
    diagnosisLine,
    nearbyMalls,
    nearbyMetros,
    activeMetroLineNames,
    nearbyParks,
    nearestHosp: hospBest,
    nearestLib: libBest,
    nearestMarket: mkBest,
    diningPointsInCircle,
    diningTotalCount,
    diningLevel,
    recommendedZoom,
  };
}

export function compoundObjectiveVerdict(c: RentalCompound, commuteMin?: number): {
  score: number;
  pros: string[];
  cons: string[];
} {
  const pros: string[] = [];
  const cons: string[] = [];

  if (commuteMin !== undefined) {
    if (commuteMin <= 22) pros.push(`至选定上班锚点通勤仅约 ${commuteMin} 分钟，省时高效`);
    else if (commuteMin <= 36) pros.push(`至选定工作锚点约 ${commuteMin} 分钟，跨区性价比突出`);
    else cons.push(`至选定工作点需约 ${commuteMin} 分钟，日常通勤距离偏长`);
  }

  if (c.mallCount18 >= 2) {
    pros.push(`1.8km生活圈内有 ${c.mallCount18} 座商超综合体，近 ${c.nearestMallName}（${c.nearestMallKm}km），逛街采购极便`);
  } else if (c.nearestMallKm <= 1.8) {
    pros.push(`${c.nearestMallKm}km 可达 ${c.nearestMallName}，日常商超购物无需远行`);
  } else {
    cons.push(`最近大型商超（${c.nearestMallName}）约 ${c.nearestMallKm}km，步行圈商业体量偏少`);
  }

  if (c.diningCount18 >= 40) {
    pros.push(`1.8km餐饮烟火热度达 ${c.diningCount18} 处，早晚餐与夜宵选择极其丰富`);
  } else if (c.diningCount18 <= 10) {
    cons.push('周边餐饮堂食网点偏少，偏向纯粹居住区氛围，生活依赖外卖或骑行外扩');
  }

  if (c.transitKind === 'hsr') {
    if (c.metroKm <= 4.0) pros.push(`距高铁枢纽 ${c.metroName} 约 ${c.metroKm}km，跨城出行便利`);
  } else if (c.metroKm <= 0.75) {
    pros.push(`步行约 ${Math.round(c.metroKm * 1000)}m 直达地铁 ${c.metroName}站（${c.metroLines.slice(0, 2).join('/')}）`);
  } else if (c.metroKm >= 1.8) {
    cons.push(`距最近地铁 ${c.metroName}站 ${c.metroKm}km，需单车或公交接驳`);
  }

  if (c.hospKm <= 1.8) pros.push(`${c.hospKm}km 内可达综合/三甲医院（${c.hospName}）`);
  else if (c.hospKm >= 4.5) cons.push(`最近重点医院 ${c.hospKm}km，就医距离较远`);

  if (c.parkKm <= 1.2) pros.push(`近公园绿地（${c.parkName} · ${c.parkKm}km）`);

  if (c.noiseDb <= 52.0) pros.push(`区域监测噪声 ${c.noiseDb} dB，夜间休息安静`);
  else if (c.noiseDb >= 54.5) cons.push(`城区活跃地段监测噪声 ${c.noiseDb} dB，建议选非临主干道楼栋`);

  if (cons.length === 0) {
    cons.push('挂牌实际租金受朝向、楼龄、电梯与精装配置影响较大，看房时建议核对实时挂牌价');
  }

  let score = Math.round(
    c.livability * 0.68
    + (c.metroKm <= 0.85 ? 12 : 5)
    + (c.nearestMallKm <= 1.8 ? 8 : 2)
    + (c.noiseDb <= 52.5 ? 8 : 3)
  );
  score = Math.max(60, Math.min(96, score));

  return { score, pros: pros.slice(0, 3), cons: cons.slice(0, 2) };
}

/**
 * Infer compound elevator/walk-up profile & takeout vibrancy from:
 * 1) Real Beike snapshot metadata (when available)
 * 2) Precompiled or runtime-sampled OSM 3D `render_height` values
 * 3) Conservative residential naming pattern (flagged clearly for on-map 3D sampling)
 */
export function inferCompoundHousingProfile(
  c: RentalCompound,
  sampledHeights?: number[]
): CompoundHousingProfile {
  const takeoutLabel =
    c.diningCount18 >= 45
      ? '夜宵外卖极旺（选择极多）'
      : c.diningCount18 >= 16
      ? '日常外卖丰富（出餐快）'
      : '清静片区（依赖外卖外送）';

  if (c.hasElevator !== undefined) {
    const hasEl = Boolean(c.hasElevator);
    const era = c.buildYear
      ? c.buildYear >= 2016
        ? `${c.buildYear}年 · 次新社区`
        : c.buildYear >= 2005
        ? `${c.buildYear}年 · 成熟社区`
        : `${c.buildYear}年 · 老牌社区`
      : hasEl
      ? '电梯主力社区'
      : '多层步梯生活区';
    return {
      elevatorType: hasEl ? '高层电梯' : '多层步梯',
      elevatorBadge: hasEl ? '🛗电梯' : '🪜步梯',
      hasElevatorLikely: hasEl,
      floorsLabel: c.buildingType || (hasEl ? '含电梯楼栋' : '多层无电梯为主'),
      eraLabel: era,
      buildYear: c.buildYear,
      takeoutLabel,
      provenance: '贝壳快照实测核验',
    };
  }

  const storedH = (c.buildings || []).map((b) => Number(b.h || 0)).filter((h) => h > 0);
  const heights = storedH.length > 0 ? storedH : (sampledHeights || []).filter((h) => h > 0);

  if (heights.length > 0) {
    const maxH = Math.max(...heights);
    const avgH = heights.reduce((s, v) => s + v, 0) / heights.length;
    const estFloors = Math.max(1, Math.round(maxH / 3.0));
    if (maxH >= 24) {
      return {
        elevatorType: '高层电梯',
        elevatorBadge: '🛗电梯',
        hasElevatorLikely: true,
        floorsLabel: `约 ${estFloors} 层（3D实测高 ${Math.round(maxH)}m）`,
        eraLabel: maxH >= 42 ? '次新/现代高层住区' : '主流高层电梯住区',
        takeoutLabel,
        provenance: 'OpenFreeMap 3D 楼栋高度实测',
      };
    }
    if (maxH >= 19) {
      return {
        elevatorType: '小高层电梯',
        elevatorBadge: '🛗电梯',
        hasElevatorLikely: true,
        floorsLabel: `约 ${estFloors} 层（均高 ${Math.round(avgH)}m）`,
        eraLabel: '舒适型小高层/电梯房',
        takeoutLabel,
        provenance: 'OpenFreeMap 3D 楼栋高度实测',
      };
    }
    return {
      elevatorType: '多层步梯',
      elevatorBadge: '🪜步梯',
      hasElevatorLikely: false,
      floorsLabel: `约 ${estFloors} 层（均高 ${Math.round(avgH)}m）`,
      eraLabel: '低密多层 · 步梯老房可能较大',
      takeoutLabel,
      provenance: 'OpenFreeMap 3D 楼栋高度实测',
    };
  }

  const isModernName = /大厦|时代|国际|天街|华府|中心|悦府|云邸|公寓|花园|公馆|轩|邸|城/.test(c.name);
  const isOldName = /新村|弄|坊|家属|宿舍|老街|里$/.test(c.name) && !isModernName;

  if (isOldName) {
    return {
      elevatorType: '多层步梯',
      elevatorBadge: '🪜步梯',
      hasElevatorLikely: false,
      floorsLabel: '6层及以下多层倾向（放大自动测楼高）',
      eraLabel: '成熟老社区生活区',
      takeoutLabel,
      provenance: '名称形态初筛 · 进入街景自动采样',
    };
  }
  if (isModernName) {
    return {
      elevatorType: '高层电梯',
      elevatorBadge: '🛗电梯',
      hasElevatorLikely: true,
      floorsLabel: '中高层/电梯倾向（放大自动测楼高）',
      eraLabel: '商品房/次新社区倾向',
      takeoutLabel,
      provenance: '名称形态初筛 · 进入街景自动采样',
    };
  }

  return {
    elevatorType: '混合住宅',
    elevatorBadge: '🏢住宅',
    hasElevatorLikely: false,
    floorsLabel: '点击进入 3D 街道后自动采样层高',
    eraLabel: '综合居住片区',
    takeoutLabel,
    provenance: '待 3D 建筑轮廓实时采样',
  };
}

/** Compute compounds within 800m & 1500m of a clicked metro station for station-first hunting. */
export function computeMetroStationView(
  station: MetroStation,
  cityCode: string,
  compounds: RentalCompound[]
): SelectedMetroStationView {
  const cityPool = compounds.filter((c) => c.cityCode === cityCode);
  const withWalk = cityPool
    .map((c) => {
      const km = haversineKm(station.lon, station.lat, c.lon, c.lat);
      const walkM = Math.round(km * 1000);
      return {
        ...c,
        walkM,
        walkMin: Math.max(2, Math.round(km * 13.5)),
      };
    })
    .sort((a, b) => a.walkM - b.walkM);

  return {
    station,
    cityCode,
    nearbyCompounds800m: withWalk.filter((c) => c.walkM <= 800),
    nearbyCompounds1500m: withWalk.filter((c) => c.walkM > 800 && c.walkM <= 1500),
  };
}
