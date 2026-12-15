import assert from 'node:assert/strict'
import test from 'node:test'
import { redact } from '../src/main/services/log.ts'

test('logs never contain keys or the Windows user name', () => {
  const out = redact('key sk-abcdefghijklmnop1234 and AIzaSyA1234567890abcdefghij, Authorization: Bearer abc.def-123, apiKey="secret99", C:\\Users\\Jannat\\AppData\\x')
  assert.ok(!/abcdefghijklmnop|SyA1234567890|abc\.def|secret99|Jannat/.test(out), out)
})
