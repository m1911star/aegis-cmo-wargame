import type { Map, Source, StyleSpecification, VectorTileSource } from 'maplibre-gl';
import { installPanPrefetch } from './panPrefetch';
import { BasemapLoader, type BasemapState } from './basemaps';
import { OFFLINE_SOURCE } from './offlineBasemap';
import { TACTICAL_SOURCE_IDS } from './tacticalLayers';

// Keep the live overlays above both backgrounds. MapLibre can then diff the style
// without discarding their GeoJSON or the tiles shared by the two online themes.
export function mergeBasemapStyle(
  previous: StyleSpecification | undefined,
  next: StyleSpecification,
  offline: StyleSpecification,
): StyleSpecification {
  if (!previous) return next;
  const sources = { ...next.sources };
  const layers = [...next.layers];
  if (previous.sources[OFFLINE_SOURCE] && !next.sources[OFFLINE_SOURCE]) {
    Object.assign(sources, offline.sources);
    layers.push(...offline.layers);
  }
  for (const id of TACTICAL_SOURCE_IDS) {
    if (previous.sources[id]) sources[id] = previous.sources[id];
  }
  for (const layer of previous.layers) {
    if ('source' in layer && TACTICAL_SOURCE_IDS.has(layer.source)) layers.push(layer);
  }
  return { ...next, sources, layers };
}

export function createMapBasemapLoader(map: Map, offline: StyleSpecification, onState: (state: BasemapState) => void) {
  let primarySource: string | undefined;
  let readySource: Source | undefined;
  const loadedTiles = new Set<string>();
  function checkCoverage() {
    if (!primarySource || !loadedTiles.size) return;
    const source = map.getSource(primarySource);
    if (!source) return;
    // An already loaded parent can cover a closer view while its detail tiles arrive.
    // Canonical keys also cover copies of the same tile across the date line.
    const visible = map.coveringTiles(source);
    if (visible.length && visible.every((tile) => {
      for (let z = tile.canonical.z; z >= source.minzoom; z--) {
        if (loadedTiles.has(tile.calculateScaledKey(z, false))) return true;
      }
      return false;
    })) loader.markReady();
  }
  const cancelPrefetch = installPanPrefetch(map, () => {
    if (!primarySource || readySource?.type !== 'vector' || loader.state.status !== 'online') return;
    return map.getSource<VectorTileSource>(primarySource);
  });
  const loader = new BasemapLoader({
    initialOfflineApplied: true,
    initialRender: new Promise<void>((resolve) => {
      // A busy or failed local source must not hold up the online map indefinitely.
      const timeout = setTimeout(resolve, 1500);
      const finish = () => { clearTimeout(timeout); resolve(); };
      map.once('load', finish);
      map.once('remove', finish);
    }),
    onState(state) {
      if (state.status !== 'online') cancelPrefetch();
      onState(state);
    },
    applyStyle(style, reload) {
      // The optional hillshade raster can finish before the actual geography.
      const previousSource = primarySource && map.getSource(primarySource);
      const ids = Object.keys(style.sources);
      primarySource = style.sources[OFFLINE_SOURCE] ? undefined
        : ids.find((id) => style.sources[id].type === 'vector') ?? ids[0];
      map.setStyle(style, {
        diff: !reload,
        transformStyle: (previous, next) => mergeBasemapStyle(previous, next, offline),
      });
      // A theme change can reuse all the visible tiles and emit no new tile events.
      const source = primarySource && map.getSource(primarySource);
      if (!source || source !== previousSource) {
        readySource = undefined;
        loadedTiles.clear();
      } else if (source === readySource) {
        loader.markReady();
      } else {
        checkCoverage();
      }
    },
    onTilesReady() {
      readySource = primarySource ? map.getSource(primarySource) : undefined;
      loadedTiles.clear();
      if (!map.getSource(OFFLINE_SOURCE)) return;
      for (const layer of offline.layers) map.removeLayer(layer.id);
      for (const id of Object.keys(offline.sources)) map.removeSource(id);
    },
  });
  map.on('error', (event) => {
    const sourceId = 'sourceId' in event && typeof event.sourceId === 'string' ? event.sourceId : undefined;
    loader.reportResourceError(sourceId);
  });
  map.on('sourcedata', (event) => {
    if (event.sourceId === OFFLINE_SOURCE && event.sourceDataType === 'metadata') {
      // Local fills and coastlines have no zoom-dependent layout or labels. Keep the
      // parsed zoom-2 tile instead of sending it back to the worker at each zoom.
      const source = map.getSource<VectorTileSource>(OFFLINE_SOURCE);
      if (source) source.reparseOverscaled = false;
      return;
    }
    // MapLibre 5 emits individual tiles without a sourceDataType. Metadata alone
    // (or an idle map with a failed source) cannot replace the local backdrop.
    if (readySource || event.sourceId !== primarySource || event.tile?.state !== 'loaded') return;
    loadedTiles.add(event.tile.tileID.canonical.key);
    checkCoverage();
  });
  map.on('moveend', checkCoverage);
  return loader;
}
