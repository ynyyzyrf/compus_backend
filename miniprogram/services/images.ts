import { BASE_URL } from '../config/env'
import { session } from '../utils/session'

export type ImageKind = 'avatar' | 'activity' | 'article'

export async function chooseImage(): Promise<string> {
  try {
    const result = await wx.chooseMedia({
      count: 1, mediaType: ['image'], sourceType: ['album', 'camera'], sizeType: ['compressed'],
    })
    const file = result.tempFiles[0]
    if (!file) return ''
    if (file.size > 10 * 1024 * 1024) throw new Error('请选择 10 MB 以内的图片')
    return file.tempFilePath
  } catch (error) {
    if (/cancel/i.test((error as { errMsg?: string }).errMsg || '')) return ''
    throw error instanceof Error ? error : new Error('无法选择图片，请检查相册权限')
  }
}

export function uploadImage<T>(path: string, filePath: string): Promise<T> {
  const token = session.getToken()
  if (!token) return Promise.reject(new Error('请先登录'))
  return new Promise((resolve, reject) => {
    wx.uploadFile({
      url: BASE_URL + path, filePath, name: 'file', timeout: 30000,
      header: { Authorization: 'Bearer ' + token },
      success(res) {
        if (session.getToken() !== token) return reject(new Error('登录状态已改变，请重试'))
        try {
          const body = JSON.parse(res.data)
          if (res.statusCode === 201) return resolve(body)
          reject(new Error(typeof body.detail === 'string' ? body.detail : '上传失败，请重新选择图片'))
        } catch {
          reject(new Error('上传失败，请检查图片大小或稍后重试'))
        }
      },
      fail: () => reject(new Error('图片上传失败，请检查网络后重试')),
    })
  })
}

// Coalesce concurrent thumbnail requests, without persisting private files across accounts.
const downloading = new Map<string, Promise<string>>()
export function resolveImage(src: string): Promise<string> {
  if (!src.startsWith('/images/')) return Promise.resolve(src)
  const token = session.getToken()
  if (!token || !/^\/images\/[0-9a-f-]{36}$/.test(src)) return Promise.reject(new Error('图片不可用'))
  return downloadPrivate(src, token)
}

export function downloadPosterCode(id: number): Promise<string> {
  const token = session.getToken()
  if (!token || !Number.isSafeInteger(id) || id <= 0) return Promise.resolve('')
  return downloadPrivate('/activities/' + id + '/poster-code', token).catch(() => '')
}

function downloadPrivate(src: string, token: string): Promise<string> {
  const key = token + src
  const existing = downloading.get(key)
  if (existing) return existing
  const task = new Promise<string>((resolve, reject) => {
    wx.downloadFile({
      url: BASE_URL + src, timeout: 10000,
      header: { Authorization: 'Bearer ' + token },
      success(res) {
        if (res.statusCode === 200 && token === session.getToken()) resolve(res.tempFilePath)
        else reject(new Error('图片不可用'))
      },
      fail: reject,
    })
  }).finally(() => downloading.delete(key))
  downloading.set(key, task)
  return task
}
