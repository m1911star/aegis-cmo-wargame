import { expect, test } from 'bun:test';
import { OPENFREEMAP_TILEJSON } from '../../../src/map/basemaps';
import { panTileUrls } from '../../../src/map/panPrefetch';

const base = `${OPENFREEMAP_TILEJSON}/version_1`;
const template = `${base}/{z}/{x}/{y}.pbf`;
// At z=3 this view spans [3.5, 4.5] on both axes. The visible tiles are 3 and 4.
const view = { center: { x: 0.5, y: 0.5 }, width: 512, height: 512, zoom: 3, dx: 64, dy: 0 };

test('only suggests tiles just beyond the leading edge, along the dominant drag axis', () => {
  expect(panTileUrls(template, view)).toEqual([`${base}/3/5/4.pbf`, `${base}/3/5/3.pbf`]);
  expect(panTileUrls(template, { ...view, dx: -60, dy: 15 })).toEqual([`${base}/3/2/4.pbf`, `${base}/3/2/3.pbf`]);
  expect(panTileUrls(template, { ...view, dy: -100 })).toEqual([`${base}/3/4/2.pbf`, `${base}/3/3/2.pbf`]);
  expect(panTileUrls(template, { ...view, dy: 100 })).toEqual([`${base}/3/4/5.pbf`, `${base}/3/3/5.pbf`]);
});

test('wraps across the date line, stops at the poles and skips an already visible world', () => {
  expect(panTileUrls(template, { ...view, center: { x: 7 / 8, y: 0.5 } })[0]).toBe(`${base}/3/0/4.pbf`);
  expect(panTileUrls(template, { ...view, center: { x: 1 / 8, y: 0.5 }, dx: -60 })[0]).toBe(`${base}/3/7/4.pbf`);
  expect(panTileUrls(template, { ...view, center: { x: 0.5, y: 1 / 8 }, dy: -100 })).toEqual([]);
  expect(panTileUrls(template, { ...view, width: 4096 })).toEqual([]);
});

test('respects fractional zoom, narrow screens, small movements and provider boundaries', () => {
  expect(panTileUrls(template, { ...view, zoom: 3.5 })).toEqual([]); // Next edge is over 320 px away.
  expect(panTileUrls(template, { ...view, zoom: 3.5, width: 1024, height: 200, center: { x: 0.5, y: 4.5 / 8 } }))
    .toEqual([`${base}/3/5/4.pbf`]);
  expect(panTileUrls(template, { ...view, dx: 8, dy: 3 })).toEqual([]);
  expect(panTileUrls('https://other.example/planet/tiles/{z}/{x}/{y}.pbf', view)).toEqual([]);
  expect(panTileUrls(`${base}/different-scheme.pbf`, view)).toEqual([]);
});
