import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { usePomodoroStore, POMODORO_FLOW_CONFIG_KEY } from "$lib/stores/pomodoroStore";
import type { PomodoroState } from "$lib/types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
  emit: vi.fn(async () => {}),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: vi.fn(() => ({ label: "main" })),
}));
vi.mock("$lib/utils/alertSound", () => ({
  playAlertChime: vi.fn(),
  stopAllAlertAudio: vi.fn(),
}));

const idle = (): PomodoroState => ({
  is_running: false, is_break: false, is_long_break: false,
  remaining_seconds: 1500, work_duration: 1500, break_duration: 300,
  completed_count: 0, pending_transition: null, auto_start_countdown: null, waiting_seconds: 0,
});

describe("pomodoro startup preferences", () => {
  let backend: PomodoroState;
  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    backend = idle();
    vi.mocked(getCurrentWindow).mockReturnValue({ label: "main" } as ReturnType<typeof getCurrentWindow>);
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      const params = args as Record<string, unknown> | undefined;
      if (cmd === "pomodoro_set_config") return params?.config;
      if (cmd === "pomodoro_get_state") return { ...backend };
      if (cmd === "pomodoro_set_duration") {
        const active = backend.is_running || backend.pending_transition != null ||
          backend.remaining_seconds !== backend.work_duration;
        backend.work_duration = Number(params?.workMinutes) * 60;
        backend.break_duration = Number(params?.breakMinutes) * 60;
        if (!active || !params?.preserveProgress) backend.remaining_seconds = backend.work_duration;
        return { ...backend };
      }
      if (cmd === "pomodoro_start") {
        backend.is_running = true;
        return { ...backend };
      }
      return null;
    });
  });

  it.each([
    [{ fullscreen_overlay: false }, "off", false],
    [{ fullscreen_overlay: true }, "fullscreen", true],
    [{}, "fullscreen", true],
    [{ overlay_mode: "mini", fullscreen_overlay: false }, "mini", true],
    [{ overlay_mode: "off", fullscreen_overlay: true }, "off", false],
    [{ overlay_mode: "fullscreen", fullscreen_overlay: false }, "fullscreen", true],
  ])("normalizes persisted configuration %j to %s", async (raw, mode, legacy) => {
    localStorage.setItem(POMODORO_FLOW_CONFIG_KEY, JSON.stringify(raw));
    const store = usePomodoroStore();
    await store.init();
    expect(store.flowConfig.overlay_mode).toBe(mode);
    expect(store.flowConfig.fullscreen_overlay).toBe(legacy);
    expect(invoke).toHaveBeenCalledWith("pomodoro_set_config", {
      config: expect.objectContaining({ overlay_mode: mode, fullscreen_overlay: legacy }),
    });
    expect(JSON.parse(localStorage.getItem(POMODORO_FLOW_CONFIG_KEY)!)).toMatchObject({
      overlay_mode: mode, fullscreen_overlay: legacy,
    });
  });

  it("restores saved duration before dashboard refresh or starting from the topbar", async () => {
    localStorage.setItem("nalu-pomodoro-durations", '{"work":42,"break":8}');
    const store = usePomodoroStore();
    await Promise.all([store.init(), store.refresh(), store.init()]);
    expect(store.formattedTime).toBe("42:00");
    expect(store.state.break_duration).toBe(480);
    expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "pomodoro_set_duration")).toEqual([
      ["pomodoro_set_duration", { workMinutes: 42, breakMinutes: 8, preserveProgress: true }],
    ]);
    await store.start({ playCue: false });
    expect(store.isActiveSession).toBe(true);
    expect(store.formattedTime).toBe("42:00");
  });

  it("restores focus duration before enabling the daily schedule", async () => {
    localStorage.setItem("nalu-pomodoro-durations", '{"work":42,"break":8}');
    localStorage.setItem(POMODORO_FLOW_CONFIG_KEY, '{"daily_enabled":true}');
    await usePomodoroStore().init();
    const commands = vi.mocked(invoke).mock.calls.map(([cmd]) => cmd);
    expect(commands.indexOf("pomodoro_set_duration")).toBeGreaterThanOrEqual(0);
    expect(commands.indexOf("pomodoro_set_duration")).toBeLessThan(commands.indexOf("pomodoro_set_config"));
  });

  it("waits for restoration when start is clicked before initialization completes", async () => {
    localStorage.setItem("nalu-pomodoro-durations", '{"work":40,"break":9}');
    const store = usePomodoroStore();
    await Promise.all([store.init(), store.start({ playCue: false })]);
    expect(store.state.is_running).toBe(true);
    expect(store.formattedTime).toBe("40:00");
    const commands = vi.mocked(invoke).mock.calls.map(([cmd]) => cmd);
    expect(commands.indexOf("pomodoro_set_duration")).toBeLessThan(commands.indexOf("pomodoro_start"));
  });

  it("does not reset a paused countdown when restoring matching preferences", async () => {
    localStorage.setItem("nalu-pomodoro-durations", '{"work":42,"break":8}');
    backend = { ...idle(), work_duration: 2520, break_duration: 480, remaining_seconds: 1234 };
    const store = usePomodoroStore();
    await store.init();
    expect(store.formattedTime).toBe("20:34");
    expect(vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === "pomodoro_set_duration")).toBe(false);
  });

  it("updates the shared countdown immediately after a user changes durations", async () => {
    const store = usePomodoroStore();
    await store.init();
    await store.setDuration(35, 7);
    await store.refresh();
    expect(store.formattedTime).toBe("35:00");
    expect(store.state.break_duration).toBe(420);
    expect(JSON.parse(localStorage.getItem("nalu-pomodoro-durations")!)).toEqual({ work: 35, break: 7 });
  });

  it("does not restore durations from a secondary overlay window", async () => {
    localStorage.setItem("nalu-pomodoro-durations", '{"work":42,"break":8}');
    vi.mocked(getCurrentWindow).mockReturnValue({ label: "pomodoro-overlay" } as ReturnType<typeof getCurrentWindow>);
    const store = usePomodoroStore();
    await store.init();
    expect(store.formattedTime).toBe("25:00");
    expect(vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === "pomodoro_set_duration")).toBe(false);
    expect(vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === "pomodoro_set_config")).toBe(false);
  });
});
