import { useRef } from 'react';
import { flushSync } from 'react-dom';
import { ArrowUpRight, BookOpen, X } from 'lucide-react';
import { exerciseTaskOffer } from '../scenarios/informationExercise';
import { useWargameStore } from '../store/useWargameStore';
import type { ScenarioObjective, SideId, TacticalContact } from '../types/wargame';
import { exerciseTaskPhase } from '../ui/exerciseTask';
import { classificationLabels, perspectiveLabels } from '../ui/labels';
import { objectiveCondition, objectiveStatusLabel, visibleObjectiveStatus } from '../ui/objectivePresentation';

type ExerciseContact = Pick<TacticalContact, 'id' | 'displayName' | 'classification' | 'uncertaintyRadiusKm' | 'estimatedPosition'>;
const stepOrder = ['goal', 'report', 'progress', 'review', 'schedule'] as const;
type StepId = typeof stepOrder[number];
export type GuidePage = StepId | 'auto' | 'closed';
export type GuidePanel = 'battle-objectives' | 'exercise-scheduling';

type GuideStep = {
  label: string;
  context: string;
  title: string;
  detail: string;
};

function seatReport(playerSide: SideId, contacts: Readonly<Record<string, TacticalContact>>, selectedId?: string | null): ExerciseContact | undefined {
  const selected = selectedId ? contacts[selectedId] : undefined;
  const contact = selected?.observerSide === playerSide ? selected : Object.values(contacts).find((c) => c.observerSide === playerSide);
  if (!contact) return;
  const { id, displayName, classification, uncertaintyRadiusKm, estimatedPosition } = contact;
  return { id, displayName, classification, uncertaintyRadiusKm, estimatedPosition: [...estimatedPosition] };
}

export function projectFirstExerciseCard(
  playerSide: SideId,
  objectives: readonly ScenarioObjective[],
  contacts: Readonly<Record<string, TacticalContact>>,
  selectedContactId?: string | null,
) {
  const goal = objectives.find((o) => o.side === playerSide && o.required);
  if (!goal) return null;
  const contact = seatReport(playerSide, contacts, selectedContactId);
  return contact ? { primaryGoal: goal.title, contact } : { primaryGoal: goal.title };
}

type GuideProps = {
  page: GuidePage;
  opening: boolean;
  onNavigate: (page: GuidePage) => void;
  onPanel: (panel: GuidePanel) => void;
  onContactOpened: () => void;
};

export function FirstExerciseCard({ page, opening, onNavigate, ...actions }: GuideProps) {
  const toggleRef = useRef<HTMLButtonElement>(null);
  const ended = useWargameStore((s) => !!s.battleResult);
  const toggleGuide = (next: GuidePage) => {
    flushSync(() => onNavigate(next));
    toggleRef.current?.focus({ preventScroll: true });
  };
  if (page === 'closed' || (page === 'auto' && !opening)) return (
    <button className="first-exercise-launcher toolbar-button" type="button" ref={toggleRef}
      onClick={() => toggleGuide(ended ? 'review' : opening ? 'goal' : 'progress')}>
      <BookOpen aria-hidden="true" /> 打开演练指引
    </button>
  );
  return (
    <section className="first-exercise-card tactical-panel" aria-labelledby="first-exercise-heading">
      <div className="flex items-center justify-between gap-2">
        <h2 id="first-exercise-heading" className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          <BookOpen className="size-4 text-sky-300" aria-hidden="true" />{opening ? '演练开局' : '演练指引'}
        </h2>
        <button type="button" ref={toggleRef} className="toolbar-button toolbar-button-subtle" aria-label={opening ? '关闭开局卡，跳过指引' : '收起指引'}
          onClick={() => toggleGuide('closed')}>
          {opening ? '跳过指引' : '收起指引'} <X aria-hidden="true" />
        </button>
      </div>
      <GuideContents stepId={page === 'auto' ? 'goal' : page} opening={opening} ended={ended} onNavigate={onNavigate} {...actions} />
    </section>
  );
}

function GuideContents({ stepId, opening, ended, onNavigate, onPanel, onContactOpened }: Omit<GuideProps, 'page'> & {
  stepId: StepId; ended: boolean;
}) {
  const playerSide = useWargameStore((s) => s.playerSide);
  const scenario = useWargameStore((s) => s.currentScenario);
  const objectives = useWargameStore((s) => s.objectives);
  const contacts = useWargameStore((s) => s.contacts);
  const selectedContactId = useWargameStore((s) => s.selectedContactId);
  const task = useWargameStore((s) => s.exerciseTask?.criterion.side === s.playerSide ? s.exerciseTask : undefined);
  const goal = objectives.find((o) => o.side === playerSide && o.required);
  const status = useWargameStore((s) => goal && visibleObjectiveStatus(goal, s.objectiveProgress, ended));
  const summary = projectFirstExerciseCard(playerSide, objectives, contacts, selectedContactId);
  if (!goal || !status || !summary) return <p>本席位没有主要目标。</p>;

  const { contact, primaryGoal } = summary;
  const scheduling = !!exerciseTaskOffer(scenario, playerSide, objectives) && (!ended || !!task);
  const steps: Record<StepId, GuideStep> = {
    goal: { label: '目标', context: `${perspectiveLabels[playerSide]}主要目标`, title: primaryGoal, detail: objectiveCondition(goal, ended) },
    report: { label: '报告', context: '本方情报', title: !contact ? '暂无情报' : contact.id === selectedContactId ? '已选中这份报告' : '读一份已有报告',
      detail: contact ? '在「详情」查看分类和定位误差。报告里的位置是估计值。看完可到「进度」核对目标。' : '目前没有本方报告。可以先看目标进度。' },
    schedule: { label: '排程', context: '可选 · 不计分', title: task ? `演练任务${exerciseTaskPhase[task.phase]}` : scheduling ? '要单独记录一次任务吗？' : '当前没有可选排程',
      detail: '排程只记录任务窗口内的报告或回执。不安排任务，主要目标也照常判定。' },
    progress: { label: '进度', context: `主要目标 · ${objectiveStatusLabel[status]}`, title: primaryGoal,
      detail: ended ? '展开明细，对照主要目标与次要目标的结果。' : status === 'achieved'
        ? '主要目标已达成。可展开明细查看次要目标，演练结束后再复盘。'
        : '点「查看完整简报」了解本席位的操作。用顶栏的单步按钮推进 5 秒，随时查看目标进度。' },
    review: { label: '复盘', context: '演练结算', title: ended ? '本局已结束，可以复盘' : '演练结束后开放复盘',
      detail: ended ? '对照结算依据和上局结果，看看这次选择改变了什么。' : '可随时暂停。选择「同条件再试」会保留席位与开局，下一局结束后可对比结果。' },
  };
  const step = steps[stepId];
  const viewedReport = stepId === 'report' && contact && selectedContactId === contact.id;
  return <>
    <nav aria-label="指引步骤" className="exercise-step-nav">
      {stepOrder.map((id, index) => <button key={id} type="button" onClick={() => onNavigate(opening && id === 'goal' ? 'auto' : id)} aria-current={id === stepId ? 'step' : undefined}>
        <span aria-hidden="true">{id === 'schedule' ? '可选' : index + 1}</span> {steps[id].label}
      </button>)}
    </nav>
    <div className="exercise-guide-copy">
      <p className="text-[11px] font-medium text-sky-200">{step.context}</p>
      <p className="text-sm font-semibold text-slate-100">{step.title}</p>
      <p className="text-slate-300">{step.detail}</p>
    </div>
    {(stepId === 'report' || (opening && stepId === 'goal')) && (contact ? (
      <button type="button" aria-controls="inspector-panel" aria-label={`查看接触：${contact.displayName}`}
        aria-describedby="first-exercise-contact-estimate" className="exercise-report-link"
        onClick={() => {
          const { selectContact, flyToPosition } = useWargameStore.getState();
          selectContact(contact.id);
          flyToPosition(contact.estimatedPosition);
          onNavigate('report');
          onContactOpened();
        }}>
        <span className="min-w-0 wrap-anywhere">
          <span className="block font-medium">{contact.displayName}</span>
          <span id="first-exercise-contact-estimate" className="block text-[11px] text-amber-200/85">
            {classificationLabels[contact.classification]} · 定位误差 {contact.uncertaintyRadiusKm} km
          </span>
        </span>
        <span className="shrink-0">查看接触</span>
      </button>
    ) : stepId === 'goal' && <p className="text-slate-400">暂无情报</p>)}
    <div className="exercise-guide-actions">
      {(stepId === 'goal' || stepId === 'progress' || (stepId === 'report' && (!contact || viewedReport))) && <button type="button" aria-controls="battle-objectives" className="toolbar-button" onClick={() => {
        if (stepId === 'report') onNavigate('progress');
        onPanel('battle-objectives');
      }}>
        {stepId === 'goal' ? '查看计分条件' : '查看目标进度'} <ArrowUpRight aria-hidden="true" />
      </button>}
      {stepId === 'schedule' && scheduling && <button type="button" aria-controls="exercise-scheduling" className="toolbar-button" onClick={() => onPanel('exercise-scheduling')}>
        查看可选排程 <ArrowUpRight aria-hidden="true" />
      </button>}
      {stepId === 'review' && <button type="button" disabled={!ended} className="toolbar-button" onClick={() => useWargameStore.getState().setActiveModal('aar')}>打开完整复盘</button>}
      {(opening || (!ended && stepId === 'progress')) && (
        <button type="button" className="toolbar-button" onClick={() => useWargameStore.getState().setActiveModal('briefing')}>查看完整简报</button>
      )}
      {opening && (
        <button type="button" className="toolbar-button guide-play" onClick={() => { onNavigate('auto'); useWargameStore.getState().setTimeScale(5); }}>以 5× 开始</button>
      )}
    </div>
  </>;
}
