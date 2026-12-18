import { Component, PropsWithChildren } from 'react'
import Taro from '@tarojs/taro'
import { ensureIdentity, bootstrapFromCloud } from './store'
import './app.scss'

class App extends Component<PropsWithChildren> {
  componentDidMount() {
    // 初始化云开发（云端同步为默认后台能力，不在界面展示）
    try {
      if (Taro.cloud) {
        Taro.cloud.init({
          env: 'your-cloudbase-env-id',
          traceUser: true,
        })
      }
    } catch (err) {
      console.error('云开发初始化失败:', err)
    }
    ensureIdentity()
    // 数据随微信账号：启动即登录拿 openid 并拉回该账号全部旅途（新设备首登不再空白）。
    // 失败静默兜底，完全不影响本地使用。
    void bootstrapFromCloud()
  }

  render() {
    return this.props.children
  }
}

export default App
