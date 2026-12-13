const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')
const ts = require('typescript')

const source = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/friend-messages/friend-messages.ts'), 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText

function harness(api = {}) {
  let page
  let user = { id: 1, avatar_url: null }
  let token = 'session-1'
  const timers = new Map()
  const read = []
  let nextTimer = 1
  let windowInfo = { windowHeight: 720, windowWidth: 390 }
  const exports = {}
  const connectionApi = { markFriendMessagesRead: async (...args) => read.push(args), ...api }
  const modules = {
    '../../services/connections': connectionApi,
    '../../services/directory': { getMember: api.getMember || (async () => ({ avatar_url: 'https://example.com/avatar.jpg' })) },
    '../../utils/session': { session: { getUser: () => user, getToken: () => token } },
  }
  vm.runInNewContext(compiled, {
    exports,
    require: name => modules[name],
    Page: definition => { page = { ...definition, data: { ...definition.data }, setData(data, callback) {
      Object.assign(this.data, data)
      callback?.()
    } } },
    wx: { getWindowInfo: () => windowInfo, setNavigationBarTitle() {}, showToast() {} },
    setTimeout: callback => { const id = nextTimer++; timers.set(id, callback); return id },
    clearTimeout: id => timers.delete(id),
  })
  return { page, exports, timers, read,
    switchAccount: () => { user = { id: 9 }; token = 'session-9' },
    renewToken: () => { token = `${token}-renewed` },
    resizeWindow: value => { windowInfo = { ...windowInfo, ...value } },
  }
}

function message(id, sender, text = `留言${id}`, time = '2026-11-30T09:00:00') {
  return { id, sender_id: sender, message: text, created_at: new Date(time).toISOString() }
}

test('thread groups Chinese time labels and consecutive messages at five-minute boundaries', () => {
  const { exports } = harness()
  const rows = exports.renderThread([
    message(1, 2, '昨天', '2026-11-29T09:00:00'),
    message(2, 2, '继续', '2026-11-29T09:01:00'),
    message(3, 1, '今天', '2026-11-30T09:00:00'),
    message(4, 1, '五分钟后', '2026-11-30T09:05:00'),
  ], null, 1, new Date('2026-11-30T11:00:00'))
  assert.equal(rows[0].timeText, '昨天 09:00')
  assert.equal(rows[1].showTime, false)
  assert.equal(rows[1].compact, true)
  assert.equal(rows[2].timeText, '今天 09:00')
  assert.equal(rows[2].own, true)
  assert.equal(rows[3].showTime, true)
  assert.equal(rows[3].compact, false)
})

test('refresh retains older pages, deduplicates latest IDs and does not scroll away from history', async () => {
  let payload = { peer_name: '张明', items: [message(2, 2), message(3, 1)], has_more: true }
  const { page } = harness({ listFriendMessages: async () => payload })
  page.setData({ peerId: 2 })
  await page.loadLatest()
  payload = { ...payload, items: [message(1, 2)], has_more: false }
  await page.loadEarlier()
  page.onHistoryScroll({ detail: { scrollTop: 0, scrollHeight: 1500 } })
  payload = { ...payload, items: [message(3, 1), message(4, 2)], has_more: true }
  await page.onRefresh()
  assert.deepEqual(Array.from(page.data.messages, row => row.id), [1, 2, 3, 4])
  assert.equal(page.data.hasMore, false, 'latest refresh must not reopen exhausted older pagination')
  assert.notEqual(page.data.scrollTarget, 'message-4')
  assert.equal(page.data.hasNewMessages, true)
  assert.equal(page.data.refreshing, false)
  page.jumpToLatest()
  assert.equal(page.data.scrollTarget, 'message-4')
  assert.equal(page.data.hasNewMessages, false)
})

test('sending state, explicit retry and a concurrent refresh preserve messages and the new draft', async () => {
  let finish
  const calls = []
  let attempt = 0
  const { page } = harness({
    listFriendMessages: async () => ({ peer_name: '张明', items: [message(1, 2), message(2, 2)], has_more: false }),
    sendFriendMessage: async (peer, text, clientId) => {
      calls.push({ peer, text, clientId })
      if (++attempt === 1) throw new Error('连接中断')
      return new Promise(resolve => { finish = resolve })
    },
  })
  page.setData({ peerId: 2, ready: true, draft: '周末见', messages: [message(1, 2)] })
  await page.send()
  assert.equal(page.data.pending.status, 'failed')
  assert.equal(page.data.renderMessages.at(-1).status, 'failed')
  assert.equal(page.data.draft, '周末见')
  page.onDraft({ detail: { value: '我正在写另一条' } })
  const pending = page.retryPending()
  assert.equal(page.data.renderMessages.at(-1).status, 'sending')
  await page.loadLatest()
  finish(message(3, 1, '周末见'))
  await pending
  assert.deepEqual(calls[0], calls[1])
  assert.deepEqual(Array.from(page.data.messages, row => row.id), [1, 2, 3])
  assert.equal(page.data.pending, null)
  assert.equal(page.data.draft, '我正在写另一条')
})

test('hidden and unloaded threads stop sync and stale replies cannot cross an account switch', async () => {
  let finish
  const { page, timers, switchAccount, read } = harness({
    listFriendMessages: () => new Promise(resolve => { finish = resolve }),
  })
  page.onLoad({ id: '2' })
  page.onShow()
  assert.equal(timers.size, 1)
  page.onHide()
  assert.equal(timers.size, 0)
  switchAccount()
  finish({ peer_name: '旧账号好友', items: [message(1, 2)], has_more: false })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(page.data.messages.length, 0)
  assert.equal(read.length, 0)
  page.onUnload()
  assert.equal(timers.size, 0)
})

test('keyboard layout handles overlay and already-resized windows without double subtraction', () => {
  const { page, resizeWindow } = harness()
  page.onLoad({ id: '2' })
  assert.equal(page.data.viewportHeight, 720)
  page.onKeyboardHeightChange({ detail: { height: 280 } })
  assert.equal(page.data.viewportHeight, 440)
  resizeWindow({ windowHeight: 440 })
  page.onResize({ size: { windowWidth: 390, windowHeight: 440 } })
  page.onKeyboardHeightChange({ detail: { height: 280 } })
  assert.equal(page.data.viewportHeight, 440)
  resizeWindow({ windowHeight: 720 })
  page.onKeyboardHeightChange({ detail: { height: 0 } })
  assert.equal(page.data.viewportHeight, 720)
})

test('returning from background clears the keyboard layout and account changes clear peer metadata', async () => {
  const { page, switchAccount } = harness({
    listFriendMessages: async () => ({ peer_name: '张明', items: [], has_more: false }),
  })
  page.onLoad({ id: '2' })
  page.onShow()
  await new Promise(resolve => setImmediate(resolve))
  page.onKeyboardHeightChange({ detail: { height: 280 } })
  page.onInputFocus()
  page.onHide()
  assert.equal(page.data.keyboardHeight, 0)
  assert.equal(page.data.viewportHeight, 720)
  assert.equal(page.data.inputFocused, false)
  switchAccount()
  page.onShow()
  assert.equal(page.data.peerAvatar, '/assets/default-avatar.png')
  assert.equal(page.data.peerName, '好友留言')
  page.onUnload()
})

test('latest sync backfills a non-overlapping page without leaving a gap in already loaded history', async () => {
  let first = true
  const calls = []
  const { page } = harness({ listFriendMessages: async (_, beforeId) => {
    calls.push(beforeId)
    if (first) { first = false; return { peer_name: '张明', items: [message(1, 2), message(2, 1)], has_more: false } }
    const pages = {
      latest: { items: [message(100, 2), message(101, 2)], has_more: true },
      100: { items: [message(70, 2), message(80, 2)], has_more: true },
      70: { items: [message(2, 1), message(50, 2)], has_more: true },
    }
    return { peer_name: '张明', ...pages[beforeId || 'latest'] }
  } })
  page.setData({ peerId: 2 })
  await page.loadLatest()
  await page.loadLatest()
  assert.deepEqual(Array.from(page.data.messages, row => row.id), [1, 2, 50, 70, 80, 100, 101])
  assert.deepEqual(calls, [undefined, undefined, 100, 70])
  assert.equal(page.data.hasMore, false)
})

test('sending another draft keeps a failed bubble and its retry targets the original client ID', async () => {
  const calls = []
  const { page } = harness({ sendFriendMessage: async (_, value, clientId) => {
    calls.push({ value, clientId })
    if (calls.length === 1) throw new Error('网络中断')
    return message(value === '第一条' ? 1 : 2, 1, value)
  } })
  page.setData({ ready: true, peerId: 2, draft: '第一条' })
  await page.send()
  const failedClientId = page.data.renderMessages.find(row => row.status === 'failed').clientId
  page.onDraft({ detail: { value: '第二条' } })
  await page.send()
  assert.equal(page.data.renderMessages.filter(row => row.status === 'failed').length, 1)
  assert.equal(page.data.renderMessages.find(row => row.status === 'failed').message, '第一条')
  assert.equal(page.data.outbox.length, 1)
  await page.retryPending({ currentTarget: { dataset: { clientId: failedClientId } } })
  assert.equal(calls[0].clientId, calls[2].clientId)
  assert.notEqual(calls[0].clientId, calls[1].clientId)
  assert.deepEqual(Array.from(page.data.messages, row => row.id), [1, 2])
  assert.equal(page.data.outbox.length, 0)
})

test('same-account token renewal accepts a completed send and releases its sending state', async () => {
  let finish
  const { page, renewToken } = harness({
    sendFriendMessage: () => new Promise(resolve => { finish = resolve }),
  })
  page.setData({ ready: true, peerId: 2, draft: '续期后发送成功' })
  const sending = page.send()
  renewToken()
  finish(message(1, 1, '续期后发送成功'))
  await sending
  assert.equal(page.data.sending, false)
  assert.equal(page.data.pending, null)
  assert.equal(page.data.outbox.length, 0)
  assert.equal(page.data.messages[0].message, '续期后发送成功')
  assert.equal(page.data.draft, '')
})

test('same-account token renewal does not discard messages or the independently loaded avatar', async () => {
  let finishMessages, finishAvatar
  const { page, renewToken } = harness({
    listFriendMessages: () => new Promise(resolve => { finishMessages = resolve }),
    getMember: () => new Promise(resolve => { finishAvatar = resolve }),
  })
  page.onLoad({ id: '2' })
  const loading = page.loadLatest()
  renewToken()
  finishAvatar({ avatar_url: 'https://example.com/renewed.jpg' })
  finishMessages({ peer_name: '张明', items: [message(1, 2)], has_more: false })
  await loading
  assert.equal(page.data.ready, true)
  assert.equal(page.data.messages.length, 1)
  assert.equal(page.data.peerAvatar, 'https://example.com/renewed.jpg')
})

test('Android resize before keyboard-height event preserves the unfocused viewport baseline', () => {
  const { page, resizeWindow } = harness()
  page.onLoad({ id: '2' })
  page.onInputFocus()
  resizeWindow({ windowHeight: 440 })
  page.onResize({ size: { windowHeight: 440, windowWidth: 390 } })
  page.onKeyboardHeightChange({ detail: { height: 280 } })
  assert.equal(page.data.viewportHeight, 440)

  // Closing can announce height zero before the native window grows back.
  page.onKeyboardHeightChange({ detail: { height: 0 } })
  page.onInputBlur()
  resizeWindow({ windowHeight: 720 })
  page.onResize({ size: { windowHeight: 720, windowWidth: 390 } })
  assert.equal(page.data.viewportHeight, 720)

  page.onInputFocus()
  resizeWindow({ windowHeight: 440 })
  page.onResize({ size: { windowHeight: 440, windowWidth: 390 } })
  page.onKeyboardHeightChange({ detail: { height: 280 } })
  assert.equal(page.data.viewportHeight, 440)
  // Or restore the native window before the height-zero notification.
  resizeWindow({ windowHeight: 720 })
  page.onResize({ size: { windowHeight: 720, windowWidth: 390 } })
  page.onInputBlur()
  page.onKeyboardHeightChange({ detail: { height: 0 } })
  assert.equal(page.data.viewportHeight, 720)
})
