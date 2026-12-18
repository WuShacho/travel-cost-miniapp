# 旅途小账本 · WeChat Mini Program

> 同行有账，旅途有迹 —— 双人 / 多人出游的 AA 记账微信小程序。

[![License: MIT](https://img.shields.io/badge/License-MIT-1F5145.svg)](LICENSE)
[![Taro](https://img.shields.io/badge/Taro-3.6-2B6CB0.svg)](https://taro-docs.jd.com/)
[![React](https://img.shields.io/badge/React-18-087EA4.svg)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.5-3178C6.svg)](https://www.typescriptlang.org/)
[![WeChat MiniProgram](https://img.shields.io/badge/WeChat-MiniProgram-07C160.svg)](https://developers.weixin.qq.com/miniprogram/dev/framework/)
[![CloudBase](https://img.shields.io/badge/WeChat-CloudBase-0052D9.svg)](https://cloud.weixin.qq.com/)

<p align="center">
  <img src="docs/images/cover.jpg" alt="旅途小账本" width="820" />
</p>

**旅途小账本**是一款面向旅行场景的多人 AA 记账微信小程序：把「拍照 / 截图识账 → 多币种自动换算 → 共同支出与个人支出分开算 → 生成最少转账笔数的结算建议」串成一条顺手的流程，还可以用 4 位旅途号把同行者拉进同一个账本，一起记、实时同步。

- 微信小程序体验：在微信中搜索 **「旅途小账本」**（线上版本以小程序内显示为准）
- 网页端 / 后端仓库：[WuShacho/travel-cost](https://github.com/WuShacho/travel-cost)
- 项目介绍页：[wushacho.github.io/travel-cost](https://wushacho.github.io/travel-cost/)

## 扫码体验

<p align="center">
  <img src="docs/images/wechat-qrcode.jpg" alt="微信扫码打开 旅途小账本" width="220" />
</p>

<p align="center"><b>微信扫码打开 旅途小账本</b>，或在微信搜一搜「旅途小账本」。</p>

## 功能亮点

- **拍照 / 截图识账**：上传小票或支付截图到云存储，`ocrRecognize` 云函数调用腾讯云通用印刷体 OCR（TC3 签名，无 SDK 依赖），前端 `ocrParser` 自动提取金额、币种与消费描述，识别结果可在确认页逐条勾选、修改后再入库。
- **多币种自动换算**：支持人民币、日元、美元、欧元、港币、泰铢、韩元等 20+ 币种，`getRate` 云函数优先请求 [frankfurter.dev](https://frankfurter.dev/)，失败时回退到 [open.er-api.com](https://open.er-api.com/)，带本地缓存。
- **多人分摊与结算建议**：共同支出按当前成员均分，个人支出单独统计；存在「个人代付」时自动计入应还款项；结算算法（`src/utils/settlement.ts`，纯函数）用余额贪心匹配生成**最少转账笔数**的建议，金额统一保留两位小数。
- **旅途号邀请同行者**：创建旅途后生成 4 位旅途号，同行者输入旅途号即可加入同一个账本；成员头像支持自定义，结算建议展示双方头像。
- **数据随微信账号云同步**：以微信 `openid` 为身份，通过 `ledger` 云函数读写云数据库，换设备登录自动拉回该账号的全部旅途；本地缓存离线可用，云端不可用时静默降级为纯本地记账。
- **行程状态管理**：旅途可标记为「待出发 / 进行中 / 已结束」，首页按状态自动排序，支持左滑 / 长按删除与二次确认。
- **导出与备份**：一键导出 PDF 报表或 JSON 备份；PDF 文件尾部内嵌可还原的备份数据，重新导入后每一笔仍可编辑。
- **分享卡片**：转发好友 / 朋友圈时携带封面图与旅途信息，同行者点开即可加入。

## 界面预览

> 截图中的旅途、成员与金额均为演示数据。

| 共同账本 | 记录与结算建议 | 拍照识账确认 |
| :---: | :---: | :---: |
| <img src="docs/images/miniapp-room.jpg" width="250" /> | <img src="docs/images/miniapp-settlement.jpg" width="250" /> | <img src="docs/images/miniapp-ocr-review.jpg" width="250" /> |
| **我的旅程** | **行程状态切换** | **拍照识别入口** |
| <img src="docs/images/miniapp-home.jpg" width="250" /> | <img src="docs/images/miniapp-status.jpg" width="250" /> | <img src="docs/images/miniapp-ocr.jpg" width="250" /> |

## 技术栈

| 层 | 技术 |
| --- | --- |
| 小程序端 | Taro 3.6 + React 18 + TypeScript + SCSS |
| 状态与存储 | 自研轻量 store（`src/store`），Taro Storage 本地缓存 + 云数据库异步写透（LWW 合并） |
| 云函数 | 微信云开发（`wx-server-sdk`），Node.js 运行时 |
| OCR | 腾讯云 `GeneralBasicOCR`，手写 TC3-HMAC-SHA256 签名（`cloud/ocrRecognize/tencentOcr.js`） |
| 汇率 | frankfurter.dev 主源 + open.er-api.com 备用源 |
| 测试 | Vitest（结算算法、分类、行程状态、云同步合并共 32 个用例） |

### 架构与目录

```
.
├── src/
│   ├── pages/
│   │   ├── index/          # 我的旅程（列表 / 新建 / 加入 / 行程状态）
│   │   ├── room/           # 共同旅行账本（成员、统计、记录、结算建议、导出导入）
│   │   ├── expense-edit/   # 记一笔 / 编辑一笔
│   │   └── ocr-review/     # 拍照识别结果确认
│   ├── components/         # Avatar / BottomSheet / NavBar / PrivacyGate / FeedbackFloat ...
│   ├── store/              # 账本状态、本地缓存、云同步队列、openid 身份迁移
│   ├── utils/              # settlement 结算、ocrParser 识别解析、backup 导出导入、categories ...
│   └── assets/             # 分享封面与纸张质感底图
├── cloud/
│   ├── ledger/             # 旅途 / 成员 / 支出 / 账号资料 CRUD（管理员上下文，按 openid 鉴权）
│   ├── getRate/            # 多币种汇率（主源 + 备用源）
│   └── ocrRecognize/       # 腾讯云 OCR：下载云存储图片 → TC3 签名 → 返回文本
├── config/                 # Taro 构建配置（designWidth 750、webpack5）
└── docs/images/            # README 配图
```

云函数使用环境变量 `cloud.DYNAMIC_CURRENT_ENV`，不需要在代码中硬编码环境 ID；只有小程序端 `src/app.tsx` 需要填写你自己的云开发环境 ID。

## 本地运行

前置：Node.js 18+、[微信开发者工具](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html)、一个已开通云开发的微信小程序账号。

```bash
npm install
npm run dev:weapp     # 监听构建，输出到 dist/
# 或 npm run build:weapp
```

1. 用微信开发者工具打开本项目根目录（`miniprogramRoot` 为 `dist/`，`cloudfunctionRoot` 为 `cloud/`）。
2. 把 `project.config.json` 里的 `appid` 换成你自己的小程序 AppID。
3. 在开发者工具中开通云开发，把 `src/app.tsx` 里 `Taro.cloud.init({ env: '...' })` 替换为你自己的环境 ID。
4. 在云开发控制台创建数据库集合：`trips`、`members`、`expenses`、`userProfiles`。
5. 右键 `cloud/ledger`、`cloud/getRate`、`cloud/ocrRecognize` →「上传并部署：云端安装依赖」。

### 云函数环境变量

`ocrRecognize` 需要配置以下环境变量（只写变量名，值请到微信云开发控制台 → 云函数 → 配置 → 环境变量中填写，**不要提交到仓库**）：

| 变量名 | 说明 |
| --- | --- |
| `TENCENT_OCR_SECRET_ID` | 腾讯云 API 密钥 SecretId（需开通腾讯云 OCR 服务） |
| `TENCENT_OCR_SECRET_KEY` | 腾讯云 API 密钥 SecretKey |

建议把 `ocrRecognize` 的执行超时设为 20 秒、内存设为 256 MB；未配置密钥时拍照识别会返回 `TENCENT_OCR_NOT_CONFIGURED`，手动记账不受影响。详见 [`cloud/ocrRecognize/README.md`](cloud/ocrRecognize/README.md)。

## 测试

```bash
npm test
```

覆盖结算算法（共同/个人/代付、最少转账）、分类校验、行程状态推导与云同步合并逻辑，共 4 个测试文件 32 个用例。

## 版本说明

- 仓库源码版本号见 `package.json`（构建时注入 `APP_VERSION` 用于页脚展示）。
- 微信线上正式版本可能滞后于仓库代码，请以小程序内显示的版本号为准。
- 拍照识账依赖你自己账号下的腾讯云 OCR 服务与免费额度规则，本项目不承诺任何第三方服务的免费额度或可用性。

## 相关仓库

- [WuShacho/travel-cost](https://github.com/WuShacho/travel-cost) —— 网页端（Vite + React + Tailwind）+ 后端（Express + Tesseract.js）+ GitHub Pages 介绍页

## 贡献与反馈

- 发现 Bug 或有功能建议：欢迎提 [Issue](https://github.com/WuShacho/travel-cost-miniapp/issues) / Pull Request。
- 提交代码前请先跑 `npm test` 与 `npx tsc --noEmit`；涉及结算逻辑的改动请补充单元测试。
- 小程序体验问题可在小程序内「反馈建议」入口直接反馈。

## License

[MIT](LICENSE) © 2026 旅途小账本 contributors
