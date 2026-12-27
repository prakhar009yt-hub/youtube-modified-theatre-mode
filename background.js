/**
 * CineScreen Background Service Worker (v1.4)
 * Injects styles.css and content.js into frame 0 of all open tabs immediately
 * whenever the extension is installed, reloaded, or toggled on.
 */

const DEFAULT_SETTINGS = {
  enabled: true,
  autoReplaceTheater: true,
  pauseOverlayEnabled: true,
  pauseDelaySec: 3,
  showTopBar: true
};

function ensureDefaults() {
  chrome.storage.sync.get(null, (existing) => {
    const merged = {
      ...DEFAULT_SETTINGS,
      ...existing,
      enabled: existing?.enabled ?? true,
      autoReplaceTheater: existing?.autoReplaceTheater ?? true,
      pauseOverlayEnabled: existing?.pauseOverlayEnabled ?? true,
      showTopBar: existing?.showTopBar ?? true,
      pauseDelaySec: Number(existing?.pauseDelaySec) || 3
    };
    chrome.storage.sync.set(merged);
  });
}

async function injectIntoTab(tabId) {
  if (!tabId) return;

  // 1. Always inject into top frame (frameIds: [0]) in isolated try/catch blocks
  //    so cross-origin ad subframes on YouTube never abort main-page injection!
  try {
    await chrome.scripting.insertCSS({
      target: { tabId, frameIds: [0] },
      files: ['styles.css']
    });
  } catch (_) {}

  try {
    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      files: ['content.js']
    });
  } catch (_) {}

  // 2. Best-effort inject into accessible child iframes (for embedded streaming players)
  try {
    await chrome.scripting.insertCSS({
      target: { tabId, allFrames: true },
      files: ['styles.css']
    });
  } catch (_) {}

  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ['content.js']
    });
  } catch (_) {}
}

async function injectIntoAllOpenTabs() {
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (tab.id && (!tab.url || tab.url.startsWith('http://') || tab.url.startsWith('https://'))) {
        injectIntoTab(tab.id);
      }
    }
  } catch (_) {}
}

// Run immediately whenever service worker boots/reloads (covers Reload button AND Off->On toggle)
ensureDefaults();
injectIntoAllOpenTabs();

chrome.runtime.onInstalled.addListener(() => {
  ensureDefaults();
  injectIntoAllOpenTabs();
});
