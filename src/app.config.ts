export default {
  // 开启微信隐私授权检查：chooseMedia 等隐私接口首次调用前由 PrivacyGate 引导用户同意隐私保护指引
  __usePrivacyCheck__: true,
  pages: [
    'pages/index/index',
    'pages/room/index',
    'pages/expense-edit/index',
    'pages/ocr-review/index',
  ],
  window: {
    navigationStyle: 'custom',
    backgroundTextStyle: 'dark',
    navigationBarBackgroundColor: '#F7F0E2',
    navigationBarTitleText: '旅途账本',
    navigationBarTextStyle: 'black',
    backgroundColor: '#F7F0E2',
  },
  cloud: true,
  lazyCodeLoading: 'requiredComponents',
}
