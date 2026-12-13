import { resolveImage } from '../../services/images'

interface ImageView {
  data: { src: string; path: string; preview: boolean }
  setData(value: { path?: string; failed?: boolean }): void
  triggerEvent(name: string): void
  fail(): void
}

Component({
  properties: {
    src: { type: String, value: '' },
    preview: Boolean,
    mode: { type: String, value: 'aspectFill' },
  },
  data: { path: '', failed: false },
  observers: {
    src(this: ImageView, src: string) {
      this.setData({ path: '', failed: false })
      if (!src) return
      if (!src.startsWith('/images/')) { this.setData({ path: src }); return }
      resolveImage(src).then(path => {
        if (this.data.src === src) this.setData({ path })
      }).catch(() => {
        if (this.data.src === src) this.fail()
      })
    },
  },
  methods: {
    fail(this: ImageView) {
      this.setData({ failed: true })
      this.triggerEvent('error')
    },
    enlarge(this: ImageView) {
      if (this.data.preview && this.data.path) wx.previewImage({ urls: [this.data.path] })
    },
  },
})
