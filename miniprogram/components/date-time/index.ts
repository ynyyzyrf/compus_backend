interface DateTimePicker {
  data: { day: string; time: string; dateOnly: boolean }
  setData(value: { day: string; time: string }): void
  triggerEvent(name: string, detail: { value: string }): void
}

Component({
  properties: {
    value: String,
    optional: Boolean,
    dateOnly: Boolean,
  },
  data: { day: '', time: '' },
  observers: {
    value(this: DateTimePicker, value: string) {
      const [day, time = ''] = (value || '').split('T')
      this.setData({ day, time })
    },
  },
  methods: {
    pick(this: DateTimePicker, e: WechatMiniprogram.CustomEvent<{ value: string }>) {
      const isDay = e.currentTarget.dataset.part === 'day'
      const day = isDay ? e.detail.value : this.data.day
      const time = isDay ? this.data.time : e.detail.value
      this.triggerEvent('change', { value: this.data.dateOnly ? day : day + 'T' + time })
    },
    clear(this: DateTimePicker) { this.triggerEvent('change', { value: '' }) },
  },
})
