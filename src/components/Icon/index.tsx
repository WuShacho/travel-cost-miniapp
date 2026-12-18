/** 线性图标（feather 风格），data-uri SVG 渲染，颜色/尺寸可配 */
import { Image } from '@tarojs/components'

const PATHS: Record<string, string> = {
  trash: "<polyline points='3 6 5 6 21 6'/><path d='M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'/>",
  camera: "<path d='M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z'/><circle cx='12' cy='13' r='4'/>",
  pencil: "<path d='M12 20h9'/><path d='M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z'/>",
  share: "<circle cx='18' cy='5' r='3'/><circle cx='6' cy='12' r='3'/><circle cx='18' cy='19' r='3'/><line x1='8.59' y1='13.51' x2='15.42' y2='17.49'/><line x1='15.41' y1='6.51' x2='8.59' y2='10.49'/>",
  copy: "<rect x='9' y='9' width='13' height='13' rx='2'/><path d='M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1'/>",
  upload: "<path d='M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4'/><polyline points='17 8 12 3 7 8'/><line x1='12' y1='3' x2='12' y2='15'/>",
  file: "<path d='M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z'/><polyline points='14 2 14 8 20 8'/><line x1='16' y1='13' x2='8' y2='13'/><line x1='16' y1='17' x2='8' y2='17'/>",
  person: "<path d='M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2'/><circle cx='12' cy='7' r='4'/>",
  calendar: "<rect x='3' y='4' width='18' height='18' rx='2'/><line x1='16' y1='2' x2='16' y2='6'/><line x1='8' y1='2' x2='8' y2='6'/><line x1='3' y1='10' x2='21' y2='10'/>",
  reader: "<path d='M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z'/><path d='M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z'/>",
  update: "<polyline points='23 4 23 10 17 10'/><path d='M20.49 15a9 9 0 1 1-2.12-9.36L23 10'/>",
  check: "<polyline points='20 6 9 17 4 12'/>",
  plus: "<line x1='12' y1='5' x2='12' y2='19'/><line x1='5' y1='12' x2='19' y2='12'/>",
  cross: "<line x1='18' y1='6' x2='6' y2='18'/><line x1='6' y1='6' x2='18' y2='18'/>",
  'chevron-right': "<polyline points='9 18 15 12 9 6'/>",
  'chevron-left': "<polyline points='15 18 9 12 15 6'/>",
  'chevron-down': "<polyline points='6 9 12 15 18 9'/>",
  enter: "<path d='M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4'/><polyline points='10 17 15 12 10 7'/><line x1='15' y1='12' x2='3' y2='12'/>",
  backpack: "<path d='M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z'/><line x1='3' y1='6' x2='21' y2='6'/><path d='M16 10a4 4 0 0 1-8 0'/>",
  'card-plus': "<rect x='2' y='5' width='20' height='14' rx='2'/><line x1='12' y1='9' x2='12' y2='15'/><line x1='9' y1='12' x2='15' y2='12'/>",
  warning: "<path d='M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z'/><line x1='12' y1='9' x2='12' y2='13'/><line x1='12' y1='17' x2='12.01' y2='17'/>",
  message: "<path d='M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z'/>",
}

interface IconProps {
  name: keyof typeof PATHS | string
  /** rpx 尺寸 */
  size?: number
  color?: string
  strokeWidth?: number
  className?: string
}

// 微信 image 组件不支持 URL-encoded 的 SVG data-uri，必须用 base64；小程序无 btoa，自实现（SVG 内容纯 ASCII）
const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function toBase64(input: string): string {
  let out = ''
  for (let i = 0; i < input.length; i += 3) {
    const a = input.charCodeAt(i) & 0xff
    const hasB = i + 1 < input.length
    const hasC = i + 2 < input.length
    const b = hasB ? input.charCodeAt(i + 1) & 0xff : 0
    const c = hasC ? input.charCodeAt(i + 2) & 0xff : 0
    const triplet = (a << 16) | (b << 8) | c
    out +=
      B64_CHARS[(triplet >> 18) & 63] +
      B64_CHARS[(triplet >> 12) & 63] +
      (hasB ? B64_CHARS[(triplet >> 6) & 63] : '=') +
      (hasC ? B64_CHARS[triplet & 63] : '=')
  }
  return out
}

const srcCache = new Map<string, string>()

function iconSrc(name: string, color: string, strokeWidth: number): string {
  const key = `${name}|${color}|${strokeWidth}`
  const cached = srcCache.get(key)
  if (cached) return cached
  const path = PATHS[name] ?? ''
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='${color}' stroke-width='${strokeWidth}' stroke-linecap='round' stroke-linejoin='round'>${path}</svg>`
  const src = `data:image/svg+xml;base64,${toBase64(svg)}`
  srcCache.set(key, src)
  return src
}

export default function Icon({ name, size = 36, color = '#17364a', strokeWidth = 1.8, className = '' }: IconProps) {
  return (
    <Image
      className={className}
      style={{ width: `${size}rpx`, height: `${size}rpx`, display: 'block' }}
      src={iconSrc(name, color, strokeWidth)}
    />
  )
}
