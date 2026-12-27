const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(__dirname + '/../extension/feed.js','utf8');
const message = id => ({ id, item: { uri: '//www.bilibili.com/video/BVtest', source_id: id } });
function mock(...pages) {
  const calls = [];
  const fetch = async (url, options) => {
    calls.push(new URL(url));
    assert.equal(options.credentials, 'include');
    const data = pages.shift();
    assert.ok(data, '请求了多余的页面');
    return { ok: true, text: async () => JSON.stringify({ code: 0, data }) };
  };
  const api = vm.runInNewContext(source+'\nbiliAt', { URL, fetch, AbortSignal, performance, setTimeout, clearTimeout });
  const signal = new AbortController().signal;
  return { calls, api, collect: n => api.collect(n, signal, () => {}) };
}

test('倒计时从选择的秒数开始，停止时立即取消', async () => {
  const { api } = mock();
  for (const seconds of [15, 30, 60]) {
    const controller = new AbortController();
    const updates = [];
    const pending = api.wait(seconds, controller.signal, n => updates.push(n));
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.deepEqual(updates, [seconds]);
  }
});

test('34 条，第二页有重叠，保留不同消息中的相同链接', async () => {
  const items = Array.from({ length: 40 }, (_, i) => message(i + 1));
  items[2].item = items[1].item;
  const { calls, collect } = mock(
    { items: items.slice(0, 20), cursor: { id: '123456789012345678', time: 7, is_end: false } },
    { items: items.slice(19), cursor: { is_end: false } }
  );
  const { links, found } = await collect(34);
  assert.equal(found, 34);
  assert.equal(links.length, 34);
  assert.equal(links[1], links[2]);
  assert.ok(links[33].endsWith('#reply34'));
  assert.equal(calls.length, 2);
  assert.equal(calls[1].searchParams.get('id'), '123456789012345678');
  assert.equal(calls[1].searchParams.get('at_time'), '7');
});

test('无链接、已删除消息也占名额，不开更早的记录', async () => {
  const { collect } = mock({ items: [{ id: 1, item: null }, message(2), message(3)] });
  const { links, found } = await collect(2);
  assert.equal(found, 2);
  assert.equal(links.length, 1);
  assert.ok(links[0].endsWith('#reply2'));
});

test('保留锚点，限制域名和协议', () => {
  const { api } = mock();
  const detail = uri => api.detailUrl({ uri, source_id: '123456789012345678' });
  assert.equal(detail('http://t.bilibili.com/1#abc'), 'https://t.bilibili.com/1#abc');
  assert.equal(detail('//t.bilibili.com/1'), 'https://t.bilibili.com/1#reply123456789012345678');
  for (const value of ['javascript:alert(1)', '//bilibili.com.example.org/', '//evilbilibili.com/',
    'https://foo@www.bilibili.com/', '//[', null]) assert.equal(detail(value), null);
});

test('分页游标卡住时停止', async () => {
  const data = { items: [message(1)], cursor: { id: 1, time: 2 } };
  await assert.rejects(mock(data,data).collect(3), /分页重复/);
});

test('最后一页不足指定条数时返回实际数', async () => {
  assert.equal((await mock({ items: [message(1)], cursor: { is_end: true } }).collect(3)).found, 1);
  assert.equal((await mock({ items: null }).collect(3)).found, 0);
});
