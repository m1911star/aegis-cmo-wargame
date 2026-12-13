import { expect, test } from '@playwright/test';
import { INFORMATION_EXERCISE } from '../../src/scenarios/informationExercise';

test.beforeEach(async ({ page }) => {
  await page.route('https://tiles.openfreemap.org/**', route => route.abort());
  await page.goto('/');
});

test('reads a report, finishes the default Red exercise and compares the next run on the same seat', async ({ page }) => {
  test.setTimeout(135_000);
  const opening = page.getByRole('region', { name: '演练开局' });
  const result = page.getByRole('dialog', { name: '战后结算与评估' });
  const comparison = result.getByRole('region', { name: '同条件对比' });
  const start = page.getByText('种子 20261028 · Tick 0', { exact: true });
  await expect(start).toBeAttached();
  await opening.getByRole('button', { name: /查看接触/ }).click();
  await expect(page.getByRole('region', { name: '详情' })).toBeFocused();
  await expect(start).toBeAttached();
  await page.getByRole('button', { name: '60×', exact: true }).click();
  await expect(result).toContainText('主要目标未达成', { timeout: 55_000 });
  await expect(comparison).toHaveCount(0);
  await result.getByRole('button', { name: '同条件再试' }).click();
  await expect(start).toBeAttached();
  await expect(page.getByLabel('控制席位')).toHaveValue('RED');
  await expect(opening).toContainText('红方主要目标');
  const task = page.getByRole('region', { name: '演练任务', exact: true });
  await task.getByRole('button', { name: '安排任务' }).click();
  await task.getByLabel('指定单位').selectOption({ label: 'RED-ONE' });
  await task.getByRole('button', { name: '确认排程' }).click();
  await page.getByRole('button', { name: '60×', exact: true }).click();
  await expect(comparison).toBeVisible({ timeout: 55_000 });
  await expect(comparison).toContainText('取得演习标志船的接触');
  await expect(comparison).toContainText('让观察机抵达交接点');
  await expect(comparison.getByRole('row', { name: /取得演习标志船的接触/ })).toHaveAccessibleName(/未达成.*未达成/);
  await expect(comparison.getByRole('row', { name: /可选排程/ })).toHaveAccessibleName(/未安排.*已停止/);
  await result.getByRole('button', { name: /查看完整复盘/ }).click();
  await page.getByRole('dialog', { name: '战后复盘' }).getByRole('button', { name: '关闭', exact: true }).click();
  await expect(comparison).toBeVisible();
});

test('compares only consecutive attempts and discards a previous result on reset or seat change', async ({ page }) => {
  await page.getByRole('button', { name: '想定管理' }).click();
  const exercise = { ...INFORMATION_EXERCISE, victoryConditions: { ...INFORMATION_EXERCISE.victoryConditions!, durationSec: 5 } };
  await page.getByLabel('想定或重放 JSON').fill(JSON.stringify(exercise));
  await page.getByRole('button', { name: '校验并热加载此想定' }).click();
  const seat = page.getByLabel('控制席位');
  const finish = page.getByRole('button', { name: '+5秒' });
  const retry = page.getByRole('button', { name: '同条件再试' });
  const comparison = page.getByRole('region', { name: '同条件对比' });
  await seat.selectOption('BLUE');
  await finish.click();
  await retry.click();
  await finish.click();
  await expect(comparison).toContainText('让标志船抵达交接点');
  await expect(comparison).not.toContainText('取得演习标志船的接触');
  await retry.click();
  await seat.selectOption('RED');
  await finish.click();
  await expect(retry).toBeVisible();
  await expect(comparison).toHaveCount(0);
  await retry.click();
  await page.getByLabel('重置当前想定').click();
  await finish.click();
  await expect(retry).toBeVisible();
  await expect(comparison).toHaveCount(0);
});
