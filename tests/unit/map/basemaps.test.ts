import { afterEach, describe, expect, test } from 'bun:test';
import type { LayerSpecification, SourceSpecification, StyleSpecification } from 'maplibre-gl';
import { BasemapLoader, BASEMAP_PRESETS, DEFAULT_BASEMAP, prepareOnlineStyle, basemapFallbackImage, type BasemapState } from '../../../src/map/basemaps';
import { mergeBasemapStyle } from '../../../src/map/basemapTransition';
import { createOfflineBasemap } from '../../../src/map/offlineBasemap';
import { createLayerUpdater, installTacticalLayers, TACTICAL_SOURCE_IDS, type TacticalLayerHost } from '../../../src/map/tacticalLayers';
import { projectTacticalState } from '../../../src/map/tacticalProjection';
import { useWargameStore as store } from '../../../src/store/useWargameStore';
import { canonicalBattleState } from '../../../src/store/battleRecording';

const style = (name = 'test'): StyleSpecification => ({
  version: 8, name, center: [10, 40], zoom: 4, bearing: 90, pitch: 45,
  glyphs: 'https://example.test/fonts/{fontstack}/{range}.pbf',
  sources: { earth: { type: 'vector', url: 'https://example.test/tiles.json', attribution: 'Map data attribution' } },
  layers: [{ id: 'water', type: 'background', paint: { 'background-color': '#345678' } }],
});

const cleanups: (() => void)[] = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });
function harness(fetcher: typeof fetch, timeout = 1000) {
  const applied: StyleSpecification[] = [];
  const states: BasemapState[] = [];
  const loader = new BasemapLoader({ fetcher, applyStyle: (value) => applied.push(value), onState: (value) => states.push(value),
    requestTimeoutMs: timeout, tileTimeoutMs: timeout });
  cleanups.push(() => loader.dispose());
  return { loader, applied, states };
}
const fakeFetch = (fn: (input: unknown, init?: RequestInit) => Promise<Response>) => fn as typeof fetch;

describe('Real geographic basemaps', () => {
  test('defaults to the no-key online style with an explicitly labelled local alternative', () => {
    expect(DEFAULT_BASEMAP).toBe('geographic');
    expect(BASEMAP_PRESETS.geographic.styleUrl).toBe('https://tiles.openfreemap.org/styles/liberty');
    expect(BASEMAP_PRESETS.dark.styleUrl).toBe('https://tiles.openfreemap.org/styles/dark');
    expect(BASEMAP_PRESETS.offline.styleUrl).toBeUndefined();
    expect(BASEMAP_PRESETS.geographic.description).toContain('非卫星');
  });

  test('provider styles retain data, glyphs and attribution, but cannot recenter the scenario', () => {
    const input = style(); const before = structuredClone(input); const prepared = prepareOnlineStyle(input);
    expect(prepared.sources).toEqual(input.sources);
    expect(prepared.glyphs).toEqual(input.glyphs);
    expect(prepared.layers).toEqual(input.layers);
    for (const key of ['center', 'zoom', 'pitch', 'bearing']) expect(prepared).not.toHaveProperty(key);
    expect(prepared.sources).not.toHaveProperty('natural-earth');
    expect(input).toEqual(before);
  });

  test.each([null, {}, { version: 7 }, { version: 8, sources: {}, layers: [] },
    { version: 8, sources: {}, layers: [null] }])('invalid styles are rejected: %j', (input) => {
    expect(() => prepareOnlineStyle(input)).toThrow();
  });

  test('offline mode uses only packaged geography and a local grid, without a tile index, fonts or sprites', () => {
    const offline = createOfflineBasemap();
    expect(offline.glyphs).toBeUndefined(); expect(offline.sprite).toBeUndefined();
    expect(Object.keys(offline.sources)).toEqual(['natural-earth', 'offline-grid']);
    expect(offline.sources['natural-earth']).toMatchObject({
      type: 'vector', tiles: ['/natural-earth/{z}/{x}/{y}.pbf'], minzoom: 2, maxzoom: 2,
    });
    expect(offline.sources['natural-earth']).not.toHaveProperty('url');
    expect(offline.sources['offline-grid']).toMatchObject({ type: 'geojson', data: { type: 'FeatureCollection' } });
    expect(offline.layers.map((layer) => layer.id)).toContain('offline-land');
  });

  test('missing place dots get a neutral geographic marker, never a military symbol', () => {
    const dot = basemapFallbackImage('circle-11')!;
    expect(dot.width).toBe(11); expect(dot.height).toBe(11);
    expect(dot.data[(5 * 11 + 5) * 4 + 3]).toBe(255);
    expect(dot.data[3]).toBe(0);
    expect(basemapFallbackImage('unknown-provider-icon')).toBeUndefined();
  });

  test('style switching is display-only and does not change commands or simulation state', () => {
    const before = canonicalBattleState(); const commands = store.getState().commandHistory;
    store.getState().setBasemapMode('dark');
    store.getState().setBasemapMode('offline');
    expect(canonicalBattleState()).toEqual(before);
    expect(store.getState().commandHistory).toBe(commands);
    store.getState().setBasemapMode(DEFAULT_BASEMAP);
  });
});

describe('Loading, failure and lifecycle', () => {
  test('fetches without credentials and only reports ready after map resources load', async () => {
    let credentials: RequestCredentials | undefined;
    const h = harness(fakeFetch(async (_, init) => { credentials = init?.credentials; return Response.json(style()); }));
    await h.loader.select('geographic');
    expect(credentials).toBe('omit'); expect(h.loader.state.status).toBe('loading');
    expect(h.loader.state.active).toBe('offline'); // The local background still covers the pending tiles.
    expect(h.applied[0].sources).toHaveProperty('earth');
    h.loader.markReady(); expect(h.loader.state.status).toBe('online');
    expect(h.loader.state.active).toBe('geographic');
  });

  test('the pending theme ignores late tiles and errors from the previous style', async () => {
    let resolve!: (response: Response) => void;
    const h = harness(fakeFetch(async (url) => url === BASEMAP_PRESETS.dark.styleUrl
      ? new Promise<Response>((done) => { resolve = done; }) : Response.json(style())));
    await h.loader.select('geographic');
    expect(h.loader.state.status).toBe('loading');
    h.loader.markReady();
    const pending = h.loader.select('dark');
    h.loader.reportResourceError('earth');
    h.loader.markReady();
    expect(h.loader.state).toEqual({ requested: 'dark', active: 'geographic', status: 'loading' });
    resolve(Response.json(style('dark'))); await pending;
    h.loader.markReady();
    expect(h.loader.state).toEqual({ requested: 'dark', active: 'dark', status: 'online' });
  });

  test('only a retry of an applied online style forces a resource reload', async () => {
    const reloads: boolean[] = [];
    const loader = new BasemapLoader({
      fetcher: fakeFetch(async () => Response.json(style())),
      applyStyle: (_, reload) => reloads.push(Boolean(reload)),
      initialOfflineApplied: true,
      onState: () => {},
    });
    cleanups.push(() => loader.dispose());
    await loader.select('geographic', true);
    loader.reportResourceError('earth');
    await loader.select('geographic', true);
    loader.markReady();
    await loader.select('dark');
    expect(reloads).toEqual([false, true, false]);
  });

  test('HTTP failure explicitly reports the Natural Earth fallback and retry can recover', async () => {
    let calls = 0;
    const h = harness(fakeFetch(async () => ++calls === 1 ? new Response('', { status: 503 }) : Response.json(style())));
    await h.loader.select('geographic');
    expect(h.loader.state.status).toBe('error'); expect(h.loader.state.active).toBe('offline');
    expect(h.loader.state.message).toContain('Natural Earth');
    expect(h.applied[0].sources).toHaveProperty('natural-earth');
    await h.loader.select('geographic', true); h.loader.markReady();
    expect(h.loader.state.status).toBe('online'); expect(calls).toBe(2);
  });

  test('request timeouts cannot leave the app permanently waiting for a real map', async () => {
    const h = harness(fakeFetch(async (_, init) => new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    })), 5);
    await h.loader.select('geographic');
    expect(h.loader.state.status).toBe('error'); expect(h.loader.state.active).toBe('offline');
  });

  test('a style whose tiles never become ready also falls back with a visible error', async () => {
    const h = harness(fakeFetch(async () => Response.json(style())), 5);
    await h.loader.select('geographic');
    await Bun.sleep(15);
    expect(h.loader.state.active).toBe('offline'); expect(h.loader.state.status).toBe('error');
  });

  test('late network results cannot overwrite a newer theme or offline selection', async () => {
    let resolve!: (response: Response) => void;
    const h = harness(fakeFetch(async () => new Promise<Response>((done) => { resolve = done; })));
    const pending = h.loader.select('geographic');
    await h.loader.select('offline');
    resolve(Response.json(style())); await pending;
    expect(h.loader.state.status).toBe('offline'); expect(h.applied.length).toBe(1);
    expect(h.applied[0].sources).toHaveProperty('natural-earth');
  });

  test('a fetched sprite style waiting for local markers respects a newer offline selection', async () => {
    let rendered!: () => void;
    const initialRender = new Promise<void>((resolve) => { rendered = resolve; });
    const applied: StyleSpecification[] = [];
    let fetched = false;
    const loader = new BasemapLoader({
      initialOfflineApplied: true, initialRender,
      fetcher: fakeFetch(async () => {
        fetched = true;
        return Response.json({ ...style(), sprite: 'https://example.test/icons' });
      }),
      applyStyle: (value) => applied.push(value), onState: () => {},
    });
    cleanups.push(() => loader.dispose());
    const pending = loader.select('geographic');
    await Bun.sleep(0);
    expect(fetched).toBe(true);
    expect(applied).toHaveLength(0);
    await loader.select('offline');
    rendered(); await pending;
    expect(applied).toHaveLength(0);
    expect(loader.state.status).toBe('offline');
  });

  test('unmount aborts work without applying styles or publishing state afterward', async () => {
    let resolve!: (response: Response) => void;
    const h = harness(fakeFetch(async () => new Promise<Response>((done) => { resolve = done; })));
    const pending = h.loader.select('dark'); const changes = h.states.length;
    h.loader.dispose(); resolve(Response.json(style())); await pending;
    expect(h.states.length).toBe(changes); expect(h.applied).toEqual([]);
  });

  test('source failures remain visible even after partial load, while tactical errors are not mislabeled', async () => {
    const h = harness(fakeFetch(async () => Response.json(style())));
    await h.loader.select('dark');
    h.loader.reportResourceError('units-source'); expect(h.loader.state.status).toBe('loading');
    h.loader.reportResourceError('earth'); h.loader.markReady();
    expect(h.loader.state.status).toBe('degraded'); expect(h.loader.state.active).toBe('dark');
  });

  test('initialOfflineApplied avoids redundant offline style reloads on mount or initial network failure', async () => {
    const applied: StyleSpecification[] = [];
    const states: unknown[] = [];
    const loader = new BasemapLoader({
      applyStyle: (s) => applied.push(s),
      onState: (s) => states.push(s),
      fetcher: fakeFetch(async () => new Response('offline', { status: 503 })),
      initialOfflineApplied: true,
    });
    await loader.select('offline');
    expect(applied).toHaveLength(0);
    await loader.select('dark');
    expect(loader.state.status).toBe('error');
    expect(loader.state.active).toBe('offline');
    // Offline basemap was already applied at map creation, so fallback does not reload it a second time!
    expect(applied).toHaveLength(0);
  });
});

test('style diffs keep a single offline backdrop below the live overlays until first display', () => {
  const offline = createOfflineBasemap();
  const previous = structuredClone(offline);
  previous.sources['units-source'] = { type: 'geojson', data: { type: 'Point', coordinates: [1, 2] } };
  previous.layers.push({ id: 'units-symbol-layer', type: 'symbol', source: 'units-source' });
  const online = style();
  const pending = mergeBasemapStyle(previous, online, offline);
  const switched = mergeBasemapStyle(pending, style('dark'), offline);
  expect(switched.layers.map((layer) => layer.id)).toEqual([
    'water', ...offline.layers.map((layer) => layer.id), 'units-symbol-layer',
  ]);
  expect(switched.sources['units-source']).toBe(previous.sources['units-source']);
  expect(online.layers).toHaveLength(1);
  const restored = mergeBasemapStyle(switched, offline, offline);
  expect(restored).toEqual(previous);
  const visible = mergeBasemapStyle({ ...online, sources: { ...online.sources, 'units-source': previous.sources['units-source'] },
    layers: [online.layers[0], previous.layers.at(-1)!] }, style('dark'), offline);
  expect(visible.sources).not.toHaveProperty('natural-earth');
  expect(visible.layers.map((layer) => layer.id)).toEqual(['water', 'units-symbol-layer']);
});

test('only changed GeoJSON reaches map workers, including clears and replacement sources', () => {
  const writes: { id: string; data: GeoJSON.FeatureCollection }[] = [];
  const source = (id: string) => ({ setData: (data: GeoJSON.FeatureCollection) => writes.push({ id, data }) });
  const sources = new Map([...TACTICAL_SOURCE_IDS].map((id) => [id, source(id)]));
  const layers = createLayerUpdater({ getSource: (id: string) => sources.get(id) as never });
  const projection = projectTacticalState(store.getState());
  layers.updateProjection(projection);
  expect(new Set(writes.map(({ id }) => id)).size).toBe(Object.keys(projection).length);
  writes.length = 0;
  layers.updateProjection(structuredClone(projection));
  expect(writes).toHaveLength(0);

  const updated = structuredClone(projection);
  updated.landZones = [{ type: 'Feature', properties: { label: 'first' }, geometry: { type: 'Point', coordinates: [1, 2] } }];
  layers.updateProjection(updated);
  layers.update('land-zones-source', [{ ...updated.landZones[0], properties: { label: 'second' } }]);
  layers.update('land-zones-source', []);
  layers.update('land-zones-source', []);
  expect(writes.map(({ id }) => id)).toEqual(['land-zones-source', 'land-zones-source', 'land-zones-source']);
  expect(writes.at(-1)?.data).toEqual({ type: 'FeatureCollection', features: [] });

  writes.length = 0;
  sources.delete('units-source');
  layers.update('units-source', projection.units);
  expect(writes).toHaveLength(0);
  sources.set('units-source', source('units-source'));
  layers.update('units-source', projection.units);
  expect(writes).toEqual([{ id: 'units-source', data: { type: 'FeatureCollection', features: projection.units } }]);
});

test('all tactical overlays reinstall after a style change, without duplicate registration', () => {
  const sources = new Map<string, SourceSpecification>();
  const layers = new Map<string, LayerSpecification>();
  const host = {
    getSource: (id: string) => sources.get(id), getLayer: (id: string) => layers.get(id),
    addSource: (id: string, value: SourceSpecification) => { if (sources.has(id)) throw new Error('Duplicate source'); sources.set(id, value); },
    addLayer: (value: LayerSpecification) => { if (layers.has(value.id)) throw new Error('Duplicate layer'); layers.set(value.id, value); },
  } as unknown as TacticalLayerHost;
  installTacticalLayers(host);
  const sourceIds = [...sources.keys()]; const layerIds = [...layers.keys()];
  installTacticalLayers(host);
  expect([...sources.keys()]).toEqual(sourceIds); expect([...layers.keys()]).toEqual(layerIds);
  sources.clear(); layers.clear(); // MapLibre setStyle(..., {diff:false}) semantics.
  installTacticalLayers(host);
  expect([...sources.keys()]).toEqual(sourceIds); expect([...layers.keys()]).toEqual(layerIds);
  expect(layerIds.at(-1)).toBe('units-symbol-layer');
  for (const layer of layers.values()) if (layer.type === 'symbol') {
    expect(layer.layout?.['text-font']).toEqual(['Noto Sans Regular']);
  }
});
