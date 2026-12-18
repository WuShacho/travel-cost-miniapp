import Taro from '@tarojs/taro'

declare const APP_VERSION: string

/**
 * 展示用版本号：
 * 正式环境取出微信账号信息里的真实上传版本号；开发者工具/未发布环境返回 dev 等占位值时，
 * 回退到构建时写入的 package.json version（见 config/index.js defineConstants）。
 */
export function getAppVersion(): string {
  try {
    const account = Taro.getAccountInfoSync ? Taro.getAccountInfoSync() : null
    const version = account && account.miniProgram ? account.miniProgram.version : ''
    if (version && version !== 'dev' && version !== 'develop') return version
  } catch {
    // 拿不到账号信息时直接走构建版本兜底
  }
  return typeof APP_VERSION === 'string' && APP_VERSION ? APP_VERSION : ''
}
