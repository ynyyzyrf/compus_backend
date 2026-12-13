import { chooseImage, uploadImage } from '../../services/images'
import { listActivityPhotos } from '../../services/photos'
import type { PhotoOut } from '../../types/api'
import { locale, t } from '../../utils/i18n'

Page({
  data: {
    loadFailed: false,
    lang: locale.get(),
    activityId: 0,
    photos: [] as PhotoOut[],
    loading: true,
    uploading: false,
    copy: {
      title: '',
      empty: '',
      upload: '',
    },
  },

  onLoad(opts: Record<string, string | undefined>) {
    const id = Number(opts.id)
    this.setData({ activityId: Number.isFinite(id) ? id : 0 })
    this.syncCopy()
    if (id) this.load()
  },

  onPullDownRefresh() {
    this.load().finally(() => wx.stopPullDownRefresh())
  },

  syncCopy() {
    this.setData({
      lang: locale.get(),
      copy: {
        title: t('photos.album.title'),
        empty: t('photos.album.empty'),
        upload: t('photos.album.upload'),
      },
    })
    wx.setNavigationBarTitle({ title: t('photos.album.title') })
  },

  async load() {
    if (!this.data.activityId) return
    this.setData({ loadFailed: false, loading: true })
    try {
      const photos = await listActivityPhotos(this.data.activityId)
      this.setData({ photos })
    } catch {
      this.setData({ loadFailed: true })
    } finally {
      this.setData({ loading: false })
    }
  },

  async onUpload() {
    if (this.data.uploading || !this.data.activityId) return
    this.setData({ uploading: true })
    try {
      const file = await chooseImage()
      if (!file) return
      const photo = await uploadImage<PhotoOut>('/activities/' + this.data.activityId + '/photos/upload', file)
      wx.showToast({ title: photo.status === 'approved' ? '已发布' : '已提交审核', icon: 'success' })
      await this.load().catch(() => wx.showToast({ title: '上传成功，请下拉刷新', icon: 'none' }))
    } catch (error) {
      wx.showToast({ title: (error as Error).message || '上传失败', icon: 'none' })
    } finally {
      this.setData({ uploading: false })
    }
  },
})
