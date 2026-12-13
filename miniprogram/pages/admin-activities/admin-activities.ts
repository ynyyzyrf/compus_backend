import { localMinute } from '../../utils/local-time'
import { adminDeleteActivity, adminListActivities } from '../../services/activities'
import { ensureLogin } from '../../services/auth'
import { session } from '../../utils/session'
import type { ActivityAdminOut } from '../../types/api'

Page({
  data: {
    loadFailed: false,
    items: [] as ActivityAdminOut[],
    loading: false,
  },

  onShow() {
    this.fetch()
  },

  onPullDownRefresh() {
    this.fetch().finally(() => wx.stopPullDownRefresh())
  },

  async fetch() {
    const user = await ensureLogin().catch(() => session.getUser())
    if (!user || user.role !== 'super_admin') {
      wx.showToast({ title: '仅超级管理员可进入', icon: 'none' })
      setTimeout(() => wx.navigateBack(), 800)
      return
    }
    this.setData({ loadFailed: false, loading: true })
    try {
      const page = await adminListActivities({ page: 1, page_size: 50 })
      this.setData({ items: page.items.map(item => ({ ...item, startText: localMinute(item.start_at).replace('T', ' ') })) })
    } catch {
      this.setData({ loadFailed: true })
    } finally {
      this.setData({ loading: false })
    }
  },

  onNew() {
    wx.navigateTo({ url: '/pages/admin-activity-editor/admin-activity-editor' })
  },
  onEdit(e: WechatMiniprogram.BaseEvent) {
    const id = e.currentTarget.dataset.id as number
    wx.navigateTo({ url: `/pages/admin-activity-editor/admin-activity-editor?id=${id}` })
  },
  onRoster(e: WechatMiniprogram.BaseEvent) {
    const id = e.currentTarget.dataset.id as number
    wx.navigateTo({ url: `/pages/admin-activity-roster/admin-activity-roster?id=${id}` })
  },
  onCheckinCode(e: WechatMiniprogram.BaseEvent) {
    const id = e.currentTarget.dataset.id as number
    wx.navigateTo({ url: `/pages/admin-activity-checkin/admin-activity-checkin?id=${id}` })
  },
  async onDelete(e: WechatMiniprogram.BaseEvent) {
    const id = Number(e.currentTarget.dataset.id)
    const r = await wx.showModal({ title: '确认删除', content: '删除后无法恢复' })
    if (!r.confirm) return
    try {
      await adminDeleteActivity(id)
      wx.showToast({ title: '已删除', icon: 'success' })
      this.fetch()
    } catch (err) {
      wx.showToast({ title: (err as Error).message || '删除失败', icon: 'none' })
    }
  },
})
