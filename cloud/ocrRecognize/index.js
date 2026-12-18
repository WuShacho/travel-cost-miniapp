// OCR识别云函数 - 腾讯云通用印刷体识别（GeneralBasicOCR）
// 文档: https://cloud.tencent.com/document/api/866/35392
// 密钥只从云函数环境变量读取：TENCENT_OCR_SECRET_ID / TENCENT_OCR_SECRET_KEY，不写入代码与日志。
// 单图限制 2MB（前端上传前已压缩；此处兜底校验）。
const cloud = require('wx-server-sdk')
const { callGeneralBasicOCR } = require('./tencentOcr')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

/** OCR 单图大小上限（腾讯云 Base64 入参也按 2MB 量级控制，避免函数超时） */
const MAX_IMAGE_BYTES = 2 * 1024 * 1024

/**
 * 按文件头判断真实图片类型。
 * 相册里的照片多为 jpg，截图多为 png，不能按扩展名硬编码。
 */
function detectContentType(buffer) {
  if (!buffer || buffer.length < 12) return ''
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg'
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png'
  if (buffer.slice(0, 4).toString('ascii') === 'RIFF' && buffer.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) return 'image/bmp'
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) return 'image/gif'
  return ''
}

/** 密钥打码：日志里最多出现后 4 位，绝不输出完整密钥 */
function maskSecret(value) {
  if (!value) return ''
  return value.length <= 4 ? '****' : `****${value.slice(-4)}`
}

/** 把腾讯云 OCR 的错误归类，detail 只保留中文说明与错误码，不透传 SDK 堆栈与原始报文 */
function mapTencentError(err) {
  const code = String((err && err.code) || '')
  const requestId = (err && err.requestId) || ''
  console.error('腾讯云OCR失败:', code || 'unknown', requestId ? `rid: ${requestId}` : '')
  const suffix = requestId ? `（请求号 ${requestId}）` : ''

  // 密钥无效 / 签名校验失败 / 无接口权限
  if (/AuthFailure/i.test(code)) {
    return { code: 'TENCENT_OCR_AUTH', error: '识别服务密钥无效或未授权', detail: `识别服务鉴权失败${suffix}` }
  }
  // 额度不足 / 限频 / 欠费 / 资源不可用
  if (/LimitExceeded|RequestLimitExceeded|ResourceUnavailable|InArrears|欠费/i.test(code)) {
    return { code: 'TENCENT_OCR_QUOTA', error: '识别服务额度不足或暂时受限', detail: `识别服务额度不足或暂时受限${suffix}` }
  }
  // 网络层错误（DNS / 连接 / 超时）
  if (/RequestTimeout|ETIMEDOUT|ECONNRESET|ENOTFOUND|ECONNREFUSED|NetworkError|EAI_AGAIN/i.test(code)) {
    return { code: 'TENCENT_OCR_FAILED', error: '识别服务连接失败，请稍后重试', detail: `识别服务连接失败（${code}）` }
  }
  return { code: 'TENCENT_OCR_FAILED', error: '图片识别失败，请稍后重试', detail: `图片识别失败${code ? `（${code}）` : ''}${suffix}` }
}

exports.main = async (event) => {
  const { fileID } = event || {}

  if (!fileID) {
    return { success: false, code: 'NO_FILE', error: '缺少图片文件' }
  }

  const secretId = process.env.TENCENT_OCR_SECRET_ID
  const secretKey = process.env.TENCENT_OCR_SECRET_KEY
  if (!secretId || !secretKey) {
    console.error('腾讯云OCR未配置：缺少环境变量 TENCENT_OCR_SECRET_ID / TENCENT_OCR_SECRET_KEY')
    return {
      success: false,
      code: 'TENCENT_OCR_NOT_CONFIGURED',
      error: '识别服务尚未配置',
      detail: '缺少腾讯云 OCR 密钥环境变量',
    }
  }
  console.log('腾讯云OCR 调用密钥:', maskSecret(secretId))

  // 从云存储下载图片
  let buffer
  try {
    const fileRes = await cloud.downloadFile({ fileID })
    buffer = fileRes.fileContent
  } catch (err) {
    console.error('下载云存储图片失败:', err && err.errMsg ? err.errMsg : err)
    return { success: false, code: 'DOWNLOAD_FAILED', error: '读取图片失败' }
  }

  if (!buffer || !buffer.length) {
    return { success: false, code: 'EMPTY_FILE', error: '图片内容为空' }
  }

  if (buffer.length > MAX_IMAGE_BYTES) {
    return {
      success: false,
      code: 'IMAGE_TOO_LARGE',
      error: `图片超过 2MB（当前 ${(buffer.length / 1024 / 1024).toFixed(1)}MB）`,
    }
  }

  const contentType = detectContentType(buffer)
  if (!contentType) {
    return { success: false, code: 'UNSUPPORTED_IMAGE', error: '不支持的图片格式' }
  }

  try {
    const response = await callGeneralBasicOCR({
      secretId,
      secretKey,
      imageBase64: buffer.toString('base64'),
    })

    const detections = (response && response.TextDetections) || []
    const text = detections
      .map((item) => (item && item.DetectedText) || '')
      .filter(Boolean)
      .join('\n')

    if (!text) {
      return { success: false, code: 'EMPTY_TEXT', error: '没有识别到文字' }
    }

    return { success: true, text }
  } catch (err) {
    const mapped = mapTencentError(err)
    return {
      success: false,
      code: mapped.code,
      error: mapped.error,
      detail: mapped.detail,
    }
  }
}
