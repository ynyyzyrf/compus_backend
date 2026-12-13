import {
  adminDeleteArticle,
  adminListArticles,
} from '../../services/articles'
import { ensureLogin } from '../../services/auth'
import { session } from '../../utils/session'
import type { ArticleAdminOut } from '../../types/api'

const STATUS_TABS = [
  { key: '', label: '全部' },
  { key: 'published', label: '已发布' },
  { key: 'draft', label: '草稿' },
  { key: 'offline', label: '已下架' },
]

Page({
  data: {
    loadFailed: false,
    tabs: STATUS_TABS,
    current: 0,
    items: [] as ArticleAdminOut[],
    total: 0,
    loading: false,
  },

  onShow() {
    if (!this.data.items.length) this.fetch()
    else this.fetch()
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
    const status = STATUS_TABS[this.data.current].key as 'draft' | 'published' | 'offline' | undefined
    this.setData({ loadFailed: false, loading: true })
    try {
      const page = await adminListArticles({ status, page: 1, page_size: 50 })
      this.setData({ items: page.items, total: page.total })
    } catch {
      this.setData({ loadFailed: true })
    } finally {
      this.setData({ loading: false })
    }
  },

  onTabChange(e: WechatMiniprogram.CustomEvent<{ value: number }>) {
    this.setData({ current: e.detail.value })
    this.fetch()
  },

  onNew() {
    wx.navigateTo({ url: '/pages/admin-article-editor/admin-article-editor' })
  },

  onEdit(e: WechatMiniprogram.BaseEvent) {
    const id = e.currentTarget.dataset.id as number
    wx.navigateTo({ url: `/pages/admin-article-editor/admin-article-editor?id=${id}` })
  },

  async onDelete(e: WechatMiniprogram.BaseEvent) {
    const id = Number(e.currentTarget.dataset.id)
    const res = await wx.showModal({
      title: '确认删除',
      content: '删除后无法恢复，确定吗？',
    })
    if (!res.confirm) return
    try {
      await adminDeleteArticle(id)
      wx.showToast({ title: '已删除', icon: 'success' })
      this.fetch()
    } catch (err) {
      wx.showToast({ title: (err as Error).message || '删除失败', icon: 'none' })
    }
  },
})
