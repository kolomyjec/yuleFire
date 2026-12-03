#!/usr/bin/env node
/* ==========================================================================
   Essential Elements — render tool                              render.mjs
   Renders stills (PNG) and H.264 MP4 clips of any piece in the suite,
   frame-exact and repeatable (seeded randomness + stepped clock).

   Usage
     node tools/render.mjs EssentialElement-Water.html [options]

   Options
     --settings <file.json>   settings downloaded from the piece's Cmd/Ctrl-I panel
     --query "<a=b&c=d>"      or paste the query part of a "Copy settings link"
     --videos <list>          sizes for MP4 clips   (default: social)
     --stills <list>          sizes for PNG stills  (default: social)
                              lists: comma-separated ids, or social | gallery | all | none
     --duration <s>           clip length in seconds (default 20)
     --fps <n>                frames per second       (default 30)
     --t0 <s>                 warm-up before frame 1, lets the scene settle (default 4)
     --still-at <s>           which moment of the clip the stills show     (default 8)
     --crf <n>                H.264 quality, lower = better/larger          (default 18)
     --out <dir>              output folder (default exports/<Element>)
     --chrome <path>          Chrome/Chromium executable (auto-detected)
     --gl gpu|swiftshader     graphics backend (default: gpu on macOS, swiftshader elsewhere)

   Size ids
     story 1080x1920 · portrait 1080x1350 · square 1080x1080 · landscape 1920x1080
     og 1200x630 · 4k-land 3840x2160 · 4k-port 2160x3840
   ========================================================================== */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';

const SIZES = {
  story:     [1080, 1920], portrait: [1080, 1350], square: [1080, 1080], landscape: [1920, 1080],
  og:        [1200, 630],  '4k-land': [3840, 2160], '4k-port': [2160, 3840],
};
const GROUPS = {
  social:  ['story', 'portrait', 'square', 'landscape'],
  gallery: ['4k-land', '4k-port'],
  all:     Object.keys(SIZES),
  none:    [],
};
const STILL_DEFAULT = ['story', 'portrait', 'square', 'landscape', 'og'];

// ------------------------------------------------------------------ args
const argv = process.argv.slice(2);
if (!argv.length || argv.includes('-h') || argv.includes('--help')) {
  console.log(readFileSync(new URL(import.meta.url)).toString().split('\n').slice(1, 30).join('\n'));
  process.exit(0);
}
const piece = path.resolve(argv[0]);
const opt = {};
for (let i = 1; i < argv.length; i++) {
  if (argv[i].startsWith('--')) { opt[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true'; }
}
const list = (v, dflt) => {
  if (v == null) return dflt;
  return v.split(',').flatMap(x => GROUPS[x.trim()] || [x.trim()]).filter(x => {
    if (!SIZES[x]) { console.error(`Unknown size "${x}"`); process.exit(1); } return true;
  });
};
const videos   = list(opt.videos, GROUPS.social);
const stills   = list(opt.stills, STILL_DEFAULT);
const duration = +(opt.duration || 20);
const fps      = +(opt.fps || 30);
const t0       = +(opt.t0 || 4);
const stillAt  = Math.min(+(opt['still-at'] || 8), duration);
const crf      = +(opt.crf || 18);
const isMac    = process.platform === 'darwin';
const gl       = opt.gl || (isMac ? 'gpu' : 'swiftshader');

let query = '';
if (opt.settings) query = JSON.parse(readFileSync(opt.settings, 'utf8')).query || '';
if (opt.query) query = opt.query.replace(/^.*\?/, '');
const q = new URLSearchParams(query);
q.delete('mode'); q.delete('rotate'); q.delete('refresh'); q.set('render', '1');

const base = path.basename(piece, '.html');                        // EssentialElement-Water
const element = base.replace(/^EssentialElement-/, '');
const outDir = path.resolve(opt.out || path.join(path.dirname(piece), 'exports', element));
mkdirSync(outDir, { recursive: true });

const chrome = opt.chrome || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find(p => existsSync(p));
if (!chrome) { console.error('Chrome not found — pass --chrome <path>'); process.exit(1); }

// ---------------------------------------------------------------- render
const glArgs = gl === 'swiftshader'
  ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
  : ['--ignore-gpu-blocklist', '--enable-gpu-rasterization'];
const browser = await puppeteer.launch({
  executablePath: chrome, headless: true, protocolTimeout: 0,
  args: ['--allow-file-access-from-files', '--no-sandbox', '--hide-scrollbars', '--mute-audio', ...glArgs],
});

const jobs = [...new Set([...videos, ...stills])];
const manifest = { piece: base, rendered: new Date().toISOString(), settings: query, duration, fps, t0, stillAt, files: [] };
const t1 = Date.now();

for (const id of jobs) {
  const [w, h] = SIZES[id];
  const wantVideo = videos.includes(id), wantStill = stills.includes(id);
  const page = await browser.newPage();
  page.on('pageerror', e => console.error(`  [page] ${e.message}`));
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
  await page.goto(pathToFileURL(piece).href + '?' + q.toString(), { waitUntil: 'load', timeout: 180000 });
  await page.waitForFunction('window.__EE_READY === true', { timeout: 120000 });
  await page.evaluate((w, h) => window.__EE.setSize(w, h), w, h);
  await page.evaluate((s, f) => window.__EE.advance(s, f), t0, fps);
  const name = `${base}_${id}_${w}x${h}`;

  const saveStill = async () => {
    const url = await page.evaluate(() => window.__EE.capture('image/png'));
    const file = path.join(outDir, name + '.png');
    writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
    manifest.files.push(path.basename(file));
    console.log(`  still  ${path.basename(file)}`);
  };

  if (!wantVideo) {
    await page.evaluate((s, f) => window.__EE.advance(s, f), stillAt, fps);
    await saveStill();
  } else {
    const file = path.join(outDir, name + '.mp4');
    const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-profile:v', 'high',
      '-movflags', '+faststart', '-r', String(fps), file], { stdio: ['pipe', 'inherit', 'inherit'] });
    const done = new Promise((res, rej) => ff.on('close', c => c ? rej(new Error('ffmpeg ' + c)) : res()));
    const frames = Math.round(duration * fps), stillFrame = Math.round(stillAt * fps);
    const tv = Date.now();
    for (let i = 0; i < frames; i++) {
      const url = await page.evaluate(f => { window.__EE.step(f); return window.__EE.capture('image/jpeg', 0.95, false); }, fps);
      const buf = Buffer.from(url.split(',')[1], 'base64');
      if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
      if (wantStill && i === stillFrame - 1) await saveStill();
      if (i % fps === 0) process.stdout.write(`\r  video  ${name}.mp4  ${Math.round(i / frames * 100)}%  (${((Date.now() - tv) / 1000 / (i + 1)).toFixed(2)} s/frame)   `);
    }
    ff.stdin.end(); await done;
    manifest.files.push(path.basename(file));
    process.stdout.write(`\r  video  ${name}.mp4  done                                  \n`);
  }
  await page.close();
}
await browser.close();
writeFileSync(path.join(outDir, `${base}_render-manifest.json`), JSON.stringify(manifest, null, 2));
console.log(`\nFinished in ${((Date.now() - t1) / 60000).toFixed(1)} min → ${outDir}`);
