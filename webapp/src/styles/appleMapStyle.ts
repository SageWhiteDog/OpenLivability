import type { StyleSpecification } from 'maplibre-gl';

/**
 * Pure Apple Maps Light Mode vector style (OpenFreeMap + AWS Terrarium DEM).
 * - Zero commercial API key required
 * - Hillshade placed strictly BELOW water layers so lakes/oceans remain pure & clean
 * - Zero commercial POI clutter; Noto Sans Regular/Bold glyphs for Chinese labels
 */
export const APPLE_LIGHT_STYLE: StyleSpecification = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {
    openmaptiles: {
      type: 'vector',
      url: 'https://tiles.openfreemap.org/planet',
    },
    terrain_dem: {
      type: 'raster-dem',
      tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
      tileSize: 256,
      maxzoom: 14,
      encoding: 'terrarium',
    },
  },
  light: {
    anchor: 'viewport',
    color: '#FFFDF8',
    intensity: 0.38,
    position: [1.35, 215, 42],
  },
  layers: [
    {
      id: 'background',
      type: 'background',
      paint: { 'background-color': '#F5F4F0' },
    },
    {
      id: 'landuse-urban',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landuse',
      filter: [
        'match',
        ['get', 'class'],
        ['residential', 'neighbourhood', 'suburb', 'commercial', 'industrial', 'school', 'hospital'],
        true,
        false,
      ],
      paint: {
        'fill-color': '#ECEAE3',
        'fill-opacity': 0.72,
      },
    },
    {
      id: 'landcover-green',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landcover',
      filter: ['match', ['get', 'class'], ['wood', 'grass', 'farmland'], true, false],
      paint: {
        'fill-color': '#D4ECCB',
        'fill-opacity': 0.85,
      },
    },
    {
      id: 'park-green',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'park',
      paint: {
        'fill-color': '#C1E6B3',
        'fill-opacity': 0.90,
      },
    },
    {
      id: 'terrain-hillshade',
      type: 'hillshade',
      source: 'terrain_dem',
      paint: {
        'hillshade-illumination-direction': 315,
        'hillshade-exaggeration': ['interpolate', ['linear'], ['zoom'], 6, 0.35, 11, 0.25, 15, 0.10],
        'hillshade-shadow-color': '#779272',
        'hillshade-highlight-color': '#FFFFFF',
        'hillshade-accent-color': '#95B28E',
      },
    },
    {
      id: 'waterway',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'waterway',
      filter: ['!=', ['get', 'brunnel'], 'tunnel'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#7DC5F7',
        'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.9, 12, 2.4, 16, 5.5],
      },
    },
    {
      id: 'water',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'water',
      filter: ['all', ['!=', ['get', 'intermittent'], 1], ['!=', ['get', 'brunnel'], 'tunnel']],
      paint: {
        'fill-color': '#7DC5F7',
        'fill-outline-color': '#5EB1EC',
      },
    },
    {
      id: 'water-shore',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'water',
      filter: ['all', ['!=', ['get', 'intermittent'], 1], ['!=', ['get', 'brunnel'], 'tunnel']],
      paint: {
        'line-color': '#5EB1EC',
        'line-width': 0.9,
      },
    },
    {
      id: 'boundary-admin',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'boundary',
      filter: ['all', ['<=', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
      paint: {
        'line-color': '#C5CDD8',
        'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.8, 10, 1.3],
        'line-dasharray': [3, 2],
      },
    },
    {
      id: 'road-minor-casing',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 12.2,
      filter: [
        'all',
        ['!=', ['get', 'brunnel'], 'tunnel'],
        ['match', ['get', 'class'], ['minor', 'service', 'tertiary'], true, false],
      ],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#DCD9D0',
        'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 12, 2.2, 16, 11],
      },
    },
    {
      id: 'road-minor',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 12.2,
      filter: [
        'all',
        ['!=', ['get', 'brunnel'], 'tunnel'],
        ['match', ['get', 'class'], ['minor', 'service', 'tertiary'], true, false],
      ],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#FFFFFF',
        'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 12, 1.4, 16, 9],
      },
    },
    {
      id: 'road-major-casing',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: [
        'all',
        ['!=', ['get', 'brunnel'], 'tunnel'],
        ['match', ['get', 'class'], ['primary', 'secondary', 'trunk'], true, false],
      ],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#CFCBC0',
        'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 7, 1.2, 12, 4.4, 16, 16],
      },
    },
    {
      id: 'road-major',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: [
        'all',
        ['!=', ['get', 'brunnel'], 'tunnel'],
        ['match', ['get', 'class'], ['primary', 'secondary', 'trunk'], true, false],
      ],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#FFFFFF',
        'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 7, 0.8, 12, 3.1, 16, 13.2],
      },
    },
    {
      id: 'road-motorway-casing',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['all', ['!=', ['get', 'brunnel'], 'tunnel'], ['==', ['get', 'class'], 'motorway']],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#E3B170',
        'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 6, 1.6, 12, 5.2, 16, 18],
      },
    },
    {
      id: 'road-motorway',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['all', ['!=', ['get', 'brunnel'], 'tunnel'], ['==', ['get', 'class'], 'motorway']],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#FCD7A1',
        'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 6, 1.0, 12, 3.6, 16, 14.8],
      },
    },
    {
      id: 'road-rail',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['all', ['!=', ['get', 'brunnel'], 'tunnel'], ['==', ['get', 'class'], 'rail']],
      paint: {
        'line-color': '#B3BDC7',
        'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.8, 14, 1.6],
        'line-dasharray': [3, 2],
      },
    },
    {
      id: 'buildings-3d-base',
      type: 'fill-extrusion',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 13.0,
      filter: ['!=', ['get', 'hide_3d'], true],
      paint: {
        'fill-extrusion-color': '#F3F2ED',
        'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 16],
        'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
        'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 13.0, 0, 13.55, 0.90],
        'fill-extrusion-vertical-gradient': true,
      },
    },
    {
      id: 'water-label',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'water_name',
      minzoom: 8,
      layout: {
        'text-field': ['coalesce', ['get', 'name:zh'], ['get', 'name']],
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 8, 11, 14, 13.5],
        'text-padding': 14,
      },
      paint: {
        'text-color': '#2B79B5',
        'text-halo-color': 'rgba(255, 255, 255, 0.88)',
        'text-halo-width': 1.6,
      },
    },
    {
      id: 'road-label',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'transportation_name',
      minzoom: 13.2,
      filter: ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false],
      layout: {
        'symbol-placement': 'line',
        'text-field': ['coalesce', ['get', 'name:zh'], ['get', 'name']],
        'text-font': ['Noto Sans Regular'],
        'text-size': 11,
        'text-padding': 16,
      },
      paint: {
        'text-color': '#48484A',
        'text-halo-color': 'rgba(255, 255, 255, 0.94)',
        'text-halo-width': 1.8,
      },
    },
    {
      id: 'place-town',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      minzoom: 11.2,
      filter: ['match', ['get', 'class'], ['town', 'suburb', 'neighbourhood'], true, false],
      layout: {
        'text-field': ['coalesce', ['get', 'name:zh'], ['get', 'name']],
        'text-font': ['Noto Sans Regular'],
        'text-size': 11.5,
        'text-padding': 14,
      },
      paint: {
        'text-color': '#636366',
        'text-halo-color': 'rgba(255, 255, 255, 0.92)',
        'text-halo-width': 1.8,
      },
    },
    {
      id: 'place-city',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      minzoom: 5.5,
      filter: ['match', ['get', 'class'], ['city', 'state'], true, false],
      layout: {
        'text-field': ['coalesce', ['get', 'name:zh'], ['get', 'name']],
        'text-font': ['Noto Sans Bold'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 6, 12.5, 11, 15],
        'text-padding': 16,
      },
      paint: {
        'text-color': '#3A3A3C',
        'text-halo-color': 'rgba(255, 255, 255, 0.94)',
        'text-halo-width': 2.0,
      },
    },
  ],
};
