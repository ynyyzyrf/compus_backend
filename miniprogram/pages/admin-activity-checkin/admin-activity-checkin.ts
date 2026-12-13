import { adminIssueCheckinCode } from '../../services/activities'

function fmt(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

Page({
  data: {
    activityId: 0,
    token: '',
    qr: '',
    expiresAtText: '',
    loading: false,
  },

  onLoad(opts: Record<string, string | undefined>) {
    const id = Number(opts.id)
    if (Number.isFinite(id) && id > 0) this.setData({ activityId: id })
  },

  onShow() {
    this.refresh()
  },

  async refresh() {
    if (!this.data.activityId || this.data.loading) return
    this.setData({ loading: true, token: '', qr: '' })
    try {
      const r = await adminIssueCheckinCode(this.data.activityId)
      this.setData({ qr: r.qr_data_url || '', token: r.token, expiresAtText: fmt(r.expires_at) })
    } catch {
      wx.showToast({ title: '生成失败', icon: 'none' })
    } finally {
      this.setData({ loading: false })
    }
  },

  copyToken() {
    if (!this.data.token) return
    wx.setClipboardData({ data: this.data.token, fail: () => wx.showToast({ title: '复制失败', icon: 'none' }) })
  },

  onImageError() {
    this.setData({ qr: '' })
  },
})
