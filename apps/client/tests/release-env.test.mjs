import assert from 'node:assert/strict'
import test from 'node:test'
import { loadEnv } from 'vite'

test('各环境 API 地址和自主设计询价开关匹配部署目标', () => {
  for (const [mode, api, quote] of [
    ['development', '', 'true'],
    ['aliyun', '', 'false'],
    ['lingtong-test', '', 'true'],
    ['lingtong-prod', '', 'false'],
  ]) {
    const env = loadEnv(mode, process.cwd())
    assert.equal(env.VITE_API_BASE_URL, api, mode)
    assert.equal(env.VITE_DESIGN_QUOTE_ENABLED, quote, mode)
    assert.equal(env.VITE_LINGTONG_API_URL, 'https://api.lingtong.net.cn', mode)
  }
})
