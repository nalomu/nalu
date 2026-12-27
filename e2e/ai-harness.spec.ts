import { test, expect } from "@playwright/test";

const tauriMock = `
  window.__TAURI_INTERNALS__ = {
    invoke: async (cmd, args) => {
      if (cmd === "runtime_platform") return window.__NALU_RUNTIME_PLATFORM__ || "desktop";
      if (cmd === "get_tasks") return [];
      const notes = [{ id: "note-1", title: "移动笔记", content: "手机端编辑内容", tags: "mobile", note_type: "memo" }];
      if (cmd === "get_notes") return notes;
      if (cmd === "get_note_overview") return { total: notes.length, recent: notes };
      if (cmd === "get_clipboard_history") return [];
      if (cmd === "get_alarms") return [];
      if (cmd === "pomodoro_get_state") return {
        is_running: false, is_break: false,
        remaining_seconds: 1500, work_duration: 1500,
        break_duration: 300, completed_count: 0,
      };
      if (cmd === "get_schedules") return [];
      if (cmd === "pomodoro_set_duration") return {
        is_running: false, is_break: false,
        remaining_seconds: (args?.workMinutes || 25) * 60,
        work_duration: (args?.workMinutes || 25) * 60,
        break_duration: (args?.breakMinutes || 5) * 60,
        completed_count: 0,
      };
      return null;
    },
    transformCallback: (cb) => cb,
  };
  window.__TAURI__ = {
    event: { listen: async () => () => {}, emit: async () => {} },
    window: { getCurrentWindow: () => ({ hide: async () => {}, show: async () => {}, isVisible: async () => true }) },
    core: { invoke: window.__TAURI_INTERNALS__.invoke },
  };
`;


test.describe('AI continuous actions and AskUser', () => {
  for (const surface of ['page', 'widget', 'mobile']) {
    test(`${surface}: query, AskUser, delete and summary`, async ({ page }) => {
      const compact = surface === 'widget'
      if (surface === 'mobile') {
        await page.setViewportSize({ width: 390, height: 844 })
        await page.addInitScript(() => { window.__NALU_RUNTIME_PLATFORM__ = 'android' })
      }
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
      await page.addInitScript(tauriMock)
      await page.addInitScript(() => {
        localStorage.setItem('nalu-ai-config', JSON.stringify({ api_key: 'mock-key' }))
        const original = (window as any).__TAURI_INTERNALS__.invoke
        let round = 0
        ;(window as any).__aiCalls = []
        ;(window as any).__TAURI_INTERNALS__.invoke = async (command: string, args: any) => {
          if (command === 'ai_chat') {
            ;(window as any).__aiCalls.push({ command, args })
            const contents = [
              '[ACTION]{"command":"get_calendar_tasks","params":{"query":"会议"}}[/ACTION]',
              '[ACTION]{"command":"ask_user","params":{"question":"要删除哪个会议？","options":["今天的会议","明天的会议"]}}[/ACTION]',
              '[ACTION]{"command":"delete_recurring_tasks","params":{"id":"meeting-tomorrow","scope":"single"}}[/ACTION]',
              '已删除明天的会议，今天的会议保留。'
            ]
            return { content: contents[round++] }
          }
          if (command === 'get_calendar_tasks') return [{ id: 'meeting-today', title: '会议' }, { id: 'meeting-tomorrow', title: '会议' }]
          if (command === 'delete_recurring_tasks') { (window as any).__aiCalls.push({ command, args }); return null }
          return original(command, args)
        }
      })
      await page.goto(compact ? '/' : '/#/ai')
      await expect(page).toHaveTitle(/Nalu/)
      if (!compact) await expect(page).toHaveURL(/#\/ai$/)
      const input = page.getByRole('textbox', { name: '输入消息', exact: true })
      await input.fill('帮我删除会议')
      await page.getByRole('button', { name: '发送消息', exact: true }).click()
      await expect(page.getByText('要删除哪个会议？', { exact: true })).toBeVisible()
      expect(await page.evaluate(() => (window as any).__aiCalls.filter((call: any) => call.command === 'ai_chat').length)).toBe(2)
      await page.screenshot({ path: `/tmp/nalu-ai-${surface}-ask.png` })
      if (surface === 'mobile') {
        await page.getByRole('textbox', { name: '回答助手' }).fill('明天的会议')
        await page.getByRole('button', { name: '发送消息', exact: true }).click()
      } else {
        await page.getByRole('button', { name: '明天的会议', exact: true }).click()
      }
      await expect(page.getByText('已删除明天的会议，今天的会议保留。', { exact: true })).toBeVisible()
      const calls = await page.evaluate(() => (window as any).__aiCalls)
      expect(calls.filter((call: any) => call.command === 'delete_recurring_tasks')).toEqual([{ command: 'delete_recurring_tasks', args: { id: 'meeting-tomorrow', scope: 'single' } }])
      const requests = calls.filter((call: any) => call.command === 'ai_chat')
      expect(requests[1].args.messages.at(-1).content).toContain('meeting-tomorrow')
      expect(requests[2].args.messages.at(-1).content).toContain('明天的会议')
      expect(requests[3].args.messages.at(-1).content).toContain('success')
      expect(errors).toEqual([])
      await expect(page.locator('vite-error-overlay')).toHaveCount(0)
      await expect(input).toBeEnabled()
      if (surface === 'mobile') expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      await page.screenshot({ path: `/tmp/nalu-ai-${surface}-done.png` })
    })
  }
})
