import { expect, test } from 'bun:test';
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';
import { booleanPointInPolygon } from '../../../src/engine/turfGeo';

const localTile = (x: number, y: number) =>
  Bun.file(new URL(`../../../public/natural-earth/2/${x}/${y}.pbf`, import.meta.url));

test('the packaged zoom-2 world is complete and contains only physical geography', async () => {
  for (let x = 0; x < 4; x++) {
    for (let y = 0; y < 4; y++) {
      const { layers } = new VectorTile(new Pbf(await localTile(x, y).bytes()));
      expect(layers.land.length).toBeGreaterThan(0);
      for (const [name, layer] of Object.entries(layers)) {
        expect(['land', 'lakes']).toContain(name);
        expect(layer.version).toBe(2);
        expect(layer.feature(0).type).toBe(3); // MVT polygon
        expect(layer.feature(0).properties).toEqual({});
      }
    }
  }
});

test.each([
  [120.9, 23.8, 'land'], [124.2, 24.4, 'land'], [124, 25, 'ocean'],
  [-100, 40, 'land'], [-60, -10, 'land'], [20, 10, 'land'], [15, 50, 'land'],
  [134, -25, 'land'], [70, -80, 'land'], [-87, 44, 'lakes'], [-144.17, 8.02, 'ocean'],
] as const)('local geography at %d, %d shows %s', async (lon, lat, expected) => {
  const x = Math.floor((lon + 180) / 90);
  const y = Math.floor(2 * (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI));
  const { layers } = new VectorTile(new Pbf(await localTile(x, y).bytes()));
  const contains = (name: string) => {
    const layer = layers[name];
    for (let i = 0; layer && i < layer.length; i++) {
      const { geometry } = layer.feature(i).toGeoJSON(x, y, 2);
      if ((geometry.type === 'Polygon' || geometry.type === 'MultiPolygon') &&
          booleanPointInPolygon([lon, lat], geometry)) return true;
    }
    return false;
  };
  expect(contains('lakes') ? 'lakes' : contains('land') ? 'land' : 'ocean').toBe(expected);
});
