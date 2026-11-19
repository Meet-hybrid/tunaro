# Third-party code

| Folder | Package | Version | License |
|---|---|---|---|
| `ffmpeg/` | [`@ffmpeg/ffmpeg`](https://github.com/ffmpegwasm/ffmpeg.wasm) (`dist/esm`) | 0.12.15 | MIT |
| `ffmpeg-util/` | [`@ffmpeg/util`](https://github.com/ffmpegwasm/ffmpeg.wasm) (`dist/esm`) | 0.12.2 | MIT |

These are copied unchanged. They are served from this site because browsers
only start a converter worker from the page's own address.

The converter itself, `@ffmpeg/core` 0.12.10, is large (about 31 MB), so
`convert.js` loads it from the jsDelivr CDN the first time someone converts a
video. The video is converted inside the browser and never uploaded.
