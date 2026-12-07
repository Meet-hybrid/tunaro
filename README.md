# Tunaro

Put any sound on any picture or video clip, and export a video ready for social media. It all happens in the browser: nothing is uploaded to a server.

**Try it: [tunaro-beta.vercel.app](https://tunaro-beta.vercel.app)**

## Features

1. **Templates.** One tap on Birthday, Church event, Throwback, Party or Memories sets the format, look, text style and slideshow style together. Like a sample edit, each also brings its own made beat and cut rhythm: Party, for example, is 12 slots of two beats each at 104 BPM, about 14 seconds. Fewer pictures than slots repeat in order to fill them; more pictures get extra slots in the same rhythm, and the beat is remade to the new length. Choosing your own song or voice keeps the rest of the template but drops its beat and slots. Everything stays editable, and a template never overwrites text you typed yourself.
2. **One picture, a slideshow, or a video.** Choose several pictures at once, or keep adding with **+ Add pictures** (up to 30). Each thumbnail has buttons to move it earlier or later, or remove it; tap one to see it in the preview. The pictures set the video's length: each shows for 3 seconds by default, and the **Seconds per picture** slider changes that (1 to 15 seconds). They change evenly, with a short crossfade between them, or choose **Change on the beat ♪**: Tunaro finds the music's tempo and moves each change to the nearest beat (sounds without a clear beat, like speech, fall back to even timing). Between pictures, choose a **Fade**, **Slide** or **Zoom** transition; on each picture, **Still** or a **Gentle zoom** that slowly moves in or out. **Play selection** plays the slideshow in time with the sound. A single video opens as a clip, so it can be trimmed, and its length is the video's length. Pictures and video clips can't be mixed yet.
3. **Film and join clips, for vlogs.** Press **Film with the camera** to record with the front or back camera: every time you stop, that take is added as a clip, so filming a vlog is just record, stop, record again. You can also choose several videos at once, or **+ Join more clips** after one. Clips play one after another in the order shown, and each can be moved or removed; **Play all** previews them with their sound. Tap a clip to trim it: drag the handles on its filmstrip to keep the good part, or tap a moment and press **✂ Cut here** to split it in two, then remove the part you don't want. **Undo** reverses any change to the clips. To talk over them, press **Record a voiceover while your clips play**: the clips play silently in the preview while you speak, recording stops by itself at the end, and the voice lines up with the clips from the first second. The clips' own sound is then turned down under your voice (both have sliders), and **Make captions from the voice** works on the voiceover too. The camera records as sharp as it allows (up to 1920×1080), at a high quality that is only reduced when the final video is created, and the microphone uses the browser's noise suppression and echo cancellation. **Strong noise removal** (on by default, for the camera, voiceovers and voice recordings) adds RNNoise, a small AI filter that keeps voices and removes steady background noise such as wind, traffic, fans and generators: in tests it cut everyday background noise by 20 dB or more, and very loud noise by less. It runs on the device; nothing is uploaded. Clips keep their own sound; adding a song or voice is optional, with a volume slider for each.
4. **Add a sound or record your voice.** Choose a song or voice clip, or press **Record your voice** to record from the microphone, with a timer and a level meter (up to 5 minutes). The sound fits the video, not the other way round: a window as long as the video sits on the waveform, and you drag it to choose which part plays. Music shorter than the video repeats with a smooth join; a voice plays once. If a voice is longer than the video, Tunaro says it will be cut off and, for pictures, offers **Fit pictures to the sound**. Or tap a style under **use a beat made for you** (Afrobeats, Amapiano, Praise, Celebration, Lo-fi, Trap, Chill or Surprise me): the beat is made in the browser at exactly the video's length, takes a second or two, is original and free to post anywhere, and is remade whenever the length changes. Its beats are exact, so effects and picture changes land on them. **Voice effects** (Deeper, Chipmunk, Robot, Echo, Radio) change the sound without changing its length, so it stays in time; Normal restores the original.
5. **Format presets.** Choose Square (1:1), Portrait (9:16, for Reels and TikTok) or Landscape (16:9, for YouTube). Then pick **Fill** (crop the edges) or **Show everything**, which puts the whole picture over a blurred background. **Quality** is either **WhatsApp size**, kept under 9.5 MB for Status, or **Full quality**, sharp at any length (about 11 Mbit/s in portrait or landscape) for YouTube or keeping; filming clips chooses Full quality, and the hint shows the expected size. A **Look** row adds a filter: Original, Warm, Cool, B&W, Vintage or Vivid. Looks are built from canvas blend modes, so they look the same in every browser, and the preview matches the exported video. An **Effect** row adds Zoom punch, Shake, Flash, RGB split, VHS, Blur pulse, Mirror or Light leaks. Effects hit on the beat of the sound, using the same beat finder as the slideshow; a sound without a clear beat gets a steady 120 BPM pulse instead. They are drawn on the frame like the looks, so the preview and the video match.
6. **Text on the video.** Type a title or message (up to 3 lines) and choose a style (Bold, Box, Neon or Classic) and a position (top, middle or bottom). Text is laid out at a fixed scale, so line breaks in the preview match the exported video exactly. **Make captions from the voice** turns speech into timed caption lines with Whisper running in the browser (the voice is never uploaded; the model, about 60 MB, downloads the first time). Each line can be corrected before exporting. Captions use the text style, and move to the middle if the title is at the bottom.
7. **Original video audio.** When the visual is a video, either replace its sound completely or mix it with the new sound. In mix mode each sound has its own volume slider.
8. **Progress and sharing.** A progress bar shows while the video is created, with a Cancel button. Afterwards you can download the video. On phones, a Share button sends it straight to WhatsApp, Instagram and other apps.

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
| `public/draw.js` | Fits a picture or video into the chosen format, applies the look (filter) and text, and draws slideshows with transitions and gentle zoom |
| `public/fx.js` | Effects drawn over each frame, pulsing on the beat |
| `public/render.js` | Records the canvas and the mixed audio into a video file |
| `public/music.js` | Makes original beats in the browser: synthesised drums, bass, chords and melody, in seven styles |
| `public/beats.js` | Finds the tempo and beats of a sound, for slideshows that change on the beat |
| `public/effects.js` | Voice effects: pitch shifting without changing speed, robot, echo and radio |
| `public/captions.js` | Speech to timed captions with Whisper in the browser |
| `public/clips.js` | Opens video clips and plays them one after another, keeping pictures and sound in step |
| `public/clipedit.js` | Trims one clip on a filmstrip, and finds where to cut it |
| `public/camera.js` | Films with the camera: front or back, 1080p where available, with noise suppression |
| `public/denoise.js` | Strong noise removal: passes the microphone through RNNoise before it is recorded |
| `public/convert.js` | Converts a WebM recording to MP4 in the browser, for WhatsApp |

The video is recorded in real time, so a 30-second clip takes about 30 seconds to create. Keep the tab open while it records: browsers slow down background tabs.

The output is MP4 where the browser can record H.264 (recent Chrome, Edge and Safari). Other browsers, such as Firefox, record WebM, which WhatsApp and many phones won't open; the result screen then offers **Convert to MP4 for WhatsApp**. That runs ffmpeg compiled to WebAssembly inside the browser, so the video is still never uploaded. In the same way, strong noise removal downloads RNNoise (about 220 KB, from [`@sapphi-red/web-noise-suppressor`](https://github.com/sapphi-red/web-noise-suppressor) on jsDelivr) the first time it's used; without an internet connection, Tunaro says so and records with the browser's own noise suppression. The converter (about 31 MB) is downloaded from the jsDelivr CDN the first time it is used; see [`public/vendor/README.md`](public/vendor/README.md).

With **WhatsApp size**, every video is encoded to stay under about 9.5 MB, because WhatsApp Status refuses larger files: short clips get up to 5 Mbit/s, longer ones less. **Full quality** keeps the same high bitrate at any length, and the MP4 conversion keeps it too. Videos are 1080×1080, 1080×1920 or 1920×1080.

## Deploying

The `public/` folder is a plain static site. It can go on any static host (Netlify, Vercel, GitHub Pages or Cloudflare Pages) with no server needed. The host must serve the site over HTTPS, which all of these do by default: browsers only allow the camera and microphone on HTTPS pages, and the Share button needs it too.

On Vercel, import the repository with no other settings: `vercel.json` tells it there is no build step and the site is in `public/`. Every push to `main` then deploys.
