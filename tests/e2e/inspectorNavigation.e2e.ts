import { expect, test } from '@playwright/test';

for (const width of [1440, 390]) {
  test(`unit detail navigation opens a folded section and returns to the overview at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.route('https://tiles.openfreemap.org/**', route => route.abort());
    await page.goto('/');
    if (width < 900) await page.getByRole('button', { name: '详情', exact: true }).click();
    const panel = page.getByRole('region', { name: '详情' });
    const nav = panel.getByRole('navigation', { name: '详情分区' });
    const heading = panel.locator('summary').filter({ hasText: '运动与航路控制' });
    const motion = panel.getByText('运动与物理特征', { exact: true });
    await expect(motion).toBeVisible();
    await heading.click();
    await expect(motion).toBeHidden();
    await nav.getByRole('button', { name: '系统' }).click();
    await expect(panel.locator('summary').last()).toBeFocused();
    await expect(panel.locator('summary').last()).toBeInViewport();
    await expect(nav).toBeInViewport();
    await nav.getByRole('button', { name: '航路' }).press('Enter');
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    await expect(motion).toBeInViewport();
    await nav.getByRole('button', { name: '概览' }).click();
    await expect(panel.getByText('能力状态', { exact: true })).toBeInViewport();
    await expect(page.getByText('种子 20261028 · Tick 0', { exact: true })).toBeAttached();
  });
}
