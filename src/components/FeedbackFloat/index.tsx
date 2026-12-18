/**
 * 客服反馈入口（文字胶囊）
 * 必须使用微信原生 Button openType='contact' 才能唤起客服会话（View + onClick 无效）。
 * 首页与房间页共用；不页面底部留白计算，纯文档流内联控件。
 */
import { Button, Text, View } from '@tarojs/components'
import Icon from '../Icon'
import './index.scss'

export default function FeedbackFloat() {
  return (
    <Button
      className='feedback-chip'
      openType='contact'
      sessionFrom='feedback_float'
      hoverClass='feedback-chip-hover'
      aria-label='反馈建议'
    >
      <View className='feedback-chip-pill'>
        <Icon name='message' size={26} color='#53656d' strokeWidth={1.9} />
        <Text className='feedback-chip-label'>反馈建议</Text>
      </View>
    </Button>
  )
}
