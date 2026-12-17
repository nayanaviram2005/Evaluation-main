# Demo video

`video/vedaz-chat-demo.mp4` is a 62-second walkthrough of the deployed site (1080p, no audio).

It is made in two steps:

1. `capture.mjs` drives real Chrome windows (puppeteer-core) against the live site, with two or three separate
   browser sessions chatting with each other, and saves screenshots plus `public/manifest.json`.
   It creates throwaway `@example.test` accounts on whatever site it is pointed at.
2. The [Remotion](https://www.remotion.dev) composition in `src/` lays those screenshots out with captions and renders the MP4.

```bash
cd demo
npm install
DEMO_PASSWORD=choose-any-password BASE=https://your-site.example TAG=run1 node capture.mjs
npx remotion render src/index.ts Demo out/vedaz-chat-demo.mp4
```

Set `CHROME_PATH` if Chrome is not in the default Windows location. The scene captions in `src/Demo.tsx` describe only what the footage shows.
