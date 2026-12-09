import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { PomodoroState } from "$lib/types";
import { POMODORO_STATE_CHANGED_EVENT } from "$lib/utils/pomodoroEvents";

const DURATIONS_KEY = "nalu-pomodoro-durations";

const defaultState: PomodoroState = {
  is_running: false,
  is_break: false,
  remaining_seconds: 1500,
  work_duration: 1500,
  break_duration: 300,
  completed_count: 0,
};

export const usePomodoroStore = defineStore("pomodoro", () => {
  const state = ref<PomodoroState>({ ...defaultState });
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
  const currentDuration = computed(() =>
    state.value.is_break ? state.value.break_duration : state.value.work_duration,
  );
  const progress = computed(() => {
    const duration = currentDuration.value;
    return duration ? Math.min(1, Math.max(0, 1 - state.value.remaining_seconds / duration)) : 0;
  });
  const progressPercent = computed(() => Math.round(progress.value * 100));
  const isActiveSession = computed(
    () => state.value.is_running || state.value.remaining_seconds < currentDuration.value,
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

  async function refresh() {
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_get_state");
      if (next && typeof next === "object") {
        state.value = next;
      }
    } catch {}
  }

  async function init() {
    if (initialized.value) return;
    initialized.value = true;
    loadSavedDurations();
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
            state.value = payload;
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

  async function start() {
    try {
      await invoke("pomodoro_start");
      await refresh();
    } catch {}
  }

  async function pause() {
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_pause");
      if (next && typeof next === "object") state.value = next;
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
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_reset");
      if (next && typeof next === "object") state.value = next;
    } catch {}
  }

  async function skip() {
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_skip");
      if (next && typeof next === "object") state.value = next;
    } catch {}
  }

  async function resetRounds() {
    try {
      const next = await invoke<PomodoroState | null>("pomodoro_reset_rounds");
      if (next && typeof next === "object") state.value = next;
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
      if (next && typeof next === "object") state.value = next;
    } catch {}
  }

  return {
    state,
    workMinutes,
    breakMinutes,
    minutes,
    seconds,
    formattedTime,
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
    resetRounds,
    setDuration,
  };
});
