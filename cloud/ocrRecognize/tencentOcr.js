/**
 * 腾讯云 OCR（通用印刷体 GeneralBasicOCR）请求封装
 * 使用 Node 内置 crypto / https 实现 TC3-HMAC-SHA256 签名，不引入腾讯云 SDK，保持云函数体积轻量。
 * 密钥由调用方从环境变量读取后传入，本模块不读取、不记录任何明文密钥。
 * 文档：签名 v3 https://cloud.tencent.com/document/api/866/33519
 *       GeneralBasicOCR https://cloud.tencent.com/document/api/866/35392
 */
const crypto = require('crypto')
const https = require('https')

const HOST = 'ocr.tencentcloudapi.com'
const SERVICE = 'ocr'
const ACTION = 'GeneralBasicOCR'
const VERSION = '2018-11-19'
const REGION = 'ap-guangzhou'
const CONTENT_TYPE = 'application/json; charset=utf-8'
/** 单次请求超时（需小于云函数超时；建议云函数超时调到 20s） */
const REQUEST_TIMEOUT_MS = 8000

function sha256Hex(input) {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex')
}

function hmacSha256(key, input) {
  return crypto.createHmac('sha256', key).update(input, 'utf8').digest()
}

/** 生成 TC3-HMAC-SHA256 Authorization；timestamp 单位为秒，body 需与实际发送的请求体完全一致 */
function buildAuthorization({ secretId, secretKey, timestamp, body }) {
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10)
  // 参与签名的头部：content-type / host / x-tc-action，key 与 value 均小写、ASCII 升序
  const canonicalHeaders = `content-type:${CONTENT_TYPE}\nhost:${HOST}\nx-tc-action:${ACTION.toLowerCase()}\n`
  const signedHeaders = 'content-type;host;x-tc-action'
  // 规范请求串：请求方法、URI、查询串、头部、签名头列表、请求体哈希
  // 注意：canonicalHeaders 自身以 \n 结尾，与 SignedHeaders 之间还需一个分隔 \n（即空行）
  const canonicalRequest = ['POST', '/', '', canonicalHeaders + '\n' + signedHeaders, sha256Hex(body)].join('\n')
  const credentialScope = `${date}/${SERVICE}/tc3_request`
  const stringToSign = ['TC3-HMAC-SHA256', String(timestamp), credentialScope, sha256Hex(canonicalRequest)].join('\n')
  const secretDate = hmacSha256(`TC3${secretKey}`, date)
  const secretService = hmacSha256(secretDate, SERVICE)
  const secretSigning = hmacSha256(secretService, 'tc3_request')
  const signature = crypto.createHmac('sha256', secretSigning).update(stringToSign, 'utf8').digest('hex')
  return `TC3-HMAC-SHA256 Credential=${secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
}

/** 发送一次 OCR 请求，返回 Response 对象；失败抛出带 code/requestId 的 Error */
function requestOcr({ secretId, secretKey, body }) {
  return new Promise((resolve, reject) => {
    const timestamp = Math.floor(Date.now() / 1000)
    const authorization = buildAuthorization({ secretId, secretKey, timestamp, body })
    const req = https.request(
      {
        hostname: HOST,
        path: '/',
        method: 'POST',
        timeout: REQUEST_TIMEOUT_MS,
        headers: {
          'Content-Type': CONTENT_TYPE,
          Host: HOST,
          'X-TC-Action': ACTION,
          'X-TC-Version': VERSION,
          'X-TC-Region': REGION,
          'X-TC-Timestamp': String(timestamp),
          Authorization: authorization,
          'Content-Length': Buffer.byteLength(body, 'utf8'),
        },
      },
      (res) => {
        let raw = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
          raw += chunk
        })
        res.on('end', () => {
          let data = null
          try {
            data = JSON.parse(raw)
          } catch (err) {
            data = null
          }
          const response = data && data.Response
          if (response && response.Error) {
            const error = new Error(response.Error.Message || 'Tencent OCR error')
            error.code = response.Error.Code || 'TencentError'
            error.requestId = response.RequestId || ''
            reject(error)
            return
          }
          if (!response) {
            const error = new Error(`empty response (http ${res.statusCode})`)
            error.code = res.statusCode >= 400 ? `Http${res.statusCode}` : 'EmptyResponse'
            reject(error)
            return
          }
          resolve(response)
        })
      },
    )
    req.on('timeout', () => {
      req.destroy()
      const error = new Error('request timeout')
      error.code = 'RequestTimeout'
      reject(error)
    })
    req.on('error', (err) => {
      err.code = err.code || 'NetworkError'
      reject(err)
    })
    req.write(body)
    req.end()
  })
}

/**
 * 通用印刷体识别
 * @param {{ secretId: string, secretKey: string, imageBase64: string }} params
 * @returns {Promise<{ TextDetections?: Array<{ DetectedText?: string }>, RequestId?: string }>}
 */
async function callGeneralBasicOCR({ secretId, secretKey, imageBase64 }) {
  const body = JSON.stringify({ ImageBase64: imageBase64 })
  const response = await requestOcr({ secretId, secretKey, body })
  return response
}

module.exports = { callGeneralBasicOCR, buildAuthorization }
