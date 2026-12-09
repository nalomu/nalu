import { ref } from 'vue'

export const ACTION_LABELS = {
  get_tasks: '查询任务',
  get_calendar_tasks: '查询日历日程',
  get_schedules: '查询旧日程',
  get_notes: '查询笔记',
  get_alarms: '查询闹钟',
  get_board: '查询分组与分列',
  ask_user: '询问用户',
  add_task: 'Task created',
  add_task_to_column: 'Task created',
  add_task_to_group: 'Task created',
  toggle_task: 'Task toggled',
  update_task_content: 'Task updated',
  update_task_progress: 'Progress updated',
  delete_task: 'Task deleted',
  create_calendar_task: 'Calendar task created',
  update_calendar_task: 'Calendar task updated',
  remove_task_from_schedule: 'Task removed from schedule',
  cancel_task_recurrence: 'Recurrence cancelled',
  delete_recurring_tasks: 'Recurring tasks deleted',
  create_task_group: 'Group created',
  delete_task_group: 'Group deleted',
  complete_task_group: 'Group completed',
  copy_task_group: 'Group copied',
  rename_task_group: 'Group renamed',
  rename_column: 'Column renamed',
  delete_column: 'Column deleted',
  add_note: 'Note created',
  update_note: 'Note updated',
  delete_note: 'Note deleted',
  add_schedule: 'Schedule created',
  toggle_schedule: 'Schedule toggled',
  delete_schedule: 'Schedule deleted',
  add_alarm: 'Alarm created',
  delete_alarm: 'Alarm deleted',
  add_clipboard_entry: 'Saved to clipboard'
} as const

export interface ActionExecution {
  command: string
  params: Record<string, unknown>
  status: 'running' | 'success' | 'error' | 'waiting' | 'cancelled'
  result?: string
}
export interface Question { question: string; options: string[]; answer?: string; cancelled?: boolean }
export interface DisplayMessage {
  role: 'user' | 'assistant'
  content: string
  reasoning?: string
  actions?: ActionExecution[]
  question?: Question
}
export interface ApiMessage { role: 'user' | 'assistant'; content: string }
interface Response { content: string; reasoning_content?: string }
export interface HarnessDependencies {
  chat: (messages: ApiMessage[], context: string) => Promise<Response>
  invoke: (command: string, params: Record<string, unknown>) => Promise<unknown>
  changed: () => Promise<unknown>
}
const READ_COMMANDS = new Set(['get_tasks', 'get_calendar_tasks', 'get_schedules', 'get_notes', 'get_alarms', 'get_board'])
const MAX_ROUNDS = 10
const MAX_ACTIONS = 40
const MAX_BATCH = 20
const pattern = () => /\[ACTION]\s*([\s\S]*?)\s*\[\/ACTION]/g
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']'
  if (value !== null && typeof value === 'object') return '{' + Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => JSON.stringify(key) + ':' + stableJson(item)).join(',') + '}'
  return JSON.stringify(value) ?? 'null'
}
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
export function actionLabel(command: string) {
  return Object.hasOwn(ACTION_LABELS, command) ? ACTION_LABELS[command as keyof typeof ACTION_LABELS] : command
}
export function createAiHarness(deps: HarnessDependencies) {
  const messages = ref<DisplayMessage[]>([])
  const busy = ref(false)
  const status = ref('')
  const pending = ref<Question>()
  const history: ApiMessage[] = []
  let stopped = false
  let rounds = 0
  let actionCount = 0
  const completedMutations = new Map<string, { round: number; result: string }>()

  function feedback(value: unknown) {
    history.push({ role: 'user', content: '[HARNESS_RESULTS]\n' + JSON.stringify(value) + '\n[/HARNESS_RESULTS]' })
  }
  function finish(text: string) {
    messages.value.push({ role: 'assistant', content: text })
    feedback({ stopped: true, reason: text })
    status.value = text
  }
  function stop() {
    stopped = true
    if (pending.value) {
      pending.value.cancelled = true
      const action = messages.value[messages.value.length - 1]?.actions?.find(action => action.status === 'waiting')
      if (action) action.status = 'cancelled'
      pending.value = undefined
      finish('已取消本次任务。')
    } else if (busy.value) {
      status.value = '正在停止，等待当前调用返回…'
    }
  }
  async function read(command: string, params: Record<string, unknown>) {
    const { query, page = 1, limit = 50, ...args } = params
    if (!Number.isInteger(page) || Number(page) < 1 || !Number.isInteger(limit) || Number(limit) < 1 || Number(limit) > 100) {
      throw new Error('page must be >= 1; limit must be between 1 and 100')
    }
    if (query !== undefined && typeof query !== 'string') throw new Error('query must be a string')
    const rows = await deps.invoke(command, args)
    if (!Array.isArray(rows)) throw new Error('Query did not return a list')
    const needle = typeof query === 'string' ? query.trim().toLocaleLowerCase() : ''
    const matched = needle ? rows.filter(row => record(row) && ['title', 'content', 'label', 'project', 'name'].some(key => typeof row[key] === 'string' && (row[key] as string).toLocaleLowerCase().includes(needle))) : rows
    const start = (Number(page) - 1) * Number(limit)
    // Return complete records on each page: IDs and calendar fields must never be string-truncated.
    return { items: matched.slice(start, start + Number(limit)), total: matched.length, page, limit, hasMore: start + Number(limit) < matched.length }
  }
  async function run() {
    busy.value = true
    try {
      while (!stopped && rounds < MAX_ROUNDS) {
        status.value = `正在思考 · 第 ${++rounds} 轮`
        const response = await deps.chat(history.map(message => ({ ...message })), JSON.stringify({ now: new Date().toISOString(), localTime: new Date().toLocaleString(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }))
        if (stopped) break
        const content = response.content ?? ''
        const blocks = [...content.matchAll(pattern())]
        const index = messages.value.length
        messages.value.push({ role: 'assistant', content: content.replace(pattern(), '').trim(), reasoning: response.reasoning_content, actions: blocks.length ? [] : undefined })
        const display = messages.value[index]
        history.push({ role: 'assistant', content })
        if (!blocks.length) {
          if (!content.trim()) throw new Error('AI 返回了空响应，请检查模型配置。')
          status.value = '已完成'
          return
        }
        if (blocks.length > MAX_BATCH || actionCount + blocks.length > MAX_ACTIONS) {
          finish('已达到动作数量上限，本次任务已停止。')
          return
        }
        // AskUser must be isolated so no mutation can run before the answer.
        const payloads = blocks.map(block => {
          try { return JSON.parse(block[1]) as unknown } catch { return null }
        })
        const mixedAsk = blocks.length > 1 && payloads.some(payload => record(payload) && payload.command === 'ask_user')
        const results: ActionExecution[] = []
        for (const payload of payloads) {
          if (stopped) break
          actionCount++
          const command = record(payload) && typeof payload.command === 'string' ? payload.command : 'unknown'
          const params = record(payload) && record(payload.params) ? payload.params : {}
          const action: ActionExecution = { command, params, status: 'running' }
          display.actions!.push(action)
          const visible = display.actions![display.actions!.length - 1]
          status.value = `正在执行：${actionLabel(command)}`
          try {
            if (mixedAsk) throw new Error('ask_user must be the only action in a response; no actions in this batch were executed')
            if (!record(payload) || !Object.hasOwn(ACTION_LABELS, command)) throw new Error('Invalid or disallowed action')
            if (payload.params !== undefined && !record(payload.params)) throw new Error('Action params must be an object')
            if (command === 'ask_user') {
              if (typeof params.question !== 'string' || !params.question.trim()) throw new Error('question is required')
              if (params.options !== undefined && (!Array.isArray(params.options) || params.options.length > 6 || params.options.some(option => typeof option !== 'string' || !option.trim()))) throw new Error('options must contain at most 6 non-empty strings')
              display.question = { question: params.question, options: (params.options as string[] | undefined) ?? [] }
              pending.value = display.question
              visible.status = 'waiting'
              status.value = '等待你的回答'
              return
            }
            const key = command + ':' + stableJson(params)
            const previous = completedMutations.get(key)
            if (!READ_COMMANDS.has(command) && previous && previous.round < rounds) {
              visible.status = 'success'
              visible.result = 'Already executed successfully; not repeated. Original result: ' + previous.result
            } else {
              const result = READ_COMMANDS.has(command) ? await read(command, params) : await deps.invoke(command, params)
              visible.result = typeof result === 'string' ? result : JSON.stringify(result ?? 'OK')
              visible.status = 'success'
              if (!READ_COMMANDS.has(command)) {
                completedMutations.set(key, { round: rounds, result: visible.result })
                try { await deps.changed() } catch { /* A UI refresh error must not cause a mutation to be retried. */ }
              }
            }
          } catch (error) {
            visible.status = 'error'
            visible.result = String(error)
          }
          results.push({ ...visible })
          // A failed step may invalidate later actions. Give control back to the model first.
          if (visible.status === 'error') break
        }
        feedback({ actions: results, skipped: blocks.length - results.length })
      }
      finish(stopped ? '已停止。已完成的动作仍然保留。' : '已达到连续调用上限，本次任务已停止。')
    } catch (error) {
      finish(`执行中断：${error}`)
    } finally {
      busy.value = false
    }
  }
  async function send(text: string) {
    text = text.trim()
    if (!text || busy.value) return
    if (pending.value) {
      pending.value.answer = text
      const question = pending.value.question
      pending.value = undefined
      messages.value.push({ role: 'user', content: text })
      feedback({ command: 'ask_user', question, answer: text })
      const previous = [...messages.value].reverse().find(message => message.question?.answer === text)
      const action = previous?.actions?.find(action => action.command === 'ask_user')
      if (action) { action.status = 'success'; action.result = text }
    } else {
      rounds = 0
      actionCount = 0
      completedMutations.clear()
      messages.value.push({ role: 'user', content: text })
      history.push({ role: 'user', content: text })
    }
    stopped = false
    await run()
  }
  return { messages, busy, pending, status, send, stop }
}
