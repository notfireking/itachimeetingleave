# Itachi Crow Genjutsu — Anime Virtual Cam

**Leave video meetings like Itachi Uchiha.**  
A zero-build, 60 FPS browser virtual-camera web app that turns your webcam feed into *Naruto Shippuden*'s **Karasu Bunshin no Jutsu (Crow Clone Technique)** — complete with real-time 3D hand-seal recognition, Sharingan / Mangekyo Sharingan eye tracking, silhouette-synchronized crow shattering, and clean empty-room background replacement for OBS Virtual Camera (Zoom, Google Meet, Microsoft Teams, Discord).

---

## Features

- **Authentic Itachi Corvid Art & Animation (6 Poses × 16 Frames)**
  - Layered obsidian-indigo plumage, 7 slotted primary wingtip feathers with aerodynamic tip flex, wrist alula notches, hooked corvid beaks, wedge tails, and piercing scarlet Itachi-crow eyes.
  - Asymmetric corvid wingbeats with **flap-and-glide cadence**, dynamic pose switching (`burst` → `side` / `bank` / `soar` / `dive`), mid-flight feather shedding, and foreground **camera-wipe hero crows** (`rush`) with crimson Sharingan-eye light trails.
- **4 Selectable Crow Flight Choreographies (`W`)**
  - **Itachi Murder Vortex (Default)**: Ascending helical crow cyclone around your torso that peels off into 4 cohesive flock slipstreams plus 4 lens-rush hero crows.
  - **Lens Swarm (Camera Wipe)**: Heavy foreground wave lunging toward and across the camera lens.
  - **Gale Sweep**: High-speed directional wind-storm surge across the 16:9 frame.
  - **Omnidirectional Clone Burst**: 360° curved S-arc crow shatter.
- **Unified 4-Beat Sharingan Choreography**
  - **Vanish**: Live Mangekyo/Sharingan ignition → crisp Tsukuyomi/Manga impact frame → silhouette-synchronized crow fracture (so you can immediately step out of frame) → empty room plate with falling-leaf black feathers.
  - **Reappear**: 4 off-screen crow corridors converge into a counter-rotating crow tornado → Sharingan gleams crimson inside the flock → body locks solid into your live camera feed.
  - **Live Crow Flurry (`G`)**: Summon a dramatic Itachi crow swirl and Mangekyo flare over your live webcam *without* vanishing.
- **3D Hand-Seal Recognition (MediaPipe Hands)**
  - Recognizes **Two-Hand Tiger (Tora)**, **Cross (+) Clone Seal**, and **Itachi One-Hand Seal** with aspect-corrected 3D finger angles, anti-peace-sign filtering, live confidence meters, and optional Sharingan hold-ring reticle.
- **3 Visual Presets (`P`) & 4 Eye Modes (`E`)**
  - Visual styles: **Shippuden**, **Blood Moon (Tsukuyomi)**, and **Manga Ink** (with halftone & radial speed lines).
  - Eye styles: **Itachi Mangekyo**, **3-Tomoe Sharingan**, **Crimson**, and **Off** — clipped cleanly to your real eyelids via MediaPipe FaceMesh.
- **Studio Web Audio Engine**
  - Auto-loads `vanish.mp3` and `reappear.mp3` (or drag-and-drop custom audio files) with non-destructive silence auto-trimming, equal-power fade curves, interrupt crossfading, procedural shrine reverb, and a synthesized crow/Sharingan fallback.
- **Clean OBS Mode (`H`) & URL Presets**
  - One-click frameless 16:9 output for OBS Browser Source or Window Capture, plus URL parameters like `?obs=1&preset=tsukuyomi&flight=vortex&eyes=mangekyo`.

---

## Quick Start

> **Note:** Browsers require `http://localhost` or `https://` for ES modules (`type="module"`) and webcam (`getUserMedia`) access. Do not open `index.html` via `file://`.

### Option 1 — Run Locally (No Install Required)

Using Node.js:
```bash
npx serve .
```

Or using Python 3:
```bash
python -m http.server 8080
```

Then open `http://localhost:3000` (or `http://localhost:8080`) in Chrome or Edge.

### Option 2 — Deploy Free on GitHub Pages

This repository includes a GitHub Actions workflow (`.github/workflows/pages.yml`).
1. Push this repo to GitHub.
2. Go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
3. Your live HTTPS URL (`https://<your-username>.github.io/<repo-name>/`) will deploy automatically on every push to `main`.

---

## Using as a Virtual Camera in Meetings (OBS)

1. Open the app in your browser and click **Capture Empty BG (3s)** — step out of frame during the countdown so the app averages a clean background of your empty chair/room.
2. Press **`H`** (or click **Clean OBS Mode**) for a frameless 16:9 feed, or add the URL directly as an **OBS Browser Source** (`1280×720`) with `?obs=1`.
3. In **OBS Studio**, click **Start Virtual Camera**.
4. In **Zoom / Google Meet / Teams / Discord**, select **OBS Virtual Camera** as your webcam.
5. Hold the **Tiger**, **Cross (+)**, or **One-Hand** seal (or press **Space**) to dissolve into a murder of crows and leave your seat!

---

## Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `Space` | Toggle Vanish / Reappear |
| `G` | Trigger live **Crow Flurry** (without leaving) |
| `W` | Cycle Crow Flight Choreography |
| `E` | Cycle Eye Style (Mangekyo / Sharingan / Crimson / Off) |
| `P` | Cycle Visual Preset (Shippuden / Blood Moon / Manga Ink) |
| `F` | Toggle Motion Cadence (60 FPS vs Anime On-2s) |
| `Shift + F` | Toggle Fullscreen |
| `B` | Instant Empty BG grab (`Shift + B` for 3s countdown) |
| `C` | Toggle Monochrome Genjutsu Flash |
| `D` | Toggle Hand Seal Debug HUD |
| `H` / `O` | Toggle Clean OBS Mode |
| `R` | Toggle Camera Mirror (`Shift + R` resets scene) |
| `M` | Toggle Sound / SFX |
| `S` | Open / Close Studio Panel |
| `V` / `A` | Trigger Vanish / Reappear explicitly |
| `Esc` | Cancel BG countdown / Exit OBS Mode / Close Drawer |

---

## URL Query Parameters (OBS Browser Source)

Customize startup behavior via URL parameters:

```text
?obs=1&preset=tsukuyomi&flight=vortex&eyes=mangekyo&mirror=1&sound=1
```

- `obs=1` — Start directly in frameless Clean OBS Mode
- `preset=` — `shippuden` | `tsukuyomi` | `manga`
- `flight=` — `vortex` | `wipe` | `gust` | `scatter`
- `eyes=` — `mangekyo` | `sharingan` | `crimson` | `off`
- `mirror=` — `1` | `0`
- `sound=` — `1` | `0`

---

## Architecture

Vanilla ES Modules + HTML5 2D Canvas + MediaPipe CDN (zero build step, zero npm dependencies):

| File | Role |
| --- | --- |
| `index.html` | 16:9 render stage, primary action bar & 4-card Studio Panel |
| `style.css` | Obsidian & crimson studio UI, preset themes & frameless OBS mode |
| `config.js` | Shared state, presets, flight styles, settings persistence & math utilities |
| `sprites.js` | Supersampled 6-pose × 16-frame crow sprites, notched feathers & Sharingan textures |
| `animations.js` | Murder vortex aerodynamics, silhouette fracture dissolve, trails & feather physics |
| `vanish.js` | 4-beat Shippuden vanish sequence & empty-room idle renderer |
| `reappear.js` | 4-beat crow tornado convergence & body-lock materialize sequence |
| `seals.js` | Aspect-corrected 3D hand-seal recognition (Tiger, Cross +, One-Hand) & debug HUD |
| `media.js` | Webcam capture, MediaPipe round-robin AI, temporal mask smoothing & BG averaging |
| `audio.js` | Web Audio mastering chain, auto-trimming, equal-power fades, reverb & synth fallback |
| `main.js` | 60 FPS animation loop, UI control bindings, hotkeys & `window.__crowGenjutsu` API |

---

## License

MIT License — see [LICENSE](./LICENSE) for details.
