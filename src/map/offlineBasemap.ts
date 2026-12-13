import type { StyleSpecification } from 'maplibre-gl';

export const OFFLINE_SOURCE = 'natural-earth';
const ocean = '#081827';

// Keep the graticule in geographic coordinates even when zooming past the local tile resolution.
function graticule(): GeoJSON.FeatureCollection<GeoJSON.MultiLineString> {
  const major: GeoJSON.Position[][] = [];
  const minor: GeoJSON.Position[][] = [];
  for (let lon = -180; lon < 180; lon++) {
    (lon % 5 === 0 ? major : minor).push([[lon, -85.051129], [lon, 85.051129]]);
  }
  for (let lat = -85; lat <= 85; lat++) {
    (lat % 5 === 0 ? major : minor).push([[-180, lat], [180, lat]]);
  }
  return {
    type: 'FeatureCollection',
    features: [major, minor].map((coordinates) => ({
      type: 'Feature', properties: { major: coordinates === major },
      geometry: { type: 'MultiLineString', coordinates },
    })),
  };
}

export function createOfflineBasemap(): StyleSpecification {
  return {
    version: 8,
    sources: {
      [OFFLINE_SOURCE]: {
        type: 'vector',
        // The app starts at zoom 2 or above. Reuse the same small local tiles at all closer scales.
        tiles: [`${globalThis.location?.origin ?? ''}/natural-earth/{z}/{x}/{y}.pbf`],
        minzoom: 2, maxzoom: 2,
        attribution: '<a href="https://www.naturalearthdata.com/" target="_blank">Natural Earth</a>',
      },
      'offline-grid': { type: 'geojson', data: graticule() },
    },
    layers: [
      { id: 'offline-ocean', type: 'background', paint: { 'background-color': ocean } },
      {
        id: 'offline-land', type: 'fill', source: OFFLINE_SOURCE, 'source-layer': 'land',
        paint: { 'fill-color': '#233f49' },
      },
      {
        id: 'offline-coastline', type: 'line', source: OFFLINE_SOURCE, 'source-layer': 'land',
        layout: { 'line-join': 'round' },
        paint: { 'line-color': '#598e9d', 'line-width': 1.2 },
      },
      {
        id: 'offline-lakes', type: 'fill', source: OFFLINE_SOURCE, 'source-layer': 'lakes',
        paint: { 'fill-color': ocean, 'fill-outline-color': '#477481' },
      },
      {
        id: 'offline-grid-lines', type: 'line', source: 'offline-grid',
        paint: {
          'line-color': '#67e8f9',
          'line-opacity': ['interpolate', ['linear'], ['zoom'],
            3, ['case', ['get', 'major'], 0.09, 0],
            6, ['case', ['get', 'major'], 0.16, 0.06]],
        },
      },
    ],
  };
}
