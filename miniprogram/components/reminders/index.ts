import { request } from '../../services/request'
import { session } from '../../utils/session'

const labels = { message: '好友留言', request: '好友申请', review: '审核结果' }
type Reminder = { kind: keyof typeof labels; template_id: string; active: boolean }
interface Panel {
  data: { review: boolean; items: Reminder[]; busy: boolean; userId: number }
  setData(data: Record<string, unknown>): void
  load(): Promise<void>
}

Component({
  properties: { review: Boolean },
  data: { items: [] as Reminder[], busy: false, userId: 0 },
  lifetimes: { attached(this: Panel) { void this.load() } },
  methods: {
    async load(this: Panel) {
      if (!wx.requestSubscribeMessage) return
      const userId = session.getUser()?.id
      if (!userId) return
      const options = await request<Reminder[]>({ url: '/me/reminders', silent: true }).catch(() => [])
      if (session.getUser()?.id !== userId) return
      this.setData({ userId, items: options.filter(o => (o.kind === 'review') === this.data.review)
        .map(o => ({ ...o, label: labels[o.kind] })) })
    },
    async toggle(this: Panel, e: WechatMiniprogram.BaseEvent) {
      const item = this.data.items.find(row => row.kind === e.currentTarget.dataset.kind)
      if (!item || this.data.busy || this.data.userId !== session.getUser()?.id) return
      this.setData({ busy: true })
      try {
        if (!item.active) {
          const choice = await wx.requestSubscribeMessage({ tmplIds: [item.template_id] })
          if (!['accept', 'acceptWithAudio', 'acceptWithAlert'].includes(String(choice[item.template_id]))) {
            wx.showToast({ title: '未订阅', icon: 'none' })
            return
          }
        }
        if (session.getUser()?.id !== this.data.userId) return
        await request({ url: '/me/reminders/' + item.kind, method: 'PUT', silent: true,
          data: { template_id: item.template_id, accepted: !item.active } })
        this.setData({ items: this.data.items.map(row => row.kind === item.kind ? { ...row, active: !row.active } : row) })
        wx.showToast({ title: item.active ? '已取消提醒' : '已订阅一次', icon: 'success' })
      } catch {
        wx.showToast({ title: '提醒设置失败，请重试', icon: 'none' })
      } finally {
        this.setData({ busy: false })
      }
    },
  },
})
