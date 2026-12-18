/**
 * 统一头像组件
 * 全站成员/用户头像的唯一实现：圆形、同一底色与描边；已设置头像显示图片，
 * 未设置（或图片加载失败）显示同一套人像占位，保证跨页面视觉一致。
 */
import { useEffect, useState } from 'react'
import { View, Image } from '@tarojs/components'
import Icon from '../Icon'
import './index.scss'

interface AvatarProps {
  /** 头像地址；为空时使用默认占位 */
  src?: string | null
  /** 直径，单位 rpx（与 SCSS 中的 px 等价） */
  size?: number
  /** 占位人像图标尺寸，默认按直径比例 */
  iconSize?: number
  className?: string
}

export default function Avatar({ src, size = 80, iconSize, className = '' }: AvatarProps) {
  const [failed, setFailed] = useState(false)

  // 头像换图后重置加载失败状态，避免沿用上一张的失败结果
  useEffect(() => {
    setFailed(false)
  }, [src])

  const showImage = Boolean(src) && !failed

  return (
    <View
      className={`avatar-badge ${className}`}
      style={{ width: `${size}rpx`, height: `${size}rpx` }}
    >
      {showImage ? (
        <Image
          className='avatar-badge-img'
          src={src as string}
          mode='aspectFill'
          onError={() => setFailed(true)}
        />
      ) : (
        <Icon name='person' size={iconSize ?? Math.round(size * 0.46)} color='#53656d' />
      )}
    </View>
  )
}
