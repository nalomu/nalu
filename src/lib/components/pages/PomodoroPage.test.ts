import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/vue";
import { createPinia } from "pinia";
import { POMODORO_FLOW_CONFIG_KEY } from "$lib/stores/pomodoroStore";
import PomodoroPage from "./PomodoroPage.vue";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(), emit: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ label: "main" }) }));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it("keeps daily scheduling opt-in and saves only valid time slots", async () => {
  localStorage.setItem(POMODORO_FLOW_CONFIG_KEY, JSON.stringify({ muted: true }));
  const view = render(PomodoroPage, { global: { plugins: [createPinia()] } });
  const toggle = view.getByRole("switch", { name: "每天自动启用" });
  const inputs = Array.from(view.container.querySelectorAll<HTMLInputElement>('input[type="time"]'));
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect(inputs.map((input) => input.value)).toEqual(["09:00", "12:00", "14:00", "18:00"]);
  await fireEvent.update(inputs[1], "14:30");
  expect(view.getByText("保存").hasAttribute("disabled")).toBe(true);
  await fireEvent.update(inputs[1], "11:45");
  await fireEvent.click(view.getByText("保存"));
  await fireEvent.click(toggle);
  await waitFor(() => expect(JSON.parse(localStorage.getItem(POMODORO_FLOW_CONFIG_KEY)!)).toMatchObject({
    daily_enabled: true,
    daily_times: [540, 705, 840, 1080],
    muted: true,
  }));
});
