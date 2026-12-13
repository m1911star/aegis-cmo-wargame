import maplibregl, { type LngLat, type Map, type VectorTileSource } from 'maplibre-gl';
import { OPENFREEMAP_TILEJSON } from './basemaps';

const MIN_DRAG_PX = 24;
const LOOKAHEAD_PX = 320;

interface PanView {
  center: { x: number; y: number }; // normalized Web Mercator
  zoom: number;
  width: number;
  height: number;
  dx: number;
  dy: number;
}

/** The nearest two tiles just beyond the leading edge of a flat, north-up view. */
export function panTileUrls(template: string, { center, zoom, width, height, dx, dy }: PanView): string[] {
  if (!template.startsWith(`${OPENFREEMAP_TILEJSON}/`) || !template.endsWith('/{z}/{x}/{y}.pbf')) return [];
  if (Math.max(Math.abs(dx), Math.abs(dy)) < MIN_DRAG_PX) return [];
  const z = Math.floor(zoom);
  const count = 2 ** z;
  const pixelsPerTile = 512 * 2 ** (zoom - z);
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  const direction = Math.sign(horizontal ? dx : dy);
  const along = (horizontal ? center.x : center.y) * count;
  const halfAlong = (horizontal ? width : height) / (2 * pixelsPerTile);
  const edge = along + direction * halfAlong;
  const boundary = direction > 0 ? Math.ceil(edge) : Math.floor(edge);
  // Avoid distant tiles or wrapping back into an already visible world.
  if (Math.abs(boundary - edge) * pixelsPerTile > LOOKAHEAD_PX ||
      (horizontal && Math.ceil(along + halfAlong) - Math.floor(along - halfAlong) >= count)) return [];
  const next = direction > 0 ? boundary : boundary - 1;
  const across = (horizontal ? center.y : center.x) * count;
  const halfAcross = (horizontal ? height : width) / (2 * pixelsPerTile);
  const middle = Math.floor(across);
  const neighbor = middle + (across - middle < 0.5 ? -1 : 1);
  const urls: string[] = [];
  for (const index of [middle, neighbor]) {
    if (index + 1 <= across - halfAcross || index >= across + halfAcross) continue;
    const x = horizontal ? next : index;
    const y = horizontal ? index : next;
    if (y < 0 || y >= count) continue;
    const wrappedX = ((x % count) + count) % count;
    urls.push(template.replace('{z}/{x}/{y}', `${z}/${wrappedX}/${y}`));
  }
  return urls;
}

export function installPanPrefetch(map: Map, getSource: () => VectorTileSource | undefined) {
  let start: LngLat | undefined;
  const hints = new Set<HTMLLinkElement>();
  const cancel = () => {
    start = undefined;
    for (const hint of hints) hint.remove();
    hints.clear();
  };
  map.on('remove', cancel);
  map.on('dragstart', () => {
    const { connection } = navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } };
    if (hints.size || document.hidden || !navigator.onLine || connection?.saveData ||
        connection?.effectiveType?.endsWith('2g')) return;
    const source = getSource();
    if (source && map.isSourceLoaded(source.id)) start = map.getCenter();
  });
  map.on('dragend', () => { start = undefined; });
  map.on('drag', () => {
    if (!start) return;
    const source = getSource();
    const zoom = map.getZoom();
    if (!source?.tiles?.length || source.scheme !== 'xyz' || zoom < source.minzoom || zoom >= source.maxzoom + 1 ||
        map.isZooming() || map.getPitch() || map.getBearing()) return;
    const { clientWidth: width, clientHeight: height } = map.getContainer();
    const origin = map.project(start);
    const urls = panTileUrls(source.tiles[0], {
      center: maplibregl.MercatorCoordinate.fromLngLat(map.getCenter()), zoom, width, height,
      dx: width / 2 - origin.x, dy: height / 2 - origin.y,
    });
    if (!urls.length) return;
    start = undefined; // Only one batch per actual drag, never on idle, replay or camera flights.
    for (const url of urls) {
      const hint = document.createElement('link');
      hint.rel = 'prefetch';
      hint.as = 'fetch';
      hint.crossOrigin = 'anonymous';
      hint.fetchPriority = 'low';
      hint.href = url;
      hint.onload = hint.onerror = () => { hints.delete(hint); hint.remove(); };
      hints.add(hint);
      document.head.appendChild(hint);
    }
  });
  return cancel;
}
