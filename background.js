// Uses an open X tab (or opens one) and hands the chosen options to that tab only.
let job = null;

browser.runtime.onMessage.addListener(async (message, sender) => {
  if (message.type === "start") {
    const url = "https://x.com/home";
    const open = await browser.tabs.query({ url: "https://x.com/*" });
    // Prefer the X tab you are looking at, otherwise any other X tab.
    const existing = open.find((t) => t.active) ?? open[0];
    const tab = existing ?? await browser.tabs.create({ url });
    job = { tabId: tab.id, options: message.options, loads: 0 };
    if (existing) {
      await browser.windows.update(existing.windowId, { focused: true });
      await browser.tabs.update(existing.id, { url, active: true }); // fresh load
    }
    return true;
  }
  if (!job || sender.tab?.id !== job.tabId) return null;
  if (message.type === "hello") {
    job.loads++;
    return job;
  }
  if (message.type === "claim") job = null; // run once, not again after a reload
  return null;
});
