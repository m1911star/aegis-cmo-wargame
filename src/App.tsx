import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { shallow } from 'zustand/shallow';
import { useWargameStore, type WargameStoreState } from './store/useWargameStore';
import { runSimulationBatch, selectSimulationSession } from './store/simulationBatch';
import { emitActionFeedback } from './store/actionFeedbackBus';
import { INFORMATION_EXERCISE } from './scenarios/informationExercise';
import { FIXED_DT_SEC } from './engine/determinism';
import { TopCommandHeader } from './components/TopCommandHeader';
import { LeftOrbatMissionSidebar, type SidebarTab } from './components/LeftOrbatMissionSidebar';
import { RightUnitTelemetryInspector } from './components/RightUnitTelemetryInspector';
import { BottomCombatLogDock } from './components/BottomCombatLogDock';
import { TacticalModals } from './components/TacticalModals';
import { TacticalMapCanvas } from './map/TacticalMapCanvas';
import { RiskEngagementDialog } from './components/FireControlDiagnostics';
import { TutorialChecklistOverlay } from './components/TutorialChecklistOverlay';
import { FirstExerciseCard, type GuidePage, type GuidePanel } from './components/FirstExerciseCard';
import { ActionFeedbackToast } from './components/ActionFeedbackToast';
import { ReplayPlayerBar } from './components/ReplayPlayerBar';
import { BattleResultOverlay, type ExerciseAttempt } from './components/modals/BattleResultOverlay';
import { DraggableTacviewViewport } from './components/tacview/DraggableTacviewViewport';

const NARROW_WORKSPACE = '(max-width: 900px)';
const isNarrowWorkspace = () => window.matchMedia(NARROW_WORKSPACE).matches;

type WorkspacePanels = { order: boolean; inspector: boolean };
const MAP_ONLY_PANELS: WorkspacePanels = { order: false, inspector: false };
const initialPanels = (): WorkspacePanels => {
  const wide = !isNarrowWorkspace();
  return { order: wide, inspector: wide };
};

const isCompactRouteEditor = (s: WargameStoreState) => isNarrowWorkspace() && s.interactionMode === 'plot_waypoint';

const retryContext = (s: WargameStoreState) => [selectSimulationSession(s), s.playerSide, s.playMode, s.catalog] as const;

const hasExerciseGuide = (s: WargameStoreState) => s.currentScenario.id === INFORMATION_EXERCISE.id &&
  s.playMode === 'command' && !s.campaignState && !s.campaignStageStart && !s.replayPlayer;
const isExerciseOpening = (s: WargameStoreState) => hasExerciseGuide(s) &&
  s.tick === 0 && s.timeScale === 0 && s.pendingSimSeconds === 0 && !s.battleResult;

export default function App() {
  const [panels, setPanels] = useState(initialPanels);
  const [compact, setCompact] = useState(isNarrowWorkspace);
  const [debriefDismissed, setDebriefDismissed] = useState(false);
  const [retry, setRetry] = useState<{ context: ReturnType<typeof retryContext>; previous: ExerciseAttempt }>();
  const matchesRetry = useWargameStore((s) => !retry || !!s.replayPlayer || shallow(retry.context, retryContext(s)));
  const [guidePage, setGuidePage] = useState<GuidePage>('auto');
  const [activeTab, setActiveTab] = useState<SidebarTab>('orbat');
  const [objectivesExpanded, setObjectivesExpanded] = useState(false);
  const inspectorRef = useRef<HTMLDivElement>(null);
  const focusInspector = useRef(false);
  const restorePlotFocus = useRef(false);

  const battleResult = useWargameStore((s) => s.battleResult);
  const modalOpen = useWargameStore((s) => s.activeModal !== 'none');
  const replayPlayer = useWargameStore((s) => s.replayPlayer);
  const plottingRoute = useWargameStore((s) => s.interactionMode === 'plot_waypoint');
  const compactRouteEditor = compact && plottingRoute;
  // Temporarily reveal the map without changing the user's drawer layout or unit selection.
  const visiblePanels = compactRouteEditor ? MAP_ONLY_PANELS : panels;
  const exerciseGuide = useWargameStore((s) => hasExerciseGuide(s) && s.interactionMode === 'select');
  const opening = useWargameStore(isExerciseOpening);

  useEffect(() => { void useWargameStore.getState().refreshAutosaveAvailability(); }, []);

  useEffect(() => {
    if (!matchesRetry) setRetry(undefined);
  }, [matchesRetry]);

  useEffect(() => {
    if (!battleResult) setDebriefDismissed(false);
  }, [battleResult]);

  useEffect(() => {
    const narrow = window.matchMedia(NARROW_WORKSPACE);
    const onResize = () => {
      setCompact(narrow.matches);
      if (narrow.matches) setPanels((current) => current.inspector ? { order: false, inspector: true } : current);
    };
    narrow.addEventListener('change', onResize);
    return () => narrow.removeEventListener('change', onResize);
  }, []);

  const openInspector = useCallback(() => {
    setPanels((current) => ({ order: !isNarrowWorkspace() && current.order, inspector: true }));
  }, []);

  const openFocusedInspector = useCallback(() => {
    focusInspector.current = true;
    openInspector();
  }, [openInspector]);

  useEffect(() => useWargameStore.subscribe(
    (s) => [s.selectedContactId ?? s.selectedUnitId, s.playerSide] as const,
    ([selection, side], [, previousSide]) => {
      if (side !== previousSide && isExerciseOpening(useWargameStore.getState())) {
        setGuidePage((page) => page === 'closed' ? page : 'auto');
        if (isNarrowWorkspace()) {
          setPanels(initialPanels());
          return;
        }
      }
      if (selection) openInspector();
    },
    { equalityFn: shallow },
  ), [openInspector]);

  useEffect(() => {
    if (compactRouteEditor) {
      restorePlotFocus.current = panels.inspector;
      return;
    }
    if (visiblePanels.inspector && (focusInspector.current || restorePlotFocus.current)) {
      focusInspector.current = false;
      inspectorRef.current?.focus({ preventScroll: true });
    }
    restorePlotFocus.current = false;
  }, [panels, visiblePanels, compactRouteEditor]);

  useEffect(() => useWargameStore.subscribe(
    (s) => s.currentScenario,
    () => { setPanels(initialPanels()); setGuidePage('auto'); }
  ), []);

  const timeScale = useWargameStore((s) => s.timeScale);
  const stepSingleTick = useWargameStore((s) => s.stepSingleTick);

  // --------------------------------------------------------------------------
  // 1. 半实时 (RTwP) 主推演时钟循环
  // --------------------------------------------------------------------------
  useEffect(() => {
    if (timeScale === 0) return;

    let last = performance.now();
    let backlog = 0;
    let workerBusy = false;
    let cancelled = false;
    let clockGeneration = 0;
    // Discard time from a different session or pause, even if React batches a pause/resume.
    const unsubscribe = useWargameStore.subscribe(
      (s) => [selectSimulationSession(s), s.timeScale, s.replayPlayer !== null] as const,
      () => { backlog = 0; last = performance.now(); clockGeneration++; },
      { equalityFn: shallow },
    );
    // Speed changes the time budget, never the engine's atomic step. Keep lag rather than skip ticks.
    const timer = window.setInterval(() => {
      const s = useWargameStore.getState();
      if (s.timeScale !== timeScale || s.battleResult || s.replayPlayer) return;
      const now = performance.now();
      backlog += (now - last) * timeScale / 1000;
      last = now;
      if (timeScale >= 15 && typeof Worker !== 'undefined') {
        if (workerBusy) return;
        const budget = Math.min(15, backlog);
        if (budget + s.pendingSimSeconds + 1e-9 < FIXED_DT_SEC) return;
        workerBusy = true;
        const generation = clockGeneration;
        const isLoopActive = () => !cancelled && clockGeneration === generation;
        void runSimulationBatch(s, budget, isLoopActive)
          .then((applied) => {
            if (applied && isLoopActive()) backlog = Math.max(0, backlog - budget);
          })
          .catch((error: unknown) => {
            if (isLoopActive()) {
              useWargameStore.getState().setTimeScale(0);
              emitActionFeedback('error', `推演已暂停：${error instanceof Error ? error.message : '无法推进当前状态'}`);
            }
          })
          .finally(() => {
            workerBusy = false;
          });
        return;
      }
      const budget = Math.min(15, backlog);
      backlog -= budget;
      stepSingleTick(budget);
    }, 100);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      unsubscribe();
    };
  }, [timeScale, stepSingleTick]);

  const toggleMapOnly = useCallback(() => {
    if (isCompactRouteEditor(useWargameStore.getState())) return;
    setPanels((current) => {
      const show = !current.order && !current.inspector;
      return { order: show, inspector: show && !isNarrowWorkspace() };
    });
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target instanceof Element ? e.target : null;
      const state = useWargameStore.getState();
      if (state.activeModal !== 'none' || target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'KeyM') {
        e.preventDefault();
        if (!e.repeat) toggleMapOnly();
        return;
      }
      if (e.altKey || e.ctrlKey || e.metaKey || e.key === 'Tab') return;

      if (e.code === 'Space') {
        // Let focused UI controls keep their native keyboard activation.
        if (target?.closest('button, summary')) return;
        e.preventDefault();
        state.setTimeScale(state.timeScale === 0 ? 5 : 0);
      } else if (e.key === 'F3') {
        e.preventDefault();
        if (state.selectedUnitId) {
          state.setInteractionMode(
            state.interactionMode === 'plot_waypoint'
              ? 'select'
              : 'plot_waypoint'
          );
        }
      } else if (e.key === 'F1') {
        e.preventDefault();
        if (state.selectedUnitId) {
          state.startManualEngage(undefined, 2);
        }
      } else if (e.key === 'F9') {
        e.preventDefault();
        if (state.selectedUnitIds.length > 1) {
          const primary = state.units[state.selectedUnitId ?? state.selectedUnitIds[0]];
          if (primary) {
            state.batchUpdateUnitDoctrine(state.selectedUnitIds, {
              emconRadar: !primary.doctrine.emconRadar,
            });
          }
        } else if (state.selectedUnitId) {
          const u = state.units[state.selectedUnitId];
          if (u) {
            state.updateUnitDoctrine(u.id, {
              emconRadar: !u.doctrine.emconRadar,
            });
          }
        }
      } else if (e.key === 'F4') {
        e.preventDefault();
        state.toggleTacview3d();
      } else if (e.key === 'Escape') {
        if (state.interactionMode === 'draw_polygon') {
          state.cancelPolygonDraw();
        } else if (state.interactionMode !== 'select') {
          state.setInteractionMode('select');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleMapOnly]);

  const toggleLeft = useCallback(() => {
    setPanels(({ order, inspector }) => ({ order: !order, inspector: (order || !isNarrowWorkspace()) && inspector }));
  }, []);

  const toggleRight = useCallback(() => {
    setPanels(({ order, inspector }) => ({ order: (inspector || !isNarrowWorkspace()) && order, inspector: !inspector }));
  }, []);

  const backToGuide = compact && exerciseGuide && guidePage !== 'closed' && (opening || guidePage !== 'auto') && (
    <button className="guide-return" type="button" onClick={() => {
      flushSync(() => setPanels(MAP_ONLY_PANELS));
      document.querySelector<HTMLButtonElement>('.exercise-step-nav [aria-current="step"]')?.focus();
    }}>返回演练指引</button>
  );

  const openGuidePanel = (panel: GuidePanel) => {
    flushSync(() => {
      if (panel === 'exercise-scheduling') setActiveTab('orbat');
      else setObjectivesExpanded(true);
      setPanels(({ inspector }) => ({ order: true, inspector: !isNarrowWorkspace() && inspector }));
    });
    document.getElementById(panel)?.focus();
  };

  return (
    <div className="app-shell bg-[#050811] text-slate-100 select-none">
      {/* 顶栏：半实时推演时钟、想定切换、视角迷雾与工具入口 */}
      <TopCommandHeader
        leftOpen={visiblePanels.order}
        rightOpen={visiblePanels.inspector}
        compact={compact}
        panelsLocked={compactRouteEditor}
        onToggleLeft={toggleLeft}
        onToggleRight={toggleRight}
        onToggleMapOnly={toggleMapOnly}
      />
      <ReplayPlayerBar />

      {/* 中间主体区：100%全屏 WebGL 态势地图为底，左右侧栏以半透明悬浮抽屉展开 */}
      <div className="workspace">
        <div id="order-panel" className="workspace-pane order-pane" hidden={!visiblePanels.order}>
          <LeftOrbatMissionSidebar open={visiblePanels.order} onUnitDetails={openFocusedInspector}
            {...{ activeTab, setActiveTab, objectivesExpanded, setObjectivesExpanded }} />
          {visiblePanels.order && backToGuide}
        </div>
        <main className="workspace-map-stage" data-left-open={visiblePanels.order} data-right-open={visiblePanels.inspector}>
          <TacticalMapCanvas leftOpen={visiblePanels.order} rightOpen={visiblePanels.inspector} compact={compact} />
          <TutorialChecklistOverlay leftOpen={visiblePanels.order} />
          {exerciseGuide && !(compact && (panels.order || panels.inspector)) && (
            <FirstExerciseCard page={guidePage} opening={opening} onNavigate={setGuidePage}
              onPanel={openGuidePanel} onContactOpened={openFocusedInspector} />
          )}
        </main>
        <div
          ref={inspectorRef}
          id="inspector-panel"
          role="region"
          aria-label="详情"
          tabIndex={-1}
          className="workspace-pane inspector-pane"
          hidden={!visiblePanels.inspector}
        >
          <RightUnitTelemetryInspector open={visiblePanels.inspector} />
          {visiblePanels.inspector && backToGuide}
        </div>
      </div>
      <DraggableTacviewViewport />

      {/* 底栏：可折叠 C4ISR 实时战报事件流与战损积分大盘 */}
      <BottomCombatLogDock />

      {/* 模态框：战役简报、装备数据库、实时兵力投放、想定 JSON 序列化 */}
      <TacticalModals />
      {battleResult && !replayPlayer && !modalOpen && !debriefDismissed && (
        <BattleResultOverlay
          previousAttempt={matchesRetry ? retry?.previous : undefined}
          onRetry={(previous) => setRetry({ context: retryContext(useWargameStore.getState()), previous })}
          onDismiss={() => setDebriefDismissed(true)}
        />
      )}
      <ActionFeedbackToast />
      <RiskEngagementDialog />
    </div>
  );
}
