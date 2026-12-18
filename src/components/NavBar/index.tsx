/**
 * 胶囊感知自定义导航栏
 * 对齐并避让微信右上角胶囊（···⊙）：内容行与胶囊等高垂直居中，右侧预留胶囊宽度。
 * 支持返回按钮（可带文字标签）与标题；用于所有 navigationStyle:'custom' 页面。
 */
import { View, Text } from '@tarojs/components'
import Taro from '@tarojs/taro'
import Icon from '../Icon'
import { getNavMetrics } from '../../utils/ui'
import './index.scss'

interface NavBarProps {
  /** 标题（居中或跟随返回按钮，见样式） */
  title?: string
  /** 是否显示返回按钮，默认 true；首页可设 false */
  showBack?: boolean
  /** 返回按钮文字标签，如「全部旅程」 */
  backLabel?: string
  /** 自定义返回行为，默认 navigateBack（无上级则回首页） */
  onBack?: () => void
  /** 透明模式：无背景/描边，用于 hero 页面 */
  transparent?: boolean
}

export default function NavBar({ title, showBack = true, backLabel, onBack, transparent }: NavBarProps) {
  const nav = getNavMetrics()

  const handleBack = () => {
    if (onBack) {
      onBack()
      return
    }
    if (Taro.getCurrentPages().length > 1) {
      Taro.navigateBack()
    } else {
      Taro.redirectTo({ url: '/pages/index/index' })
    }
  }

  return (
    <View
      className={`app-navbar ${transparent ? 'transparent' : ''}`}
      style={{ minHeight: `${nav.totalTop}px`, paddingTop: `${nav.statusBarHeight}px` }}
    >
      <View
        className='app-navbar-row'
        style={{ minHeight: `${nav.navBarHeight}px`, paddingRight: `${nav.capsuleReserve}px` }}
      >
        {showBack ? (
          <View className='app-navbar-back' onClick={handleBack} hoverClass='app-navbar-back-hover'>
            <Icon name='chevron-left' size={40} color='#17364a' />
            {backLabel ? <Text className='app-navbar-back-label'>{backLabel}</Text> : null}
          </View>
        ) : (
          <View className='app-navbar-back placeholder' />
        )}
        {title ? <Text className='app-navbar-title serif'>{title}</Text> : null}
      </View>
    </View>
  )
}
