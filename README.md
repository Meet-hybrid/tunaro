# Tunaro

Put any sound on any picture or video clip, and export a video ready for social media. It all happens in the browser: nothing is uploaded to a server.

## Features

1. **Pick part of the sound.** A waveform with drag handles chooses which part of the song or voice clip to use. You can play the selection before creating the video.
2. **Format presets.** Choose Square (1:1), Portrait (9:16, for Reels and TikTok) or Landscape (16:9, for YouTube). Then pick **Fill** (crop the edges) or **Show everything**, which puts the whole picture over a blurred background.
3. **Original video audio.** When the visual is a video, either replace its sound completely or mix it with the new sound. In mix mode each sound has its own volume slider.
4. **Progress and sharing.** A progress bar shows while the video is created, with a Cancel button. Afterwards you can download the video. On phones, a Share button sends it straight to WhatsApp, Instagram and other apps.

## Run

```bash
npm start   # http://localhost:5173
```

There are no dependencies to install. It needs a modern browser: Chrome, Edge, Firefox, or Safari 16 and later.

## How it works

| File | Job |
|---|---|
| `public/app.js` | Screens, file loading, preview, render button, result and sharing |
| `public/waveform.js` | Waveform drawing and the draggable trim handles |
| `public/draw.js` | Fits the image or video into the chosen format |
| `public/render.js` | Records the canvas and the mixed audio into a video file |

The video is recorded in real time, so a 30-second clip takes about 30 seconds to create. Keep the tab open while it records: browsers slow down background tabs.

The output is MP4 where the browser can record it (recent Chrome, Edge and Safari) and WebM otherwise (Firefox). Videos are 1080×1080, 1080×1920 or 1920×1080.

## Deploying

The `public/` folder is a plain static site. It can go on any static host (Netlify, Vercel, GitHub Pages or Cloudflare Pages) with no server needed. The host must serve the site over HTTPS, which all of these do by default; the Share button needs it.
