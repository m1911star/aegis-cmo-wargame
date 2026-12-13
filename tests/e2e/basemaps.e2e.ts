import { expect, test, type Page } from '@playwright/test';

async function mockBasemap(page: Page, tileResponse: (zoom: number) => Promise<number>, sprite?: string) {
  const counts = { tiles: 0, indexes: 0, themes: 0 };
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const origin = 'https://tiles.openfreemap.org';
  await page.route(`${origin}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith('/styles/')) {
      counts.themes++;
      return route.fulfill({ json: {
        version: 8, sprite,
        sources: { earth: { type: 'vector', url: `${origin}/planet` } },
        layers: [
          { id: 'background', type: 'background', paint: { 'background-color': path.endsWith('dark') ? '#111111' : '#eeeeee' } },
          { id: 'land', source: 'earth', 'source-layer': 'land', type: 'fill' },
        ],
      } });
    }
    if (path === '/planet') {
      counts.indexes++;
      return route.fulfill({ json: { tiles: [`${origin}/planet/fixture/{z}/{x}/{y}.pbf`], attribution: 'Local test tiles' } });
    }
    if (path.startsWith('/planet/fixture/')) {
      counts.tiles++;
      const status = await tileResponse(Number(path.split('/')[3]));
      // An empty protobuf is a valid vector tile with no features.
      return route.fulfill({ status, contentType: 'application/x-protobuf', body: Buffer.alloc(0) });
    }
    return route.abort();
  });
  await page.goto('/');
  const status = page.locator('.basemap-controls [role=status]');
  const localMap = page.locator('.maplibregl-ctrl-attrib').getByText('Natural Earth', { exact: true });
  await expect.poll(() => counts.tiles).toBeGreaterThan(0);
  return { status, localMap, counts, errors };
}

test('the opening view uses just its local world tile when external services are unreachable', async ({ page }) => {
  const localTiles: string[] = [];
  page.on('response', (response) => {
    const { pathname } = new URL(response.url());
    if (pathname.startsWith('/natural-earth/') && response.ok()) localTiles.push(pathname);
  });
  await page.route('https://**/*', (route) => route.abort());
  await page.goto('/');
  const status = page.locator('.basemap-controls [role=status]');
  await expect(status).toHaveText('离线底图');
  await expect(status).toHaveAttribute('title', /Natural Earth/);
  await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('Natural Earth');
  await expect.poll(() => localTiles).toEqual(['/natural-earth/2/3/1.pbf']);
});

test('keeps the local map during a slow tile load and reuses vector tiles across themes', async ({ page }) => {
  let release!: (status: number) => void;
  const pending = new Promise<number>((resolve) => { release = resolve; });
  const { status, localMap, counts, errors } = await mockBasemap(page, () => pending);
  await expect(status).toContainText('加载中');
  await expect(localMap).toBeVisible();
  await page.getByRole('button', { name: '包线图层', exact: true }).click();
  const basemap = page.getByLabel('地理底图');
  await expect(basemap).toBeEnabled();
  release(200);
  await expect(status).toHaveText('OSM底图');
  await expect(localMap).toHaveCount(0);
  const initialRequests = counts.tiles;
  const themes = counts.themes;
  await basemap.selectOption('dark');
  await expect.poll(() => counts.themes).toBeGreaterThan(themes);
  await expect(status).toHaveAttribute('title', '深色地理图');
  await expect(status).toHaveText('OSM底图');
  expect(counts.tiles).toBe(initialRequests);
  expect(counts.indexes).toBe(1);
  await basemap.selectOption('offline');
  await expect(status).toHaveText('离线底图');
  await expect(localMap).toBeVisible();
  expect(errors).toEqual([]);
});

test('a slow online sprite cannot block selecting a local map marker', async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const sprite = 'https://example.test/icons';
  await page.route(`${sprite}*`, async (route) => { await pending; await route.abort(); });
  const { localMap } = await mockBasemap(page, async () => { await pending; return 200; }, sprite);
  await expect(localMap).toBeVisible();
  const canvas = page.locator('.maplibregl-canvas');
  const bounds = (await canvas.boundingBox())!;
  // The northernmost local marker in the default opening view, relative to the map center.
  await canvas.click({ position: { x: bounds.width / 2 - 110, y: bounds.height / 2 - 50 } });
  await expect(page.getByRole('region', { name: '详情' })).toContainText('RED-EYE');
  release();
});

test('one online tile cannot uncover an otherwise incomplete viewport', async ({ page }) => {
  let release!: (status: number) => void;
  const pending = new Promise<number>((resolve) => { release = resolve; });
  let first = true;
  const { status, localMap, counts } = await mockBasemap(page, async () => {
    if (!first) return pending;
    first = false;
    return 200;
  });
  await expect.poll(() => counts.tiles).toBeGreaterThan(1);
  // Hold the neighbours back beyond the previous 500 ms partial-tile grace period.
  await page.waitForTimeout(1000);
  expect(await status.textContent()).toContain('加载中');
  await expect(localMap).toBeVisible();
  release(200);
  await expect(status).toHaveText('OSM底图');
  await expect(localMap).toHaveCount(0);
});

test('zooming reuses the local tile and shows coarser online tiles while details download', async ({ page }) => {
  const localTiles: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/natural-earth/')) localTiles.push(pathname);
  });
  let coarseReady!: (status: number) => void;
  let detailReady!: (status: number) => void;
  const coarse = new Promise<number>((resolve) => { coarseReady = resolve; });
  const detail = new Promise<number>((resolve) => { detailReady = resolve; });
  let openingZoom: number | undefined;
  let requestedDetail = false;
  const { status, localMap } = await mockBasemap(page, (zoom) => {
    openingZoom ??= zoom;
    if (zoom <= openingZoom) return coarse;
    requestedDetail = true;
    return detail;
  });
  await page.locator('.maplibregl-ctrl-zoom-in').click();
  await expect.poll(() => requestedDetail).toBe(true);
  coarseReady(200);
  await expect(status).toHaveText('OSM底图');
  await expect(localMap).toHaveCount(0);
  detailReady(200);
  expect(localTiles).toEqual(['/natural-earth/2/3/1.pbf']);
});

test('a deliberate drag hints at most two nearby tiles, respecting the data saver', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const hints: string[] = [];
  page.on('request', (request) => {
    if (request.headers()['sec-purpose'] === 'prefetch') hints.push(new URL(request.url()).pathname);
  });
  const { status, errors } = await mockBasemap(page, async () => 200);
  await expect(status).toHaveText('OSM底图');
  const drag = async (distance: number) => {
    await page.mouse.move(920, 345);
    await page.mouse.down();
    await page.mouse.move(920 - distance, 345, { steps: 8 });
    await page.mouse.up();
  };
  await drag(12);
  expect(hints).toEqual([]);
  await page.evaluate(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true }, configurable: true }));
  await drag(90);
  expect(hints).toEqual([]);
  await page.evaluate(() => Reflect.deleteProperty(navigator, 'connection'));
  await drag(150);
  await expect.poll(() => hints.length).toBe(2);
  expect(hints.every((url) => url.startsWith('/planet/fixture/'))).toBe(true);
  expect(new Set(hints).size).toBe(2);
  await expect(page.locator('link[rel=prefetch]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a failed tile source leaves the local map usable until a successful retry', async ({ page }) => {
  let response = 503;
  const { status, localMap, counts, errors } = await mockBasemap(page, async () => response);
  const retry = page.locator('.basemap-controls').getByRole('button', { name: '重试' });
  await expect(retry).toBeVisible();
  await expect(status).toHaveText('离线底图');
  await expect(localMap).toBeVisible();
  const failedRequests = counts.tiles;
  response = 200;
  await retry.click();
  await expect(status).toHaveText('OSM底图');
  await expect(localMap).toHaveCount(0);
  await expect(retry).toHaveCount(0);
  expect(counts.tiles).toBeGreaterThan(failedRequests);
  expect(errors).toEqual([]);
});
