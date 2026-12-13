import { listFriendMessages, markFriendMessagesRead, sendFriendMessage } from '../../services/connections'
import type { FriendMessage } from '../../services/connections'
import { getMember } from '../../services/directory'
import { session } from '../../utils/session'

const DEFAULT_AVATAR = '/assets/default-avatar.png'
const GROUP_INTERVAL = 5 * 60 * 1000
const SYNC_INTERVAL = 15000

type PendingMessage = {
  text: string
  clientId: string
  createdAt: string
  status: 'sending' | 'failed'
}
type MessageView = FriendMessage & {
  key: string
  domId: string
  clientId: string
  own: boolean
  timeText: string
  showTime: boolean
  compact: boolean
  status: 'sent' | 'sending' | 'failed'
}

function dayNumber(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000
}

export function chineseMessageTime(value: string, now = new Date()): string {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  const clock = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  const days = dayNumber(now) - dayNumber(date)
  if (days === 0) return `今天 ${clock}`
  if (days === 1) return `昨天 ${clock}`
  if (days > 1 && days < 7) return `周${'日一二三四五六'[date.getDay()]} ${clock}`
  const year = date.getFullYear() === now.getFullYear() ? '' : `${date.getFullYear()}年`
  return `${year}${date.getMonth() + 1}月${date.getDate()}日 ${clock}`
}

function mergeMessages(current: FriendMessage[], incoming: FriendMessage[]): FriendMessage[] {
  const byId = new Map(current.map(message => [message.id, message]))
  incoming.forEach(message => byId.set(message.id, message))
  return [...byId.values()].sort((left, right) => left.id - right.id)
}

export function renderThread(messages: FriendMessage[], pending: PendingMessage | PendingMessage[] | null, userId?: number, now = new Date()): MessageView[] {
  const items: MessageView[] = messages.map(message => ({
    ...message, key: `server-${message.id}`, domId: `message-${message.id}`, clientId: '',
    own: message.sender_id === userId, timeText: '', showTime: false, compact: false, status: 'sent',
  }))
  const outbox = Array.isArray(pending) ? pending : pending ? [pending] : []
  outbox.forEach(item => items.push({
    id: 0, sender_id: userId || 0, message: item.text, created_at: item.createdAt,
    key: `pending-${item.clientId}`, domId: `pending-${item.clientId}`, clientId: item.clientId, own: true,
    timeText: '', showTime: false, compact: false, status: item.status,
  }))
  items.sort((left, right) => new Date(left.created_at).getTime() - new Date(right.created_at).getTime())
  return items.map((item, index) => {
    const previous = items[index - 1]
    const date = new Date(item.created_at)
    const previousDate = previous ? new Date(previous.created_at) : null
    const gap = previousDate ? date.getTime() - previousDate.getTime() : Infinity
    const valid = Number.isFinite(date.getTime())
    const showTime = valid && (!previousDate || !Number.isFinite(previousDate.getTime()) ||
      dayNumber(date) !== dayNumber(previousDate) || Math.abs(gap) >= GROUP_INTERVAL)
    return { ...item, showTime, timeText: showTime ? chineseMessageTime(item.created_at, now) : '',
      compact: !!previous && previous.sender_id === item.sender_id && !showTime && gap >= 0 && gap < GROUP_INTERVAL }
  })
}

function windowInfo() {
  const sdk = wx as typeof wx & { getWindowInfo?: () => { windowHeight: number; windowWidth: number } }
  return sdk.getWindowInfo?.() || wx.getSystemInfoSync?.()
}

Page({
  data: {
    peerId: 0,
    peerName: '好友留言',
    peerAvatar: DEFAULT_AVATAR,
    ownAvatar: DEFAULT_AVATAR,
    messages: [] as FriendMessage[],
    renderMessages: [] as MessageView[],
    draft: '',
    canSend: false,
    sending: false,
    loading: false,
    refreshing: false,
    ready: false,
    hasMore: false,
    hasNewMessages: false,
    scrollTarget: '',
    error: '',
    pending: null as PendingMessage | null,
    outbox: [] as PendingMessage[],
    keyboardHeight: 0,
    inputFocused: false,
    viewportHeight: 0,
  },
  _visible: true,
  _disposed: false,
  _loading: false,
  _generation: 0,
  _loadSequence: 0,
  _nearBottom: true,
  _syncTimer: null as ReturnType<typeof setTimeout> | null,
  _userId: 0,
  _baselineHeight: 0,
  _baselineWidth: 0,
  _keyboardResizesWindow: false,

  onLoad(options: Record<string, string | undefined>) {
    this._disposed = false
    this._generation += 1
    const info = windowInfo()
    this._baselineHeight = info?.windowHeight || 0
    this._baselineWidth = info?.windowWidth || 0
    this._userId = session.getUser()?.id || 0
    const peerId = Number(options.id)
    this.setData({ viewportHeight: this._baselineHeight,
      ownAvatar: session.getUser()?.avatar_url || DEFAULT_AVATAR })
    if (Number.isSafeInteger(peerId) && peerId > 0) {
      this.setData({ peerId })
      void this._loadPeerAvatar()
    } else this.setData({ error: '好友不存在' })
  },
  onShow() {
    this._visible = true
    const userId = session.getUser()?.id || 0
    if (this._userId && this._userId !== userId) {
      this._generation += 1
      this._loadSequence += 1
      this._loading = false
      this.setData({ messages: [], renderMessages: [], pending: null, outbox: [], draft: '', canSend: false,
        ready: false, loading: false, sending: false, hasMore: false, hasNewMessages: false,
        peerName: '好友留言', peerAvatar: DEFAULT_AVATAR, ownAvatar: session.getUser()?.avatar_url || DEFAULT_AVATAR })
      wx.setNavigationBarTitle({ title: '好友留言' })
      void this._loadPeerAvatar()
    }
    this._userId = userId
    if (this.data.peerId) {
      void this.loadLatest()
      this._scheduleSync()
    }
  },
  onHide() {
    this._visible = false
    this._stopSync()
    this.setData({ keyboardHeight: 0, inputFocused: false, viewportHeight: this._baselineHeight })
  },
  onUnload() {
    this._visible = false
    this._disposed = true
    this._generation += 1
    this._loadSequence += 1
    this._stopSync()
  },
  _contextKey() {
    // A request may transparently renew its token for the same account.
    return `${session.getUser()?.id || 0}:${this._generation}`
  },
  _isCurrent(peerId: number, key: string) {
    return !this._disposed && this.data.peerId === peerId && this._contextKey() === key
  },
  async _loadPeerAvatar() {
    const { peerId } = this.data
    const key = this._contextKey()
    try {
      const peer = await getMember(peerId)
      if (this._isCurrent(peerId, key)) this.setData({ peerAvatar: peer.avatar_url || DEFAULT_AVATAR })
    } catch (_) { /* A private card must not block an existing conversation. */ }
  },
  onAvatarError() { this.setData({ peerAvatar: DEFAULT_AVATAR }) },
  _stopSync() {
    if (this._syncTimer !== null && typeof clearTimeout === 'function') clearTimeout(this._syncTimer)
    this._syncTimer = null
  },
  _scheduleSync() {
    this._stopSync()
    if (!this._visible || this._disposed || typeof setTimeout !== 'function') return
    this._syncTimer = setTimeout(async () => {
      this._syncTimer = null
      if (!this._visible || this._disposed) return
      await this.load(undefined, true)
      this._scheduleSync()
    }, SYNC_INTERVAL)
  },
  async loadLatest() { await this.load() },
  async onRefresh() {
    this.setData({ refreshing: true })
    try { await this.loadLatest() }
    finally { if (!this._disposed) this.setData({ refreshing: false }) }
  },
  async loadEarlier() {
    if (this.data.hasMore) await this.load(this.data.messages[0]?.id)
  },
  async load(beforeId?: number, quiet = false) {
    if (this._loading || !this.data.peerId) return
    const { peerId } = this.data
    const key = this._contextKey()
    const sequence = ++this._loadSequence
    this._loading = true
    if (!quiet || !this.data.ready) this.setData({ loading: true, error: '' })
    try {
      const page = await listFriendMessages(peerId, beforeId)
      if (!this._isCurrent(peerId, key) || sequence !== this._loadSequence) return
      const oldMessages = this.data.messages
      const previousOldest = oldMessages[0]?.id
      const existingIds = new Set(oldMessages.map(item => item.id))
      let fetched = page.items
      let fetchedHasMore = page.has_more
      const oldLast = oldMessages[oldMessages.length - 1]?.id
      // If a busy thread advanced beyond a whole page, fetch the intervening
      // pages before stitching it onto history the user has already loaded.
      if (!beforeId && oldLast !== undefined && page.has_more && page.items.length &&
          page.items[0].id > oldLast && !page.items.some(item => existingIds.has(item.id))) {
        let boundary = page.items[0].id
        while (fetchedHasMore) {
          const earlier = await listFriendMessages(peerId, boundary)
          if (!this._isCurrent(peerId, key) || sequence !== this._loadSequence) return
          const earliest = earlier.items[0]?.id
          if (earliest === undefined || earliest >= boundary) throw new Error('留言同步未完成，请下拉重试')
          fetched = mergeMessages(earlier.items, fetched)
          fetchedHasMore = earlier.has_more
          if (earliest <= oldLast || earlier.items.some(item => existingIds.has(item.id))) break
          boundary = earliest
        }
      }
      // A send may have completed while gap pages were being fetched.
      const messages = mergeMessages(this.data.messages, fetched)
      const incoming = fetched.some(item => !existingIds.has(item.id) && item.sender_id !== session.getUser()?.id)
      const retainingEarlier = this.data.ready && previousOldest !== undefined &&
        fetched[0] !== undefined && previousOldest < fetched[0].id
      const hasMore = beforeId || !retainingEarlier ? fetchedHasMore : this.data.hasMore
      const firstLoad = !this.data.ready
      this.setData({ messages, renderMessages: renderThread(messages, this._outbox(), session.getUser()?.id),
        ready: true, hasMore, peerName: page.peer_name, error: '',
        hasNewMessages: this.data.hasNewMessages || (!firstLoad && !beforeId && incoming && !this._nearBottom) })
      wx.setNavigationBarTitle({ title: page.peer_name })
      if (beforeId && previousOldest) this._scrollTo(`message-${previousOldest}`)
      else if (firstLoad || (this._nearBottom && fetched.some(item => !existingIds.has(item.id)))) this.jumpToLatest()
      const latestIncoming = fetched.slice().reverse().find(item => item.sender_id !== session.getUser()?.id)
      if (!beforeId && latestIncoming && this._visible) {
        await markFriendMessagesRead(peerId, latestIncoming.id).catch(() => undefined)
      }
    } catch (error) {
      if (this._isCurrent(peerId, key) && (!quiet || !this.data.ready)) {
        this.setData({ error: (error as Error).message || '暂时无法加载留言' })
      }
    } finally {
      if (sequence === this._loadSequence) {
        this._loading = false
        if (!this._disposed) this.setData({ loading: false })
      }
    }
  },
  onHistoryScroll(event: WechatMiniprogram.CustomEvent<{ scrollTop: number; scrollHeight: number }>) {
    const { scrollTop, scrollHeight } = event.detail
    this._nearBottom = scrollHeight - scrollTop <= (this.data.viewportHeight || this._baselineHeight) + 20
    if (!this._nearBottom && this.data.scrollTarget) this.setData({ scrollTarget: '' })
    if (this._nearBottom && this.data.hasNewMessages) this.setData({ hasNewMessages: false })
  },
  onHistoryBottom() {
    this._nearBottom = true
    if (this.data.hasNewMessages) this.setData({ hasNewMessages: false })
  },
  _scrollTo(target: string) {
    this.setData({ scrollTarget: '' }, () => {
      if (!this._disposed) this.setData({ scrollTarget: target })
    })
  },
  jumpToLatest() {
    this._nearBottom = true
    this.setData({ hasNewMessages: false })
    const rows = this.data.renderMessages
    if (rows.length) this._scrollTo(rows[rows.length - 1].domId)
  },
  onDraft(event: WechatMiniprogram.Input) {
    this.setData({ draft: event.detail.value, canSend: !!event.detail.value.trim() })
  },
  async send() {
    const { ready, sending, draft, pending } = this.data
    const value = draft.trim()
    if (!ready || sending || this.data.loading || !value) return
    const clientId = pending?.text === value ? pending.clientId : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
    await this._send(value, clientId, draft)
  },
  _outbox(): PendingMessage[] {
    const { outbox, pending } = this.data
    return pending && !outbox.some(item => item.clientId === pending.clientId) ? [...outbox, pending] : outbox
  },
  async retryPending(event?: WechatMiniprogram.BaseEvent) {
    const { pending, ready, sending } = this.data
    const clientId = event?.currentTarget.dataset.clientId
    const retry = clientId ? this._outbox().find(item => item.clientId === clientId) : pending
    if (!ready || sending || retry?.status !== 'failed') return
    const unchangedDraft = this.data.draft.trim() === retry.text ? this.data.draft : undefined
    await this._send(retry.text, retry.clientId, unchangedDraft)
  },
  async _send(value: string, clientId: string, originalDraft?: string) {
    const { peerId } = this.data
    const key = this._contextKey()
    const existing = this._outbox().find(item => item.clientId === clientId)
    const pending: PendingMessage = { text: value, clientId,
      createdAt: existing?.createdAt || new Date().toISOString(), status: 'sending' }
    const outbox = [...this._outbox().filter(item => item.clientId !== clientId), pending]
    this.setData({ sending: true, pending, outbox,
      renderMessages: renderThread(this.data.messages, outbox, session.getUser()?.id) })
    this.jumpToLatest()
    try {
      const response = await sendFriendMessage(peerId, value, clientId)
      if (!this._isCurrent(peerId, key)) return
      const messages = mergeMessages(this.data.messages, [response])
      const draft = originalDraft !== undefined && this.data.draft === originalDraft ? '' : this.data.draft
      const remaining = this._outbox().filter(item => item.clientId !== clientId)
      this.setData({ messages, renderMessages: renderThread(messages, remaining, session.getUser()?.id),
        draft, canSend: !!draft.trim(), pending: remaining[remaining.length - 1] || null, outbox: remaining })
      this._scrollTo(`message-${response.id}`)
    } catch (error) {
      if (!this._isCurrent(peerId, key)) return
      const failed: PendingMessage = { ...pending, status: 'failed' }
      const failedOutbox = this._outbox().map(item => item.clientId === clientId ? failed : item)
      this.setData({ pending: failed, outbox: failedOutbox,
        renderMessages: renderThread(this.data.messages, failedOutbox, session.getUser()?.id) })
      wx.showToast({ title: (error as Error).message || '发送失败，请重试', icon: 'none' })
    } finally {
      if (this._isCurrent(peerId, key)) this.setData({ sending: false })
    }
  },
  _updateViewport() {
    const info = windowInfo()
    const currentHeight = info?.windowHeight || this._baselineHeight
    const viewportHeight = this.data.keyboardHeight
      ? Math.max(0, Math.min(this._baselineHeight - this.data.keyboardHeight, currentHeight))
      : currentHeight
    this.setData({ viewportHeight })
  },
  onResize(options: { size: { windowWidth: number; windowHeight: number } }) {
    const { windowHeight, windowWidth } = options.size
    if (!this.data.keyboardHeight) {
      // Android can resize the focused textarea's window before announcing
      // the keyboard height. Keep the pre-focus height for that event order.
      if (!this.data.inputFocused || windowHeight >= this._baselineHeight || windowWidth !== this._baselineWidth) {
        this._baselineHeight = windowHeight
        this._keyboardResizesWindow = false
      } else this._keyboardResizesWindow = true
    }
    else if (windowWidth !== this._baselineWidth) {
      this._baselineHeight = windowHeight + (this._keyboardResizesWindow ? this.data.keyboardHeight : 0)
    } else if (windowHeight < this._baselineHeight) this._keyboardResizesWindow = true
    this._baselineWidth = windowWidth
    this._updateViewport()
  },
  onKeyboardHeightChange(event: WechatMiniprogram.CustomEvent<{ height: number }>) {
    const height = Math.max(0, Number(event.detail.height) || 0)
    const info = windowInfo()
    // A height-zero notification may precede the native window restoration.
    if (!height && info?.windowHeight && info.windowHeight >= this._baselineHeight) this._baselineHeight = info.windowHeight
    if (height && info?.windowHeight && info.windowHeight < this._baselineHeight - 20) this._keyboardResizesWindow = true
    this.setData({ keyboardHeight: height })
    this._updateViewport()
    if (this._nearBottom) this.jumpToLatest()
  },
  onInputFocus() {
    const info = windowInfo()
    if (!this.data.keyboardHeight && info?.windowHeight && info.windowHeight >= this._baselineHeight) {
      this._baselineHeight = info.windowHeight
    }
    this.setData({ inputFocused: true })
  },
  onInputBlur() { this.setData({ inputFocused: false }) },
})
