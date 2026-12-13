import { getActivity } from '../../services/activities'
import { downloadPosterCode, resolveImage } from '../../services/images'
import { localMinute } from '../../utils/local-time'
import { t } from '../../utils/i18n'
import type { ActivityDetail } from '../../types/api'

async function loadCover(src: string | null | undefined) {
  if (src) {
    try {
      return await wx.getImageInfo({ src: await resolveImage(src) })
    } catch { /* Use the home cover when the original is unavailable. */ }
  }
  return { ...await wx.getImageInfo({ src: '/assets/home-campus.jpg' }), path: '/assets/home-campus.jpg' }
}

function drawLines(ctx: WechatMiniprogram.CanvasContext, value: string, y: number, step: number, limit: number) {
  let line = ''
  for (const char of Array.from(value.replace(/\s+/g, ' '))) {
    if (ctx.measureText(line + char).width > 327) {
      if (--limit === 0) {
        const chars = Array.from(line)
        while (chars.length && ctx.measureText(chars.join('') + '…').width > 327) chars.pop()
        ctx.fillText(chars.join('') + '…', 24, y)
        return
      }
      ctx.fillText(line, 24, y)
      line = ''
      y += step
    }
    line += char
  }
  ctx.fillText(line, 24, y)
}

Page({
  data: {
    id: 0,
    activity: null as ActivityDetail | null,
    posterPath: '',
    loading: false,
  },

  onLoad(options: Record<string, string | undefined>) {
    this.setData({ id: Number(options.id) || 0 })
    void this.load()
  },

  async load() {
    if (this.data.loading || !this.data.id) return
    this.setData({ loading: true })
    try {
      const activity = await getActivity(this.data.id)
      this.setData({ activity })
      const [cover, code] = await Promise.all([
        loadCover(activity.cover_url),
        activity.status === 'draft' ? '' : downloadPosterCode(activity.id),
      ])
      const height = code ? 570 : 490
      const ctx = wx.createCanvasContext('posterCanvas')
      ctx.setFillStyle('#fffcf8')
      ctx.fillRect(0, 0, 375, height)
      const scale = Math.max(375 / cover.width, 210 / cover.height)
      const w = 375 / scale
      const h = 210 / scale
      ctx.drawImage(cover.path, (cover.width - w) / 2, (cover.height - h) / 2, w, h, 0, 0, 375, 210)
      ctx.setFillStyle('#92392c')
      ctx.setFontSize(14)
      drawLines(ctx, activity.organizer || '校友活动', 244, 20, 1)
      ctx.setFillStyle('#332820')
      ctx.setFontSize(23)
      drawLines(ctx, activity.title, 282, 32, 2)
      ctx.setFillStyle('#76665a')
      ctx.setFontSize(15)
      drawLines(ctx, '时间   ' + localMinute(activity.start_at).replace('T', ' '), 354, 22, 1)
      drawLines(ctx, '地点   ' + activity.location, 384, 22, 2)
      ctx.setFillStyle('#e9e0d5')
      ctx.fillRect(24, 430, 327, 1)
      ctx.setFillStyle('#92392c')
      ctx.setFontSize(17)
      ctx.fillText('圆螺岭同学录', 24, code ? 494 : 467)
      if (code) {
        ctx.drawImage(code, 241, 445, 110, 110)
        ctx.setFillStyle('#76665a')
        ctx.setFontSize(13)
        ctx.fillText('微信扫码查看活动', 24, 522)
      }
      await new Promise<void>(resolve => ctx.draw(false, resolve))
      const result = await wx.canvasToTempFilePath({
        canvasId: 'posterCanvas', width: 375, height, destWidth: 750, destHeight: height * 2,
      })
      this.setData({ posterPath: result.tempFilePath })
    } catch {
      this.setData({ posterPath: '' })
    } finally {
      this.setData({ loading: false })
    }
  },

  onShareAppMessage() {
    return { title: this.data.activity?.title || '校友活动', path: '/pages/login/login?activity=' + this.data.id }
  },

  async onSave() {
    const path = this.data.posterPath
    if (!path) {
      void this.load()
      return
    }
    try {
      await wx.saveImageToPhotosAlbum({ filePath: path })
      wx.showToast({ title: t('poster.saved'), icon: 'success' })
    } catch {
      wx.showToast({ title: t('poster.save_failed'), icon: 'none' })
    }
  },
})
