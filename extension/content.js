(() => {
  const onAtPage = () => /^#\/at\/?(?:[?&]|$)/i.test(location.hash) ||
    (!location.hash && /^\/at\/?$/.test(location.pathname));
  const sidebar = '.message-sidebar__item, .side-bar li, a[href$="#/at"]';

  function badge() {
    for (const row of document.querySelectorAll(sidebar)) {
      const value = row.textContent.replace(/\s/g, '').match(/^@我的(\d+\+?)$/);
      if (value) return value[1];
    }
    return '';
  }

  let view;
  let previous = '';
  let largeCount;
  let pendingClick;
  const page = new AbortController();

  // Vue 切换路由时可能先清除角标，再触发 hashchange。
  document.addEventListener('click', event => {
    if (onAtPage() || !event.target.closest?.(sidebar)) return;
    const value = badge();
    if (value) pendingClick = { value, time: performance.now() };
  }, true);

  function sync() {
    if (!onAtPage()) {
      view?.dispose();
      view = null;
      previous = badge();
      if (!previous.endsWith('+')) largeCount = null;
      else largeCount ??= biliAt.unread(page.signal).catch(() => 0);
      return;
    }
    if (!view) {
      const recent = pendingClick && performance.now() - pendingClick.time < 1500;
      const value = badge() || (recent && pendingClick.value) || previous;
      view = createView(value, largeCount);
      previous = '';
      pendingClick = largeCount = null;
    }
    view.mount();
  }

  function createView(value, exactCount) {
    const lifetime = new AbortController();
    let running = null;
    let edited = false;
    let countKnown = false;
    const host = document.createElement('div');
    host.id = 'bili-at-open';
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `
      <style>
        :host { display:block; position:relative; z-index:1; }
        :host(.floating) { position:fixed; top:80px; right:20px; z-index:9999;
          background:var(--bg1,#fff); padding:7px 12px; border-radius:8px;
          box-shadow:0 2px 12px #17415d26; }
        section,label,button { display:flex; align-items:center; }
        section { gap:12px; color:var(--text2,#61666d); white-space:nowrap;
          font:13px/1.4 system-ui,"PingFang SC","Microsoft YaHei",sans-serif; }
        label { gap:6px; }
        input,select,button { box-sizing:border-box; height:28px; border-radius:6px; font:inherit; }
        input,select { width:60px; color:var(--text1,#18191c); text-align:center;
          font-variant-numeric:tabular-nums; font-weight:600; background:var(--bg2,#f6f7f8);
          border:1px solid var(--line_regular,#e3e5e7); padding:0 4px; }
        input::-webkit-inner-spin-button { appearance:none; }
        select { width:70px; cursor:pointer; }
        :focus-visible { outline:2px solid #00aeec; outline-offset:2px; }
        button { gap:5px; padding:0 12px; background:#008abe; color:white; border:0;
          font-weight:500; cursor:pointer; transition:background .15s; }
        button:hover { background:#0076a3; }
        button:disabled { opacity:.55; cursor:default; }
        button.stop { background:#c53f65; }
        output { font-size:12px; font-variant-numeric:tabular-nums; }
        @media(max-width:940px) {
          output:not(:empty) { position:absolute; top:36px; right:0; padding:5px 9px;
            background:var(--bg1,#fff); border-radius:6px; box-shadow:0 2px 8px #17415d26; }
        }
      </style>
      <section>
        <output aria-live="polite"></output>
        <label>最新<input type="number" min="1" step="1" required placeholder="数量"
          aria-label="打开最新几条" title="自动填入未读数，也可以手动修改">条</label>
        <label>间隔<select aria-label="标签页打开间隔">
          <option value="15">15 秒</option>
          <option value="30">30 秒</option>
          <option value="60">60 秒</option>
        </select></label>
        <button type="button" disabled>
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor"
            stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M7 3H3a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V9M8 8l6-6m-5 0h5v5"/>
          </svg>
          <span>一键打开</span>
        </button>
      </section>`;
    const input = root.querySelector('input');
    const interval = root.querySelector('select');
    const button = root.querySelector('button');
    const status = root.querySelector('output');
    const title = button.querySelector('span');

    function setCount(n) {
      if (edited || countKnown || lifetime.signal.aborted) return;
      if (n > 0) {
        countKnown = true;
        input.value = String(n);
        status.value = '未读';
        button.disabled = false;
      } else {
        status.value = '未检测到未读，可填写数量';
      }
    }

    if (value && !value.endsWith('+')) setCount(Number(value));
    else {
      status.value = '读取未读数…';
      (exactCount || biliAt.unread(lifetime.signal)).then(setCount).catch(error => {
        if (!edited && !countKnown) status.value = error.message.includes('登录') ?
          error.message : '未读数获取失败，可填写数量';
      });
    }

    input.addEventListener('input', () => {
      edited = true;
      button.disabled = !input.validity.valid || !Number.isSafeInteger(input.valueAsNumber);
      status.value = button.disabled ? '请填正整数' : '';
    });

    button.addEventListener('click', async event => {
      if (!event.isTrusted || button.disabled) return;
      if (running) {
        running.abort();
        return;
      }
      const count = input.valueAsNumber;
      const seconds = Number(interval.value);
      edited = true;
      running = new AbortController();
      const { signal } = running;
      let opened = 0;
      input.disabled = true;
      interval.disabled = true;
      button.classList.add('stop');
      title.textContent = '停止';
      status.value = `读取中 0/${count}`;
      try {
        const { links, found } = await biliAt.collect(count, signal, n => {
          status.value = `读取中 ${n}/${count}`;
        });
        for (const url of links) {
          if (opened > 0) {
            await biliAt.wait(seconds, signal, remaining => {
              status.value = `已打开 ${opened}/${links.length}，${remaining} 秒后打开下一条`;
            });
          }
          signal.throwIfAborted();
          const ok = await chrome.runtime.sendMessage({ type: 'open-at', url });
          if (!ok) throw new Error('创建标签页失败');
          status.value = `已打开 ${++opened}/${links.length}`;
        }
        status.value = [
          `已打开 ${opened} 条`,
          found < count && `仅找到 ${found} 条`,
          found > opened && `${found - opened} 条无有效链接`
        ].filter(Boolean).join('，');
      } catch (error) {
        const reason = signal.aborted ? '已停止' :
          /[\u4e00-\u9fff]/.test(error.message) ? error.message : '请求失败，请刷新重试';
        status.value = opened ? `${reason}，已打开 ${opened} 条` : reason;
      } finally {
        running = null;
        input.disabled = false;
        interval.disabled = false;
        button.classList.remove('stop');
        title.textContent = '一键打开';
        if (opened) {
          input.value = '';
          button.disabled = true;
        }
      }
    });

    return {
      mount() {
        if (!document.body) return;
        const target = document.querySelector('.at .message-header__actions, .at .title-box');
        const parent = target || document.body;
        if (host.parentNode !== parent) {
          host.classList.toggle('floating', !target);
          parent.append(host);
        }
        // 直接访问时如角标已清零，尝试使用首屏的“上次看到这里”分隔线。
        if (!edited && !countKnown) {
          const divider = document.querySelector('.at-list > .at-divider');
          if (divider) setCount(Array.from(divider.parentElement.children).indexOf(divider));
        }
      },
      dispose() {
        lifetime.abort();
        running?.abort();
        host.remove();
      }
    };
  }

  sync();
  window.addEventListener('hashchange', sync);
  new MutationObserver(sync).observe(document, { childList: true, subtree: true, characterData: true });
})();
