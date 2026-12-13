import { adminRoster } from '../../services/activities'
import type { SignupList } from '../../types/api'

Page({
  data: {
    loadFailed: false,
    activityId: 0,
    checkinPercent: 0,
    roster: null as SignupList | null,
    loading: true,
  },

  onLoad(opts: Record<string, string | undefined>) {
    const id = Number(opts.id)
    if (Number.isFinite(id) && id > 0) {
      this.setData({ activityId: id })
      this.fetch()
    } else {
      this.setData({ loading: false })
    }
  },

  async fetch() {
    this.setData({ loadFailed: false, loading: true })
    try {
      const roster = await adminRoster(this.data.activityId)
      this.setData({ roster, checkinPercent: Math.round(roster.checkin_rate * 100) })
    } catch {
      this.setData({ loadFailed: true })
    } finally {
      this.setData({ loading: false })
    }
  },

  copyPhone(e: WechatMiniprogram.BaseEvent) {
    const phone = e.currentTarget.dataset.phone as string
    if (!phone) return
    wx.setClipboardData({ data: phone })
    wx.showToast({ title: '已复制', icon: 'success' })
  },
})
