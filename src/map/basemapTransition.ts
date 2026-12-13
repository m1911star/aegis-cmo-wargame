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
  let sourceWithTiles: Source | undefined;
  const cancelPrefetch = installPanPrefetch(map, () => {
    if (!primarySource || sourceWithTiles?.type !== 'vector' || loader.state.status !== 'online') return;
    return map.getSource<VectorTileSource>(primarySource);
  });
  const loader = new BasemapLoader({
    initialOfflineApplied: true,
    onState(state) {
      if (state.status !== 'online') cancelPrefetch();
      onState(state);
    },
    applyStyle(style, reload) {
      // The optional hillshade raster can finish before the actual geography.
      const ids = Object.keys(style.sources);
      primarySource = style.sources[OFFLINE_SOURCE] ? undefined
        : ids.find((id) => style.sources[id].type === 'vector') ?? ids[0];
      map.setStyle(style, {
        diff: !reload,
        transformStyle: (previous, next) => mergeBasemapStyle(previous, next, offline),
      });
      // A theme change can reuse all the visible tiles and emit no new tile events.
      if (primarySource && sourceWithTiles && map.getSource(primarySource) === sourceWithTiles) {
        loader.markReady(map.isSourceLoaded(primarySource));
      } else {
        sourceWithTiles = undefined;
      }
    },
    onTilesReady() {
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
    // MapLibre 5 emits individual tiles without a sourceDataType. Metadata alone
    // (or an idle map with a failed source) cannot replace the local backdrop.
    if (event.sourceId !== primarySource || event.tile?.state !== 'loaded') return;
    sourceWithTiles = map.getSource(event.sourceId);
    loader.markReady(event.isSourceLoaded);
  });
  return loader;
}
