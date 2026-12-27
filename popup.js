(() => {
  'use strict';

  const DEFAULT_SETTINGS = {
    enabled: true,
    autoReplaceTheater: true,
    pauseOverlayEnabled: true,
    pauseDelaySec: 3,
    showTopBar: true
  };

  const powerBtn = document.getElementById('powerBtn');
  const statusPill = document.getElementById('statusPill');
  const pulseDot = document.getElementById('pulseDot');
  const detectStatus = document.getElementById('detectStatus');
  const detectedTitle = document.getElementById('detectedTitle');
  const toggleWfsBtn = document.getElementById('toggleWfsBtn');
  const toggleWfsText = document.getElementById('toggleWfsText');
  const delaySegments = document.getElementById('delaySegments');
  const delayReadout = document.getElementById('delayReadout');
  const chipTheater = document.getElementById('chipTheater');
  const chipTopBar = document.getElementById('chipTopBar');

  let current = { ...DEFAULT_SETTINGS };

  function renderSettingsUI() {
    document.body.classList.toggle('ext-disabled', !current.enabled);
    powerBtn.classList.toggle('active', current.enabled);
    statusPill.textContent = current.enabled ? 'AUTO' : 'OFF';
    statusPill.classList.toggle('paused', !current.enabled);

    // Delay segment highlight
    const activeDelay = current.pauseOverlayEnabled ? Number(current.pauseDelaySec) || 3 : 0;
    delayReadout.textContent = activeDelay > 0 ? `${activeDelay}s cursor idle` : 'Disabled';

    delaySegments.querySelectorAll('button').forEach((b) => {
      const val = Number(b.dataset.delay);
      b.classList.toggle('selected', val === activeDelay);
    });

    // Feature chips
    chipTheater.classList.toggle('active', Boolean(current.autoReplaceTheater));
    chipTheater.querySelector('.chip-state').textContent = current.autoReplaceTheater
      ? 'Native button upgraded'
      : 'Manual (Alt+W only)';

    chipTopBar.classList.toggle('active', Boolean(current.showTopBar));
    chipTopBar.querySelector('.chip-state').textContent = current.showTopBar ? 'Title, Back & PiP' : 'Hidden';
  }

  chrome.storage.sync.get(DEFAULT_SETTINGS, (res) => {
    current = {
      ...DEFAULT_SETTINGS,
      ...res,
      enabled: res?.enabled ?? true,
      autoReplaceTheater: res?.autoReplaceTheater ?? true,
      pauseOverlayEnabled: res?.pauseOverlayEnabled ?? true,
      showTopBar: res?.showTopBar ?? true,
      pauseDelaySec: Number(res?.pauseDelaySec) || 3
    };
    renderSettingsUI();
  });

  powerBtn.addEventListener('click', () => {
    current.enabled = !current.enabled;
    chrome.storage.sync.set({ enabled: current.enabled });
    renderSettingsUI();
  });

  delaySegments.querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = Number(btn.dataset.delay);
      if (val === 0) {
        current.pauseOverlayEnabled = false;
        chrome.storage.sync.set({ pauseOverlayEnabled: false });
      } else {
        current.pauseOverlayEnabled = true;
        current.pauseDelaySec = val;
        chrome.storage.sync.set({ pauseOverlayEnabled: true, pauseDelaySec: val });
      }
      renderSettingsUI();
    });
  });

  chipTheater.addEventListener('click', () => {
    current.autoReplaceTheater = !current.autoReplaceTheater;
    chrome.storage.sync.set({ autoReplaceTheater: current.autoReplaceTheater });
    renderSettingsUI();
  });

  chipTopBar.addEventListener('click', () => {
    current.showTopBar = !current.showTopBar;
    chrome.storage.sync.set({ showTopBar: current.showTopBar });
    renderSettingsUI();
  });

  // Live Tab Detection Readout
  function describeDetection(res) {
    if (!res) return;
    if (res.isYoutube && res.hasMedia) {
      pulseDot.classList.remove('idle');
      detectStatus.textContent = 'YouTube Player Detected · Theater Upgraded';
    } else if (res.hasMedia) {
      pulseDot.classList.remove('idle');
      const modeMap = {
        'native-theater': 'Theater Button Auto-Replaced',
        'control-bar': 'Injected into Player Control Bar',
        'corner-fallback': 'Video Stream Auto-Detected'
      };
      detectStatus.textContent = modeMap[res.detectionMode] || 'Video Stream Auto-Detected';
    } else {
      pulseDot.classList.add('idle');
      detectStatus.textContent = 'Auto-Detect Standby · Ready for Video';
    }

    if (res.videoTitle) {
      detectedTitle.textContent = res.videoTitle;
    }

    toggleWfsText.textContent = res.active ? 'Exit Windowed Fullscreen' : 'Enter Windowed Fullscreen';
  }

  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs[0];
    if (!tab?.id) return;

    const queryStatus = () => {
      chrome.tabs.sendMessage(tab.id, { type: 'CS_GET_STATUS' }, async (res) => {
        if (chrome.runtime.lastError || !res || res.ver !== 12) {
          // Ensure latest v1.4 script & CSS are injected into the active tab immediately
          try {
            await chrome.scripting.insertCSS({ target: { tabId: tab.id, frameIds: [0] }, files: ['styles.css'] });
            await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, files: ['content.js'] });
            chrome.tabs.sendMessage(tab.id, { type: 'CS_GET_STATUS' }, (retryRes) => {
              if (!chrome.runtime.lastError && retryRes) describeDetection(retryRes);
            });
          } catch (_) {
            pulseDot.classList.add('idle');
            detectStatus.textContent = 'Auto-Detect Active Across All Video Sites';
          }
          return;
        }
        describeDetection(res);
      });
    };

    queryStatus();

    toggleWfsBtn.addEventListener('click', () => {
      chrome.tabs.sendMessage(tab.id, { type: 'CS_TOGGLE_WFS' }, (res) => {
        if (chrome.runtime.lastError || !res) return;
        toggleWfsText.textContent = res.active ? 'Exit Windowed Fullscreen' : 'Enter Windowed Fullscreen';
      });
    });
  });
})();
