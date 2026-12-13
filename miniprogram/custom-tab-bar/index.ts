import { connectionSummary } from '../services/connections'
import { session } from '../utils/session'
import { t } from '../utils/i18n'

interface TabBarComponentOptions {
  timer?: ReturnType<typeof setInterval>
  sequence?: number
  stop(): void
  start(): void
  refreshBadge(): Promise<void>
  data: Record<string, unknown>
  setData: (data: Record<string, unknown>) => void
}

function buildList() {
  return [
    { value: 'home', label: t('tab.home'), icon: 'home' },
    { value: 'directory', label: t('tab.directory_short'), icon: 'usergroup' },
    { value: 'activities', label: t('tab.activities'), icon: 'calendar' },
    { value: 'mine', label: t('tab.mine'), icon: 'user' },
  ]
}

Component({
  data: {
    value: 'home',
    list: buildList(),
    hasUnread: false,
  },
  lifetimes: {
    attached(this: TabBarComponentOptions) { this.start() },
    detached(this: TabBarComponentOptions) { this.stop() },
  },
  pageLifetimes: {
    show(this: TabBarComponentOptions) { this.start() },
    hide(this: TabBarComponentOptions) { this.stop() },
  },
  methods: {
    start(this: TabBarComponentOptions) {
      if (this.timer) return
      void this.refreshBadge()
      this.timer = setInterval(() => { void this.refreshBadge() }, 30000)
    },
    stop(this: TabBarComponentOptions) {
      this.sequence = (this.sequence || 0) + 1
      if (this.timer) clearInterval(this.timer)
      this.timer = undefined
    },
    async refreshBadge(this: TabBarComponentOptions) {
      const token = session.getToken()
      const seq = this.sequence = (this.sequence || 0) + 1
      if (!token || session.isGuest()) {
        this.setData({ hasUnread: false })
        return
      }
      const summary = await connectionSummary().catch(() => null)
      if (seq !== this.sequence || token !== session.getToken() || !summary) return
      this.setData({ hasUnread: !!(summary.unread || summary.unread_messages) })
      const pages = getCurrentPages()
      const current = pages[pages.length - 1]
      if (current?.route === 'pages/mine/mine') {
        current.setData({ unreadRequests: summary.unread, unreadMessages: summary.unread_messages })
      }
    },
    onChange(this: TabBarComponentOptions, e: WechatMiniprogram.CustomEvent<{ value: string }>) {
      const value = e.detail.value
      this.setData({ value })
      wx.switchTab({ url: `/pages/${value}/${value}` })
    },
  },
})
