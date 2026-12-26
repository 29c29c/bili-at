importScripts('feed.js');

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 ||
      sender.origin !== 'https://message.bilibili.com' || !sender.tab ||
      message?.type !== 'open-at') return;
  const url = biliAt.detailUrl({ uri: message.url });
  if (!url) {
    respond(false);
    return;
  }
  chrome.tabs.create({ windowId: sender.tab.windowId, url, active: false })
    .then(() => respond(true), () => respond(false));
  return true;
});
