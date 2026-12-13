import { chooseImage, uploadImage } from '../../services/images'
import type { ImageKind } from '../../services/images'

interface Picker {
  data: { kind: ImageKind; busy: boolean; disabled: boolean }
  setData(value: { busy: boolean }): void
  triggerEvent(name: string, detail: { value: boolean | string }): void
}

Component({
  properties: { kind: String, src: String, disabled: Boolean },
  data: { busy: false },
  methods: {
    async choose(this: Picker) {
      if (this.data.busy || this.data.disabled) return
      this.setData({ busy: true })
      this.triggerEvent('busy', { value: true })
      try {
        const file = await chooseImage()
        if (!file) return
        const kind = this.data.kind
        const { url } = await uploadImage<{ url: string }>('/images/' + kind, file)
        this.triggerEvent('change', { value: url })
      } catch (error) {
        wx.showToast({ title: (error as Error).message || '上传失败', icon: 'none' })
      } finally {
        this.setData({ busy: false })
        this.triggerEvent('busy', { value: false })
      }
    },
    clear(this: Picker) {
      if (!this.data.busy && !this.data.disabled) this.triggerEvent('change', { value: '' })
    },
  },
})
