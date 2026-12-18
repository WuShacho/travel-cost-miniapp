import Taro from '@tarojs/taro'
import shareCover from '../assets/share-cover.png'

/**
 * 分享卡片封面图路径。
 * 直接传打包后的代码包路径（/assets/share-cover.png）在开发者工具分享预览里加载失败，
 * 所以在首次分享前把图复制到用户数据目录，用本地文件路径作为 imageUrl（微信官方支持的类型）。
 */
let cachedPath = ''

export function getShareCoverPath(): string {
  if (cachedPath) return cachedPath
  try {
    const fs = Taro.getFileSystemManager()
    const dest = `${Taro.env.USER_DATA_PATH}/share-cover.png`
    try {
      fs.accessSync(dest)
    } catch {
      fs.copyFileSync(shareCover, dest)
    }
    cachedPath = dest
    return dest
  } catch {
    // 复制失败时退回代码包路径，真机上通常仍可用
    return shareCover
  }
}
