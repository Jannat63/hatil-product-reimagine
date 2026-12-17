import assert from 'node:assert/strict'
import test from 'node:test'
import { esc, lookCode, orderSheetHtml } from '../src/shared/orderSheet.ts'

test('the same choices give the same look code, and different choices differ', () => {
  assert.equal(lookCode({ a: 1 }), lookCode({ a: 1 }))
  assert.notEqual(lookCode({ a: 1 }), lookCode({ a: 2 }))
  assert.match(lookCode({ a: 1 }), /^LK-[0-9A-Z]{6}$/)
})

test('names typed by people cannot break the order sheet', () => {
  const html = orderSheetHtml({ name: '<script>x</script>', code: 'LK-1', date: 'today', before: 'data:image/jpeg;base64,AA', after: 'data:image/jpeg;base64,BB', sofaCm: 200, notes: '<b>x</b>', customer: '<i>', rows: [{ part: 'P1', fabric: '"><img src=x>', fabricCm: 20, design: 'a&b', designSize: '30 cm wide', thread: '#c9a24a' }] })
  assert.ok(!html.includes('<script>x') && !html.includes('"><img') && !html.includes('<b>x</b>') && !html.includes('<i>'))
  assert.equal(esc("<'&\">"), '&lt;&#39;&amp;&quot;&gt;')
  assert.ok(html.includes('swatch 20 cm wide') && html.includes('sofa width 200 cm'))
})
