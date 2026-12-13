import type { ObjectiveProgress, ScenarioObjective } from '../types/wargame';
import { domainLabels } from './labels';

export type VisibleObjectiveStatus = ObjectiveProgress[string] | 'unconfirmed';

export const objectiveStatusLabel: Record<VisibleObjectiveStatus, string> = {
  achieved: '已达成', failed: '未达成', pending: '进行中', unconfirmed: '待确认',
};

export function visibleObjectiveStatus(goal: ScenarioObjective, progress: ObjectiveProgress, reveal: boolean): VisibleObjectiveStatus {
  return !reveal && goal.type === 'control_area' ? 'unconfirmed' : progress[goal.id] ?? 'pending';
}

export function objectiveCondition(goal: ScenarioObjective, reveal: boolean): string {
  switch (goal.type) {
    case 'observe': return '本方需记录指定对象的接触。阅读报告本身不计分。';
    case 'withdraw': return goal.withdrawAreaPolygon
      ? '指定单位须在指定区域完成交接或撤离。仅安排任务或设定航点不算达成。'
      : '指定单位均须完成回收。';
    case 'preserve': return goal.preserveCapability ? '到达时限时，指定单位须全部保有任务能力。' : '到达时限时，指定单位须全部存续。';
    case 'control_area': {
      const domains = goal.controlDomains?.length ? goal.controlDomains.map((domain) => domainLabels[domain]).join('、') : '陆地、水面';
      const when = goal.holdDurationSec ? `有效占控时间须累计至 ${goal.holdDurationSec} 秒。` : '按时限结束时的占控状态判定。';
      return `计入${domains}单位。${when}${reveal ? '' : '结算前不显示实际控制状态。'}`;
    }
    case 'disable': return '所有指定对象均失去任务能力时达成。';
    case 'destroy': return '所有指定对象均被判定损失时达成。';
  }
}
