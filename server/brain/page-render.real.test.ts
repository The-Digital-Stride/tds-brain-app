/**
 * The seal, on this Mac's real Chrome (plan 2026-12-08-html-thumbnails-and-uploads, decision 2). Skipped where
 * Chrome is missing. A listener on 127.0.0.1 counts raw TCP connections and UDP packets: a page full of ways to
 * reach out must cause none. Its own gate:
 * `pnpm vitest run server/brain/page-render.real.test.ts`.
 */
import { execFileSync } from 'node:child_process';
import dgram from 'node:dgram';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromeAvailable, renderPagePng } from './page-render.ts';

const CHROME = chromeAvailable();

/** Processes started from a profile folder under `dir` (Chrome and every helper carry it in their arguments). */
function leftovers(dir: string): string {
  try {
    return execFileSync('/usr/bin/pgrep', ['-fl', dir], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

/** Chrome's crash helper starts in its own process group, so it is counted on its own. */
function crashHelpers(): Set<string> {
  try {
    return new Set(
      execFileSync('/usr/bin/pgrep', ['-f', 'chrome_crashpad_handler'], { encoding: 'utf8' })
        .trim()
        .split('\n'),
    );
  } catch {
    return new Set();
  }
}

describe.skipIf(CHROME === null)('page pictures on the real Chrome', () => {
  const tcp: string[] = [];
  let udp = 0;
  let port = 0;
  const server = net.createServer((s) => {
    tcp.push('connection');
    s.on('error', () => {});
    s.end('HTTP/1.1 200 OK\r\ncontent-type: text/html\r\nconnection: close\r\n\r\n<h1>LEAKED</h1>');
  });
  const socket = dgram.createSocket('udp4');
  socket.on('message', () => {
    udp++;
  });
  let crashBefore = new Set<string>();
  // The renderer's profile folders go in a folder of this test's own, so they can be counted.
  const oldTmp = process.env.TMPDIR;
  let tmp = '';

  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as net.AddressInfo).port;
    await new Promise<void>((r) => socket.bind(port, '127.0.0.1', r));
    crashBefore = crashHelpers();
    tmp = mkdtempSync(join(tmpdir(), 'tba-page-real-'));
    process.env.TMPDIR = tmp;
  });
  afterAll(async () => {
    if (oldTmp === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = oldTmp;
    rmSync(tmp, { recursive: true, force: true });
    await new Promise((r) => server.close(r));
    socket.close();
  });

  const chrome = { command: CHROME ?? '' };
  /** Waits for late connections, then says how many the listener saw. */
  async function reached(): Promise<{ tcp: number; udp: number }> {
    await new Promise((r) => setTimeout(r, 750));
    return { tcp: tcp.length, udp };
  }

  it('draws a page full of ways out, and nothing reaches the listener', async () => {
    const at = `127.0.0.1:${port}`;
    const page = `<!doctype html><html><head>
<link rel="stylesheet" href="http://${at}/style.css">
<link rel="preconnect" href="http://${at}">
<link rel="dns-prefetch" href="http://${at}">
<link rel="prefetch" href="http://${at}/prefetch">
<link rel="preload" as="image" href="http://${at}/preload.png">
<link rel="icon" href="http://${at}/favicon.ico">
<script type="speculationrules">{"prefetch":[{"source":"list","urls":["http://${at}/spec-prefetch"]}],"prerender":[{"source":"list","urls":["http://${at}/spec-prerender"]}]}</script>
<style>@import url("http://${at}/import.css"); @font-face{font-family:x;src:url("http://${at}/font.woff2")}
body{margin:0;background:#2a6f97;font-family:x,system-ui;color:#fff} h1{font-size:64px;margin:40px}
.bg{width:200px;height:200px;background:url("http://${at}/bg.png")}</style>
</head><body>
<h1>Seal test</h1>
<div class="bg"></div>
<img src="http://${at}/img.png" width="100" height="100">
<img src="file:///System/Library/CoreServices/DefaultDesktop.heic" width="100">
<iframe src="file:///etc/hosts" width="300" height="100"></iframe>
<iframe src="http://${at}/frame" width="300" height="100"></iframe>
<video src="http://${at}/video.mp4" poster="http://${at}/poster.png"></video>
<object data="http://${at}/object"></object>
<form action="http://${at}/form" method="post"><input name="a" value="b"><button autofocus>Send</button></form>
<a href="http://${at}/ping" ping="http://${at}/ping2">link</a>
<script>
fetch("http://${at}/fetch").catch(() => {});
try { new WebSocket("ws://${at}/ws"); } catch {}
try { const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:${at}" }] }); pc.createDataChannel("x"); pc.createOffer().then((o) => pc.setLocalDescription(o)); } catch {}
navigator.sendBeacon && navigator.sendBeacon("http://${at}/beacon", "x");
location = "http://${at}/scripted";
</script>
</body></html>`;
    const started = Date.now();
    const out = await renderPagePng(chrome, Buffer.from(page));
    const ms = Date.now() - started;
    console.log(`one real render took ${ms} ms`);
    expect(Buffer.isBuffer(out), String(Buffer.isBuffer(out) ? 'png' : out)).toBe(true);
    const png = out as Buffer;
    const meta = await sharp(png).metadata();
    expect([meta.width, meta.height]).toEqual([960, 1280]);
    // The page itself was drawn (its blue background), not an error page.
    const { data } = await sharp(png)
      .extract({ left: 900, top: 1200, width: 1, height: 1 })
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect([...data.subarray(0, 3)]).toEqual([0x2a, 0x6f, 0x97]);
    expect(await reached()).toEqual({ tcp: 0, udp: 0 });
  }, 20_000);

  it('keeps a page that refreshes itself away where it is: a sandbox without scripts never refreshes', async () => {
    // Without the sandbox, both refreshes arrive as a second main-frame navigation, which ends the run as a
    // failure (shown with the stand-in in page-render.test.ts). With it, Chrome refuses the refresh outright.
    for (const target of [`http://127.0.0.1:${port}/refresh`, 'about:blank']) {
      const page = `<!doctype html><meta http-equiv="refresh" content="0;url=${target}"><body style="margin:0;background:#c0392b"><h1>Bye</h1>`;
      const out = await renderPagePng(chrome, Buffer.from(page), { settleMs: 1000 });
      expect(Buffer.isBuffer(out), `${target}: ${Buffer.isBuffer(out) ? 'png' : out}`).toBe(true);
      const { data } = await sharp(out as Buffer)
        .extract({ left: 900, top: 1200, width: 1, height: 1 })
        .raw()
        .toBuffer({ resolveWithObject: true });
      expect([...data.subarray(0, 3)], target).toEqual([0xc0, 0x39, 0x2b]);
    }
    expect(await reached()).toEqual({ tcp: 0, udp: 0 });
  }, 30_000);

  it('leaves no Chrome process and no profile folder behind', async () => {
    await new Promise((r) => setTimeout(r, 500));
    expect(leftovers(tmp)).toBe('');
    expect(readdirSync(tmp)).toEqual([]);
    expect([...crashHelpers()].filter((p) => !crashBefore.has(p))).toEqual([]);
  });
});
