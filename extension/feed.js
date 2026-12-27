const biliAt = (() => {
  // JSON 数字可能超过 JS 安全整数范围，尤其是评论 ID 和翻页游标。
  function parse(text) {
    return JSON.parse(text, (key, value, context) => {
      if (typeof value !== 'number' || Number.isSafeInteger(value) || !Number.isInteger(value)) return value;
      if (!context?.source) throw new Error('请更新 Chrome 后再试');
      return context.source;
    });
  }

  async function request(url, signal) {
    const response = await fetch(url, {
      credentials: 'include', cache: 'no-store', redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)])
    });
    if (!response.ok) throw new Error(`请求失败（HTTP ${response.status}）`);
    const { code, data } = parse(await response.text());
    if (code === -101) throw new Error('请登录 B 站后刷新');
    if (code !== 0 || !data) throw new Error(`消息接口异常（${code ?? '未知'}）`);
    return data;
  }

  async function unread(signal) {
    const data = await request('https://api.vc.bilibili.com/x/im/web/msgfeed/unread?build=0&mobi_app=web', signal);
    if (!Number.isSafeInteger(data.at) || data.at < 0) throw new Error('未获取到未读数');
    return data.at;
  }

  function detailUrl(item) {
    const uri = item?.uri;
    if (typeof uri !== 'string' || !/^(https?:)?\/\//i.test(uri)) return null;
    let url;
    try {
      url = new URL(uri, 'https://www.bilibili.com');
    } catch {
      return null;
    }
    if (!/^(?:[a-z0-9-]+\.)*bilibili\.com$/.test(url.hostname) ||
        url.username || url.password || url.port) return null;
    url.protocol = 'https:';
    if (!uri.includes('#') && /^[1-9]\d*$/.test(item.source_id)) {
      url.hash = 'reply' + item.source_id;
    }
    return url.href;
  }

  // 每次从当前时间重新计时，后台标签页恢复运行时不会集中补开。
  function wait(seconds, signal, update) {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const end = performance.now() + seconds * 1000;
      let timer;
      function cancel() {
        clearTimeout(timer);
        reject(signal.reason);
      }
      function tick() {
        const left = end - performance.now();
        if (left <= 0) {
          signal.removeEventListener('abort', cancel);
          resolve();
          return;
        }
        update?.(Math.ceil(left / 1000));
        timer = setTimeout(tick, Math.min(1000, Math.ceil(left)));
      }
      signal.addEventListener('abort', cancel, { once: true });
      tick();
    });
  }

  async function collect(count, signal, progress) {
    const url = new URL('https://api.bilibili.com/x/msgfeed/at?platform=web&build=0&mobi_app=web');
    const ids = new Set();
    const cursors = new Set();
    const links = [];
    while (ids.size < count) {
      const { items, cursor } = await request(url, signal);
      if (items === null || items?.length === 0) break;
      if (!Array.isArray(items)) throw new Error('无法识别消息列表');
      for (const entry of items) {
        if (!/^\d+$/.test(entry?.id)) throw new Error('缺少消息 ID');
        const id = String(entry.id);
        if (ids.has(id)) continue;
        ids.add(id);
        const link = detailUrl(entry.item);
        if (link) links.push(link);
        // 没有有效链接的条目也占名额，避免用更旧的消息补足。
        if (ids.size === count) break;
      }
      progress(ids.size);
      if (ids.size === count || cursor?.is_end) break;
      if (!/^\d+$/.test(cursor?.id) || !/^\d+$/.test(cursor?.time)) {
        throw new Error('无法读取下一页');
      }
      const key = cursor.id + ':' + cursor.time;
      if (cursors.has(key)) throw new Error('分页重复，请刷新后重试');
      cursors.add(key);
      url.searchParams.set('id', cursor.id);
      url.searchParams.set('at_time', cursor.time);
      await wait(3, signal);
    }
    return { links, found: ids.size };
  }

  return { unread, collect, detailUrl, wait };
})();
