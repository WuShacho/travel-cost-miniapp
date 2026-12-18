/**
 * 记一笔（新增 / 编辑支出）
 * 币种+金额（非结算币种自动调 getRate 换算，失败可手填汇率）、分类芯片、日期、付款人、
 * 共同/个人 segmented + 个人归属人。金额统一以结算币种数值入账。
 */
import { useMemo, useState } from 'react'
import { View, Text, Input, Picker } from '@tarojs/components'
import type { BaseEventOrig, PickerDateProps } from '@tarojs/components'
import Taro, { useRouter } from '@tarojs/taro'
import Avatar from '../../components/Avatar'
import Icon from '../../components/Icon'
import NavBar from '../../components/NavBar'
import { useLedger, getTrip, getTripMembers, addExpense, getCustomCategories, addCustomCategory } from '../../store'
import type { ExpenseKind } from '../../types/models'
import { BUILTIN_CATEGORIES, MAX_CATEGORY_NAME_LENGTH } from '../../utils/categories'
import { round2 } from '../../utils/settlement'
import { todayString, formatFullDate } from '../../utils/date'
import { toast, getStatusBarHeight, currencySymbol } from '../../utils/ui'
import './index.scss'

export default function ExpenseEditPage() {
  useLedger()
  const router = useRouter()
  const tripId = router.params.tripId ?? ''
  const trip = getTrip(tripId)
  const members = trip ? getTripMembers(trip.id) : []
  const selfMember = members.find((m) => m.isCurrentUser) ?? members[0]

  const [title, setTitle] = useState('')
  const [amount, setAmount] = useState('')
  const [category, setCategory] = useState('餐饮')
  const [currency, setCurrency] = useState(trip?.currency ?? 'CNY')
  const [manualRate, setManualRate] = useState('')
  const [date, setDate] = useState(todayString())
  const [payerId, setPayerId] = useState(selfMember?.id ?? '')
  const [kind, setKind] = useState<ExpenseKind>('shared')
  const [ownerId, setOwnerId] = useState(selfMember?.id ?? '')
  const [saving, setSaving] = useState(false)

  const settleCurrency = trip?.currency ?? 'CNY'
  const needConvert = currency !== settleCurrency
  const symbol = currencySymbol(currency)

  const previewConverted = useMemo(() => {
    const value = Number(amount) || 0
    if (!needConvert) return value
    const rate = Number(manualRate)
    return rate > 0 ? round2(value * rate) : null
  }, [amount, manualRate, needConvert])

  // 内置分类 + 用户自定义分类（useLedger 已订阅，新增后自动刷新）
  const categoryOptions = [...BUILTIN_CATEGORIES, ...getCustomCategories().map((item) => item.name)]

  if (!trip) {
    return (
      <View className='form-screen' style={{ paddingTop: `${getStatusBarHeight() + 40}px` }}>
        <View className='form-missing serif'>旅程不存在或已删除</View>
      </View>
    )
  }

  const back = () => Taro.navigateBack()

  /** 新增自定义分类：弹窗输入分类名，校验通过后立即出现并选中 */
  const addCategory = () => {
    const options = {
      title: '新增分类',
      editable: true,
      placeholderText: `输入分类名，最多 ${MAX_CATEGORY_NAME_LENGTH} 个字`,
      confirmText: '添加',
      success: (res: { confirm?: boolean; content?: string }) => {
        if (!res.confirm) return
        const result = addCustomCategory(res.content ?? '')
        if (!result.ok || !result.category) {
          toast(result.reason ?? '添加失败')
          return
        }
        setCategory(result.category.name)
        toast(`已添加「${result.category.name}」`)
      },
    }
    // editable 为微信基础库 2.17.1+ 能力，Taro 类型声明未覆盖，按原生参数透传
    Taro.showModal(options as unknown as Parameters<typeof Taro.showModal>[0])
  }

  const onDateChange = (event: BaseEventOrig<PickerDateProps.ChangeEventDetail>) => {
    setDate(event.detail.value)
  }

  /** 换算到结算币种：优先手填汇率，否则调 getRate */
  const resolveConverted = async (): Promise<{ amount: number; rate: number | null } | null> => {
    const value = Number(amount) || 0
    if (!needConvert) return { amount: round2(value), rate: null }
    const manual = Number(manualRate)
    if (manual > 0) return { amount: round2(value * manual), rate: manual }
    try {
      const res = await Taro.cloud.callFunction({
        name: 'getRate',
        data: { from: currency, to: settleCurrency },
      })
      const result = res.result as { success?: boolean; rate?: number }
      if (result?.success && result.rate && result.rate > 0) {
        return { amount: round2(value * result.rate), rate: result.rate }
      }
    } catch (err) {
      console.error('获取汇率失败:', err)
    }
    return null
  }

  const save = async () => {
    if (saving) return
    const value = Number(amount)
    if (!value || value <= 0) {
      toast('请输入有效金额')
      return
    }
    if (!payerId) {
      toast('请选择付款人')
      return
    }
    setSaving(true)
    const converted = await resolveConverted()
    if (!converted) {
      setSaving(false)
      toast('未获取到汇率，请手动填写汇率后重试')
      return
    }
    addExpense({
      tripId: trip.id,
      title,
      amount: converted.amount,
      currency,
      originalAmount: needConvert ? Number(amount) : null,
      exchangeRate: converted.rate,
      category,
      date,
      payerMemberId: payerId,
      kind,
      ownerMemberId: kind === 'personal' ? ownerId : null,
      source: 'manual',
    })
    setSaving(false)
    toast(kind === 'personal' ? '已记为个人支出' : '已记入共同账本')
    back()
  }

  return (
    <View className='form-screen'>
      <NavBar title='记一笔' onBack={back} />

      <View className='form-content'>
        <View className='amount-card'>
          <Text className='amount-label'>花在了哪里？</Text>
          <Input
            className='amount-title-input serif'
            placeholder='例如：札幌拉面'
            placeholderClass='input-placeholder'
            value={title}
            onInput={(event) => setTitle(event.detail.value)}
          />
          <View className='amount-input-row'>
            <View
              className='amount-currency'
              onClick={() => setCurrency(currency === settleCurrency ? (settleCurrency === 'CNY' ? 'JPY' : 'CNY') : settleCurrency)}
            >
              <Text>{currency}</Text>
              <Icon name='chevron-down' size={22} color='#17364a' />
            </View>
            <Text className='amount-symbol serif'>{symbol}</Text>
            <Input
              className='amount-value-input serif'
              type='digit'
              placeholder='0'
              placeholderClass='input-placeholder'
              value={amount}
              onInput={(event) => setAmount(event.detail.value)}
            />
          </View>
          {needConvert ? (
            <View className='exchange-block'>
              <Text className='exchange-note'>非结算币种，将按汇率折合为 {settleCurrency}，留空则自动获取当日汇率。</Text>
              <View className='exchange-rate-row'>
                <Text className='exchange-rate-label'>
                  1 {currency} = ? {settleCurrency}
                </Text>
                <Input
                  className='exchange-rate-input serif'
                  type='digit'
                  placeholder='自动'
                  placeholderClass='input-placeholder'
                  value={manualRate}
                  onInput={(event) => setManualRate(event.detail.value)}
                />
              </View>
              {previewConverted != null ? (
                <Text className='exchange-preview'>
                  折合约 {currencySymbol(settleCurrency)}
                  {previewConverted}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>

        <View className='form-section'>
          <Text className='form-section-title serif'>分类</Text>
          <View className='chip-grid'>
            {categoryOptions.map((item) => (
              <View className={`chip ${category === item ? 'selected' : ''}`} key={item} onClick={() => setCategory(item)}>
                {item}
              </View>
            ))}
            <View className='chip chip-add' onClick={addCategory}>
              +
            </View>
          </View>
        </View>

        <View className='form-section row-section'>
          <View className='row-left'>
            <Icon name='calendar' size={40} color='#17364a' />
            <View className='row-copy'>
              <Text className='row-title serif'>日期</Text>
              <Text className='row-sub'>消费发生时间</Text>
            </View>
          </View>
          <Picker mode='date' value={date} onChange={onDateChange}>
            <View className='row-picker'>
              <Text>{formatFullDate(date)}</Text>
              <Icon name='chevron-down' size={24} color='#17364a' />
            </View>
          </Picker>
        </View>

        <View className='form-section'>
          <Text className='form-section-title serif'>谁付的钱？</Text>
          <View className='payer-row'>
            {members.map((member) => (
              <View
                className={`payer-cell ${payerId === member.id ? 'selected' : ''}`}
                key={member.id}
                onClick={() => setPayerId(member.id)}
              >
                <Avatar src={member.avatarUrl} size={76} iconSize={36} />
                <Text className='payer-name'>{member.name}</Text>
                {payerId === member.id ? (
                  <View className='payer-check'>
                    <Icon name='check' size={20} color='#fff' />
                  </View>
                ) : null}
              </View>
            ))}
          </View>
        </View>

        <View className='form-section'>
          <Text className='form-section-title serif'>如何计入？</Text>
          <View className='segmented-control'>
            <View className={`segment ${kind === 'shared' ? 'selected' : ''}`} onClick={() => setKind('shared')}>
              <Icon name='person' size={30} color={kind === 'shared' ? '#f7f0e2' : '#17364a'} />
              <Text>共同支出</Text>
            </View>
            <View className={`segment ${kind === 'personal' ? 'selected' : ''}`} onClick={() => setKind('personal')}>
              <Icon name='backpack' size={30} color={kind === 'personal' ? '#f7f0e2' : '#17364a'} />
              <Text>个人支出</Text>
            </View>
          </View>
          {kind === 'personal' ? (
            <View className='personal-owner-block'>
              <Text className='personal-owner-title serif'>算作谁的个人支出？</Text>
              <View className='payer-row compact'>
                {members.map((member) => (
                  <View
                    className={`payer-cell ${ownerId === member.id ? 'selected' : ''}`}
                    key={member.id}
                    onClick={() => setOwnerId(member.id)}
                  >
                    <Avatar src={member.avatarUrl} size={76} iconSize={36} />
                    <Text className='payer-name'>{member.name}</Text>
                    {ownerId === member.id ? (
                      <View className='payer-check'>
                        <Icon name='check' size={20} color='#fff' />
                      </View>
                    ) : null}
                  </View>
                ))}
              </View>
            </View>
          ) : null}
          <Text className='helper-text'>
            {kind === 'shared'
              ? `共同支出将按当前 ${members.length} 位同行者均分，本条记录会保留参与人快照。`
              : '个人支出会单独统计，不计入共同总花费、人均花费，但代付会计入结算建议。'}
          </Text>
        </View>

        <View className={`save-button ${saving ? 'disabled' : ''}`} onClick={save}>
          {saving ? '保存中…' : '保存这笔支出'}
        </View>
      </View>
    </View>
  )
}
