/**
 * 微信隐私授权浮层。
 * chooseMedia 等隐私接口在真机上首次调用时，基础库会通过 onNeedPrivacyAuthorization
 * 要求用户同意《用户隐私保护指引》；同意动作必须由 open-type="agreePrivacyAuthorization"
 * 的原生 Button 触发。未同意时接口直接 fail（errno 112 / api scope is not declared）。
 */
import { useEffect, useRef, useState } from 'react'
import Taro from '@tarojs/taro'
import { View, Text, Button } from '@tarojs/components'
import BottomSheet from '../BottomSheet'
import './index.scss'

type PrivacyResolve = (result: { event: 'agree' | 'disagree'; buttonId?: string }) => void
// 微信基础库回调形如 (resolve, eventInfo) => void；resolve 才是需要保存下来稍后调用的函数
type PrivacyCallback = (resolve: PrivacyResolve, eventInfo?: unknown) => void

export default function PrivacyGate() {
  const [open, setOpen] = useState(false)
  const resolveRef = useRef<PrivacyResolve | null>(null)

  useEffect(() => {
    const wxAny = Taro as unknown as {
      onNeedPrivacyAuthorization?: (cb: PrivacyCallback) => void
      offNeedPrivacyAuthorization?: (cb?: PrivacyCallback) => void
    }
    if (!wxAny.onNeedPrivacyAuthorization) return
    wxAny.onNeedPrivacyAuthorization((resolve) => {
      resolveRef.current = resolve
      setOpen(true)
    })
    return () => {
      if (wxAny.offNeedPrivacyAuthorization) wxAny.offNeedPrivacyAuthorization()
    }
  }, [])

  const agree = () => {
    resolveRef.current?.({ event: 'agree', buttonId: 'privacy-agree' })
    resolveRef.current = null
    setOpen(false)
  }

  const disagree = () => {
    resolveRef.current?.({ event: 'disagree' })
    resolveRef.current = null
    setOpen(false)
  }

  const openContract = () => {
    const taroAny = Taro as unknown as { openPrivacyContract?: () => void }
    if (taroAny.openPrivacyContract) taroAny.openPrivacyContract()
  }

  return (
    <BottomSheet
      open={open}
      title='需要你的同意'
      description='使用相机或相册拍摄/选择小票、头像图片前，请阅读并同意《用户隐私保护指引》。'
      onClose={disagree}
    >
      <View className='privacy-gate'>
        <Text className='privacy-gate-link' onClick={openContract}>
          查看《用户隐私保护指引》
        </Text>
        <Button
          id='privacy-agree'
          className='privacy-gate-agree'
          openType='agreePrivacyAuthorization'
          onAgreePrivacyAuthorization={agree}
        >
          同意并继续
        </Button>
        <View className='sheet-text-button' onClick={disagree}>
          不同意
        </View>
      </View>
    </BottomSheet>
  )
}
