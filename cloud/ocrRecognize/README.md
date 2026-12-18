# ocrRecognize 云函数

接收小程序上传到云存储的图片 `fileID`，下载后调用腾讯云通用印刷体识别（`GeneralBasicOCR`，TC3-HMAC-SHA256 签名，不依赖腾讯云 SDK），返回识别文本。

## 推荐配置

| 项 | 值 |
| --- | --- |
| 运行环境 | Node.js 16.13 及以上 |
| 内存 | 256 MB |
| 超时时间 | 20 秒（单次 OCR 请求内部超时 8 秒） |
| 环境变量 | `TENCENT_OCR_SECRET_ID`、`TENCENT_OCR_SECRET_KEY`（请勿提交到仓库） |

## 部署

1. 在微信开发者工具中开通云开发，记下自己的环境 ID。
2. 创建云函数 `ocrRecognize`（或在开发者工具「云函数」面板中右键本目录 →「上传并部署：云端安装依赖」）。
3. 在云开发控制台 → 云函数 → `ocrRecognize` → 配置中，设置上面的超时时间、内存和环境变量。
4. 修改 `index.js` / `tencentOcr.js` 后需要重新部署函数。

## 错误码

| code | 含义 |
| --- | --- |
| `NO_FILE` | 请求未带 `fileID` |
| `TENCENT_OCR_NOT_CONFIGURED` | 缺少环境变量 `TENCENT_OCR_SECRET_ID` / `TENCENT_OCR_SECRET_KEY` |
| `TENCENT_OCR_AUTH` | 密钥无效、签名失败或无接口权限 |
| `TENCENT_OCR_QUOTA` | 识别额度不足、限频或欠费 |
| `TENCENT_OCR_FAILED` | 网络异常或其他识别失败 |
| `IMAGE_TOO_LARGE` | 图片超过 2MB |
| `UNSUPPORTED_IMAGE` | 不支持的图片格式 |
| `EMPTY_TEXT` | 未识别到文字 |
