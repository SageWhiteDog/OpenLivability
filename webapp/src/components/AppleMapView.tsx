import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';

maplibregl.setWorkerUrl(new URL('./maplibre-gl-worker.mjs', window.location.href).href);
import { CityLandmark, getLandmarksForCity } from '../data/cityLandmarks';
import { APPLE_LIGHT_STYLE } from '../styles/appleMapStyle';
import {
  AiMapAction,
  CityAtmosphereLens,
  CityFilters,
  CityInfo,
  CompoundSpotlightAnalysis,
  CountyInfo,
  CustomSpotInspection,
  HsrOrigin,
  HzDeepData,
  MetroStation,
  MultimodalRouteResult,
  ProvinceFilters,
  ProvinceGoal,
  RealPoiItem,
  RentalCompound,
  RouteMode,
  SelectedMetroStationView,
  SpotlightLayerToggles,
  SpotlightPoiCategory,
  SpotlightRadiusMode,
  ViewScale,
  ZjCityRentalData,
  ZjLivabilityData,
} from '../types';
import {
  bezierArc,
  CommuteComputation,
  geodesicCircle,
  haversineKm,
  inferCompoundHousingProfile,
  matchProvinceCounty,
  scoreCountyByGoal,
} from '../utils/spatialEngine';

interface AppleMapViewProps {
  zjData: ZjLivabilityData;
  hzDeep: HzDeepData;
  rentalData: ZjCityRentalData;
  scale: ViewScale;
  activeCityCode: string;
  selectedCountyCode: string | null;
  selectedCompound: RentalCompound | null;
  customSpot: CustomSpotInspection | null;
  spotlightAnalysis: CompoundSpotlightAnalysis | null;
  spotlightRadiusMode: SpotlightRadiusMode;
  spotlightLayers: SpotlightLayerToggles;
  spotlightPoiCategory: SpotlightPoiCategory;
  spotlightRealPois: RealPoiItem[];
  realPoisLoading: boolean;
  selectedRealPoi: RealPoiItem | null;
  selectedMetroStation: SelectedMetroStationView | null;
  showPricePills: boolean;
  favoriteIds: Set<string>;
  shortlistIds: Set<string>;
  sampledHeightsMap: Record<string, number[]>;
  multimodalRoute: MultimodalRouteResult | null;
  activeRouteMode: RouteMode;
  activeTransitPlanIdx: number;
  provinceGoal: ProvinceGoal;
  hsrOrigin: HsrOrigin;
  provinceFilters: ProvinceFilters;
  workAnchor: { name: string; lon: number; lat: number; isCustom?: boolean };
  pickingWorkHub: boolean;
  cityFilters: CityFilters;
  atmosphereLens: CityAtmosphereLens;
  commute: CommuteComputation;
  allCityCompounds: RentalCompound[];
  matchedCompounds: RentalCompound[];
  aiAction: AiMapAction | null;
  flyRequest: { lon: number; lat: number; zoom: number; pitch: number; bearing: number; ts: number } | null;
  leftOpen: boolean;
  rightOpen: boolean;
  onSelectCounty: (adcode: string, enterCity?: boolean) => void;
  onSelectCompound: (compound: RentalCompound) => void;
  onSelectMetroStation: (station: MetroStation) => void;
  onExitMetroStation: () => void;
  onPickWorkLocation: (lon: number, lat: number) => void;
  onInspectSpot: (lon: number, lat: number) => void;
  onChangeSpotlightRadius: (r: SpotlightRadiusMode) => void;
  onToggleSpotlightLayer: (k: keyof SpotlightLayerToggles) => void;
  onChangeSpotlightPoiCategory: (cat: SpotlightPoiCategory) => void;
  onSelectRealPoi: (poi: RealPoiItem | null) => void;
  onSampledCompoundHeights: (compoundId: string, heights: number[]) => void;
  onSelectLandmarkAsTarget: (lm: CityLandmark) => void;
  onExitSpotlight: () => void;
}

const WORLD_OUTER_RING: [number, number][] = [
  [116.0, 25.0],
  [125.0, 25.0],
  [125.0, 33.5],
  [116.0, 33.5],
  [116.0, 25.0],
];

function softenMetroColor(hex: string, highlight: boolean): string {
  if (!highlight) return '#94A3B8';
  const up = hex.toUpperCase();
  if (up === '#FC0601' || up === '#E3002A' || up === '#CC0000') return '#E5484D';
  return hex;
}

function extractBuildingsNearTargets(
  map: maplibregl.Map,
  targets: { lon: number; lat: number; radiusKm: number }[]
): { features: any[]; primaryHeights: number[] } {
  if (!map.getLayer('buildings-3d-base') || targets.length === 0) {
    return { features: [], primaryHeights: [] };
  }
  const rendered = map.queryRenderedFeatures({ layers: ['buildings-3d-base'] });
  const feats: any[] = [];
  const primaryHeights: number[] = [];
  const seen = new Set<string>();
  const primary = targets[0];

  for (const f of rendered) {
    if (!f.geometry || (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon')) continue;
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    const baseH = Number(f.properties?.render_height ?? 16);
    const baseMin = Number(f.properties?.render_min_height ?? 0);
    for (const polyCoords of polys) {
      const ring = polyCoords[0] as [number, number][];
      if (!ring || !ring.length) continue;
      const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length;
      const cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
      if (targets.some((t) => haversineKm(t.lon, t.lat, cx, cy) <= t.radiusKm)) {
        const key = `${cx.toFixed(5)}_${cy.toFixed(5)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        feats.push({
          type: 'Feature',
          properties: { h: baseH + 1.8, b: baseMin },
          geometry: { type: 'Polygon', coordinates: polyCoords },
        });
        if (primary && haversineKm(primary.lon, primary.lat, cx, cy) <= primary.radiusKm) {
          primaryHeights.push(baseH);
        }
      }
    }
  }
  return { features: feats, primaryHeights };
}

function fmtShortRent(rent: number): string {
  return rent >= 1000 ? `¥${(rent / 1000).toFixed(1)}k` : `¥${rent}`;
}

export const AppleMapView: React.FC<AppleMapViewProps> = ({
  zjData,
  hzDeep,
  rentalData,
  scale,
  activeCityCode,
  selectedCountyCode,
  selectedCompound,
  customSpot,
  spotlightAnalysis,
  spotlightRadiusMode,
  spotlightLayers,
  spotlightPoiCategory,
  spotlightRealPois,
  realPoisLoading,
  selectedRealPoi,
  selectedMetroStation,
  showPricePills,
  favoriteIds,
  shortlistIds,
  sampledHeightsMap,
  multimodalRoute,
  activeRouteMode,
  activeTransitPlanIdx,
  provinceGoal,
  hsrOrigin,
  provinceFilters,
  workAnchor,
  pickingWorkHub,
  cityFilters,
  atmosphereLens,
  commute,
  allCityCompounds,
  matchedCompounds,
  aiAction,
  flyRequest,
  leftOpen,
  rightOpen,
  onSelectCounty,
  onSelectCompound,
  onSelectMetroStation,
  onExitMetroStation,
  onPickWorkLocation,
  onInspectSpot,
  onChangeSpotlightRadius,
  onToggleSpotlightLayer,
  onChangeSpotlightPoiCategory,
  onSelectRealPoi,
  onSampledCompoundHeights,
  onSelectLandmarkAsTarget,
  onExitSpotlight,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [viewRev, setViewRev] = useState(0);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const [hoverCounty, setHoverCounty] = useState<{ co: CountyInfo; x: number; y: number } | null>(null);

  const propsRef = useRef({
    scale,
    activeCityCode,
    pickingWorkHub,
    zjData,
    rentalData,
    matchedCompounds,
    spotlightRealPois,
    sampledHeightsMap,
    onSelectCounty,
    onSelectCompound,
    onSelectMetroStation,
    onPickWorkLocation,
    onInspectSpot,
    onSelectRealPoi,
    onSampledCompoundHeights,
  });
  propsRef.current = {
    scale,
    activeCityCode,
    pickingWorkHub,
    zjData,
    rentalData,
    matchedCompounds,
    spotlightRealPois,
    sampledHeightsMap,
    onSelectCounty,
    onSelectCompound,
    onSelectMetroStation,
    onPickWorkLocation,
    onInspectSpot,
    onSelectRealPoi,
    onSampledCompoundHeights,
  };

  const activeCity: CityInfo = useMemo(
    () => zjData.cities.find((c) => c.code === activeCityCode) || zjData.cities[0],
    [zjData.cities, activeCityCode]
  );

  const cityLandmarks = useMemo(() => getLandmarksForCity(activeCityCode), [activeCityCode]);

  const provinceMatches = useMemo(() => {
    const all = Object.values(zjData.counties);
    const matched = all.filter((c) => matchProvinceCounty(c, provinceFilters));
    matched.sort((a, b) => scoreCountyByGoal(b, provinceGoal) - scoreCountyByGoal(a, provinceGoal));
    return {
      matchedSet: new Set(matched.map((c) => c.adcode)),
      top: matched,
    };
  }, [zjData.counties, provinceFilters, provinceGoal]);

  const clearMarkers = () => {
    for (const m of markersRef.current) m.remove();
    markersRef.current = [];
  };

  const pushMarker = (
    map: maplibregl.Map,
    lon: number,
    lat: number,
    html: string,
    cls: string,
    anchor: maplibregl.PositionAnchor = 'center',
    offset: [number, number] = [0, 0],
    onClick?: () => void
  ) => {
    const el = document.createElement('div');
    el.className = cls.trim();
    el.innerHTML = html;
    if (onClick) {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        onClick();
      });
    } else {
      el.style.pointerEvents = 'none';
    }
    const marker = new maplibregl.Marker({ element: el, anchor, offset }).setLngLat([lon, lat]).addTo(map);
    markersRef.current.push(marker);
  };

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: APPLE_LIGHT_STYLE,
      center: [119.86, 29.36],
      zoom: 6.86,
      pitch: 16,
      bearing: -3,
      maxPitch: 68,
      maxZoom: 18.2,
      canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
      attributionControl: false,
    });
    map.setPadding({ left: 360, top: 74, right: 32, bottom: 32 });

    map.on('error', (e: maplibregl.ErrorEvent) => {
      if (e?.error) console.warn('[MapLibre warn]', e.error.message || e.error);
    });

    map.on('moveend', () => {
      setViewRev((r) => r + 1);
    });

    map.once('load', () => {
      const emptyFC = { type: 'FeatureCollection' as const, features: [] };

      // 1. Province Sources & Layers (below city labels)
      map.addSource('zj-counties-src', { type: 'geojson', data: emptyFC });
      map.addLayer(
        {
          id: 'zj-nonmatch-fill',
          type: 'fill',
          source: 'zj-counties-src',
          filter: ['!', ['get', 'matched']],
          paint: { 'fill-color': 'rgba(248, 250, 252, 0.46)' },
        },
        'place-city'
      );
      map.addLayer(
        {
          id: 'zj-nonmatch-line',
          type: 'line',
          source: 'zj-counties-src',
          filter: ['!', ['get', 'matched']],
          paint: { 'line-color': '#CBD5E1', 'line-width': 0.85 },
        },
        'place-city'
      );
      map.addLayer(
        {
          id: 'zj-match-fill',
          type: 'fill',
          source: 'zj-counties-src',
          filter: ['get', 'matched'],
          paint: { 'fill-color': 'rgba(52, 199, 89, 0.24)' },
        },
        'place-city'
      );
      map.addLayer(
        {
          id: 'zj-match-line',
          type: 'line',
          source: 'zj-counties-src',
          filter: ['get', 'matched'],
          paint: {
            'line-color': '#1E9E49',
            'line-width': ['case', ['get', 'isTop'], 2.2, 1.35],
          },
        },
        'place-city'
      );
      map.addLayer(
        {
          id: 'zj-selected-line',
          type: 'line',
          source: 'zj-counties-src',
          filter: ['get', 'selected'],
          paint: { 'line-color': '#007AFF', 'line-width': 2.8 },
        },
        'place-city'
      );

      map.addSource('zj-hsr-ring-src', { type: 'geojson', data: emptyFC });
      map.addLayer({
        id: 'zj-hsr-ring-line',
        type: 'line',
        source: 'zj-hsr-ring-src',
        paint: {
          'line-color': '#007AFF',
          'line-width': 2.0,
          'line-opacity': 0.55,
          'line-dasharray': [4, 3],
        },
      });

      map.addSource('zj-hsr-lines-src', { type: 'geojson', data: emptyFC });
      map.addLayer({
        id: 'zj-hsr-halo',
        type: 'line',
        source: 'zj-hsr-lines-src',
        layout: { 'line-cap': 'round' },
        paint: { 'line-color': '#FFFFFF', 'line-width': 3.4, 'line-opacity': 0.65 },
      });
      map.addLayer({
        id: 'zj-hsr-core',
        type: 'line',
        source: 'zj-hsr-lines-src',
        layout: { 'line-cap': 'round' },
        paint: { 'line-color': '#94A3B8', 'line-width': 1.4, 'line-opacity': 0.72 },
      });

      map.addSource('zj-hsr-arcs-src', { type: 'geojson', data: emptyFC });
      map.addLayer({
        id: 'zj-hsr-arcs-halo',
        type: 'line',
        source: 'zj-hsr-arcs-src',
        layout: { 'line-cap': 'round' },
        paint: { 'line-color': '#FFFFFF', 'line-width': 4.8, 'line-opacity': 0.8 },
      });
      map.addLayer({
        id: 'zj-hsr-arcs-core',
        type: 'line',
        source: 'zj-hsr-arcs-src',
        layout: { 'line-cap': 'round' },
        paint: { 'line-color': '#007AFF', 'line-width': 2.3, 'line-opacity': 0.9 },
      });

      // 2. City & Dual-Heatmap Atmosphere Layers
      map.addSource('city-mask-src', { type: 'geojson', data: emptyFC });
      map.addLayer({
        id: 'city-outside-fog',
        type: 'fill',
        source: 'city-mask-src',
        paint: { 'fill-color': 'rgba(241, 245, 249, 0.36)' },
      });

      map.addSource('city-dining-heat-src', { type: 'geojson', data: emptyFC });
      map.addLayer(
        {
          id: 'city-dining-heatmap',
          type: 'heatmap',
          source: 'city-dining-heat-src',
          paint: {
            'heatmap-weight': ['interpolate', ['linear'], ['get', 'w'], 1, 0.25, 18, 1.0],
            'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 10, 0.7, 15, 1.4],
            'heatmap-color': [
              'interpolate',
              ['linear'],
              ['heatmap-density'],
              0,
              'rgba(255, 149, 0, 0)',
              0.2,
              'rgba(255, 198, 92, 0.42)',
              0.5,
              'rgba(255, 118, 48, 0.65)',
              0.8,
              'rgba(255, 59, 48, 0.80)',
              1.0,
              'rgba(215, 0, 64, 0.88)',
            ],
            'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 10, 14, 13, 24, 16, 36],
            'heatmap-opacity': 0.72,
          },
        },
        'road-minor-casing'
      );

      map.addSource('city-mall-heat-src', { type: 'geojson', data: emptyFC });
      map.addLayer(
        {
          id: 'city-mall-heatmap',
          type: 'heatmap',
          source: 'city-mall-heat-src',
          paint: {
            'heatmap-weight': ['interpolate', ['linear'], ['get', 'w'], 1, 0.5, 4, 1.0],
            'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 10, 0.8, 15, 1.45],
            'heatmap-color': [
              'interpolate',
              ['linear'],
              ['heatmap-density'],
              0,
              'rgba(175, 82, 222, 0)',
              0.25,
              'rgba(191, 90, 242, 0.36)',
              0.55,
              'rgba(175, 82, 222, 0.62)',
              0.85,
              'rgba(147, 51, 234, 0.78)',
              1.0,
              'rgba(107, 33, 168, 0.86)',
            ],
            'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 10, 18, 13, 30, 16, 44],
            'heatmap-opacity': 0.68,
          },
        },
        'road-minor-casing'
      );

      map.addSource('city-iso-src', { type: 'geojson', data: emptyFC });
      map.addLayer({
        id: 'city-iso-glow',
        type: 'line',
        source: 'city-iso-src',
        paint: { 'line-color': '#FFFFFF', 'line-width': 5.0, 'line-opacity': 0.85 },
      });
      map.addLayer({
        id: 'city-iso-stroke',
        type: 'line',
        source: 'city-iso-src',
        paint: { 'line-color': '#007AFF', 'line-width': 2.5, 'line-dasharray': [4, 3] },
      });

      map.addSource('city-metro-src', { type: 'geojson', data: emptyFC });
      map.addLayer(
        {
          id: 'city-metro-casing',
          type: 'line',
          source: 'city-metro-src',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#FFFFFF',
            'line-width': ['case', ['get', 'highlight'], 6.4, 3.0],
            'line-opacity': ['case', ['get', 'highlight'], 0.94, 0.32],
          },
        },
        'buildings-3d-base'
      );
      map.addLayer(
        {
          id: 'city-metro-core',
          type: 'line',
          source: 'city-metro-src',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': ['get', 'color'],
            'line-width': ['case', ['get', 'highlight'], 3.8, 1.7],
            'line-opacity': ['case', ['get', 'highlight'], 0.96, 0.30],
          },
        },
        'buildings-3d-base'
      );

      // Metro 800m / 1500m Golden Walk Rings when clicking a Metro Station
      map.addSource('metro-walk-ring-src', { type: 'geojson', data: emptyFC });
      map.addLayer(
        {
          id: 'metro-walk-ring-fill',
          type: 'fill',
          source: 'metro-walk-ring-src',
          paint: { 'fill-color': ['get', 'fill'] },
        },
        'buildings-3d-base'
      );
      map.addLayer({
        id: 'metro-walk-ring-line',
        type: 'line',
        source: 'metro-walk-ring-src',
        paint: {
          'line-color': ['get', 'stroke'],
          'line-width': ['case', ['get', 'isPrimary'], 2.6, 1.5],
          'line-dasharray': [4, 3],
        },
      });

      map.addSource('spotlight-rings-src', { type: 'geojson', data: emptyFC });
      map.addLayer(
        {
          id: 'spotlight-rings-fill',
          type: 'fill',
          source: 'spotlight-rings-src',
          paint: { 'fill-color': ['get', 'fill'] },
        },
        'buildings-3d-base'
      );

      map.addSource('street-pad-src', { type: 'geojson', data: emptyFC });
      map.addLayer(
        {
          id: 'street-pad-fill',
          type: 'fill',
          source: 'street-pad-src',
          paint: { 'fill-color': 'rgba(255, 159, 10, 0.24)' },
        },
        'buildings-3d-base'
      );
      map.addLayer(
        {
          id: 'street-pad-line',
          type: 'line',
          source: 'street-pad-src',
          paint: { 'line-color': '#FF9500', 'line-width': 2.2 },
        },
        'buildings-3d-base'
      );

      // SPOTLIGHT DIM MASK OVERLAY
      map.addSource('spotlight-dim-mask-src', { type: 'geojson', data: emptyFC });
      map.addLayer(
        {
          id: 'spotlight-dim-fill',
          type: 'fill',
          source: 'spotlight-dim-mask-src',
          paint: { 'fill-color': 'rgba(15, 23, 42, 0.46)' },
        },
        'road-label'
      );
      map.addLayer(
        {
          id: 'spotlight-rings-line',
          type: 'line',
          source: 'spotlight-rings-src',
          paint: {
            'line-color': ['get', 'stroke'],
            'line-width': ['case', ['get', 'isOuter'], 2.5, 1.6],
            'line-opacity': 0.94,
            'line-dasharray': [4, 3],
          },
        },
        'road-label'
      );

      // Dining & Mall Heatmaps inside spotlight
      map.addSource('spotlight-dining-heat-src', { type: 'geojson', data: emptyFC });
      map.addLayer(
        {
          id: 'spotlight-dining-heatmap',
          type: 'heatmap',
          source: 'spotlight-dining-heat-src',
          paint: {
            'heatmap-weight': ['interpolate', ['linear'], ['get', 'w'], 1, 0.35, 12, 1.0],
            'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 12, 0.85, 15, 1.4],
            'heatmap-color': [
              'interpolate',
              ['linear'],
              ['heatmap-density'],
              0,
              'rgba(255, 149, 0, 0)',
              0.2,
              'rgba(255, 194, 82, 0.42)',
              0.5,
              'rgba(255, 107, 53, 0.64)',
              0.8,
              'rgba(255, 59, 48, 0.80)',
              1.0,
              'rgba(204, 0, 68, 0.86)',
            ],
            'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 12, 22, 14, 36, 16, 48],
            'heatmap-opacity': 0.64,
          },
        },
        'road-label'
      );

      map.addSource('spotlight-mall-heat-src', { type: 'geojson', data: emptyFC });
      map.addLayer(
        {
          id: 'spotlight-mall-heatmap',
          type: 'heatmap',
          source: 'spotlight-mall-heat-src',
          paint: {
            'heatmap-weight': 1,
            'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 12, 0.9, 15, 1.5],
            'heatmap-color': [
              'interpolate',
              ['linear'],
              ['heatmap-density'],
              0,
              'rgba(175, 82, 222, 0)',
              0.3,
              'rgba(191, 90, 242, 0.40)',
              0.7,
              'rgba(147, 51, 234, 0.72)',
              1.0,
              'rgba(107, 33, 168, 0.85)',
            ],
            'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 12, 26, 14, 42, 16, 54],
            'heatmap-opacity': 0.62,
          },
        },
        'road-label'
      );

      // Mall dots & highlighted 3D buildings (above dim mask)
      map.addSource('city-malls-src', { type: 'geojson', data: emptyFC });
      map.addLayer({
        id: 'city-malls-dots',
        type: 'circle',
        source: 'city-malls-src',
        paint: {
          'circle-radius': ['case', ['get', 'focus'], 7.2, 5.2],
          'circle-color': '#AF52DE',
          'circle-stroke-color': '#FFFFFF',
          'circle-stroke-width': 2.0,
          'circle-opacity': 0.94,
        },
      });

      map.addSource('spotlight-mall-3d-src', { type: 'geojson', data: emptyFC });
      map.addLayer({
        id: 'spotlight-mall-3d',
        type: 'fill-extrusion',
        source: 'spotlight-mall-3d-src',
        paint: {
          'fill-extrusion-color': '#AF52DE',
          'fill-extrusion-height': ['get', 'h'],
          'fill-extrusion-base': ['get', 'b'],
          'fill-extrusion-opacity': 0.92,
          'fill-extrusion-vertical-gradient': true,
        },
      });

      map.addSource('street-hero-blds-src', { type: 'geojson', data: emptyFC });
      map.addLayer({
        id: 'street-hero-3d',
        type: 'fill-extrusion',
        source: 'street-hero-blds-src',
        paint: {
          'fill-extrusion-color': '#FF9500',
          'fill-extrusion-height': ['get', 'h'],
          'fill-extrusion-base': ['get', 'b'],
          'fill-extrusion-opacity': 0.96,
          'fill-extrusion-vertical-gradient': true,
        },
      });

      map.addSource('street-links-src', { type: 'geojson', data: emptyFC });
      map.addLayer({
        id: 'street-links-line',
        type: 'line',
        source: 'street-links-src',
        paint: {
          'line-color': ['get', 'color'],
          'line-width': 2.3,
          'line-dasharray': [2, 2],
          'line-opacity': 0.88,
        },
      });

      // Real Multimodal Commute Route Polyline Layer
      map.addSource('commute-route-src', { type: 'geojson', data: emptyFC });
      map.addLayer({
        id: 'commute-route-casing',
        type: 'line',
        source: 'commute-route-src',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#FFFFFF', 'line-width': 6.6, 'line-opacity': 0.92 },
      });
      map.addLayer({
        id: 'commute-route-core',
        type: 'line',
        source: 'commute-route-src',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': ['get', 'color'], 'line-width': 3.8, 'line-opacity': 0.96 },
      });

      // Clickable Metro Station Nodes + OpenFreeMap Noto Sans Bold Labels
      map.addSource('city-metro-stations-src', { type: 'geojson', data: emptyFC });
      map.addLayer({
        id: 'city-metro-stations-dots',
        type: 'circle',
        source: 'city-metro-stations-src',
        minzoom: 11.0,
        paint: {
          'circle-radius': ['case', ['get', 'selected'], 9.0, ['get', 'isTransfer'], 5.8, 4.4],
          'circle-color': ['case', ['get', 'selected'], '#E5484D', '#FFFFFF'],
          'circle-stroke-color': ['case', ['get', 'selected'], '#FFFFFF', ['get', 'highlight'], '#E5484D', '#64748B'],
          'circle-stroke-width': ['case', ['get', 'selected'], 2.8, 2.2],
          'circle-opacity': ['case', ['get', 'dimmed'], 0.36, 0.96],
        },
      });
      map.addLayer({
        id: 'city-metro-stations-label',
        type: 'symbol',
        source: 'city-metro-stations-src',
        minzoom: 12.2,
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Bold'],
          'text-size': 10.5,
          'text-offset': [0, 1.15],
          'text-anchor': 'top',
          'text-padding': 8,
        },
        paint: {
          'text-color': ['case', ['get', 'selected'], '#B91C1C', '#334155'],
          'text-halo-color': 'rgba(255, 255, 255, 0.94)',
          'text-halo-width': 1.8,
          'text-opacity': ['case', ['get', 'dimmed'], 0.35, 0.96],
        },
      });

      // Real Spotlight Store POIs Dots Layer
      map.addSource('spotlight-real-pois-src', { type: 'geojson', data: emptyFC });
      map.addLayer({
        id: 'spotlight-real-pois-dots',
        type: 'circle',
        source: 'spotlight-real-pois-src',
        paint: {
          'circle-radius': ['case', ['get', 'selected'], 9.2, 6.2],
          'circle-color': ['get', 'color'],
          'circle-stroke-color': '#FFFFFF',
          'circle-stroke-width': 2.0,
          'circle-opacity': 0.96,
        },
      });

      // Compound dots across ALL 11 cities (shows in-budget vs over-budget, shortlist & favorites!)
      map.addSource('city-compounds-src', { type: 'geojson', data: emptyFC });
      map.addLayer({
        id: 'city-compounds-dots',
        type: 'circle',
        source: 'city-compounds-src',
        paint: {
          'circle-radius': ['case', ['get', 'selected'], 9.0, ['get', 'isFavorite'], 7.0, ['get', 'isShortlist'], 6.6, ['get', 'isTop'], 6.0, 4.4],
          'circle-color': [
            'case',
            ['get', 'selected'],
            '#FF9500',
            ['get', 'isFavorite'],
            '#F59E0B',
            ['get', 'isShortlist'],
            '#10B981',
            ['get', 'isTop'],
            '#FF6B35',
            ['get', 'inBudget'],
            '#007AFF',
            '#94A3B8',
          ],
          'circle-stroke-color': '#FFFFFF',
          'circle-stroke-width': ['case', ['get', 'selected'], 2.5, ['get', 'isTop'], 1.9, 1.3],
          'circle-opacity': ['case', ['get', 'dimmed'], 0.25, ['!', ['get', 'inBudget']], 0.30, 0.95],
        },
      });

      map.on('mousemove', (e: maplibregl.MapMouseEvent) => {
        const cur = propsRef.current;
        if (cur.scale !== 'province') {
          setHoverCounty(null);
          if (cur.pickingWorkHub) {
            map.getCanvas().style.cursor = 'crosshair';
            return;
          }
          const interactiveHits = map.queryRenderedFeatures(e.point, {
            layers: ['spotlight-real-pois-dots', 'city-metro-stations-dots', 'city-compounds-dots'],
          });
          map.getCanvas().style.cursor = interactiveHits.length ? 'pointer' : 'grab';
          return;
        }
        const feats = map.queryRenderedFeatures(e.point, { layers: ['zj-nonmatch-fill', 'zj-match-fill'] });
        if (feats.length > 0) {
          const adcode = String(feats[0].properties?.adcode || '');
          const co = cur.zjData.counties[adcode];
          if (co) {
            setHoverCounty({ co, x: e.point.x, y: e.point.y });
            map.getCanvas().style.cursor = 'pointer';
            return;
          }
        }
        setHoverCounty(null);
        map.getCanvas().style.cursor = 'grab';
      });

      map.on('click', (e: maplibregl.MapMouseEvent) => {
        const cur = propsRef.current;
        const { lng, lat } = e.lngLat;

        if (cur.scale === 'province') {
          const feats = map.queryRenderedFeatures(e.point, { layers: ['zj-nonmatch-fill', 'zj-match-fill'] });
          if (feats.length > 0) {
            const adcode = String(feats[0].properties?.adcode || '');
            if (adcode && cur.zjData.counties[adcode]) {
              cur.onSelectCounty(adcode, false);
            }
          }
          return;
        }

        if (cur.pickingWorkHub) {
          cur.onPickWorkLocation(lng, lat);
          return;
        }

        // Priority 1: Real Store POI dots inside spotlight
        const poiFeats = map.queryRenderedFeatures(e.point, { layers: ['spotlight-real-pois-dots'] });
        if (poiFeats.length > 0) {
          const pid = String(poiFeats[0].properties?.id || '');
          const foundPoi = cur.spotlightRealPois.find((p) => p.id === pid);
          if (foundPoi) {
            cur.onSelectRealPoi(foundPoi);
            return;
          }
        }

        // Priority 2: Clickable Metro Stations
        const stFeats = map.queryRenderedFeatures(e.point, { layers: ['city-metro-stations-dots'] });
        if (stFeats.length > 0) {
          const stName = String(stFeats[0].properties?.name || '');
          const cityStations = cur.zjData.cityMetros[cur.activeCityCode]?.stations || [];
          const foundSt = cityStations.find((s) => s.name === stName);
          if (foundSt) {
            cur.onSelectMetroStation(foundSt);
            return;
          }
        }

        // Priority 3: Compound dots
        const compFeats = map.queryRenderedFeatures(e.point, { layers: ['city-compounds-dots'] });
        if (compFeats.length > 0) {
          const cid = String(compFeats[0].properties?.id || '');
          const found = cur.rentalData.compounds.find((c) => c.id === cid);
          if (found) {
            cur.onSelectCompound(found);
            return;
          }
        }

        // Snap to nearby compound (<180m) in current city
        let nearest: RentalCompound | null = null;
        let bestKm = 0.18;
        for (const cp of cur.rentalData.compounds) {
          if (cp.cityCode !== cur.activeCityCode) continue;
          const km = haversineKm(lng, lat, cp.lon, cp.lat);
          if (km < bestKm) {
            bestKm = km;
            nearest = cp;
          }
        }
        if (nearest) {
          cur.onSelectCompound(nearest);
          return;
        }

        cur.onInspectSpot(lng, lat);
      });

      setMapReady(true);
    });

    mapRef.current = map;

    return () => {
      clearMarkers();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !flyRequest) return;
    const pad = {
      left: leftOpen ? 356 : 36,
      right: rightOpen ? 372 : 36,
      top: 74,
      bottom: 36,
    };
    map.flyTo({
      center: [flyRequest.lon, flyRequest.lat],
      zoom: flyRequest.zoom,
      pitch: flyRequest.pitch,
      bearing: flyRequest.bearing,
      padding: pad,
      duration: 900,
      essential: true,
    });
  }, [mapReady, flyRequest, leftOpen, rightOpen]);

  // Synchronize all GeoJSON sources & anti-overlap markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const emptyFC = { type: 'FeatureCollection' as const, features: [] as any[] };
    const setData = (srcId: string, data: any) => {
      const s = map.getSource(srcId) as maplibregl.GeoJSONSource | undefined;
      if (s) s.setData(data);
    };

    clearMarkers();

    // ----- SCALE 1: PROVINCE (90 Counties + HSR Network) -----
    if (scale === 'province') {
      for (const id of [
        'city-mask-src',
        'city-dining-heat-src',
        'city-mall-heat-src',
        'city-iso-src',
        'city-metro-src',
        'city-metro-stations-src',
        'metro-walk-ring-src',
        'spotlight-rings-src',
        'street-pad-src',
        'spotlight-dim-mask-src',
        'spotlight-dining-heat-src',
        'spotlight-mall-heat-src',
        'city-malls-src',
        'spotlight-mall-3d-src',
        'street-hero-blds-src',
        'street-links-src',
        'commute-route-src',
        'spotlight-real-pois-src',
        'city-compounds-src',
      ]) {
        setData(id, emptyFC);
      }

      const aiSet = new Set(aiAction?.mode === 'province' ? aiAction.highlightAdcodes : []);
      const topIds = new Set(provinceMatches.top.slice(0, 5).map((c) => c.adcode));

      const countyFeatures = Object.values(zjData.counties).map((c) => {
        const matched = aiSet.size > 0 ? aiSet.has(c.adcode) : provinceMatches.matchedSet.has(c.adcode);
        return {
          type: 'Feature',
          properties: {
            adcode: c.adcode,
            name: c.name,
            matched,
            isTop: topIds.has(c.adcode) || aiSet.has(c.adcode),
            selected: c.adcode === selectedCountyCode,
          },
          geometry: {
            type: 'MultiPolygon',
            coordinates: c.rings.map((r) => [r]),
          },
        };
      });
      setData('zj-counties-src', { type: 'FeatureCollection', features: countyFeatures });

      setData('zj-hsr-lines-src', {
        type: 'FeatureCollection',
        features: zjData.hsrLines.map((l) => ({
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: l.coords },
        })),
      });

      const originPt: [number, number] = hsrOrigin === 'shanghai' ? [121.3186, 31.1941] : [120.2091, 30.2913];
      const radiusM = hsrOrigin === 'shanghai' ? 140000 : 95000;
      setData('zj-hsr-ring-src', {
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: geodesicCircle(originPt[0], originPt[1], radiusM, 96) },
      });

      const heroPool = aiSet.size > 0
        ? Object.values(zjData.counties).filter((c) => aiSet.has(c.adcode))
        : provinceMatches.top;

      const heroCounties: CountyInfo[] = [];
      const placedCoords: [number, number][] = [originPt];
      for (const co of heroPool) {
        if (placedCoords.some(([px, py]) => Math.hypot(px - co.center[0], py - co.center[1]) < 0.56)) {
          continue;
        }
        placedCoords.push(co.center);
        heroCounties.push(co);
        if (heroCounties.length >= 4) break;
      }

      setData('zj-hsr-arcs-src', {
        type: 'FeatureCollection',
        features: heroCounties.map((co, idx) => ({
          type: 'Feature',
          geometry: {
            type: 'LineString',
            coordinates: bezierArc(originPt, co.center, idx % 2 === 0 ? 0.14 : -0.12),
          },
        })),
      });

      if (hsrOrigin === 'shanghai') {
        pushMarker(map, 121.3186, 31.1941, '🚄 上海虹桥 <span class="sub">1.5h高铁圈原点</span>', 'ol-marker hub-blue', 'top', [0, 8]);
      } else {
        pushMarker(map, 120.2091, 30.2913, '🚄 杭州东站 <span class="sub">1h高铁圈原点</span>', 'ol-marker hub-blue', 'left', [10, -8]);
      }

      heroCounties.forEach((co, idx) => {
        const hsrMin = hsrOrigin === 'shanghai' ? co.hsr.toShanghaiMin : co.hsr.toHangzhouMin;
        const anchor: maplibregl.PositionAnchor = co.center[0] < 119.2 ? 'left' : idx === 0 ? 'left' : 'top';
        const offset: [number, number] = anchor === 'left' ? [10, 0] : [0, 8];
        pushMarker(
          map,
          co.center[0],
          co.center[1],
          `★ No.${idx + 1} ${co.name} <span class="sub">高铁${hsrMin}min · ${co.metrics.noiseDb}dB · 结余${co.metrics.savingsRate}%</span>`,
          'ol-marker hero-green',
          anchor,
          offset,
          () => onSelectCounty(co.adcode, false)
        );
      });

      const ringTagPt = hsrOrigin === 'shanghai' ? [120.95, 30.08] : [121.12, 30.15];
      pushMarker(
        map,
        ringTagPt[0],
        ringTagPt[1],
        hsrOrigin === 'shanghai' ? '上海 1.5h 高铁旅居圈' : '杭州 1h 高铁旅居圈',
        'ol-marker ring-tag',
        'center'
      );
      return;
    }

    // Clear province sources when inside City / Spotlight scale
    for (const id of ['zj-counties-src', 'zj-hsr-ring-src', 'zj-hsr-lines-src', 'zj-hsr-arcs-src']) {
      setData(id, emptyFC);
    }

    const isSpotlight = Boolean(selectedCompound || customSpot);
    const isMetroMode = !isSpotlight && Boolean(selectedMetroStation);
    const cityMetro = zjData.cityMetros[activeCityCode];
    const cityMalls = rentalData.malls.filter((m) => m.cityCode === activeCityCode);
    const cityDining = rentalData.diningClusters.filter((d) => d.cityCode === activeCityCode);
    const matchedIds = new Set(matchedCompounds.map((c) => c.id));
    const topCompIds = new Set(matchedCompounds.slice(0, 6).map((c) => c.id));
    const aiCompNames = new Set(aiAction?.mode === 'hangzhou' || aiAction?.mode === 'city' ? aiAction.highlightCompounds : []);
    const bounds = map.getBounds();
    const zoom = map.getZoom();

    // Compound dots (render full active city set so budget slider highlights & dims instantaneously!)
    const sourceCompounds = cityFilters.onlyInBudget ? matchedCompounds : allCityCompounds;
    setData('city-compounds-src', {
      type: 'FeatureCollection',
      features: sourceCompounds.map((c) => {
        const inBudget = matchedIds.has(c.id);
        const dimmedByFocus =
          (isSpotlight &&
            selectedCompound?.id !== c.id &&
            haversineKm(
              c.lon,
              c.lat,
              selectedCompound?.lon ?? customSpot?.lon ?? c.lon,
              selectedCompound?.lat ?? customSpot?.lat ?? c.lat
            ) > (spotlightAnalysis?.effectiveRadiusKm ?? 2.2)) ||
          (isMetroMode &&
            selectedMetroStation !== null &&
            haversineKm(c.lon, c.lat, selectedMetroStation.station.lon, selectedMetroStation.station.lat) > 1.55);

        return {
          type: 'Feature',
          properties: {
            id: c.id,
            inBudget,
            isFavorite: favoriteIds.has(c.id),
            isShortlist: shortlistIds.has(c.id),
            isTop: topCompIds.has(c.id) || aiCompNames.has(c.name),
            selected: selectedCompound?.id === c.id,
            dimmed: dimmedByFocus,
          },
          geometry: { type: 'Point', coordinates: [c.lon, c.lat] },
        };
      }),
    });

    // Commute isochrone ring when user turned on Work Anchor mode
    if (cityFilters.useCommute && !isSpotlight && !isMetroMode && commute.isochroneRing.length >= 3) {
      setData('city-iso-src', {
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: commute.isochroneRing },
      });
    } else {
      setData('city-iso-src', emptyFC);
    }

    // Metro network & Clickable Stations (Hangzhou / Ningbo / Wenzhou)
    if (cityMetro) {
      const stationActiveLines = new Set(selectedMetroStation?.station.lines || []);
      const spotlightLines = new Set(spotlightAnalysis?.activeMetroLineNames || []);
      const aiLines = new Set(aiAction?.highlightMetroLines || []);

      const activeLinesSet = isMetroMode
        ? stationActiveLines
        : isSpotlight
        ? spotlightLines
        : aiLines;

      setData('city-metro-src', {
        type: 'FeatureCollection',
        features: cityMetro.lines.map((ml) => {
          const hl = isMetroMode
            ? activeLinesSet.has(ml.name)
            : isSpotlight
            ? spotlightLayers.transit && (activeLinesSet.size === 0 || activeLinesSet.has(ml.name))
            : activeLinesSet.size === 0 || activeLinesSet.has(ml.name);
          return {
            type: 'Feature',
            properties: {
              highlight: hl,
              color: softenMetroColor(ml.color, hl),
            },
            geometry: { type: 'LineString', coordinates: ml.coords },
          };
        }),
      });

      const focusLonSt = selectedCompound?.lon ?? customSpot?.lon ?? selectedMetroStation?.station.lon ?? activeCity.center[0];
      const focusLatSt = selectedCompound?.lat ?? customSpot?.lat ?? selectedMetroStation?.station.lat ?? activeCity.center[1];
      setData('city-metro-stations-src', {
        type: 'FeatureCollection',
        features: cityMetro.stations.map((st) => {
          const isSel = selectedMetroStation?.station.name === st.name;
          const onActiveLine = activeLinesSet.size > 0 && st.lines.some((ln) => activeLinesSet.has(ln));
          const farFromSpotlight =
            isSpotlight && haversineKm(focusLonSt, focusLatSt, st.lon, st.lat) > (spotlightAnalysis?.effectiveRadiusKm ?? 2.2) + 0.5;
          return {
            type: 'Feature',
            properties: {
              name: st.name,
              isTransfer: st.lines.length >= 2,
              selected: isSel,
              highlight: isSel || onActiveLine,
              dimmed: farFromSpotlight,
            },
            geometry: { type: 'Point', coordinates: [st.lon, st.lat] },
          };
        }),
      });
    } else {
      setData('city-metro-src', emptyFC);
      setData('city-metro-stations-src', emptyFC);
    }

    // Multimodal Real Route Polyline rendering
    if (multimodalRoute && (isSpotlight || isMetroMode)) {
      let routeCoords: [number, number][] = [];
      let routeColor = '#007AFF';
      let modeTag = '地铁公交';
      let modeMin = 0;

      if (activeRouteMode === 'transit') {
        const plan = multimodalRoute.transit.plans[activeTransitPlanIdx] || multimodalRoute.transit.plans[0];
        routeCoords = plan?.path || [];
        routeColor = '#007AFF';
        modeTag = plan?.summary.slice(0, 14) || '公交地铁';
        modeMin = plan?.timeMin || 0;
      } else if (activeRouteMode === 'riding') {
        routeCoords = multimodalRoute.riding.path;
        routeColor = '#34C759';
        modeTag = `骑行 ${multimodalRoute.riding.distanceKm}km`;
        modeMin = multimodalRoute.riding.timeMin;
      } else {
        routeCoords = multimodalRoute.driving.path;
        routeColor = '#FF9500';
        modeTag = `驾车 ${multimodalRoute.driving.distanceKm}km`;
        modeMin = multimodalRoute.driving.timeMin;
      }

      if (routeCoords.length >= 2) {
        setData('commute-route-src', {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: { color: routeColor },
              geometry: { type: 'LineString', coordinates: routeCoords },
            },
          ],
        });
        pushMarker(
          map,
          multimodalRoute.targetLon,
          multimodalRoute.targetLat,
          `🎯 ${multimodalRoute.targetName} <span class="sub">${modeTag} · ${modeMin}分</span>`,
          'ol-marker hub-blue',
          'bottom',
          [0, -10]
        );
      } else {
        setData('commute-route-src', emptyFC);
      }
    } else {
      setData('commute-route-src', emptyFC);
    }

    // Helper: push viewport-clipped, decluttered Price + Elevator capsules
    const renderViewportPricePills = (candidates: RentalCompound[], maxCount: number, minSepKm: number) => {
      if (!showPricePills && shortlistIds.size === 0) return;
      const inView = candidates.filter((c) => bounds.contains([c.lon, c.lat]));
      // Prioritize favorites, shortlist, matched in-budget, then budget-over comparison
      const sorted = [...inView].sort((a, b) => {
        const fa = favoriteIds.has(a.id) ? 3 : shortlistIds.has(a.id) ? 2 : matchedIds.has(a.id) ? 1 : 0;
        const fb = favoriteIds.has(b.id) ? 3 : shortlistIds.has(b.id) ? 2 : matchedIds.has(b.id) ? 1 : 0;
        if (fb !== fa) return fb - fa;
        return b.livability - a.livability;
      });
      const placed: RentalCompound[] = [];
      for (const cp of sorted) {
        if (placed.some((p) => haversineKm(p.lon, p.lat, cp.lon, cp.lat) < minSepKm)) continue;
        placed.push(cp);
        if (placed.length >= maxCount) break;
      }
      placed.forEach((cp, idx) => {
        const isFav = favoriteIds.has(cp.id);
        const isShort = shortlistIds.has(cp.id);
        const inB = matchedIds.has(cp.id);
        const prof = inferCompoundHousingProfile(cp, sampledHeightsMap[cp.id]);
        const cls = [
          'ol-price-pill',
          isFav ? 'is-fav' : isShort ? 'is-top' : '',
          !inB ? 'over-budget' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const prefix = isFav ? '⭐ ' : isShort ? '🎯 ' : '';
        pushMarker(
          map,
          cp.lon,
          cp.lat,
          `${prefix}${fmtShortRent(cp.estRent)} <span class="tag">${prof.elevatorBadge} ${cp.name.slice(0, 6)}</span>`,
          cls,
          idx % 2 === 0 ? 'bottom' : 'top',
          [0, idx % 2 === 0 ? -8 : 8],
          () => onSelectCompound(cp)
        );
      });
    };

    // ----- SUB-STATE A: METRO STATION 800m RING HUNTING MODE -----
    if (isMetroMode && selectedMetroStation) {
      for (const id of [
        'spotlight-dim-mask-src',
        'spotlight-rings-src',
        'street-pad-src',
        'spotlight-dining-heat-src',
        'spotlight-mall-heat-src',
        'spotlight-mall-3d-src',
        'street-hero-blds-src',
        'street-links-src',
        'spotlight-real-pois-src',
        'city-malls-src',
      ]) {
        setData(id, emptyFC);
      }
      setData('city-mask-src', emptyFC);
      setData('city-dining-heat-src', emptyFC);
      setData('city-mall-heat-src', emptyFC);

      const st = selectedMetroStation.station;
      const ring800 = geodesicCircle(st.lon, st.lat, 800, 72);
      const ring1500 = geodesicCircle(st.lon, st.lat, 1500, 72);
      setData('metro-walk-ring-src', {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: { fill: 'rgba(0, 122, 255, 0.04)', stroke: '#007AFF', isPrimary: false },
            geometry: { type: 'Polygon', coordinates: [ring1500] },
          },
          {
            type: 'Feature',
            properties: { fill: 'rgba(229, 72, 77, 0.09)', stroke: '#E5484D', isPrimary: true },
            geometry: { type: 'Polygon', coordinates: [ring800] },
          },
        ],
      });

      pushMarker(
        map,
        st.lon,
        st.lat,
        `🚇 ${st.name}站 <span class="sub">${st.lines.join('/')} · 800m选房圈 (${selectedMetroStation.nearbyCompounds800m.length}小区)</span>`,
        'ol-marker hub-blue',
        'bottom',
        [0, -12]
      );

      const stationPool = [
        ...selectedMetroStation.nearbyCompounds800m,
        ...selectedMetroStation.nearbyCompounds1500m,
      ];
      renderViewportPricePills(stationPool, 18, 0.14);
      return;
    }

    setData('metro-walk-ring-src', emptyFC);

    // ----- SUB-STATE B: CITY ROAMING / FILTERING VIEW -----
    if (!isSpotlight) {
      for (const id of [
        'spotlight-dim-mask-src',
        'spotlight-rings-src',
        'street-pad-src',
        'spotlight-dining-heat-src',
        'spotlight-mall-heat-src',
        'spotlight-mall-3d-src',
        'street-hero-blds-src',
        'street-links-src',
        'spotlight-real-pois-src',
      ]) {
        setData(id, emptyFC);
      }

      const cityHoles = activeCity.rings.map((r) => [...r].reverse());
      setData('city-mask-src', {
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [WORLD_OUTER_RING, ...cityHoles] },
      });

      // Dual Heatmap Atmosphere Lenses (Clean / Dining / Malls / Dual)
      if (atmosphereLens === 'dining' || atmosphereLens === 'dual') {
        setData('city-dining-heat-src', {
          type: 'FeatureCollection',
          features: cityDining.map((d) => ({
            type: 'Feature',
            properties: { w: d.cnt },
            geometry: { type: 'Point', coordinates: [d.lon, d.lat] },
          })),
        });
      } else {
        setData('city-dining-heat-src', emptyFC);
      }

      if (atmosphereLens === 'malls' || atmosphereLens === 'dual') {
        setData('city-mall-heat-src', {
          type: 'FeatureCollection',
          features: cityMalls.map((m) => ({
            type: 'Feature',
            properties: { w: m.kind === '购物中心' ? 4 : 2 },
            geometry: { type: 'Point', coordinates: [m.lon, m.lat] },
          })),
        });
        setData('city-malls-src', {
          type: 'FeatureCollection',
          features: cityMalls.map((m) => ({
            type: 'Feature',
            properties: { focus: m.kind === '购物中心', name: m.name },
            geometry: { type: 'Point', coordinates: [m.lon, m.lat] },
          })),
        });
        const shownMalls: typeof cityMalls = [];
        for (const m of cityMalls) {
          if (m.kind !== '购物中心') continue;
          if (shownMalls.some((s) => haversineKm(s.lon, s.lat, m.lon, m.lat) < 2.2)) continue;
          shownMalls.push(m);
          pushMarker(map, m.lon, m.lat, `🛍️ ${m.name}`, 'ol-marker hero-mall', 'bottom', [0, -6]);
          if (shownMalls.length >= 8) break;
        }
      } else {
        setData('city-mall-heat-src', emptyFC);
        setData('city-malls-src', emptyFC);
      }

      if (cityFilters.useCommute) {
        pushMarker(map, workAnchor.lon, workAnchor.lat, `📍 ${workAnchor.name}`, 'ol-marker hub-blue', 'bottom', [0, -10]);
      }

      // Render City Landmarks (when zoomed appropriately)
      if (zoom >= 11.2 && zoom <= 14.5) {
        cityLandmarks.slice(0, 4).forEach((lm) => {
          if (!bounds.contains([lm.lon, lm.lat])) return;
          pushMarker(
            map,
            lm.lon,
            lm.lat,
            `${lm.badge} ${lm.shortName}`,
            'ol-landmark-pill',
            'top',
            [0, 6],
            () => onSelectLandmarkAsTarget(lm)
          );
        });
      }

      // Render Budget-Responsive Price + Elevator Capsules
      const minSepKm = zoom >= 14.2 ? 0.25 : zoom >= 13.0 ? 0.55 : 1.05;
      renderViewportPricePills(sourceCompounds, 22, minSepKm);
      return;
    }

    // ----- SUB-STATE C: CLICKED COMPOUND / SPOTLIGHT MODE -----
    setData('city-mask-src', emptyFC);
    setData('city-dining-heat-src', emptyFC);
    setData('city-mall-heat-src', emptyFC);

    const focusLon = selectedCompound?.lon ?? customSpot?.lon ?? activeCity.center[0];
    const focusLat = selectedCompound?.lat ?? customSpot?.lat ?? activeCity.center[1];
    const focusTitle = selectedCompound?.name ?? customSpot?.title ?? `${activeCity.shortName}街区体检`;
    const rKm = spotlightAnalysis?.effectiveRadiusKm ?? 1.8;

    const outerCircle = geodesicCircle(focusLon, focusLat, rKm * 1000, 96);
    setData('spotlight-dim-mask-src', {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [WORLD_OUTER_RING, [...outerCircle].reverse()],
      },
    });

    setData('spotlight-rings-src', {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { stroke: '#007AFF', fill: 'rgba(255, 255, 255, 0.02)', isOuter: true },
          geometry: { type: 'Polygon', coordinates: [outerCircle] },
        },
        {
          type: 'Feature',
          properties: { stroke: '#34C759', fill: 'rgba(52, 199, 89, 0.045)', isOuter: false },
          geometry: { type: 'Polygon', coordinates: [geodesicCircle(focusLon, focusLat, 1000, 72)] },
        },
      ],
    });

    setData('street-pad-src', {
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [geodesicCircle(focusLon, focusLat, 85, 48)] },
    });

    // Spotlight Dual Heatmap (Dining + Malls)
    if (spotlightLayers.dining) {
      const heatPts = (spotlightAnalysis?.diningPointsInCircle || cityDining.filter((d) => haversineKm(focusLon, focusLat, d.lon, d.lat) <= rKm + 0.3)).map((d) => ({
        type: 'Feature',
        properties: { w: d.cnt },
        geometry: { type: 'Point', coordinates: [d.lon, d.lat] },
      }));
      setData('spotlight-dining-heat-src', { type: 'FeatureCollection', features: heatPts });
    } else {
      setData('spotlight-dining-heat-src', emptyFC);
    }

    const nearbyMalls = spotlightAnalysis?.nearbyMalls || (customSpot?.nearestMall ? [{ ...customSpot.nearestMall, adcode: '', cityCode: activeCityCode }] : []);
    if (spotlightLayers.malls && nearbyMalls.length > 0) {
      setData('spotlight-mall-heat-src', {
        type: 'FeatureCollection',
        features: nearbyMalls.map((m) => ({
          type: 'Feature',
          properties: {},
          geometry: { type: 'Point', coordinates: [m.lon, m.lat] },
        })),
      });
      setData('city-malls-src', {
        type: 'FeatureCollection',
        features: nearbyMalls.map((m) => ({
          type: 'Feature',
          properties: { focus: true, name: m.name },
          geometry: { type: 'Point', coordinates: [m.lon, m.lat] },
        })),
      });
    } else {
      setData('spotlight-mall-heat-src', emptyFC);
      setData('city-malls-src', emptyFC);
    }

    // Spotlight Real POI Dots & Store Labels when user switched to a specific store category!
    if (spotlightPoiCategory !== 'overview' && spotlightRealPois.length > 0) {
      const catColor =
        spotlightPoiCategory === 'dining_all'
          ? '#FF6B35'
          : spotlightPoiCategory === 'takeout_night'
          ? '#EC4899'
          : spotlightPoiCategory === 'coffee_tea'
          ? '#B45309'
          : '#AF52DE';

      setData('spotlight-real-pois-src', {
        type: 'FeatureCollection',
        features: spotlightRealPois.map((p) => ({
          type: 'Feature',
          properties: {
            id: p.id,
            name: p.name,
            color: catColor,
            selected: selectedRealPoi?.id === p.id,
          },
          geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
        })),
      });
    } else {
      setData('spotlight-real-pois-src', emptyFC);
    }

    const sync3DHighlights = () => {
      if (selectedCompound && selectedCompound.buildings.length > 0) {
        setData('street-hero-blds-src', {
          type: 'FeatureCollection',
          features: selectedCompound.buildings.map((b) => ({
            type: 'Feature',
            properties: { h: b.h + 1.8, b: 0 },
            geometry: { type: 'Polygon', coordinates: [b.ring] },
          })),
        });
      } else {
        const sampled = extractBuildingsNearTargets(map, [{ lon: focusLon, lat: focusLat, radiusKm: 0.11 }]);
        setData('street-hero-blds-src', { type: 'FeatureCollection', features: sampled.features });
        if (
          selectedCompound &&
          sampled.primaryHeights.length > 0 &&
          !propsRef.current.sampledHeightsMap[selectedCompound.id]?.length
        ) {
          propsRef.current.onSampledCompoundHeights(selectedCompound.id, sampled.primaryHeights);
        }
      }

      if (spotlightLayers.malls && nearbyMalls.length > 0) {
        const mallTargets = nearbyMalls.map((m) => ({ lon: m.lon, lat: m.lat, radiusKm: 0.115 }));
        const res = extractBuildingsNearTargets(map, mallTargets);
        setData('spotlight-mall-3d-src', { type: 'FeatureCollection', features: res.features });
      } else {
        setData('spotlight-mall-3d-src', emptyFC);
      }
    };
    sync3DHighlights();
    map.once('idle', sync3DHighlights);

    // If user chose a Real Store Category view, show Store Pills inside spotlight cleanly!
    if (spotlightPoiCategory !== 'overview' && spotlightRealPois.length > 0) {
      setData('street-links-src', emptyFC);
      const priceSub = selectedCompound ? ` · ¥${selectedCompound.estRent.toLocaleString()}/月` : '';
      pushMarker(map, focusLon, focusLat, `🏠 ${focusTitle}${priceSub}`, 'ol-marker hero-amber', 'bottom', [0, -18]);

      const placedStores: RealPoiItem[] = [];
      for (const poi of spotlightRealPois) {
        if (poi.id === selectedRealPoi?.id) {
          placedStores.unshift(poi);
          continue;
        }
        if (placedStores.some((ex) => haversineKm(ex.lon, ex.lat, poi.lon, poi.lat) < 0.20)) continue;
        placedStores.push(poi);
        if (placedStores.length >= 10) break;
      }
      placedStores.forEach((poi, idx) => {
        const isSel = selectedRealPoi?.id === poi.id;
        pushMarker(
          map,
          poi.lon,
          poi.lat,
          `${poi.name.slice(0, 12)} <span class="dist">${poi.distanceM}m</span>`,
          `ol-store-pill ${isSel ? 'is-selected' : ''}`,
          idx % 2 === 0 ? 'bottom' : 'top',
          [0, idx % 2 === 0 ? -8 : 8],
          () => onSelectRealPoi(poi)
        );
      });
    } else {
      // Overview Spotlight Mode: dotted utilities + malls + clickable metro + park/hosp/market
      const linkItems: {
        lon: number;
        lat: number;
        label: string;
        color: string;
        cls?: string;
        anchor: maplibregl.PositionAnchor;
        offset: [number, number];
        onClick?: () => void;
      }[] = [];

      const tryPushCapsule = (
        lon: number,
        lat: number,
        label: string,
        color: string,
        cls: string,
        preferredAnchor: maplibregl.PositionAnchor,
        onClick?: () => void
      ) => {
        if (haversineKm(focusLon, focusLat, lon, lat) > rKm + 0.8) return;
        const minSep = Math.max(0.22, rKm * 0.14);
        if (linkItems.some((ex) => haversineKm(ex.lon, ex.lat, lon, lat) < minSep)) return;
        const offset: [number, number] =
          preferredAnchor === 'left' ? [8, 0] : preferredAnchor === 'right' ? [-8, 0] : preferredAnchor === 'top' ? [0, 8] : [0, -8];
        linkItems.push({ lon, lat, label, color, cls, anchor: preferredAnchor, offset, onClick });
      };

      if (spotlightLayers.malls) {
        for (const m of nearbyMalls.slice(0, 3)) {
          const dl = m.km < 1 ? `${Math.round(m.km * 1000)}m` : `${m.km}km`;
          tryPushCapsule(m.lon, m.lat, `🛍️ ${m.name} <span class="sub">${dl}</span>`, '#AF52DE', 'hero-mall', m.lat >= focusLat ? 'bottom' : 'top');
        }
      }

      if (spotlightLayers.transit) {
        const metros = spotlightAnalysis?.nearbyMetros || (customSpot?.nearestMetro ? [{ ...customSpot.nearestMetro, walkMin: Math.round(customSpot.nearestMetro.km * 13.5) }] : []);
        for (const st of metros.slice(0, 3)) {
          const dl = st.km < 1 ? `${Math.round(st.km * 1000)}m` : `${st.km}km`;
          const linesTag = st.lines.slice(0, 2).join('/');
          tryPushCapsule(
            st.lon,
            st.lat,
            `🚇 ${st.name} <span class="sub">${linesTag} · ${dl}</span>`,
            '#E5484D',
            '',
            st.lon >= focusLon ? 'left' : 'right',
            () => onSelectMetroStation(st)
          );
        }
      }

      if (spotlightLayers.amenities) {
        const parks = spotlightAnalysis?.nearbyParks || (customSpot?.nearestPark ? [customSpot.nearestPark] : []);
        if (parks[0]) {
          const pk = parks[0];
          const dl = pk.km < 1 ? `${Math.round(pk.km * 1000)}m` : `${pk.km}km`;
          tryPushCapsule(pk.lon, pk.lat, `🌳 ${pk.name} <span class="sub">${dl}</span>`, '#248A3D', 'hero-green', 'top');
        }
        const hosp = spotlightAnalysis?.nearestHosp || customSpot?.nearestHosp;
        if (hosp) {
          const dl = hosp.km < 1 ? `${Math.round(hosp.km * 1000)}m` : `${hosp.km}km`;
          tryPushCapsule(hosp.lon, hosp.lat, `🏥 ${hosp.name} <span class="sub">${dl}</span>`, '#007AFF', '', 'left');
        }
        const mk = spotlightAnalysis?.nearestMarket || customSpot?.nearestMarket;
        if (mk) {
          const dl = mk.km < 1 ? `${Math.round(mk.km * 1000)}m` : `${mk.km}km`;
          tryPushCapsule(mk.lon, mk.lat, `🥬 ${mk.name} <span class="sub">${dl}</span>`, '#30B0C7', '', 'right');
        }
      }

      setData('street-links-src', {
        type: 'FeatureCollection',
        features: linkItems.map((it) => ({
          type: 'Feature',
          properties: { color: it.color },
          geometry: { type: 'LineString', coordinates: [[focusLon, focusLat], [it.lon, it.lat]] },
        })),
      });

      const priceSub = selectedCompound ? ` · ¥${selectedCompound.estRent.toLocaleString()}/月` : '';
      pushMarker(map, focusLon, focusLat, `🏠 ${focusTitle}${priceSub}`, 'ol-marker hero-amber', 'bottom', [0, -18]);
      for (const item of linkItems) {
        pushMarker(map, item.lon, item.lat, item.label, `ol-marker ${item.cls || ''}`, item.anchor, item.offset, item.onClick);
      }
    }

    const latOffsetDeg = rKm / 111.132;
    pushMarker(map, focusLon, focusLat - latOffsetDeg, `${rKm} km 聚光灯生活圈`, 'ol-marker ring-tag', 'center');
  }, [
    mapReady,
    viewRev,
    scale,
    activeCityCode,
    activeCity,
    cityLandmarks,
    selectedCountyCode,
    selectedCompound,
    customSpot,
    spotlightAnalysis,
    spotlightLayers,
    spotlightPoiCategory,
    spotlightRealPois,
    selectedRealPoi,
    selectedMetroStation,
    showPricePills,
    favoriteIds,
    shortlistIds,
    sampledHeightsMap,
    multimodalRoute,
    activeRouteMode,
    activeTransitPlanIdx,
    provinceGoal,
    hsrOrigin,
    provinceMatches,
    workAnchor,
    cityFilters,
    atmosphereLens,
    commute,
    allCityCompounds,
    matchedCompounds,
    aiAction,
    zjData,
    hzDeep,
    rentalData,
  ]);

  const showSpotlightBar = scale === 'city' && Boolean(selectedCompound || customSpot);
  const showMetroBar = scale === 'city' && !showSpotlightBar && Boolean(selectedMetroStation);

  return (
    <div className="relative w-full h-full">
      <div ref={containerRef} className="w-full h-full" />

      {/* County hover tooltip in province view */}
      {scale === 'province' && hoverCounty && (
        <div
          className="pointer-events-none fixed z-30 apple-glass-pill rounded-xl px-3 py-2 text-xs shadow-lg transition-opacity"
          style={{ left: hoverCounty.x + 14, top: hoverCounty.y + 14 }}
        >
          <div className="font-bold text-[#1D1D1F]">
            {hoverCounty.co.cityName.replace('市', '')} · {hoverCounty.co.name}
          </div>
          <div className="text-[11px] text-[#515154] mt-0.5">
            噪声 {hoverCounty.co.metrics.noiseDb} dB · {hoverCounty.co.metrics.waterLabel} · 高铁至杭{' '}
            {hoverCounty.co.hsr.toHangzhouMin} min
          </div>
        </div>
      )}

      {/* Floating Metro Station 800m Pill */}
      {showMetroBar && selectedMetroStation && (
        <div
          className="fixed top-[72px] z-25 flex items-center gap-3 px-4 py-2 rounded-full apple-glass shadow-lg"
          style={{
            left: '50%',
            transform: `translateX(calc(-50% + ${(leftOpen ? 165 : 0) - (rightOpen ? 175 : 0)}px))`,
          }}
        >
          <span className="text-xs font-bold text-[#1D1D1F]">
            🚇 已点亮 {selectedMetroStation.station.name}站（{selectedMetroStation.station.lines.join('/')}） · 800m 步行圈命中 {selectedMetroStation.nearbyCompounds800m.length} 个小区
          </span>
          <button
            type="button"
            onClick={onExitMetroStation}
            className="px-2.5 py-0.5 rounded-full bg-[#1D1D1F] text-white text-[10.5px] font-bold hover:bg-black/80"
          >
            退出地铁筛选
          </button>
        </div>
      )}

      {/* Floating Spotlight Control Pill with 2km Real Store Switcher! */}
      {showSpotlightBar && spotlightAnalysis && (
        <div
          className="fixed top-[72px] z-25 flex flex-col gap-1.5 px-3 py-2 rounded-2xl apple-glass max-w-[660px]"
          style={{
            left: '50%',
            transform: `translateX(calc(-50% + ${(leftOpen ? 165 : 0) - (rightOpen ? 175 : 0)}px))`,
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-[#1D1D1F] truncate">
              {spotlightAnalysis.diagnosisLine}
            </span>
            <button
              type="button"
              onClick={onExitSpotlight}
              className="shrink-0 px-2.5 py-0.5 rounded-full bg-[#1D1D1F] text-white text-[10.5px] font-bold hover:bg-black/80"
            >
              退出聚光灯
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-0.5 bg-[#767680]/12 p-0.5 rounded-full">
              {(
                [
                  { val: 'auto', label: '智能扩圈' },
                  { val: 1.8, label: '1.8km' },
                  { val: 2.8, label: '2.8km' },
                  { val: 3.8, label: '3.8km' },
                ] as { val: SpotlightRadiusMode; label: string }[]
              ).map((opt) => {
                const active = spotlightRadiusMode === opt.val;
                return (
                  <button
                    key={String(opt.val)}
                    type="button"
                    onClick={() => onChangeSpotlightRadius(opt.val)}
                    className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold transition-all ${
                      active ? 'bg-[#007AFF] text-white shadow-sm' : 'text-[#48484A] hover:text-[#1D1D1F]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1">
              {(
                [
                  { k: 'dining', label: '🔥餐饮' },
                  { k: 'malls', label: '🛍️商场' },
                  { k: 'transit', label: '🚇交通' },
                  { k: 'amenities', label: '🌳配套' },
                ] as { k: keyof SpotlightLayerToggles; label: string }[]
              ).map((tg) => (
                <button
                  key={tg.k}
                  type="button"
                  onClick={() => onToggleSpotlightLayer(tg.k)}
                  className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border transition-all ${
                    spotlightLayers[tg.k]
                      ? 'bg-white text-[#1D1D1F] border-black/10 shadow-sm'
                      : 'bg-transparent text-[#6E6E73] border-black/5 opacity-60'
                  }`}
                >
                  {tg.label}
                </button>
              ))}
            </div>
          </div>

          {/* 2km Spotlight Real Store Category One-Click Tabs */}
          {selectedCompound && (
            <div className="flex items-center gap-1 pt-1 border-t border-black/5 overflow-x-auto">
              <span className="text-[10px] font-bold text-[#6E6E73] shrink-0 mr-0.5">2km实景店名:</span>
              {(
                [
                  { id: 'overview', label: '✨聚光灯总览' },
                  { id: 'dining_all', label: '🍽️全部餐饮店' },
                  { id: 'takeout_night', label: '🌙夜宵外卖带' },
                  { id: 'coffee_tea', label: '☕咖啡茶饮' },
                  { id: 'malls_supermarket', label: '🛍️全部商场超市' },
                ] as { id: SpotlightPoiCategory; label: string }[]
              ).map((cat) => {
                const active = spotlightPoiCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => onChangeSpotlightPoiCategory(cat.id)}
                    className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold shrink-0 transition-all border ${
                      active
                        ? 'bg-[#FF6B35] text-white border-[#FF6B35] shadow-sm'
                        : 'bg-white/80 text-[#3A3A3C] border-black/5 hover:bg-white'
                    }`}
                  >
                    {cat.label}
                  </button>
                );
              })}
              {realPoisLoading && <span className="text-[10px] text-[#007AFF] font-semibold ml-1 shrink-0">抓取高德店名中…</span>}
            </div>
          )}
        </div>
      )}

      {/* Selected Store Floating Popup */}
      {showSpotlightBar && selectedRealPoi && (
        <div
          className="fixed bottom-12 z-30 apple-glass rounded-2xl px-3.5 py-2.5 shadow-xl max-w-[300px]"
          style={{ left: leftOpen ? 372 : 24 }}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-[#1D1D1F]">{selectedRealPoi.name}</div>
              <div className="text-[10.5px] text-[#FF6B35] font-semibold mt-0.5">
                {selectedRealPoi.typeLabel} · 距小区 {selectedRealPoi.distanceM}m（步行约 {selectedRealPoi.walkMin} 分）
              </div>
              <div className="text-[10.5px] text-[#6E6E73] mt-0.5">{selectedRealPoi.address}</div>
              {(selectedRealPoi.rating || selectedRealPoi.cost) && (
                <div className="text-[10.5px] text-[#0062CC] font-semibold mt-0.5">
                  {selectedRealPoi.rating ? `评分 ${selectedRealPoi.rating}` : ''}{' '}
                  {selectedRealPoi.cost ? `· 人均 ¥${selectedRealPoi.cost}` : ''}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => onSelectRealPoi(null)}
              className="text-[11px] font-bold text-[#6E6E73] hover:text-[#1D1D1F] px-1"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Picking Work Hub Banner */}
      {pickingWorkHub && (
        <div className="fixed top-[74px] left-1/2 -translate-x-1/2 z-30 bg-[#007AFF] text-white px-4 py-2 rounded-full text-xs font-bold shadow-lg">
          请在 {activeCity.shortName} 地图上点击您的上班地点，立即计算通勤可达范围
        </div>
      )}

      {/* Bottom Open Source Attribution */}
      <div
        className="fixed bottom-4 z-20 px-3 py-1.5 rounded-full text-[11px] font-semibold text-[#515154] apple-glass transition-all"
        style={{ right: rightOpen ? 380 : 18 }}
      >
        OpenFreeMap 矢量底图 · 40套浙江政务数据集 · 高德实景POI · 原生MCP
      </div>
    </div>
  );
};
