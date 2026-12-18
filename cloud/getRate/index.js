// 汇率获取云函数
// 主API: frankfurter.dev（免费、无需API Key）
// 备用API: open.er-api.com（免费、无需API Key）
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const FRANKFURTER_BASE = 'https://api.frankfurter.dev/v1'
const FALLBACK_BASE = 'https://open.er-api.com/v6'

// frankfurter.dev 支持的货币
const FRANKFURTER_CURRENCIES = new Set([
  'AUD', 'BRL', 'CAD', 'CHF', 'CNY', 'CZK', 'DKK', 'EUR', 'GBP', 'HKD',
  'HUF', 'IDR', 'ILS', 'INR', 'ISK', 'JPY', 'KRW', 'MXN', 'MYR', 'NOK',
  'NZD', 'PHP', 'PLN', 'RON', 'SEK', 'SGD', 'THB', 'TRY', 'USD', 'ZAR',
])

// 支持的货币列表
const SUPPORTED_CURRENCIES = {
  CNY: { name: '人民币', symbol: '¥' },
  USD: { name: '美元', symbol: '$' },
  EUR: { name: '欧元', symbol: '€' },
  JPY: { name: '日元', symbol: '¥' },
  GBP: { name: '英镑', symbol: '£' },
  KRW: { name: '韩元', symbol: '₩' },
  HKD: { name: '港币', symbol: 'HK$' },
  TWD: { name: '新台币', symbol: 'NT$' },
  THB: { name: '泰铢', symbol: '฿' },
  SGD: { name: '新加坡元', symbol: 'S$' },
  AUD: { name: '澳元', symbol: 'A$' },
  CAD: { name: '加元', symbol: 'CA$' },
  CHF: { name: '瑞士法郎', symbol: 'CHF' },
  NZD: { name: '新西兰元', symbol: 'NZ$' },
  MYR: { name: '马来西亚林吉特', symbol: 'RM' },
  IDR: { name: '印尼盾', symbol: 'Rp' },
  PHP: { name: '菲律宾比索', symbol: '₱' },
  VND: { name: '越南盾', symbol: '₫' },
  INR: { name: '印度卢比', symbol: '₹' },
  RUB: { name: '俄罗斯卢布', symbol: '₽' },
  TRY: { name: '土耳其里拉', symbol: '₺' },
  AED: { name: '阿联酋迪拉姆', symbol: 'د.إ' },
  BRL: { name: '巴西雷亚尔', symbol: 'R$' },
  MXN: { name: '墨西哥比索', symbol: '$' },
  ZAR: { name: '南非兰特', symbol: 'R' },
  SEK: { name: '瑞典克朗', symbol: 'kr' },
  NOK: { name: '挪威克朗', symbol: 'kr' },
  DKK: { name: '丹麦克朗', symbol: 'kr' },
  PLN: { name: '波兰兹罗提', symbol: 'zł' },
  CZK: { name: '捷克克朗', symbol: 'Kč' },
  HUF: { name: '匈牙利福林', symbol: 'Ft' },
  ILS: { name: '以色列新谢克尔', symbol: '₪' },
  CLP: { name: '智利比索', symbol: '$' },
  ISK: { name: '冰岛克朗', symbol: 'kr' },
  RON: { name: '罗马尼亚列伊', symbol: 'lei' },
}

// Nodejs16.13 运行时没有全局 fetch，这里用内置 https 模块请求（单次 2s 超时，避免函数整体 3s 超时）
const https = require('https')

function httpsGetJson(url, timeoutMs) {
  return new Promise((resolve) => {
    const req = https.get(url, { timeout: timeoutMs || 2000 }, (res) => {
      if (!res || res.statusCode < 200 || res.statusCode >= 300) {
        res && res.resume()
        resolve(null)
        return
      }
      let raw = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => {
        raw += chunk
      })
      res.on('end', () => {
        try {
          resolve(JSON.parse(raw))
        } catch {
          resolve(null)
        }
      })
    })
    req.on('timeout', () => {
      req.destroy()
      resolve(null)
    })
    req.on('error', () => resolve(null))
  })
}

async function getRateFromFrankfurter(from, to) {
  const url = `${FRANKFURTER_BASE}/latest?from=${from}&to=${to}`
  const data = await httpsGetJson(url)
  if (!data || !data.rates) return null
  return data.rates[to] ?? null
}

async function getRateFromFallback(from, to) {
  const url = `${FALLBACK_BASE}/latest/${from}`
  const data = await httpsGetJson(url)
  if (!data || !data.rates) return null
  return data.rates[to] ? data.rates[to] : null
}

exports.main = async (event, context) => {
  const { from, to, action } = event

  // 获取货币列表
  if (action === 'currencies') {
    const currencies = Object.entries(SUPPORTED_CURRENCIES).map(([code, info]) => ({
      code,
      name: info.name,
      symbol: info.symbol,
    }))
    return { success: true, currencies }
  }

  // 获取汇率
  const fromCurrency = (from || 'USD').toUpperCase()
  const toCurrency = (to || 'CNY').toUpperCase()

  if (fromCurrency === toCurrency) {
    return { success: true, from: fromCurrency, to: toCurrency, rate: 1 }
  }

  let rate = null

  if (FRANKFURTER_CURRENCIES.has(fromCurrency) && FRANKFURTER_CURRENCIES.has(toCurrency)) {
    rate = await getRateFromFrankfurter(fromCurrency, toCurrency)
  }

  if (rate === null) {
    rate = await getRateFromFallback(fromCurrency, toCurrency)
  }

  if (rate === null) {
    return { success: false, error: `无法获取 ${fromCurrency} -> ${toCurrency} 的汇率` }
  }

  return { success: true, from: fromCurrency, to: toCurrency, rate }
}
