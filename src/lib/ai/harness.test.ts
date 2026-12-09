import { describe, expect, it, vi } from 'vitest'
import { createAiHarness, type ApiMessage } from './harness'
const action = (command: string, params: object = {}) => `[ACTION]${JSON.stringify({ command, params })}[/ACTION]`
function setup(contents: string[]) {
  const snapshots: ApiMessage[][] = []
  const chat = vi.fn(async (messages: ApiMessage[]) => {
    snapshots.push(messages)
    return { content: contents.shift() ?? '完成' }
  })
  const invoke = vi.fn(async (_command: string, _params: Record<string, unknown>): Promise<unknown> => [])
  const changed = vi.fn(async () => {})
  return { harness: createAiHarness({ chat, invoke, changed }), chat, invoke, changed, snapshots }
}
describe('mini AI harness', () => {
  it('queries then deletes using returned IDs and feeds results back before summarizing', async () => {
    const s = setup([action('get_calendar_tasks', { query: '会议' }), action('delete_recurring_tasks', { id: 'actual-id', scope: 'single' }), '已删除会议'])
    s.invoke.mockResolvedValueOnce([{ id: 'actual-id', title: '会议' }]).mockResolvedValueOnce(null)
    await s.harness.send('删除会议')
    expect(s.invoke.mock.calls).toEqual([['get_calendar_tasks', {}], ['delete_recurring_tasks', { id: 'actual-id', scope: 'single' }]])
    expect(s.snapshots[1].at(-1)?.content).toContain('actual-id')
    expect(s.snapshots[2].at(-1)?.content).toContain('success')
    expect(s.snapshots[2].some(message => message.content.includes(action('get_calendar_tasks', { query: '会议' })))).toBe(true)
    expect(s.changed).toHaveBeenCalledTimes(1)
    expect(s.harness.messages.value.at(-1)?.content).toBe('已删除会议')
  })
  it('pauses for AskUser, accepts a free answer and resumes with original history', async () => {
    const s = setup([action('ask_user', { question: '哪一个？', options: ['今天', '明天'] }), action('delete_schedule', { id: 'tomorrow' }), '完成'])
    await s.harness.send('删除日程')
    expect(s.chat).toHaveBeenCalledTimes(1)
    expect(s.invoke).not.toHaveBeenCalled()
    expect(s.harness.busy.value).toBe(false)
    expect(s.harness.pending.value?.options).toEqual(['今天', '明天'])
    await s.harness.send('明天下午的')
    expect(s.snapshots[1].at(-1)?.content).toContain('明天下午的')
    expect(s.snapshots[1][0].content).toBe('删除日程')
    expect(s.harness.messages.value[1].question?.answer).toBe('明天下午的')
    expect(s.harness.pending.value).toBeUndefined()
    expect(s.invoke).toHaveBeenCalledWith('delete_schedule', { id: 'tomorrow' })
  })
  it('rejects AskUser mixed with mutations without executing any of them', async () => {
    const s = setup([action('delete_task', { id: 'a' }) + action('ask_user', { question: '删除？' }), '请明确目标'])
    await s.harness.send('删除')
    expect(s.invoke).not.toHaveBeenCalled()
    expect(s.snapshots[1].at(-1)?.content).toContain('no actions in this batch were executed')
    expect(s.snapshots[1].at(-1)?.content).toContain('"skipped":1')
  })
  it('reports errors to the model and skips dependent actions', async () => {
    const s = setup([action('delete_task', { id: 'missing' }) + action('add_task', { title: 'dependent' }), '无法删除'])
    s.invoke.mockRejectedValueOnce(new Error('NOT_FOUND'))
    await s.harness.send('删除并创建')
    expect(s.invoke).toHaveBeenCalledTimes(1)
    expect(s.snapshots[1].at(-1)?.content).toContain('NOT_FOUND')
    expect(s.snapshots[1].at(-1)?.content).toContain('"skipped":1')
  })
  it('keeps IDs beyond the old 20-item snapshot and provides explicit pagination', async () => {
    const s = setup([action('get_schedules', { page: 2, limit: 20 }), '完成'])
    s.invoke.mockResolvedValue(Array.from({ length: 65 }, (_, i) => ({ id: `id-${i}`, title: '日程' })))
    await s.harness.send('查询')
    const feedback = s.snapshots[1].at(-1)!.content
    expect(feedback).toContain('id-39')
    expect(feedback).toContain('hasMore')
    expect(feedback).toContain('\\"total\\":65')
  })
  it('rejects inherited names and malformed JSON instead of invoking commands', async () => {
    const s = setup([action('toString'), '[ACTION]{bad}[/ACTION]', '完成'])
    await s.harness.send('查询')
    expect(s.invoke).not.toHaveBeenCalled()
    expect(s.harness.messages.value[1].actions?.[0].status).toBe('error')
  })
  it('bounds endless loops and preserves the round budget across AskUser resumes', async () => {
    const s = setup(Array(11).fill(action('ask_user', { question: '继续？' })))
    await s.harness.send('开始')
    for (let i = 0; i < 10; i++) await s.harness.send('继续')
    expect(s.chat).toHaveBeenCalledTimes(10)
    expect(s.harness.pending.value).toBeUndefined()
    expect(s.harness.status.value).toContain('上限')
  })
  it('cancels AskUser without running any queued changes', async () => {
    const s = setup([action('ask_user', { question: '哪一天？' })])
    await s.harness.send('删除')
    s.harness.stop()
    expect(s.harness.pending.value).toBeUndefined()
    expect(s.harness.messages.value[1].question?.cancelled).toBe(true)
    expect(s.harness.messages.value[1].actions?.[0].status).toBe('cancelled')
    expect(s.invoke).not.toHaveBeenCalled()
  })
  it('stops before executing a late model response', async () => {
    const s = setup([])
    let resolve!: (response: { content: string }) => void
    s.chat.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    const run = s.harness.send('删除')
    s.harness.stop()
    resolve({ content: action('delete_task', { id: 'late' }) })
    await run
    expect(s.invoke).not.toHaveBeenCalled()
    expect(s.harness.busy.value).toBe(false)
  })
  it('records an in-flight write but skips subsequent writes after stop', async () => {
    const s = setup([action('delete_task', { id: 'a' }) + action('delete_task', { id: 'b' })])
    let resolve!: (value: unknown) => void
    s.invoke.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    const run = s.harness.send('删除')
    await vi.waitFor(() => expect(s.invoke).toHaveBeenCalledTimes(1))
    s.harness.stop()
    resolve(null)
    await run
    expect(s.invoke).toHaveBeenCalledTimes(1)
    expect(s.changed).toHaveBeenCalledTimes(1)
    expect(s.harness.messages.value[1].actions?.[0].status).toBe('success')
  })
  it('rejects oversized action batches before any mutation', async () => {
    const s = setup([Array(21).fill(action('add_task', { title: 'a' })).join('')])
    await s.harness.send('创建')
    expect(s.invoke).not.toHaveBeenCalled()
    expect(s.harness.status.value).toContain('上限')
  })
})

it('does not repeat a successful mutation across rounds, even with reordered parameters', async () => {
  const s = setup([action('add_task', { title: '会议', project: 'work' }), action('add_task', { project: 'work', title: '会议' }), '完成'])
  s.invoke.mockResolvedValue({ id: 'created-id' })
  await s.harness.send('创建会议')
  expect(s.invoke).toHaveBeenCalledTimes(1)
  expect(s.snapshots[2].at(-1)?.content).toContain('not repeated')
  expect(s.snapshots[2].at(-1)?.content).toContain('created-id')
})
