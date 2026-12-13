import { localMinute, minuteIso } from '../../utils/local-time'
import {
  adminCreateActivity,
  adminGetActivity,
  adminUpdateActivity,
} from '../../services/activities'

interface FormState {
  title: string
  location: string
  organizer: string
  description: string
  cover_url: string
  capacity: string
  status: 'draft' | 'signing' | 'upcoming' | 'ongoing' | 'finished'
  start_at: string
  end_at: string
  signup_start_at: string
  signup_end_at: string
}

Page({
  data: {
    loading: false,
    loadFailed: false,
    uploading: false,
    uploadedCover: false,
    showCoverLink: false,
    isEdit: false,
    activityId: 0,
    form: {
      title: '',
      location: '',
      organizer: '',
      description: '',
      cover_url: '',
      capacity: '',
      status: 'signing',
      start_at: '',
      end_at: '',
      signup_start_at: '',
      signup_end_at: '',
    } as FormState,
    saving: false,
  },

  onLoad(opts: Record<string, string | undefined>) {
    const id = Number(opts.id)
    if (Number.isFinite(id) && id > 0) {
      this.setData({ isEdit: true, activityId: id })
      wx.setNavigationBarTitle({ title: '编辑活动' })
      this.load(id)
    } else {
      wx.setNavigationBarTitle({ title: '新建活动' })
    }
  },

  retryLoad() { void this.load(this.data.activityId) },

  async load(id: number) {
    this.setData({ loading: true, loadFailed: false })
    try {
      const a = await adminGetActivity(id)
      this.setData({
        uploadedCover: !!a.cover_url?.startsWith('/images/'),
        form: {
          title: a.title,
          location: a.location,
          organizer: a.organizer || '',
          description: a.description,
          cover_url: a.cover_url || '',
          capacity: a.capacity ? String(a.capacity) : '',
          status: a.status,
          start_at: localMinute(a.start_at),
          end_at: localMinute(a.end_at),
          signup_start_at: localMinute(a.signup_start_at),
          signup_end_at: localMinute(a.signup_end_at),
        },
      })
    } catch {
      this.setData({ loadFailed: true })
    } finally {
      this.setData({ loading: false })
    }
  },

  toggleCoverLink() { this.setData({ showCoverLink: !this.data.showCoverLink }) },

  onTitle(e: WechatMiniprogram.CustomEvent<{ value: string }>) { this.setData({ 'form.title': e.detail.value }) },
  onLocation(e: WechatMiniprogram.CustomEvent<{ value: string }>) { this.setData({ 'form.location': e.detail.value }) },
  onOrganizer(e: WechatMiniprogram.CustomEvent<{ value: string }>) { this.setData({ 'form.organizer': e.detail.value }) },
  onDesc(e: WechatMiniprogram.CustomEvent<{ value: string }>) { this.setData({ 'form.description': e.detail.value }) },
  onCover(e: WechatMiniprogram.CustomEvent<{ value: string }>) { this.setData({ 'form.cover_url': e.detail.value }) },
  onCapacity(e: WechatMiniprogram.CustomEvent<{ value: string }>) { this.setData({ 'form.capacity': e.detail.value }) },
  onStart(e: WechatMiniprogram.CustomEvent<{ value: string }>) { this.setData({ 'form.start_at': e.detail.value }) },
  onEnd(e: WechatMiniprogram.CustomEvent<{ value: string }>) { this.setData({ 'form.end_at': e.detail.value }) },
  onSignupStart(e: WechatMiniprogram.CustomEvent<{ value: string }>) { this.setData({ 'form.signup_start_at': e.detail.value }) },
  onSignupEnd(e: WechatMiniprogram.CustomEvent<{ value: string }>) { this.setData({ 'form.signup_end_at': e.detail.value }) },

  imageBusy(e: WechatMiniprogram.CustomEvent<{ value: boolean }>) {
    this.setData({ uploading: e.detail.value })
  },
  imageChanged(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    this.setData({ 'form.cover_url': e.detail.value, uploadedCover: !!e.detail.value })
  },
  async onSave() {
    if (this.data.uploading || this.data.saving) return
    const f = this.data.form
    if (!f.title.trim() || !f.location.trim()) {
      wx.showToast({ title: '请填写标题与地点', icon: 'none' })
      return
    }
    const times = {
      start_at: minuteIso(f.start_at),
      end_at: minuteIso(f.end_at),
      signup_start_at: minuteIso(f.signup_start_at),
      signup_end_at: minuteIso(f.signup_end_at),
    }
    if (!times.start_at || !times.end_at || !times.signup_start_at || !times.signup_end_at) {
      wx.showToast({ title: '请填写完整时间', icon: 'none' })
      return
    }
    if (f.end_at <= f.start_at || f.signup_end_at <= f.signup_start_at) {
      wx.showToast({ title: '结束时间需晚于开始时间', icon: 'none' })
      return
    }
    if (f.signup_end_at > f.end_at) {
      wx.showToast({ title: '报名截止不能晚于活动结束', icon: 'none' })
      return
    }
    const capacityNum = f.capacity.trim() ? Number(f.capacity) : null
    if (capacityNum !== null && Number.isNaN(capacityNum)) {
      wx.showToast({ title: '名额需为数字', icon: 'none' })
      return
    }
    this.setData({ saving: true })
    try {
      const payload = {
        title: f.title.trim(),
        location: f.location.trim(),
        organizer: f.organizer.trim() || null,
        description: f.description,
        cover_url: f.cover_url.trim() || null,
        capacity: capacityNum,
        ...times,
      }
      if (this.data.isEdit) await adminUpdateActivity(this.data.activityId, payload)
      else await adminCreateActivity({ ...payload, status: 'signing' })
      wx.showToast({ title: '已保存', icon: 'success' })
      setTimeout(() => wx.navigateBack(), 600)
    } catch (e) {
      wx.showToast({ title: (e as Error).message || '保存失败', icon: 'none' })
    } finally {
      this.setData({ saving: false })
    }
  },
})
