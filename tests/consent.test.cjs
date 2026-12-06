const { test } = require('node:test');
const assert = require('node:assert/strict');
const { harness } = require('./helpers.cjs');
test('a changed server policy cannot be silently granted using an older client disclosure', async () => {
  const h = harness({ request: options => options.success({ statusCode: 200, data: { code: 'OK', data: { policy_version: '2.0', items: [] } } }) });
  h.login();
  await assert.rejects(h.load('utils/consent').grant(['PRIVACY', 'AI_PROCESSING']), /协议已更新/);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].method, 'GET');
});
