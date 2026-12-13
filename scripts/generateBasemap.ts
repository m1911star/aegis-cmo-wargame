import { GeoJSONVT } from '@maplibre/geojson-vt';
import { fromGeojsonVt } from '@maplibre/vt-pbf';

// Public domain physical geography. Only regeneration needs access to the upstream files.
const upstream = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson';
const hashes = {
  land: 'e874b27a51d146452be360cafb3cc50c86001074a67d534113e6534682f9826b',
  lakes: 'd350b75978b26fe839b797c2c529b2fb8f47fb3983c03f4964e36d5df9378a52',
};
const zoom = 2;
const extent = 8192;

async function physicalLayer(name: keyof typeof hashes) {
  const response = await fetch(`${upstream}/ne_50m_${name}.geojson`);
  if (!response.ok) throw new Error(`${name} download failed (${response.status})`);
  const bytes = await response.bytes();
  if (Bun.SHA256.hash(bytes, 'hex') !== hashes[name]) throw new Error(`Unexpected ${name} checksum`);
  const data: GeoJSON.FeatureCollection = JSON.parse(new TextDecoder().decode(bytes));
  for (const feature of data.features) feature.properties = {};
  // Keep the original coastline detail and clip beyond each edge to avoid drawing tile seams.
  return new GeoJSONVT(data, { maxZoom: zoom, extent, buffer: 128 });
}

const [land, lakes] = await Promise.all([physicalLayer('land'), physicalLayer('lakes')]);
let total = 0;
for (let x = 0; x < 2 ** zoom; x++) {
  for (let y = 0; y < 2 ** zoom; y++) {
    const ground = land.getTile(zoom, x, y);
    if (!ground) throw new Error(`Missing land tile ${zoom}/${x}/${y}`);
    const water = lakes.getTile(zoom, x, y);
    const tile = fromGeojsonVt(water ? { land: ground, lakes: water } : { land: ground }, { extent, version: 2 });
    total += await Bun.write(`${import.meta.dir}/../public/natural-earth/${zoom}/${x}/${y}.pbf`, tile);
  }
}
console.log(`Generated Natural Earth 1:50m basemap (${total} bytes).`);
