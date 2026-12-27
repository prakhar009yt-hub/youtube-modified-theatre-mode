/**
 * CineScreen v1.2 — Auto Windowed Fullscreen & Cinematic Pause Info Overlay
 * - Auto-detects & upgrades Theater buttons on YouTube and streaming sites
 * - Auto-injects Windowed Fullscreen button into player control bars next to Fullscreen
 * - Displays fullscreen-style scrollable content below 100vh player
 * - Shows Netflix/Cinejoy-style movie/video info after pausing for N seconds
 * - 100% Trusted Types safe (zero innerHTML assignments)
 */

(() => {
  'use strict';

  if (window.__cineScreenV12Loaded) return;
  window.__cineScreenV12Loaded = true;

  // Tear down any previous live-injected CineScreen instance in this tab immediately
  window.dispatchEvent(new CustomEvent('cinescreen-instance-replace'));
  const lifecycle = new AbortController();
  const sig = lifecycle.signal;
  const HAD_EXT_RUNTIME = Boolean(typeof chrome !== 'undefined' && chrome?.runtime?.id);

  function isOrphanedInstance() {
    if (!HAD_EXT_RUNTIME) return false;
    try {
      return !chrome?.runtime?.id;
    } catch (_) {
      return true;
    }
  }

  // Purge any leftover custom icon/overlay artifacts from older versions & restore native theater SVG visibility
  document
    .querySelectorAll('.cs-yt-wfs-svg, .cs-universal-toggle, .cs-topbar, .cs-pause-overlay, .cs-inline-ctrl-btn, .cs-minimal-corner-btn')
    .forEach((el) => el.remove());
  document.querySelectorAll('.ytp-size-button, [data-cs-theater-upgraded]').forEach((btn) => {
    btn.removeAttribute('data-cs-upgraded');
    btn.removeAttribute('data-cs-theater-upgraded');
    btn.querySelectorAll('svg').forEach((s) => s.style.removeProperty('display'));
  });

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const IS_TOP_FRAME = window === window.top;
  const HOST = location.hostname.toLowerCase();
  const IS_YOUTUBE =
    HOST === 'www.youtube.com' || HOST === 'youtube.com' || HOST === 'm.youtube.com' || HOST.endsWith('.youtube.com');

  const DEFAULT_SETTINGS = {
    enabled: true,
    autoReplaceTheater: true,
    pauseOverlayEnabled: true,
    pauseDelaySec: 3,
    showTopBar: true
  };

  let settings = { ...DEFAULT_SETTINGS };

  // Runtime State
  let ytWfsActive = false;
  let genericWfsActive = false;
  let iframeWfsActive = false;
  let allowNativeYtClick = false;

  let activeVideo = null;
  let activePlayerContainer = null;
  let parentPageMeta = null;

  let pauseTimer = null;
  let pauseOverlayVisible = false;
  let pausedSinceTs = 0;
  let topBarHideTimer = null;
  let lastMouseX = null;
  let lastMouseY = null;
  // Use closure WeakSet (NOT DOM dataset attributes!) so reloaded extension instances always attach fresh listeners
  const boundVideos = new WeakSet();

  // UI Elements
  let topBarEl = null;
  let topBarTitleEl = null;
  let pauseOverlayEl = null;
  let pauseFields = null;
  let cornerFallbackBtn = null;
  let curtainEl = null;
  let activePlayerAnim = null;
  let activeCurtainAnim = null;
  let activeFlipCleanup = null;
  let ytSettleTimer = null;

  // Detected button status for Popup live readout
  let detectionMode = 'scanning'; // 'scanning' | 'youtube-theater' | 'native-theater' | 'control-bar' | 'corner-fallback'

  /* ========================================================================
     1. MODERN SVG ICON BUILDERS (Trusted Types Safe — Zero innerHTML)
     ======================================================================== */

  function createSvg(viewBox, shapes, attrs = {}) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', viewBox);
    for (const [k, v] of Object.entries(attrs)) {
      svg.setAttribute(k, v);
    }
    for (const s of shapes) {
      const el = document.createElementNS(SVG_NS, s.tag || 'path');
      for (const [k, v] of Object.entries(s)) {
        if (k !== 'tag') el.setAttribute(k, v);
      }
      svg.appendChild(el);
    }
    return svg;
  }

  function createWfsEnterIcon() {
    return createSvg(
      '0 0 24 24',
      [
        { tag: 'rect', x: '2.75', y: '4.75', width: '18.5', height: '14.5', rx: '3.4' },
        { tag: 'path', d: 'M14.2 8.5h3.3v3.3' },
        { tag: 'path', d: 'M9.8 15.5H6.5v-3.3' }
      ],
      { class: 'cs-wfs-icon', 'data-cs-ver': '4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }
    );
  }

  function createWfsExitIcon() {
    return createSvg(
      '0 0 24 24',
      [
        { tag: 'rect', x: '2.75', y: '4.75', width: '18.5', height: '14.5', rx: '3.4' },
        { tag: 'path', d: 'M17.5 8.7h-3.2v3.2' },
        { tag: 'path', d: 'M6.5 15.3h3.2v-3.2' }
      ],
      { class: 'cs-wfs-icon', 'data-cs-ver': '4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }
    );
  }

  function createBackArrowIcon() {
    return createSvg('0 0 24 24', [
      { tag: 'path', d: 'M19 12H5' },
      { tag: 'path', d: 'M11 18l-6-6 6-6' }
    ]);
  }

  function createPipIcon() {
    return createSvg('0 0 24 24', [
      { tag: 'path', d: 'M21 9V7a2.5 2.5 0 0 0-2.5-2.5h-13A2.5 2.5 0 0 0 3 7v10a2.5 2.5 0 0 0 2.5 2.5H10' },
      { tag: 'rect', x: '13', y: '12.5', width: '8', height: '6', rx: '1.6', fill: 'currentColor', opacity: '0.22' },
      { tag: 'rect', x: '13', y: '12.5', width: '8', height: '6', rx: '1.6' }
    ]);
  }

  function clearChildren(el) {
    while (el && el.firstChild) {
      el.removeChild(el.firstChild);
    }
  }

  /* ========================================================================
     2. SETTINGS SYNC
     ======================================================================== */

  function loadSettings(cb) {
    if (!chrome?.storage?.sync) {
      applyRootFlags();
      if (cb) cb();
      return;
    }
    chrome.storage.sync.get(DEFAULT_SETTINGS, (res) => {
      settings = {
        ...DEFAULT_SETTINGS,
        ...res,
        enabled: res?.enabled ?? true,
        autoReplaceTheater: res?.autoReplaceTheater ?? true,
        pauseOverlayEnabled: res?.pauseOverlayEnabled ?? true,
        showTopBar: res?.showTopBar ?? true,
        pauseDelaySec: Number(res?.pauseDelaySec) || 3
      };
      applyRootFlags();
      if (cb) cb();
    });
  }

  function applyRootFlags() {
    const root = document.documentElement;
    root.classList.toggle('cs-enabled', Boolean(settings.enabled));
    root.classList.toggle('cs-topbar-on', Boolean(settings.showTopBar));
    if (!settings.enabled) {
      exitWindowedFullscreen();
      hidePauseOverlay();
    } else {
      scanAndAutoIntegrate();
    }
  }

  if (chrome?.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync') return;
      for (const [k, v] of Object.entries(changes)) {
        settings[k] = v.newValue;
      }
      applyRootFlags();
      if (!settings.pauseOverlayEnabled) {
        hidePauseOverlay();
      } else if (activeVideo && activeVideo.paused && !activeVideo.ended) {
        schedulePauseOverlay();
      }
    });
  }

  /* ========================================================================
     3. YOUTUBE AUTO-DETECTION & WINDOWED FULLSCREEN CONTROLLER
     ======================================================================== */

  function isRealFullscreen() {
    return Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  }

  function isYoutubeWatchRoute() {
    return IS_YOUTUBE && (location.pathname === '/watch' || location.pathname.startsWith('/live/'));
  }

  function isYoutubeInNativeTheater() {
    const flexy = document.querySelector('ytd-watch-flexy, ytd-watch-grid');
    if (flexy && (flexy.hasAttribute('theater') || flexy.hasAttribute('full-bleed-player'))) {
      return true;
    }
    return Boolean(
      document.querySelector(
        '#full-bleed-container #movie_player, #player-full-bleed-container #movie_player, #player-theater-container #movie_player'
      )
    );
  }

  function isWfsActive() {
    if (!settings.enabled || isRealFullscreen()) return false;
    if (IS_YOUTUBE) return ytWfsActive;
    return genericWfsActive || iframeWfsActive;
  }

  function firePlayerResize() {
    window.dispatchEvent(new Event('resize'));
  }

  function getContainedVideoSize(boxW, boxH, videoAspect) {
    if (!videoAspect || !Number.isFinite(videoAspect) || videoAspect <= 0 || boxW <= 0 || boxH <= 0) {
      return { w: Math.max(1, boxW), h: Math.max(1, boxH) };
    }
    const boxAspect = boxW / boxH;
    if (boxAspect > videoAspect) {
      return { w: boxH * videoAspect, h: boxH };
    }
    return { w: boxW, h: boxW / videoAspect };
  }

  function ensureCinemaCurtain() {
    if (!curtainEl) {
      curtainEl = document.createElement('div');
      curtainEl.className = 'cs-cinema-curtain';
      curtainEl.style.display = 'none';
    }
    if (document.body && curtainEl.parentElement !== document.body) {
      document.body.appendChild(curtainEl);
    }
    return curtainEl;
  }

  function cancelActiveFlip() {
    if (activePlayerAnim) {
      try {
        activePlayerAnim.cancel();
      } catch (_) {}
      activePlayerAnim = null;
    }
    if (activeCurtainAnim) {
      try {
        activeCurtainAnim.cancel();
      } catch (_) {}
      activeCurtainAnim = null;
    }
    if (activeFlipCleanup) {
      const fn = activeFlipCleanup;
      activeFlipCleanup = null;
      fn();
    }
  }

  /**
   * 120fps Compositor-Thread WAAPI FLIP Animator (Zero main-thread layout/paint thrashing)
   * Matches exact contained video optical dimensions across aspect ratios (16:9, 21:9, 4:3).
   */
  function runSmoothGpuFlip(playerEl, firstRect, entering, flipClass, onDone) {
    if (!playerEl || !playerEl.animate) {
      if (onDone) onDone();
      return;
    }

    const isVisible =
      firstRect &&
      firstRect.width > 80 &&
      firstRect.height > 60 &&
      firstRect.bottom > 40 &&
      firstRect.top < window.innerHeight - 40;

    if (!isVisible) {
      if (onDone) onDone();
      return;
    }

    const lastRect = playerEl.getBoundingClientRect();
    if (lastRect.width <= 0 || lastRect.height <= 0) {
      if (onDone) onDone();
      return;
    }

    const vAspect =
      activeVideo && activeVideo.videoWidth > 0 && activeVideo.videoHeight > 0
        ? activeVideo.videoWidth / activeVideo.videoHeight
        : 16 / 9;

    const firstVid = getContainedVideoSize(firstRect.width, firstRect.height, vAspect);
    const lastVid = getContainedVideoSize(lastRect.width, lastRect.height, vAspect);

    const scale = lastVid.w > 0 ? firstVid.w / lastVid.w : firstRect.width / lastRect.width;
    const dx = firstRect.left + firstRect.width / 2 - (lastRect.left + lastRect.width / 2);
    const dy = firstRect.top + firstRect.height / 2 - (lastRect.top + lastRect.height / 2);

    // Skip animation if delta is negligible
    if (Math.abs(dx) < 1.5 && Math.abs(dy) < 1.5 && Math.abs(scale - 1) < 0.015) {
      if (onDone) onDone();
      return;
    }

    const root = document.documentElement;
    root.classList.add(flipClass);
    playerEl.classList.add('cs-flip-subject');

    const curtain = ensureCinemaCurtain();
    curtain.style.display = 'block';

    const duration = entering ? 420 : 390;
    const easing = 'cubic-bezier(0.22, 1, 0.36, 1)';

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      // Hold cs-yt-settling across YouTube's deferred resize tick so <video> never flashes mid-scale inline size
      if (flipClass === 'cs-yt-flipping') {
        clearTimeout(ytSettleTimer);
        root.classList.add('cs-yt-settling');
        ytSettleTimer = setTimeout(() => {
          root.classList.remove('cs-yt-settling');
        }, 180);
      }
      root.classList.remove(flipClass);
      playerEl.classList.remove('cs-flip-subject');
      if (curtain) {
        curtain.style.display = 'none';
        curtain.style.opacity = '0';
      }
      activePlayerAnim = null;
      activeCurtainAnim = null;
      activeFlipCleanup = null;
      if (onDone) onDone();
    };
    activeFlipCleanup = cleanup;

    activeCurtainAnim = curtain.animate(
      [{ opacity: entering ? 0 : 1 }, { opacity: entering ? 1 : 0 }],
      { duration: duration - 20, easing, fill: 'forwards' }
    );

    activePlayerAnim = playerEl.animate(
      [
        { transform: `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) scale(${scale.toFixed(5)})` },
        { transform: 'translate3d(0px, 0px, 0) scale(1)' }
      ],
      { duration, easing }
    );

    activePlayerAnim.onfinish = cleanup;
    activePlayerAnim.oncancel = cleanup;
  }

  function findYoutubeTheaterButton() {
    return (
      document.querySelector('#movie_player .ytp-size-button') ||
      document.querySelector('.ytp-size-button') ||
      document.querySelector('#movie_player button[data-title-no-tooltip*="Theater" i]') ||
      document.querySelector('#movie_player button[data-title-no-tooltip*="Default view" i]')
    );
  }

  function syncYoutubeButtonIcon() {
    if (!IS_YOUTUBE) return;
    const btn = findYoutubeTheaterButton();
    if (!btn) return;

    detectionMode = 'youtube-theater';
    // Keep YouTube's native Theater Mode icon completely untouched!
    btn.removeAttribute('data-cs-upgraded');
    btn.querySelectorAll('svg.cs-yt-wfs-svg').forEach((s) => s.remove());
    btn.querySelectorAll('svg').forEach((s) => s.style.removeProperty('display'));
  }

  function applyYoutubeWfsState(enable, animate = true, preCapturedRect = null, skipNativeBtnClick = false) {
    if (!IS_YOUTUBE || !IS_TOP_FRAME) return;
    const root = document.documentElement;
    const moviePlayer = document.querySelector('#movie_player');

    // Capture live on-screen rect BEFORE cancelling any mid-flight animation so rapid toggles reverse seamlessly!
    const firstRect = preCapturedRect || (animate && moviePlayer ? moviePlayer.getBoundingClientRect() : null);
    cancelActiveFlip();

    if (!enable || !isYoutubeWatchRoute() || !settings.enabled) {
      const wasOn = ytWfsActive || root.classList.contains('cs-wfs-yt');
      ytWfsActive = false;
      root.classList.remove('cs-cursor-idle');
      updateTopBarVisibility(false);
      if (!isRealFullscreen()) {
        hidePauseOverlay();
      }

      // Keep cs-yt-flipping active BEFORE removing cs-wfs-yt so <video> never flashes old inline dimensions
      if (wasOn && animate && moviePlayer) {
        root.classList.add('cs-yt-flipping');
      }

      root.classList.remove('cs-wfs-yt', 'cs-yt-fallback');

      // Exit YouTube's native theater mode synchronously (unless native button click already handled it)
      if (!skipNativeBtnClick && wasOn && isYoutubeInNativeTheater()) {
        const btn = findYoutubeTheaterButton();
        if (btn) {
          allowNativeYtClick = true;
          btn.click();
          allowNativeYtClick = false;
        }
      }

      syncYoutubeButtonIcon();

      if (wasOn) {
        if (window.scrollY > 0 && firstRect && firstRect.bottom > 40) {
          window.scrollTo({ top: 0, behavior: 'instant' });
        }
        firePlayerResize();
        const targetPlayer = document.querySelector('#movie_player') || moviePlayer;
        if (animate && targetPlayer && firstRect) {
          runSmoothGpuFlip(targetPlayer, firstRect, false, 'cs-yt-flipping', () => {
            firePlayerResize();
          });
        } else {
          root.classList.remove('cs-yt-flipping');
        }
      }
      return;
    }

    ytWfsActive = true;

    // 1. Synchronous single-frame layout switch (unless native click already relocated #movie_player)
    if (!skipNativeBtnClick && !isYoutubeInNativeTheater()) {
      const btn = findYoutubeTheaterButton();
      if (btn) {
        allowNativeYtClick = true;
        btn.click();
        allowNativeYtClick = false;
      }
    }

    root.classList.add('cs-yt-watch', 'cs-wfs-yt');
    const inBleed = Boolean(
      document.querySelector(
        '#full-bleed-container #movie_player, #player-full-bleed-container #movie_player, #player-theater-container #movie_player'
      )
    );
    root.classList.toggle('cs-yt-fallback', !inBleed);

    if (window.scrollY > 0) {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }

    // Immediate resize while already at 100vw x 100vh so YouTube sizes scrub bar accurately on frame 0
    firePlayerResize();

    // 2. Launch 120fps GPU Compositor FLIP glide from firstRect -> 100vw x 100vh
    const targetPlayer = document.querySelector('#movie_player') || moviePlayer;
    if (animate && targetPlayer && firstRect) {
      runSmoothGpuFlip(targetPlayer, firstRect, true, 'cs-yt-flipping', () => {
        firePlayerResize();
      });
    }

    updateScrollState();
    syncYoutubeButtonIcon();
    ensureOverlaysMounted();
    showTopBarTemporarily();
    if (activeVideo && activeVideo.paused && !activeVideo.ended) {
      schedulePauseOverlay();
    }
  }

  // Capture-phase click coordinator for YouTube's Theater button (.ytp-size-button)
  // Avoids HTML spec 'click in progress' re-entrancy block by letting native click relocate #movie_player
  // when needed, then launching GPU FLIP in a pre-paint microtask!
  if (IS_YOUTUBE && IS_TOP_FRAME) {
    document.addEventListener(
      'click',
      (e) => {
        if (isOrphanedInstance()) return;
        if (!settings.enabled || !settings.autoReplaceTheater || allowNativeYtClick) return;
        const btn = e.target?.closest?.('.ytp-size-button');
        if (!btn) return;

        const targetEnable = !ytWfsActive;
        const mp = document.querySelector('#movie_player');
        const preRect = mp ? mp.getBoundingClientRect() : null;
        const currentlyInTheater = isYoutubeInNativeTheater();

        // Determine if YouTube needs to toggle its native theater state to match targetEnable
        const needsNativeToggle = (targetEnable && !currentlyInTheater) || (!targetEnable && currentlyInTheater);

        if (needsNativeToggle) {
          // Arm cs-yt-flipping pre-exit so video dimensions stay smooth across native DOM move
          if (!targetEnable) {
            document.documentElement.classList.add('cs-yt-flipping');
          }
          // Let YouTube's native click handler run during this event dispatch, then FLIP before first paint!
          queueMicrotask(() => {
            applyYoutubeWfsState(targetEnable, true, preRect, true);
          });
        } else {
          // YouTube is already in the desired native container; suppress click and toggle our WFS directly
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          applyYoutubeWfsState(targetEnable, true, preRect, true);
        }
      },
      { capture: true, signal: sig }
    );
  }

  /* ========================================================================
     4. UNIVERSAL STREAMING SITES — AUTO-DETECT THEATER OR CONTROL BAR
     ======================================================================== */

  function findBestPlayerContainer(mediaEl) {
    if (!mediaEl) return null;
    if (IS_YOUTUBE) {
      return document.querySelector('#movie_player') || mediaEl.parentElement;
    }

    const selectors = [
      '.html5-video-player',
      '.video-js',
      '.plyr',
      '.jwplayer',
      '.vds-media',
      '[data-media-player]',
      '.artplayer-app',
      '.dplayer',
      '.shaka-video-container',
      '.bpx-player-container',
      '[data-player]',
      '[data-testid*="player" i]',
      '[id*="player-container" i]',
      '[class*="player-container" i]',
      '[class*="video-player" i]',
      '[class*="watch-player" i]',
      '[id*="player" i]'
    ];

    for (const sel of selectors) {
      const found = mediaEl.closest(sel);
      if (found && found !== document.body && found !== document.documentElement) {
        return found;
      }
    }

    // Climb up to outermost wrapper with matching visual bounds
    let curr = mediaEl;
    const rect = mediaEl.getBoundingClientRect();
    while (
      curr.parentElement &&
      curr.parentElement !== document.body &&
      curr.parentElement !== document.documentElement
    ) {
      const p = curr.parentElement;
      const pr = p.getBoundingClientRect();
      if (
        pr.width <= Math.max(rect.width * 1.15, window.innerWidth) &&
        pr.height <= Math.max(rect.height * 1.2, window.innerHeight) &&
        pr.height >= 140
      ) {
        curr = p;
      } else {
        break;
      }
    }
    return curr;
  }

  function findPrimaryMedia() {
    if (IS_YOUTUBE) {
      const ytVid = document.querySelector('#movie_player video.html5-main-video');
      if (ytVid) return { media: ytVid, isIframe: false };
    }

    const videos = Array.from(document.querySelectorAll('video'));
    let bestVid = null;
    let bestArea = 0;
    for (const v of videos) {
      const r = v.getBoundingClientRect();
      const area = r.width * r.height;
      if (area > bestArea && r.width >= 240 && r.height >= 135) {
        bestArea = area;
        bestVid = v;
      }
    }
    if (bestVid) return { media: bestVid, isIframe: false };

    if (IS_TOP_FRAME) {
      const iframes = Array.from(document.querySelectorAll('iframe'));
      let bestFrame = null;
      let bestFrameArea = 0;
      for (const f of iframes) {
        const r = f.getBoundingClientRect();
        const area = r.width * r.height;
        const src = (f.src || '').toLowerCase();
        const isAd =
          src.includes('doubleclick') ||
          src.includes('googlesyndication') ||
          src.includes('adservice') ||
          src.includes('recaptcha');
        if (!isAd && area > bestFrameArea && r.width >= 280 && r.height >= 160) {
          bestFrameArea = area;
          bestFrame = f;
        }
      }
      if (bestFrame) return { media: bestFrame, isIframe: true };
    }

    return null;
  }

  function updateAllInjectedButtonIcons() {
    const active = isWfsActive();
    // Only update icons on buttons we created (leave native theater button icons untouched!)
    document.querySelectorAll('.cs-inline-ctrl-btn, .cs-minimal-corner-btn').forEach((btn) => {
      const oldIcon = btn.querySelector('svg.cs-wfs-icon');
      if (oldIcon) oldIcon.remove();
      btn.appendChild(active ? createWfsExitIcon() : createWfsEnterIcon());
      const label = active ? 'Exit Windowed Fullscreen (Alt+W)' : 'Windowed Fullscreen (Alt+W)';
      btn.setAttribute('title', label);
      btn.setAttribute('aria-label', label);
    });
  }

  function autoIntegrateGenericPlayerControls(playerHost) {
    if (IS_YOUTUBE || !playerHost || !settings.enabled || !settings.autoReplaceTheater) return;

    // 1. Check if player already has our upgraded/injected button
    if (
      playerHost.querySelector('[data-cs-theater-upgraded="1"]') ||
      playerHost.querySelector('.cs-inline-ctrl-btn')
    ) {
      return;
    }

    // 2. Search for an existing native Theater / Widescreen button anywhere on page or player
    const theaterSelectors = [
      '[data-a-target="player-theatre-mode-button"]',
      '.bpx-player-ctrl-wide',
      '.squirtle-video-widescreen',
      '.vjs-theater-mode-control',
      '.jw-icon-theater',
      'button[aria-label*="theater" i]',
      'button[aria-label*="theatre" i]',
      'button[title*="theater" i]',
      'button[title*="theatre" i]',
      'button[data-title*="theater" i]',
      'button[data-title*="theatre" i]',
      '[role="button"][aria-label*="theater" i]',
      '[role="button"][aria-label*="theatre" i]',
      'button[aria-label*="widescreen" i]',
      'button[title*="widescreen" i]',
      'button[aria-label*="cinema mode" i]'
    ];

    const nativeTheaterBtn =
      playerHost.querySelector(theaterSelectors.join(',')) || document.querySelector(theaterSelectors.join(','));

    if (nativeTheaterBtn) {
      // Keep the site's native Theater button icon completely untouched — only bind Windowed Fullscreen to it
      nativeTheaterBtn.setAttribute('data-cs-theater-upgraded', '1');
      nativeTheaterBtn.addEventListener(
        'click',
        (e) => {
          if (!settings.enabled || !settings.autoReplaceTheater) return;
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          toggleWindowedFullscreen();
        },
        true
      );
      detectionMode = 'native-theater';
      return;
    }

    // 3. No native theater button: Auto-detect the Fullscreen button in the player's control bar
    const fsSelectors = [
      '.vjs-fullscreen-control',
      '[data-plyr="fullscreen"]',
      '.jw-icon-fullscreen',
      '[data-media-fullscreen-button]',
      '.vds-fullscreen-button',
      '.art-control-fullscreen',
      '.dplayer-full-icon',
      '.shaka-fullscreen-button',
      'button[aria-label*="fullscreen" i]',
      'button[aria-label*="full screen" i]',
      'button[title*="fullscreen" i]',
      'button[title*="full screen" i]',
      'button[data-title*="fullscreen" i]',
      'button[data-testid*="fullscreen" i]',
      '[role="button"][aria-label*="fullscreen" i]',
      '[class*="fullscreen" i]'
    ];

    let fsBtn = null;
    const candidates = playerHost.querySelectorAll(fsSelectors.join(','));
    for (const c of candidates) {
      if (c === playerHost) continue;
      const tag = c.tagName.toLowerCase();
      const r = c.getBoundingClientRect();
      if (
        (tag === 'button' || c.getAttribute('role') === 'button' || c.querySelector('svg') || r.width <= 64) &&
        r.width >= 16 &&
        r.height >= 16 &&
        r.width <= 72
      ) {
        fsBtn = c;
        break;
      }
    }

    // Heuristic fallback: look for rightmost SVG icon button in bottom control strip of playerHost
    if (!fsBtn) {
      const hostRect = playerHost.getBoundingClientRect();
      const allBtns = Array.from(playerHost.querySelectorAll('button, [role="button"]')).filter((b) => {
        if (b.classList.contains('cs-topbar-btn') || b.classList.contains('cs-minimal-corner-btn')) return false;
        const br = b.getBoundingClientRect();
        return (
          br.width >= 18 &&
          br.width <= 64 &&
          br.height >= 18 &&
          br.height <= 64 &&
          br.top >= hostRect.bottom - 90 &&
          br.left >= hostRect.left + hostRect.width * 0.65 &&
          Boolean(b.querySelector('svg'))
        );
      });
      if (allBtns.length >= 2) {
        allBtns.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
        fsBtn = allBtns[0];
      }
    }

    if (fsBtn && fsBtn.parentElement) {
      // Remove fallback corner button if control bar button was discovered
      if (cornerFallbackBtn) {
        cornerFallbackBtn.remove();
        cornerFallbackBtn = null;
      }

      const inlineBtn = document.createElement('button');
      inlineBtn.type = 'button';
      inlineBtn.className = 'cs-inline-ctrl-btn';
      inlineBtn.title = 'Windowed Fullscreen (Alt+W)';
      inlineBtn.setAttribute('aria-label', 'Windowed Fullscreen');
      inlineBtn.appendChild(isWfsActive() ? createWfsExitIcon(false) : createWfsEnterIcon(false));

      // Match sibling button dimensions for seamless native feel
      const cs = getComputedStyle(fsBtn);
      if (cs.height && parseFloat(cs.height) >= 24 && parseFloat(cs.height) <= 56) {
        inlineBtn.style.height = cs.height;
        inlineBtn.style.width = cs.height;
      }
      if (cs.color) {
        inlineBtn.style.color = cs.color;
      }

      inlineBtn.addEventListener(
        'click',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          toggleWindowedFullscreen();
        },
        true
      );

      fsBtn.parentElement.insertBefore(inlineBtn, fsBtn);
      detectionMode = 'control-bar';
      return;
    }

    // 4. Last resort (raw <video controls> with no HTML control bar): subtle icon-only corner button
    if (!cornerFallbackBtn) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cs-minimal-corner-btn';
      btn.title = 'Windowed Fullscreen (Alt+W)';
      btn.appendChild(isWfsActive() ? createWfsExitIcon(false) : createWfsEnterIcon(false));
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleWindowedFullscreen();
      });
      cornerFallbackBtn = btn;
    }
    if (cornerFallbackBtn.parentElement !== playerHost) {
      if (getComputedStyle(playerHost).position === 'static') {
        playerHost.style.position = 'relative';
      }
      playerHost.appendChild(cornerFallbackBtn);
    }
    detectionMode = 'corner-fallback';
  }

  function clearGenericWfsClasses() {
    const root = document.documentElement;
    root.classList.remove('cs-wfs-generic', 'cs-has-below-content');
    document.querySelectorAll('.cs-wfs-target').forEach((el) => el.classList.remove('cs-wfs-target'));
    document.querySelectorAll('.cs-wfs-ancestor').forEach((el) => el.classList.remove('cs-wfs-ancestor'));
    document.querySelectorAll('.cs-wfs-hidden-chrome').forEach((el) => el.classList.remove('cs-wfs-hidden-chrome'));
  }

  function pageHasBelowFoldContent(targetEl) {
    const docH = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
    const tr = targetEl.getBoundingClientRect();
    if (tr.height >= window.innerHeight * 0.92 && docH <= window.innerHeight * 1.12) {
      return false;
    }
    return docH > tr.height + 140;
  }

  function setGenericWfs(enable, animate = true) {
    if (!IS_TOP_FRAME) {
      iframeWfsActive = enable;
      document.documentElement.classList.toggle('cs-wfs-iframe-inner', enable);
      updateAllInjectedButtonIcons();
      if (!enable && !isRealFullscreen()) {
        hidePauseOverlay();
      } else if (enable && activeVideo && activeVideo.paused && !activeVideo.ended) {
        schedulePauseOverlay();
      }
      window.top.postMessage({ source: 'cinescreen-ext', type: 'SET_WFS', enable }, '*');
      firePlayerResize();
      return;
    }

    if (!enable) {
      const prevTarget = activePlayerContainer || document.querySelector('.cs-wfs-target');
      const firstRect = animate && prevTarget ? prevTarget.getBoundingClientRect() : null;
      cancelActiveFlip();

      genericWfsActive = false;
      document.documentElement.classList.remove('cs-cursor-idle');
      updateTopBarVisibility(false);
      if (!isRealFullscreen()) {
        hidePauseOverlay();
      }
      clearGenericWfsClasses();
      updateAllInjectedButtonIcons();
      broadcastToChildFrames({ source: 'cinescreen-ext', type: 'PARENT_WFS_STATE', active: false });
      firePlayerResize();

      if (animate && prevTarget && firstRect && document.contains(prevTarget)) {
        runSmoothGpuFlip(prevTarget, firstRect, false, 'cs-generic-flipping', () => {
          firePlayerResize();
        });
      }
      return;
    }

    const found = findPrimaryMedia();
    if (!found) return;

    const candidateTarget = findBestPlayerContainer(found.media);
    if (!candidateTarget) return;

    const firstRect = animate ? candidateTarget.getBoundingClientRect() : null;
    cancelActiveFlip();
    clearGenericWfsClasses();

    activePlayerContainer = candidateTarget;
    const hasBelow = pageHasBelowFoldContent(candidateTarget);
    candidateTarget.classList.add('cs-wfs-target');

    let parent = candidateTarget.parentElement;
    const ancestors = new Set([candidateTarget]);
    while (parent && parent !== document.body && parent !== document.documentElement) {
      parent.classList.add('cs-wfs-ancestor');
      ancestors.add(parent);
      parent = parent.parentElement;
    }

    document
      .querySelectorAll('header, nav, [role="banner"], .navbar, .site-header, .topbar, #header, #navbar')
      .forEach((el) => {
        if (!ancestors.has(el) && !candidateTarget.contains(el) && !el.contains(candidateTarget)) {
          el.classList.add('cs-wfs-hidden-chrome');
        }
      });

    const root = document.documentElement;
    root.classList.add('cs-wfs-generic');
    if (hasBelow) root.classList.add('cs-has-below-content');

    genericWfsActive = true;
    if (window.scrollY > 0) {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
    firePlayerResize();

    if (animate && firstRect) {
      runSmoothGpuFlip(candidateTarget, firstRect, true, 'cs-generic-flipping', () => {
        firePlayerResize();
      });
    }

    updateScrollState();
    ensureOverlaysMounted();
    showTopBarTemporarily();
    updateAllInjectedButtonIcons();
    broadcastToChildFrames({ source: 'cinescreen-ext', type: 'PARENT_WFS_STATE', active: true });
    if (activeVideo && activeVideo.paused && !activeVideo.ended) {
      schedulePauseOverlay();
    }
  }

  function toggleWindowedFullscreen() {
    if (!settings.enabled) return;
    if (IS_YOUTUBE) {
      applyYoutubeWfsState(!ytWfsActive);
    } else if (!IS_TOP_FRAME) {
      setGenericWfs(!iframeWfsActive);
    } else {
      setGenericWfs(!genericWfsActive);
    }
  }

  function exitWindowedFullscreen() {
    if (IS_YOUTUBE) {
      applyYoutubeWfsState(false);
    } else {
      setGenericWfs(false);
    }
  }

  /* ========================================================================
     5. METADATA EXTRACTION (YOUTUBE + STREAMING SITES + CROSS-FRAME SYNC)
     ======================================================================== */

  function formatDurationHuman(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) return '';
    const totalMin = Math.floor(seconds / 60);
    const hrs = Math.floor(totalMin / 60);
    const mins = totalMin % 60;
    const secs = Math.floor(seconds % 60);
    if (hrs > 0) return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
    if (mins > 0) return `${mins}m ${secs}s`;
    return `${secs}s`;
  }

  function getResolutionBadge(height) {
    if (!height || height <= 0) return '';
    if (height >= 2000) return '4K';
    if (height >= 1350) return '1440p';
    if (height >= 1000) return 'FHD';
    if (height >= 700) return 'HD';
    return 'SD';
  }

  function cleanDescriptionText(raw) {
    if (!raw) return '';
    let text = raw
      .replace(/https?:\/\/\S+/gi, '')
      .replace(/(?:^|\s)#[\w-]+/g, ' ')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => {
        if (!l) return false;
        if (/^\d{1,2}:\d{2}(?::\d{2})?\s+/.test(l)) return false;
        if (/^(follow|subscribe|instagram|twitter|discord|patreon|business|sponsor)/i.test(l)) return false;
        return true;
      })
      .join(' ')
      .replace(/\s{2,}/g, ' ')
      .trim();

    if (text.length > 290) {
      text = text.slice(0, 287).replace(/\s+\S*$/, '') + '...';
    }
    return text;
  }

  function cleanPageTitle(raw) {
    if (!raw) return '';
    return raw
      .replace(/^\(\d+\)\s*/, '')
      .replace(/\s*[-|–—]\s*(YouTube|Twitch|Vimeo|Kick|Bilibili|Watch.*|Free.*|Online.*|Cinejoy.*)$/i, '')
      .replace(/^Watch\s+/i, '')
      .trim();
  }

  function parseJsonLdMetadata() {
    const out = {};
    const scripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (const s of scripts) {
      try {
        const parsed = JSON.parse(s.textContent || '{}');
        const list = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed['@graph'])
          ? parsed['@graph']
          : [parsed];

        for (const item of list) {
          const t = String(item['@type'] || '');
          if (/(Movie|TVSeries|TVEpisode|VideoObject|Episode)/i.test(t)) {
            if (!out.title && item.name) out.title = String(item.name).trim();
            if (!out.description && item.description) out.description = String(item.description).trim();
            const dt = item.datePublished || item.uploadDate || item.dateCreated;
            if (!out.year && dt) {
              const ym = String(dt).match(/\b(19|20)\d{2}\b/);
              if (ym) out.year = ym[0];
            }
            if (!out.rating && item.aggregateRating?.ratingValue) {
              out.rating = String(item.aggregateRating.ratingValue);
            }
            if (!out.badge && item.contentRating) {
              out.badge = String(item.contentRating).replace(/^MPAA\s*/i, '').trim();
            }
            if (!out.eyebrow && Array.isArray(item.genre) && item.genre.length) {
              out.eyebrow = item.genre.slice(0, 2).join(' · ');
            } else if (!out.eyebrow && typeof item.genre === 'string') {
              out.eyebrow = item.genre;
            }
          }
        }
      } catch (_) {
        // Ignore invalid JSON-LD
      }
    }
    return out;
  }

  function extractLocalPageMetadata() {
    const durSec = activeVideo?.duration || 0;
    const vidHeight = activeVideo?.videoHeight || 0;

    const meta = {
      eyebrow: '',
      title: '',
      logoUrl: '',
      year: '',
      duration: formatDurationHuman(durSec),
      rating: '',
      badge: getResolutionBadge(vidHeight),
      description: ''
    };

    if (IS_YOUTUBE) {
      const ytTitle =
        document.querySelector('ytd-watch-metadata h1 yt-formatted-string') ||
        document.querySelector('#title h1 yt-formatted-string') ||
        document.querySelector('#title h1') ||
        document.querySelector('.ytp-title-link');
      meta.title = (ytTitle?.textContent || '').trim() || cleanPageTitle(document.title);

      const ch =
        document.querySelector('ytd-watch-metadata #channel-name a') ||
        document.querySelector('ytd-video-owner-renderer #channel-name a');
      const channelName = (ch?.textContent || '').trim();
      const chapterEl = document.querySelector('#movie_player .ytp-chapter-title-content');
      const chapterName = (chapterEl?.textContent || '').trim();
      meta.eyebrow =
        channelName && chapterName ? `${channelName}  ·  ${chapterName}` : channelName || chapterName;

      const dateRaw =
        document.querySelector('ytd-watch-flexy meta[itemprop="datePublished"]')?.getAttribute('content') ||
        document.querySelector('ytd-watch-flexy meta[itemprop="uploadDate"]')?.getAttribute('content') ||
        document.querySelector('#info-strings yt-formatted-string')?.textContent ||
        document.querySelector('ytd-watch-metadata #info')?.textContent ||
        '';
      const ym = dateRaw.match(/\b(19|20)\d{2}\b/);
      if (ym) meta.year = ym[0];

      const infoSpans = document.querySelectorAll('ytd-watch-metadata #info span');
      for (const sp of infoSpans) {
        const txt = (sp.textContent || '').trim();
        if (/views/i.test(txt) && /\d/.test(txt)) {
          meta.rating = txt.replace(/\s+views/i, ' views');
          break;
        }
      }
      if (!meta.rating) {
        const viewsCount = document
          .querySelector('ytd-watch-flexy meta[itemprop="interactionCount"]')
          ?.getAttribute('content');
        if (viewsCount && Number(viewsCount) > 0) {
          const n = Number(viewsCount);
          meta.rating =
            n >= 1e6 ? `${(n / 1e6).toFixed(1)}M views` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K views` : `${n} views`;
        }
      }

      const liveBadge = document.querySelector('#movie_player .ytp-live-badge');
      if (liveBadge && getComputedStyle(liveBadge).display !== 'none' && liveBadge.offsetParent !== null) {
        meta.duration = 'LIVE';
      }

      const descEl =
        document.querySelector('ytd-watch-metadata #description-inline-expander yt-attributed-string') ||
        document.querySelector('ytd-watch-metadata #description-inline-expander');
      const rawDesc =
        descEl?.textContent ||
        document.querySelector('meta[property="og:description"]')?.getAttribute('content') ||
        document.querySelector('meta[name="description"]')?.getAttribute('content') ||
        '';
      meta.description = cleanDescriptionText(rawDesc);
      return meta;
    }

    const ld = parseJsonLdMetadata();
    const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute('content') || '';
    const domH1 = document.querySelector('h1')?.textContent || '';
    meta.title = ld.title || cleanPageTitle(domH1) || cleanPageTitle(ogTitle) || cleanPageTitle(document.title);
    meta.eyebrow = ld.eyebrow || '';

    const logoImg = document.querySelector(
      'img[alt*="logo" i][src*="tmdb" i], img[class*="title-logo" i], img[class*="movie-logo" i]'
    );
    if (logoImg && logoImg.src && logoImg.naturalWidth > 80) {
      meta.logoUrl = logoImg.src;
    }

    meta.year = ld.year || '';
    if (!meta.year) {
      const yearEl = document.querySelector('[class*="year" i], [class*="release" i], time');
      const ym = (yearEl?.textContent || '').match(/\b(19|20)\d{2}\b/);
      if (ym) meta.year = ym[0];
    }

    meta.rating = ld.rating || '';
    if (!meta.rating) {
      const ratingEl = document.querySelector('[class*="imdb" i], [class*="rating" i], [class*="score" i]');
      const rm = (ratingEl?.textContent || '').match(/\b([1-9]\.\d)\b/);
      if (rm) meta.rating = rm[1];
    }

    if (ld.badge && ld.badge.length <= 8) {
      meta.badge = ld.badge;
    }

    const domSynopsis = document.querySelector(
      '[class*="synopsis" i], [class*="overview" i], [class*="plot" i], [class*="description" i] p'
    )?.textContent;
    const ogDesc =
      document.querySelector('meta[property="og:description"]')?.getAttribute('content') ||
      document.querySelector('meta[name="description"]')?.getAttribute('content') ||
      '';
    meta.description = cleanDescriptionText(ld.description || domSynopsis || ogDesc);

    // Merge rich parent-page metadata if we are inside an embedded player iframe
    if (!IS_TOP_FRAME && parentPageMeta) {
      meta.title = parentPageMeta.title || meta.title;
      meta.eyebrow = parentPageMeta.eyebrow || meta.eyebrow;
      meta.logoUrl = parentPageMeta.logoUrl || meta.logoUrl;
      meta.year = parentPageMeta.year || meta.year;
      meta.rating = parentPageMeta.rating || meta.rating;
      if (parentPageMeta.badge && !/^(4K|1440p|FHD|HD|SD)$/.test(parentPageMeta.badge)) {
        meta.badge = parentPageMeta.badge;
      }
      meta.description = parentPageMeta.description || meta.description;
    }

    return meta;
  }

  /* ========================================================================
     6. TOP BAR & CINEMATIC PAUSE OVERLAY UI
     ======================================================================== */

  function buildTopBar() {
    const bar = document.createElement('div');
    bar.className = 'cs-topbar';

    const backBtn = document.createElement('button');
    backBtn.className = 'cs-topbar-btn';
    backBtn.type = 'button';
    backBtn.title = 'Exit Windowed Fullscreen (Esc)';
    backBtn.setAttribute('aria-label', 'Exit Windowed Fullscreen');
    backBtn.appendChild(createBackArrowIcon());
    backBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      exitWindowedFullscreen();
    });

    const title = document.createElement('div');
    title.className = 'cs-topbar-title';

    const pipBtn = document.createElement('button');
    pipBtn.className = 'cs-topbar-btn';
    pipBtn.type = 'button';
    pipBtn.title = 'Picture-in-Picture';
    pipBtn.setAttribute('aria-label', 'Toggle Picture-in-Picture');
    if (document.pictureInPictureEnabled === false) {
      pipBtn.style.visibility = 'hidden';
      pipBtn.style.pointerEvents = 'none';
    }
    pipBtn.appendChild(createPipIcon());
    pipBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        if (document.pictureInPictureElement) {
          await document.exitPictureInPicture();
        } else if (activeVideo && activeVideo.requestPictureInPicture) {
          await activeVideo.requestPictureInPicture();
        }
      } catch (_) {
        // Ignore if disabled by site
      }
    });

    bar.appendChild(backBtn);
    bar.appendChild(title);
    bar.appendChild(pipBtn);

    topBarEl = bar;
    topBarTitleEl = title;
    return bar;
  }

  function buildPauseOverlay() {
    const overlay = document.createElement('div');
    overlay.className = 'cs-pause-overlay';

    const card = document.createElement('div');
    card.className = 'cs-pause-card';

    const eyebrow = document.createElement('div');
    eyebrow.className = 'cs-pause-eyebrow';

    const logo = document.createElement('img');
    logo.className = 'cs-pause-logo';
    logo.alt = '';
    logo.style.display = 'none';

    const title = document.createElement('h2');
    title.className = 'cs-pause-title';

    const metaRow = document.createElement('div');
    metaRow.className = 'cs-pause-meta';

    const desc = document.createElement('p');
    desc.className = 'cs-pause-desc';

    card.appendChild(eyebrow);
    card.appendChild(logo);
    card.appendChild(title);
    card.appendChild(metaRow);
    card.appendChild(desc);
    overlay.appendChild(card);

    pauseOverlayEl = overlay;
    pauseFields = { eyebrow, logo, title, metaRow, desc };
    return overlay;
  }

  function getOverlayHost() {
    if (IS_YOUTUBE) {
      return document.querySelector('#movie_player');
    }
    if (activeVideo && document.contains(activeVideo)) {
      return findBestPlayerContainer(activeVideo);
    }
    if (activePlayerContainer && document.contains(activePlayerContainer)) {
      return activePlayerContainer;
    }
    const found = findPrimaryMedia();
    return found ? findBestPlayerContainer(found.media) : null;
  }

  function ensureOverlaysMounted() {
    const host = getOverlayHost();
    if (!host) return null;

    if (getComputedStyle(host).position === 'static') {
      host.style.position = 'relative';
    }

    if (!topBarEl) buildTopBar();
    if (!pauseOverlayEl) buildPauseOverlay();

    if (IS_YOUTUBE) {
      pauseOverlayEl.style.zIndex = '55';
      topBarEl.style.zIndex = '65';
    } else {
      pauseOverlayEl.style.zIndex = '2147483641';
      topBarEl.style.zIndex = '2147483642';
    }

    if (IS_TOP_FRAME && topBarEl.parentElement !== host) {
      host.appendChild(topBarEl);
    }

    // Only mount pauseOverlay in the frame that actually holds the <video>
    if (activeVideo && pauseOverlayEl.parentElement !== host) {
      host.appendChild(pauseOverlayEl);
    }

    return host;
  }

  function renderPauseMetadata() {
    if (!pauseFields) return;
    const meta = extractLocalPageMetadata();

    pauseFields.eyebrow.textContent = meta.eyebrow || '';

    if (meta.logoUrl) {
      pauseFields.logo.src = meta.logoUrl;
      pauseFields.logo.style.display = 'block';
      pauseFields.title.style.display = 'none';
    } else {
      pauseFields.logo.style.display = 'none';
      pauseFields.title.style.display = '-webkit-box';
      const titleStr = meta.title || 'Paused';
      pauseFields.title.textContent = titleStr;
      // Use tracked theatrical poster serif for short movie/film titles; modern Apple TV+ sans for long/emoji titles
      const isTheatricalTitle =
        !IS_YOUTUBE && titleStr.length <= 34 && !/[^\u0000-\u024F\s'’:,.!?&-]/.test(titleStr);
      pauseFields.title.classList.toggle('cs-cinema-poster-title', isTheatricalTitle);
    }

    if (topBarTitleEl) {
      topBarTitleEl.textContent = meta.title || cleanPageTitle(document.title);
    }

    clearChildren(pauseFields.metaRow);
    const parts = [];

    if (meta.year) {
      const s = document.createElement('span');
      s.textContent = meta.year;
      parts.push(s);
    }
    if (meta.duration) {
      const s = document.createElement('span');
      s.textContent = meta.duration;
      parts.push(s);
    }
    if (meta.rating) {
      const wrap = document.createElement('span');
      wrap.className = 'cs-pause-rating';
      const star = document.createElement('span');
      star.className = 'cs-pause-star';
      star.textContent = '★';
      const val = document.createElement('span');
      val.textContent = meta.rating;
      wrap.appendChild(star);
      wrap.appendChild(val);
      parts.push(wrap);
    }
    if (meta.badge) {
      const b = document.createElement('span');
      b.className = 'cs-pause-badge';
      b.textContent = meta.badge;
      parts.push(b);
    }

    parts.forEach((p, idx) => {
      if (idx > 0) {
        const dot = document.createElement('span');
        dot.className = 'cs-pause-dot';
        dot.textContent = '·';
        pauseFields.metaRow.appendChild(dot);
      }
      pauseFields.metaRow.appendChild(p);
    });

    pauseFields.desc.textContent = meta.description || '';
  }

  /* ========================================================================
     7. PAUSE OVERLAY TIMING & TOP BAR VISIBILITY
     ======================================================================== */

  function isFullViewportCinemaMode() {
    if (isWfsActive() || isRealFullscreen()) return true;
    // Also support dedicated full-window player routes (e.g. cinejoy.pk/watch/...) that already fill 100vw x 100vh
    if (!IS_YOUTUBE && IS_TOP_FRAME) {
      const host = getOverlayHost();
      if (host) {
        const hr = host.getBoundingClientRect();
        if (hr.width >= window.innerWidth * 0.96 && hr.height >= window.innerHeight * 0.9) {
          return true;
        }
      }
    }
    return false;
  }

  function isEligibleForPauseOverlay() {
    if (!settings.enabled || !settings.pauseOverlayEnabled) return false;
    if (!activeVideo || !document.contains(activeVideo)) return false;

    // Only display Pause Info in Windowed Fullscreen, Native Fullscreen, or full-viewport cinema pages
    if (!isFullViewportCinemaMode()) return false;

    // On YouTube, only show on watch/live pages and skip during ads
    if (IS_YOUTUBE) {
      if (!isYoutubeWatchRoute()) return false;
      const mp = document.querySelector('#movie_player');
      if (mp && mp.classList.contains('ad-showing')) return false;
    }

    const r = activeVideo.getBoundingClientRect();
    if (r.width < 260 || r.height < 145) return false;

    return activeVideo.paused && !activeVideo.ended && !activeVideo.seeking;
  }

  function showPauseOverlayNow() {
    if (!isEligibleForPauseOverlay()) return;
    if (!IS_TOP_FRAME) {
      window.top.postMessage({ source: 'cinescreen-ext', type: 'REQUEST_PAGE_META' }, '*');
    }
    ensureOverlaysMounted();
    renderPauseMetadata();
    if (pauseOverlayEl) {
      pauseOverlayEl.classList.add('cs-visible');
      pauseOverlayVisible = true;
    }
    if (isWfsActive() && settings.showTopBar) {
      updateTopBarVisibility(true);
    }
  }

  function hidePauseOverlay() {
    clearTimeout(pauseTimer);
    pauseTimer = null;
    pauseOverlayVisible = false;
    if (pauseOverlayEl) {
      pauseOverlayEl.classList.remove('cs-visible');
    }
  }

  function schedulePauseOverlay() {
    clearTimeout(pauseTimer);
    pauseTimer = null;
    if (!isEligibleForPauseOverlay()) return;

    pausedSinceTs = Date.now();
    if (!IS_TOP_FRAME) {
      window.top.postMessage({ source: 'cinescreen-ext', type: 'REQUEST_PAGE_META' }, '*');
    }

    const delayMs = Math.max(500, (Number(settings.pauseDelaySec) || 3) * 1000);
    pauseTimer = setTimeout(() => {
      pauseTimer = null;
      showPauseOverlayNow();
    }, delayMs);
  }

  function updateTopBarVisibility(show) {
    if (!topBarEl) return;
    if (!show || !settings.showTopBar || !isWfsActive()) {
      topBarEl.classList.remove('cs-visible');
      return;
    }
    const meta = extractLocalPageMetadata();
    if (topBarTitleEl) {
      topBarTitleEl.textContent = meta.title || cleanPageTitle(document.title);
    }
    topBarEl.classList.add('cs-visible');
  }

  function handleUserCursorActivity() {
    document.documentElement.classList.remove('cs-cursor-idle');
    if (IS_TOP_FRAME && isWfsActive()) {
      showTopBarTemporarily();
    }
    // Dismiss pause info immediately on cursor movement & restart idle-stillness timer while paused
    if (pauseOverlayVisible || pauseTimer) {
      hidePauseOverlay();
      if (isEligibleForPauseOverlay()) {
        schedulePauseOverlay();
      }
    } else if (activeVideo && activeVideo.paused && !activeVideo.ended && isEligibleForPauseOverlay()) {
      schedulePauseOverlay();
    }
  }

  function showTopBarTemporarily() {
    const root = document.documentElement;
    root.classList.remove('cs-cursor-idle');
    const scrolledPastTop = (window.scrollY || root.scrollTop || 0) > 120;
    if (!IS_TOP_FRAME || !isWfsActive() || scrolledPastTop) {
      updateTopBarVisibility(false);
      return;
    }
    if (settings.showTopBar) {
      ensureOverlaysMounted();
      updateTopBarVisibility(true);
    }
    clearTimeout(topBarHideTimer);
    topBarHideTimer = setTimeout(() => {
      const y = window.scrollY || root.scrollTop || 0;
      if (!activeVideo || !activeVideo.paused) {
        updateTopBarVisibility(false);
        if (isWfsActive() && y <= 40 && activeVideo && !activeVideo.paused) {
          root.classList.add('cs-cursor-idle');
        }
      }
    }, 2600);
  }

  /* ========================================================================
     8. VIDEO BINDING, HEARTBEAT & CROSS-FRAME MESSAGING
     ======================================================================== */

  function attachVideoListeners(video) {
    if (!video) return;
    activeVideo = video;
    ensureOverlaysMounted();

    if (boundVideos.has(video)) return;
    boundVideos.add(video);

    video.addEventListener(
      'pause',
      () => {
        if (video !== activeVideo || isOrphanedInstance()) return;
        hidePauseOverlay();
        pausedSinceTs = Date.now();
        if (!video.ended && !video.seeking) {
          schedulePauseOverlay();
          showTopBarTemporarily();
        }
      },
      { signal: sig }
    );

    const onPlay = () => {
      if (video !== activeVideo) return;
      pausedSinceTs = 0;
      hidePauseOverlay();
      showTopBarTemporarily();
    };

    video.addEventListener('play', onPlay, { signal: sig });
    video.addEventListener('playing', onPlay, { signal: sig });
    video.addEventListener(
      'timeupdate',
      () => {
        if (video === activeVideo && !video.paused) {
          pausedSinceTs = 0;
          if (pauseOverlayVisible || pauseTimer) hidePauseOverlay();
        }
      },
      { signal: sig }
    );

    video.addEventListener(
      'seeking',
      () => {
        if (video !== activeVideo) return;
        if (pauseOverlayVisible || pauseTimer) hidePauseOverlay();
      },
      { signal: sig }
    );

    video.addEventListener(
      'seeked',
      () => {
        if (video !== activeVideo) return;
        if (video.paused && !video.ended) schedulePauseOverlay();
      },
      { signal: sig }
    );

    video.addEventListener(
      'loadedmetadata',
      () => {
        if (video !== activeVideo) return;
        hidePauseOverlay();
        if (isWfsActive() && topBarTitleEl) {
          topBarTitleEl.textContent = extractLocalPageMetadata().title;
        }
      },
      { signal: sig }
    );

    video.addEventListener(
      'ended',
      () => {
        pausedSinceTs = 0;
        hidePauseOverlay();
      },
      { signal: sig }
    );

    if (video.paused && !video.ended && video.readyState >= 2) {
      schedulePauseOverlay();
    }
  }

  function scanAndAutoIntegrate() {
    if (!settings.enabled) return;

    if (IS_YOUTUBE && IS_TOP_FRAME) {
      document.documentElement.classList.toggle('cs-yt-watch', isYoutubeWatchRoute());
      syncYoutubeButtonIcon();
      if (!isYoutubeWatchRoute() && ytWfsActive) {
        applyYoutubeWfsState(false);
      }
    }

    const found = findPrimaryMedia();
    if (found && !found.isIframe) {
      attachVideoListeners(found.media);
      const host = findBestPlayerContainer(found.media);
      if (host) {
        activePlayerContainer = host;
        if (!IS_YOUTUBE) {
          autoIntegrateGenericPlayerControls(host);
        }
      }
    } else if (found && found.isIframe && IS_TOP_FRAME) {
      const host = findBestPlayerContainer(found.media);
      if (host) activePlayerContainer = host;
    }
  }

  // Heartbeat every 900ms: catches SPA video swaps and self-destructs if orphaned by extension reload
  const heartbeatId = setInterval(() => {
    if (isOrphanedInstance()) {
      teardownInstance();
      return;
    }
    if (!settings.enabled) return;
    scanAndAutoIntegrate();

    if (activeVideo && document.contains(activeVideo)) {
      if (!activeVideo.paused) {
        pausedSinceTs = 0;
        if (pauseOverlayVisible || pauseTimer) {
          hidePauseOverlay();
        }
      } else if (!isFullViewportCinemaMode()) {
        if (pauseOverlayVisible || pauseTimer) {
          hidePauseOverlay();
        }
      } else if (
        activeVideo.paused &&
        !activeVideo.ended &&
        !activeVideo.seeking &&
        !pauseOverlayVisible &&
        !pauseTimer &&
        activeVideo.readyState >= 2
      ) {
        // Always schedule a full fresh delay if no timer is running yet — never pop instantly!
        schedulePauseOverlay();
      }
    }
  }, 900);

  function broadcastToChildFrames(payload) {
    document.querySelectorAll('iframe').forEach((f) => {
      try {
        f.contentWindow?.postMessage(payload, '*');
      } catch (_) {
        // Ignore inaccessible frames
      }
    });
  }

  window.addEventListener(
    'message',
    (e) => {
    const d = e.data;
    if (!d || d.source !== 'cinescreen-ext') return;

    if (IS_TOP_FRAME) {
      if (d.type === 'SET_WFS') {
        setGenericWfs(Boolean(d.enable));
      } else if (d.type === 'TOGGLE_WFS') {
        toggleWindowedFullscreen();
      } else if (d.type === 'REQUEST_PAGE_META') {
        const meta = extractLocalPageMetadata();
        try {
          e.source?.postMessage({ source: 'cinescreen-ext', type: 'PAGE_META', meta }, '*');
        } catch (_) {
          // Ignore cross-origin reply error
        }
      }
    } else {
      if (d.type === 'PAGE_META' && d.meta) {
        parentPageMeta = d.meta;
        if (pauseOverlayVisible) renderPauseMetadata();
      } else if (d.type === 'CURSOR_ACTIVE') {
        handleUserCursorActivity();
      } else if (d.type === 'PARENT_WFS_STATE') {
        iframeWfsActive = Boolean(d.active);
        document.documentElement.classList.toggle('cs-wfs-iframe-inner', iframeWfsActive);
        updateAllInjectedButtonIcons();
        if (!iframeWfsActive && !isRealFullscreen()) {
          hidePauseOverlay();
        } else if (iframeWfsActive && activeVideo && activeVideo.paused && !activeVideo.ended) {
          schedulePauseOverlay();
        }
      }
    }
  },
  { signal: sig }
  );

  if (chrome?.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!IS_TOP_FRAME) return;
      if (msg?.type === 'CS_TOGGLE_WFS') {
        toggleWindowedFullscreen();
        sendResponse({ active: isWfsActive() });
      } else if (msg?.type === 'CS_GET_STATUS') {
        const found = findPrimaryMedia();
        const meta = extractLocalPageMetadata();
        sendResponse({
          ver: 12,
          active: isWfsActive(),
          isYoutube: IS_YOUTUBE,
          hasMedia: Boolean(found),
          detectionMode,
          videoTitle: found ? meta.title : ''
        });
      }
    });
  }

  /* ========================================================================
     9. KEYBOARD SHORTCUTS, SCROLL & MOUSE EVENTS
     ======================================================================== */

  function updateScrollState() {
    if (!IS_TOP_FRAME) return;
    const y = window.scrollY || document.documentElement.scrollTop || 0;
    document.documentElement.classList.toggle('cs-at-top', y <= 8);
    if (y > 80) {
      document.documentElement.classList.remove('cs-cursor-idle');
      if (y > 120 && topBarEl) {
        updateTopBarVisibility(false);
      }
    }
  }

  window.addEventListener('scroll', updateScrollState, { passive: true, signal: sig });

  let cornerHideTimer = null;
  let mouseMoveRaf = false;
  document.addEventListener(
    'mousemove',
    (e) => {
      const cx = e.clientX;
      const cy = e.clientY;
      if (lastMouseX === null || lastMouseY === null) {
        lastMouseX = cx;
        lastMouseY = cy;
        return;
      }
      // Ignore synthetic 0-pixel mousemove events fired by browser layout/opacity changes
      if (Math.hypot(cx - lastMouseX, cy - lastMouseY) < 3) return;
      lastMouseX = cx;
      lastMouseY = cy;

      if (mouseMoveRaf) return;
      mouseMoveRaf = true;
      requestAnimationFrame(() => {
        mouseMoveRaf = false;
        handleUserCursorActivity();
        if (IS_TOP_FRAME && genericWfsActive) {
          broadcastToChildFrames({ source: 'cinescreen-ext', type: 'CURSOR_ACTIVE' });
        }
        if (cornerFallbackBtn && cornerFallbackBtn.parentElement && settings.enabled) {
          const r = cornerFallbackBtn.parentElement.getBoundingClientRect();
          const inside = cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom;
          if (inside) {
            cornerFallbackBtn.classList.add('cs-visible');
            clearTimeout(cornerHideTimer);
            cornerHideTimer = setTimeout(() => cornerFallbackBtn?.classList.remove('cs-visible'), 2200);
          } else {
            cornerFallbackBtn.classList.remove('cs-visible');
          }
        }
      });
    },
    { passive: true, signal: sig }
  );

  document.addEventListener(
    'mousedown',
    () => {
      if (pauseOverlayVisible || pauseTimer) {
        handleUserCursorActivity();
      }
    },
    { passive: true, signal: sig }
  );

  document.addEventListener(
    'fullscreenchange',
    () => {
      document.documentElement.classList.toggle('cs-real-fs', isRealFullscreen());
      if (!isFullViewportCinemaMode()) {
        hidePauseOverlay();
      } else if (activeVideo && activeVideo.paused && !activeVideo.ended) {
        schedulePauseOverlay();
      }
    },
    { signal: sig }
  );

  document.addEventListener(
    'keydown',
    (e) => {
      if (!settings.enabled) return;
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return;

      // Seeking / playback keys (Space, K, J, L, Left, Right) reset pause overlay timer so it never flashes early
      if (e.code === 'Space' || ['k', 'j', 'l', 'arrowleft', 'arrowright'].includes(e.key.toLowerCase())) {
        if (pauseOverlayVisible || pauseTimer) {
          hidePauseOverlay();
        }
        pausedSinceTs = Date.now();
      }
      if (
        IS_YOUTUBE &&
        IS_TOP_FRAME &&
        settings.autoReplaceTheater &&
        isYoutubeWatchRoute() &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === 't'
      ) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        applyYoutubeWfsState(!ytWfsActive);
        return;
      }

      // Alt + W -> Universal Windowed Fullscreen shortcut anywhere
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyW') {
        e.preventDefault();
        toggleWindowedFullscreen();
        return;
      }

      // Escape -> Exit Windowed Fullscreen
      if (e.key === 'Escape' && isWfsActive() && !isRealFullscreen()) {
        e.preventDefault();
        exitWindowedFullscreen();
      }
    },
    { capture: true, signal: sig }
  );

  document.addEventListener(
    'keyup',
    (e) => {
      if (!settings.enabled) return;
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return;
      if (e.code === 'Space' || ['k', 'j', 'l', 'arrowleft', 'arrowright'].includes(e.key.toLowerCase())) {
        if (pauseOverlayVisible) hidePauseOverlay();
        if (activeVideo && activeVideo.paused && !activeVideo.ended && isEligibleForPauseOverlay()) {
          schedulePauseOverlay();
        }
      }
    },
    { capture: true, signal: sig }
  );

  /* ========================================================================
     10. INITIALIZATION & YOUTUBE SPA LISTENERS
     ======================================================================== */

  if (IS_YOUTUBE && IS_TOP_FRAME) {
    window.addEventListener('yt-navigate-finish', () => {
      hidePauseOverlay();
      setTimeout(() => {
        scanAndAutoIntegrate();
        if (isYoutubeWatchRoute()) {
          if (ytWfsActive || (settings.autoReplaceTheater && isYoutubeInNativeTheater())) {
            applyYoutubeWfsState(true);
          }
        } else if (ytWfsActive) {
          applyYoutubeWfsState(false);
        }
      }, 90);
    });

    window.addEventListener('yt-page-data-updated', () => {
      setTimeout(() => {
        if (pauseOverlayVisible) renderPauseMetadata();
        syncYoutubeButtonIcon();
      }, 140);
    });
  }

  let domScanPending = false;
  const domObserver = new MutationObserver(() => {
    if (domScanPending) return;
    domScanPending = true;
    setTimeout(() => {
      domScanPending = false;
      scanAndAutoIntegrate();
    }, 300);
  });

  function teardownInstance() {
    clearInterval(heartbeatId);
    clearTimeout(pauseTimer);
    clearTimeout(topBarHideTimer);
    pauseTimer = null;
    try {
      domObserver.disconnect();
    } catch (_) {}
    if (pauseOverlayEl) pauseOverlayEl.remove();
    if (topBarEl) topBarEl.remove();
    if (curtainEl) curtainEl.remove();
    lifecycle.abort();
  }

  window.addEventListener('cinescreen-instance-replace', teardownInstance, { once: true });

  function init() {
    loadSettings(() => {
      updateScrollState();
      scanAndAutoIntegrate();

      // If YouTube opened directly in Theater Mode, auto-upgrade immediately to Windowed Fullscreen
      if (IS_YOUTUBE && IS_TOP_FRAME && isYoutubeWatchRoute() && settings.autoReplaceTheater) {
        if (isYoutubeInNativeTheater()) {
          applyYoutubeWfsState(true);
        }
      }

      if (!IS_TOP_FRAME) {
        window.top.postMessage({ source: 'cinescreen-ext', type: 'REQUEST_PAGE_META' }, '*');
      }

      if (document.body) {
        domObserver.observe(document.body, { childList: true, subtree: true });
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
