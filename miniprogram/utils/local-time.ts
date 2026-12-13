const pad = (n: number) => String(n).padStart(2, '0')

export function localMinute(iso?: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-') +
    'T' + pad(d.getHours()) + ':' + pad(d.getMinutes())
}

export function minuteIso(value: string): string {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return ''
  const [y, m, d, h, i] = value.split(/[-T:]/).map(Number)
  const iso = new Date(y, m - 1, d, h, i).toISOString()
  return localMinute(iso) === value ? iso : ''
}
