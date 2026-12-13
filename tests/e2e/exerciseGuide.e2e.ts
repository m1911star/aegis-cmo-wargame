import { expect, test } from '@playwright/test';
import { INFORMATION_EXERCISE } from '../../src/scenarios/informationExercise';

test.beforeEach(async ({ page }) => {
  await page.route('https://tiles.openfreemap.org/**', (route) => route.abort());
});

test('offers a learning path before the longer scenarios and keeps keyboard selection', async ({ page }) => {
  await page.goto('/');
  const picker = page.getByRole('button', { name: /选择战役想定.*有限信息演练/ });
  await picker.click();
  const menu = page.getByRole('listbox', { name: '选择战役想定' });
  const choices = menu.getByRole('option');
  await expect(choices.nth(0)).toHaveText('入门 · 有限信息演练 · 15 分钟');
  await expect(choices.nth(1)).toHaveText('教学 · 联合作战指挥基础演练 · 10 分钟');
  await expect(choices.nth(2)).toHaveText('进阶 · 雾湾接力 · 35 分钟');
  await menu.press('ArrowDown');
  await menu.press('Enter');
  await expect(page.getByLabel('选择战役想定')).toHaveValue('interactive_command_tutorial');
  await expect(page.getByRole('region', { name: '演练开局' })).toBeHidden();
});

test('shows the seat’s scoring rule and keeps optional scheduling out of other tabs', async ({ page }) => {
  await page.goto('/');
  const card = page.getByRole('region', { name: '演练开局' });
  const goals = page.getByRole('region', { name: '任务目标' });
  const schedule = page.getByRole('region', { name: '演练任务', exact: true });
  await expect(card).toContainText('阅读报告本身不计分');
  await card.getByRole('button', { name: '查看计分条件' }).press('Enter');
  await expect(goals).toBeFocused();
  await expect(goals).toContainText('主要目标 · 100 分 · 决定胜负');
  await expect(goals).toContainText('次要目标 · 40 分 · 额外加分');
  await expect(schedule).toContainText('可选 · 不计分');
  await page.getByLabel('控制席位').selectOption('BLUE');
  await expect(card).toContainText('让标志船抵达交接点');
  await expect(goals).toContainText('仅安排任务或设定航点不算达成');
  await expect(goals).not.toContainText('取得演习标志船的接触');

  await schedule.getByRole('button', { name: '安排任务' }).click();
  await schedule.getByLabel('结束（秒）').fill('12');
  for (const tab of [/情报\(/, '巡逻任务', '包线图层']) {
    await page.getByRole('button', { name: tab }).click();
    await expect(schedule).toBeHidden();
  }
  await expect(page.getByText('地图显示设置', { exact: true })).toBeVisible();
  await card.getByRole('button', { name: '排程', exact: true }).click();
  await expect(card).toContainText('可选 · 不计分');
  await card.getByRole('button', { name: '查看可选排程' }).click();
  await expect(schedule).toBeFocused();
  await expect(schedule.getByLabel('结束（秒）')).toHaveValue('12');
  await schedule.getByRole('button', { name: '确认排程' }).click();
  await expect(card).toContainText('演练任务进行中');
  await card.getByRole('button', { name: '进度', exact: true }).click();
  await expect(card).toContainText('主要目标 · 进行中');
  await expect(page.getByText('种子 20261028 · Tick 0', { exact: true })).toBeAttached();
});

test('skips and reopens on the same compact map and focuses each guide destination', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const map = page.locator('.maplibregl-canvas');
  const original = await map.elementHandle();
  const card = page.getByRole('region', { name: '演练开局' });
  const closeGuide = card.getByRole('button', { name: /跳过指引/ });
  await closeGuide.press('Enter');
  const reopen = page.getByRole('button', { name: '打开演练指引' });
  await expect(reopen).toBeFocused();
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await reopen.press('Enter');
  await expect(closeGuide).toBeFocused();

  const left = page.getByRole('button', { name: '编制', exact: true });
  await card.getByRole('button', { name: '查看计分条件' }).click();
  const objectives = page.getByRole('region', { name: '任务目标' });
  await expect(objectives).toBeFocused();
  await expect(objectives).toContainText('阅读报告本身不计分');
  await page.getByRole('button', { name: '包线图层' }).click();
  await left.click();

  await card.getByRole('button', { name: '报告', exact: true }).click();
  await card.getByRole('button', { name: /查看接触：SKUNK-303/ }).press('Enter');
  const details = page.getByRole('region', { name: '详情' });
  await expect(details).toBeFocused();
  await expect(details).toContainText('SKUNK-303');
  await expect(objectives).toBeHidden();
  await page.getByRole('button', { name: '返回演练指引' }).press('Enter');
  await expect(card.getByRole('button', { name: '报告', exact: true })).toBeFocused();
  await expect(card).toContainText('已选中这份报告');
  await card.getByRole('button', { name: '查看目标进度' }).click();
  await expect(objectives).toBeFocused();
  await page.getByRole('button', { name: '返回演练指引' }).click();
  await expect(card.getByRole('button', { name: '进度', exact: true })).toBeFocused();

  await card.getByRole('button', { name: '排程', exact: true }).click();
  await card.getByRole('button', { name: '查看可选排程' }).press('Enter');
  const task = page.getByRole('region', { name: '演练任务', exact: true });
  await expect(task).toBeFocused();
  await expect(task.getByRole('button', { name: '安排任务' })).toBeInViewport();
  await expect(details).toBeHidden();
  await left.click();
  await closeGuide.click();
  await page.getByRole('button', { name: '+5秒' }).click();
  await reopen.click();
  const guide = page.getByRole('region', { name: '演练指引' });
  await expect(guide.getByRole('button', { name: '进度', exact: true })).toHaveAttribute('aria-current', 'step');
  await guide.getByRole('button', { name: '查看目标进度' }).click();
  await expect(objectives).toBeFocused();
  expect(await map.evaluate((current, initial) => current === initial, original)).toBe(true);
});

test('keeps an unconfirmed schedule while returning to the compact guide and clears it on a new opening', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const opening = page.getByRole('region', { name: '演练开局' });
  const panel = page.getByRole('region', { name: '演练任务', exact: true });
  const roster = page.getByRole('button', { name: '编制', exact: true });
  await opening.getByRole('button', { name: '排程', exact: true }).click();
  await opening.getByRole('button', { name: '查看可选排程' }).click();
  await panel.getByRole('button', { name: '安排任务' }).click();
  await panel.getByLabel('指定单位').selectOption({ label: 'RED-ONE' });
  await panel.getByLabel('开始（秒）').fill('10');
  await panel.getByLabel('结束（秒）').fill('35');
  await page.getByRole('button', { name: '返回演练指引' }).click();
  await opening.getByRole('button', { name: '查看可选排程' }).click();
  await expect(panel.getByLabel('开始（秒）')).toHaveValue('10');
  await roster.click();
  await roster.click();
  await expect(panel.getByLabel('结束（秒）')).toHaveValue('35');
  await expect(panel.getByLabel('指定单位')).toHaveValue('exercise_red_ship');
  await roster.click();
  await page.getByText('更多工具', { exact: true }).click();
  await page.getByLabel('重置当前想定').click();
  await page.keyboard.press('Escape');
  await roster.click();
  await expect(panel.getByRole('button', { name: '安排任务' })).toBeVisible();
});

test('opens the full debrief only after the actual result', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '想定管理' }).click();
  const exercise = { ...INFORMATION_EXERCISE, victoryConditions: { ...INFORMATION_EXERCISE.victoryConditions!, durationSec: 5 } };
  await page.getByLabel('想定或重放 JSON').fill(JSON.stringify(exercise));
  await page.getByRole('button', { name: '校验并热加载此想定' }).click();
  const opening = page.getByRole('region', { name: '演练开局' });
  await opening.getByRole('button', { name: '复盘', exact: true }).click();
  await expect(opening.getByRole('button', { name: '打开完整复盘' })).toBeDisabled();
  await opening.getByRole('button', { name: /跳过指引/ }).click();
  await page.getByRole('button', { name: '+5秒' }).click();
  await page.getByRole('button', { name: '关闭终局结算' }).click();
  await page.getByRole('button', { name: '打开演练指引' }).click();
  const guide = page.getByRole('region', { name: '演练指引' });
  await expect(guide).toContainText('本局已结束，可以复盘');
  await guide.getByRole('button', { name: '进度', exact: true }).click();
  await expect(guide).toContainText('主要目标 · 未达成');
  await guide.getByRole('button', { name: '复盘', exact: true }).click();
  await guide.getByRole('button', { name: '打开完整复盘' }).click();
  await expect(page.getByRole('dialog', { name: '战后复盘' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(guide.getByRole('button', { name: '打开完整复盘' })).toBeFocused();
});
