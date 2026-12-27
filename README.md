# CineScreen — Windowed Fullscreen & Pause Info Overlay

A zero-config Manifest V3 browser extension (Chrome, Edge, Brave, Opera, Vivaldi) for **YouTube** and **HTML5 / streaming video platforms**.

## Key Capabilities

1. **Theater Mode → `100vw × 100vh` Windowed Fullscreen (120fps GPU FLIP)**
   - **YouTube**: Keeps YouTube's native Theater Mode button icon untouched while upgrading its click action (and the `T` shortcut) into a smooth `120fps` GPU-composited Windowed Fullscreen transition that fills 100% of the browser viewport while keeping tabs and address bar accessible.
   - **Streaming Platforms**: Automatically detects native Theater/Widescreen buttons across video players or seamlessly injects a matching Windowed Fullscreen icon button beside the player's Fullscreen control (plus global `Alt + W` support and cross-origin `<iframe>` player bridging).
2. **Fullscreen-Style Scrollable Below-the-Fold Content**
   - Scrolling down below the `100vh` cinema stage smoothly reveals comments, descriptions, episodes, and recommendations styled in a cohesive dark fullscreen layout without reparenting or interrupting `<video>` / `<iframe>` playback.
3. **Cinematic Top Bar & Idle Cursor Auto-Hide**
   - Auto-hiding top header with `←` exit button, centered video/movie title, and Picture-in-Picture toggle. Automatically hides both header and cursor after `2.6s` of stillness during playback.
4. **Smart Idle-Pause Cinema Info Overlay**
   - Activates **only** in Windowed Fullscreen, Native Fullscreen, or dedicated full-viewport cinema pages after the video is paused and the cursor stays still for `3s` (configurable: `1.5s` / `3s` / `5s` / `8s` / `Off` in the toolbar popup).
   - Displays channel + active YouTube chapter eyebrow, balanced display title (or official movie title logo), `Year · Duration · ★ Rating / Views · [4K / FHD / HD / Content Rating]`, and a clean synopsis.
   - Immediately fades out when the cursor moves or playback resumes, and re-appears if the cursor stops moving again while paused.

## Shortcuts

- **`T`** — Toggle Windowed Fullscreen on YouTube
- **`Alt + W`** — Toggle Windowed Fullscreen on any video streaming site
- **`Esc`** — Exit Windowed Fullscreen

## Installation (Load Unpacked)

1. Navigate to `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select `c:\New folder\extension\youtube`.
