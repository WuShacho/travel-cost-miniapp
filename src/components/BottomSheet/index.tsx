/** 底部弹层：标题 + 描述 + 内容，遮罩点击关闭（视觉对齐原型 BottomSheet） */
import { PropsWithChildren } from 'react'
import { View, Text } from '@tarojs/components'
import Icon from '../Icon'
import './index.scss'

interface BottomSheetProps {
  open: boolean
  title: string
  description?: string
  onClose: () => void
}

export default function BottomSheet({ open, title, description, onClose, children }: PropsWithChildren<BottomSheetProps>) {
  if (!open) return null
  return (
    <View className='bottom-sheet-root' catchMove>
      <View className='bottom-sheet-mask' onClick={onClose} />
      <View className='bottom-sheet-panel'>
        <View className='bottom-sheet-grip' />
        <View className='bottom-sheet-head'>
          <View className='bottom-sheet-copy'>
            <Text className='bottom-sheet-title'>{title}</Text>
            {description ? <Text className='bottom-sheet-description'>{description}</Text> : null}
          </View>
          <View className='bottom-sheet-close' onClick={onClose}>
            <Icon name='cross' size={32} color='#53656d' />
          </View>
        </View>
        <View className='bottom-sheet-body'>{children}</View>
      </View>
    </View>
  )
}
