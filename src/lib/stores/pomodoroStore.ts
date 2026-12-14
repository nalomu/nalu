import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { PomodoroFlowConfig, PomodoroState } from "$lib/types";
import { POMODORO_STATE_CHANGED_EVENT } from "$lib/utils/pomodoroEvents";
import { playAlertChime, stopAllAlertAudio } from "$lib/utils/alertSound";
import { useSettingsStore } from "$lib/stores/settingsStore";

const DURATIONS_KEY = "nalu-pomodoro-durations";
const FLOW_CONFIG_KEY = "nalu-pomodoro-flow-config";

const defaultState: PomodoroState = {
  is_running: false,
  is_break: false,
  is_long_break: false,
  remaining_seconds: 1500,
  work_duration: 1500,
  break_duration: 300,
  completed_count: 0,
  pending_transition: null,
  auto_start_countdown: null,
  waiting_seconds: 0,
};

export const defaultFlowConfig: PomodoroFlowConfig = {
  fullscreen_overlay: true,
  keep_overlay_during_break: true,
  auto_start_work: true,
  auto_start_work_delay: 10,
  periodic_reminder_enabled: true,
  periodic_reminder_interval: 60,
  tray_countdown: true,
  long_break_enabled: true,
  long_break_duration: 900,
};

export const usePomodoroStore = defineStore("pomodoro", () => {
  const state = ref<PomodoroState>({ ...defaultState });
  const flowConfig = ref<PomodoroFlowConfig>({ ...defaultFlowConfig });
  const workMinutes = ref(25);
  const breakMinutes = ref(5);
  const initialized = ref(false);

  let unlistenTick: UnlistenFn | undefined;
  let unlistenWorkEnd: UnlistenFn | undefined;
  let unlistenBreakEnd: UnlistenFn | undefined;
  let unlistenStateChanged: UnlistenFn | undefined;

  const minutes = computed(() => Math.floor(state.value.remaining_seconds / 60));
  const seconds = computed(() => state.value.remaining_seconds % 60);
  const formattedTime = computed(
    () => `${String(minutes.value).padStart(2, "0")}:${String(seconds.value).padStart(2, "0")}`,
  );
  const formattedWaitingTime = computed(() => {
    const total = state.value.waiting_seconds ?? 0;
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  });
  const currentDuration = computed(() => {
    if (state.value.is_break) {
      return state.value.is_long_break
        ? flowConfig.value.long_break_duration
        : state.value.break_duration;
    }
    return state.value.work_duration;
  });
  const progress = computed(() => {
    const duration = currentDuration.value;
    return duration ? Math.min(1, Math.max(0, 1 - state.value.remaining_seconds / duration)) : 0;
  });
  const progressPercent = computed(() => Math.round(progress.value * 100));
  const isActiveSession = computed(
    () =>
      state.value.is_running ||
      state.value.remaining_seconds < currentDuration.value ||
      Boolean(state.value.pending_transition),
  );

  function loadSavedDurations() {
    try {
      const saved = localStorage.getItem(DURATIONS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        workMinutes.value = Math.max(1, Number(parsed.work) || 25);
        breakMinutes.value = Math.max(1, Number(parsed.break) || 5);
      }
    } catch {}
  }

  function saveDurations() {
    try {
      localStorage.setItem(
        DURATIONS_KEY,
        JSON.stringify({ work: workMinutes.value, break: breakMinutes.value }),
      );
    } catch {}
  }

  function loadSavedFlowConfig() {
    try {
      const saved = localStorage.getItem(FLOW_CONFIG_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<PomodoroFlowConfig>;
        flowConfig.value = { ...defaultFlowConfig, ...parsed };
      }
    } catch {}
  }

  function saveFlowConfigLocal() {
    try {
      localStorage.setItem(FLOW_CONFIG_KEY, JSON.stringify(flowConfig.value));
    } catch {}
  }

  async function syncFlowConfigToBackend() {
    try {
      const synced = await invoke<PomodoroFlowConfig | null>("pomodoro_set_config", {
        config: flowConfig.value,
      });
      if (synced && typeof synced === "object") {
        flowConfig.value = { ...defaultFlowConfig, ...synced };
        saveFlowConfigLocal();
      }
    } catch {}
  }

  async function updateFlowConfig(patch: Partial<PomodoroFlowConfig>) {
    flowConfig.value = { ...flowConfig.value, ...patch };
    saveFlowConfigLocal();
    await syncFlowConfigToBackend();
  }

  async function refresh() {
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_get_state");
      if (next && typeof next === "object") {
        state.value = { ...defaultState, ...next };
      }
    } catch {}
  }

  async function init() {
    if (initialized.value) return;
    initialized.value = true;
    loadSavedDurations();
    loadSavedFlowConfig();
    await syncFlowConfigToBackend();
    await refresh();

    try {
      unlistenTick = await listen<number>("pomodoro-tick", ({ payload }) => {
        if (typeof payload === "number") {
          state.value.remaining_seconds = payload;
        }
      });
      unlistenWorkEnd = await listen<number>("pomodoro-work-end", () => {
        void refresh();
      });
      unlistenBreakEnd = await listen("pomodoro-break-end", () => {
        void refresh();
      });
      unlistenStateChanged = await listen<PomodoroState>(
        POMODORO_STATE_CHANGED_EVENT,
        ({ payload }) => {
          if (payload && typeof payload === "object") {
            state.value = { ...defaultState, ...payload };
          } else {
            void refresh();
          }
        },
      );
    } catch {}
  }

  function dispose() {
    unlistenTick?.();
    unlistenWorkEnd?.();
    unlistenBreakEnd?.();
    unlistenStateChanged?.();
    unlistenTick = undefined;
    unlistenWorkEnd = undefined;
    unlistenBreakEnd = undefined;
    unlistenStateChanged = undefined;
    initialized.value = false;
  }

  async function start(options?: { playCue?: boolean }) {
    const shouldPlayFocusCue =
      options?.playCue ??
      (!state.value.is_running &&
        !state.value.is_break &&
        state.value.remaining_seconds === state.value.work_duration &&
        state.value.pending_transition !== "break-end");

    stopAllAlertAudio("pomodoro-start");
    if (shouldPlayFocusCue) {
      let isMainWindow = true;
      try {
        isMainWindow = getCurrentWindow().label === "main";
      } catch {
        isMainWindow = true;
      }
      if (isMainWindow) {
        const settings = useSettingsStore();
        playAlertChime(settings.soundSettings.pomodoroStart, settings.soundSettings.volume);
      } else {
        void emit("pomodoro-play-focus-cue").catch(() => {});
      }
    }
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_start");
      if (next && typeof next === "object") {
        state.value = { ...defaultState, ...next };
      } else {
        await refresh();
      }
    } catch {}
  }

  async function pause() {
    stopAllAlertAudio("pomodoro-pause");
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_pause");
      if (next && typeof next === "object") state.value = { ...defaultState, ...next };
    } catch {}
  }

  async function toggle() {
    if (state.value.is_running) {
      await pause();
    } else {
      await start();
    }
  }

  async function reset() {
    stopAllAlertAudio("pomodoro-reset");
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_reset");
      if (next && typeof next === "object") state.value = { ...defaultState, ...next };
    } catch {}
  }

  async function skip() {
    stopAllAlertAudio("pomodoro-skip");
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_skip");
      if (next && typeof next === "object") state.value = { ...defaultState, ...next };
    } catch {}
  }

  async function snooze(minutes: number) {
    stopAllAlertAudio("pomodoro-snooze");
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_snooze", { minutes });
      if (next && typeof next === "object") state.value = { ...defaultState, ...next };
    } catch {}
  }

  async function dismissTransition() {
    stopAllAlertAudio("pomodoro-dismiss");
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_dismiss_transition");
      if (next && typeof next === "object") state.value = { ...defaultState, ...next };
    } catch {}
  }

  async function showOverlay() {
    try {
      await invoke("pomodoro_show_overlay");
    } catch {}
  }

  async function hideOverlay() {
    try {
      await invoke("pomodoro_hide_overlay");
    } catch {}
  }

  async function resetRounds() {
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_reset_rounds");
      if (next && typeof next === "object") state.value = { ...defaultState, ...next };
    } catch {}
  }

  async function setDuration(work = workMinutes.value, brk = breakMinutes.value) {
    workMinutes.value = Math.min(120, Math.max(1, Number(work) || 25));
    breakMinutes.value = Math.min(60, Math.max(1, Number(brk) || 5));
    saveDurations();
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_set_duration", {
        workMinutes: workMinutes.value,
        breakMinutes: breakMinutes.value,
      });
      if (next && typeof next === "object") state.value = { ...defaultState, ...next };
    } catch {}
  }

  return {
    state,
    flowConfig,
    workMinutes,
    breakMinutes,
    minutes,
    seconds,
    formattedTime,
    formattedWaitingTime,
    progress,
    progressPercent,
    isActiveSession,
    init,
    dispose,
    refresh,
    start,
    pause,
    toggle,
    reset,
    skip,
    snooze,
    dismissTransition,
    showOverlay,
    hideOverlay,
    resetRounds,
    setDuration,
    updateFlowConfig,
  };
});
