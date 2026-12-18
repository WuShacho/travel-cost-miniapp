/** UI 辅助：轻提示、自定义导航栏的状态栏高度 */
import Taro from '@tarojs/taro'

export function toast(title: string) {
  Taro.showToast({ title, icon: 'none', duration: 1800 })
}

let cachedStatusBarHeight: number | null = null

/** 状态栏高度（px），自定义导航栏页面顶部留白用 */
export function getStatusBarHeight(): number {
  if (cachedStatusBarHeight !== null) return cachedStatusBarHeight
  try {
    const info = Taro.getWindowInfo()
    cachedStatusBarHeight = info.statusBarHeight ?? 20
  } catch (err) {
    cachedStatusBarHeight = 20
  }
  return cachedStatusBarHeight
}

/** 自定义导航栏几何：对齐并避让微信右上角胶囊按钮 */
export interface NavMetrics {
  /** 状态栏高度 px */
  statusBarHeight: number
  /** 导航栏内容行高度 px（与胶囊等高对齐的一行） */
  navBarHeight: number
  /** 胶囊按钮高度 px */
  capsuleHeight: number
  /** 需要在右侧预留的宽度 px（避免内容压到胶囊下方） */
  capsuleReserve: number
  /** 内容区顶部偏移 px = statusBarHeight + navBarHeight */
  totalTop: number
}

let cachedNav: NavMetrics | null = null

export function getNavMetrics(): NavMetrics {
  if (cachedNav) return cachedNav
  let statusBarHeight = 20
  let navBarHeight = 44
  let capsuleHeight = 32
  let capsuleReserve = 100
  try {
    const info = Taro.getWindowInfo()
    statusBarHeight = info.statusBarHeight ?? 20
    const windowWidth = info.windowWidth ?? 375
    const rect = Taro.getMenuButtonBoundingClientRect()
    if (rect && rect.height > 0) {
      capsuleHeight = rect.height
      // 标准算法：导航栏高 = (胶囊上边距 - 状态栏高) * 2 + 胶囊高，使内容行与胶囊垂直居中对齐；
      // 部分环境胶囊矩形异常（top < 状态栏）会算出负值，兜底不小于 40px 避免返回键被裁没
      navBarHeight = Math.max(40, (rect.top - statusBarHeight) * 2 + rect.height)
      // 右侧预留 = 屏宽 - 胶囊左边缘（含胶囊与右边缘的安全间距），兜底限幅防异常值
      capsuleReserve = Math.min(160, Math.max(90, windowWidth - rect.left))
    }
  } catch (err) {
    // 保底默认值
  }
  cachedNav = {
    statusBarHeight,
    navBarHeight,
    capsuleHeight,
    capsuleReserve,
    totalTop: statusBarHeight + navBarHeight,
  }
  return cachedNav
}

/** 币种符号（结算展示用） */
export const CURRENCY_SYMBOL: Record<string, string> = {
  CNY: '¥',
  JPY: 'JP¥',
  USD: '$',
  EUR: '€',
  KRW: '₩',
  THB: '฿',
  HKD: 'HK$',
}

export function currencySymbol(currency: string): string {
  return CURRENCY_SYMBOL[currency] ?? '¥'
}

export const CURRENCY_NAME: Record<string, string> = {
  CNY: '人民币',
  JPY: '日元',
  USD: '美元',
  EUR: '欧元',
  KRW: '韩元',
  THB: '泰铢',
  HKD: '港币',
}
