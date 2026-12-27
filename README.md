# 🎬 YouTube Modified Theatre Mode — CineScreen

![Version](https://img.shields.io/badge/version-1.7.0-34d399?style=flat-square)
![Manifest](https://img.shields.io/badge/Manifest-V3-38bdf8?style=flat-square)
![Browsers](https://img.shields.io/badge/Chrome%20%7C%20Edge%20%7C%20Brave-supported-a78bfa?style=flat-square)

A zero-config browser extension that turns **Theater Mode** on YouTube (and other video streaming sites) into a smooth **Windowed Fullscreen** cinema view, with a Netflix-style **info overlay** that appears when you pause.

| Windowed Fullscreen | Idle-Pause Info Overlay |
| :---: | :---: |
| ![Windowed Fullscreen](assets/preview-windowed.png) | ![Pause Info Overlay](assets/preview-pause-info.png) |

## ✨ Features

- **Theater → Windowed Fullscreen** — YouTube's native Theater button (and the `T` key) keeps its original icon but now expands the video to fill the whole browser window (`100vw × 100vh`) with a 120fps GPU-composited transition. Tabs and the address bar stay visible.
- **Works on other streaming sites** — auto-detects Theater/Widescreen buttons, or adds a matching button next to the player's Fullscreen control. Embedded `<iframe>` players are supported too. Press `Alt + W` anywhere.
- **Scroll for more** — scroll below the video to see comments, description and recommendations in a dark fullscreen-style layout, without interrupting playback.
- **Cinematic top bar** — back arrow, centered title and Picture-in-Picture button. The bar and cursor auto-hide after a few seconds of stillness.
- **Idle-pause info overlay** — after pausing with the cursor still for 3s, shows the channel/genre (plus current YouTube chapter), title, `Year · Duration · ★ Rating/Views · [Badge]` and a short synopsis. Moving the mouse hides it instantly; it comes back when the cursor rests again. Only shown in Windowed Fullscreen or Fullscreen.
- **Settings popup** — power toggle, delay picker (`1.5s / 3s / 5s / 8s / Off`), and feature switches.

## ⌨️ Shortcuts

| Key | Action |
| --- | --- |
| `T` | Toggle Windowed Fullscreen on YouTube |
| `Alt + W` | Toggle Windowed Fullscreen on any video site |
| `Esc` | Exit Windowed Fullscreen |

## 📦 Installation

1. Download `cinescreen-v1.7.0.zip` from the [latest release](https://github.com/prakhar009yt-hub/youtube-modified-theatre-mode/releases/latest) and unzip it (or clone this repo).
2. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
3. Turn on **Developer mode** (top-right).
4. Click **Load unpacked** and select the unzipped folder.
5. Open any YouTube video and click the Theater button (or press `T`).

> **Updating:** after replacing the files, click the **↻ Reload** button on the CineScreen card in `chrome://extensions`, then refresh your video tab.

## 🗂️ Project Structure

```
├── manifest.json   # MV3 manifest
├── background.js   # Service worker: defaults + injection into open tabs
├── content.js      # Player detection, Windowed Fullscreen, FLIP animation, pause overlay
├── styles.css      # Cinema layout, top bar and overlay styling
├── popup.html/css/js  # Settings popup
└── icons/          # Extension icons
```

## 🔒 Privacy

CineScreen runs entirely in your browser. It reads page metadata (title, channel, description) only to render the pause overlay, stores settings in `chrome.storage.sync`, and sends no data anywhere.
