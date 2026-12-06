import assert from "node:assert/strict";

const { chromium } = await import(process.env.DHWANI_PLAYWRIGHT ?? "playwright");
const origin = process.env.DHWANI_TEST_ORIGIN ?? "http://127.0.0.1:4173";
const browser = await chromium.launch({ executablePath: process.env.DHWANI_CHROME || undefined });

function silentWav(seconds) {
  const bytes = Buffer.alloc(44 + seconds * 16000);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24);
  bytes.writeUInt32LE(16000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(bytes.length - 44, 40);
  return bytes;
}

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(8000);
  const exceptions = [];
  page.on("pageerror", (error) => exceptions.push(error.message));
  const song = (title, id = title.toLowerCase()) => ({
    id, title, artist: "Test artist", album: "Test album", duration: 12, stream: "/queue-fixture.wav"
  });
  const wav = silentWav(12);
  await page.route("**/queue-fixture.wav", (route) => {
    const start = Number(route.request().headers().range?.match(/bytes=(\d+)/)?.[1]);
    return route.fulfill(Number.isFinite(start)
      ? { status: 206, contentType: "audio/wav", headers: { "Accept-Ranges": "bytes", "Content-Range": `bytes ${start}-${wav.length - 1}/${wav.length}` }, body: wav.subarray(start) }
      : { status: 200, contentType: "audio/wav", body: wav });
  });
  await page.route("**/api/discover*", (route) => route.fulfill({ status: 503, body: "{}" }));
  await page.route("**/api/search?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get("q") === "Restricted chart recording") return route.fulfill({ json: [{
      id: "apple_444", title: "Restricted chart recording", artist: "Test artist", country: "in", duration: 180
    }] });
    if (params.get("q") === "Ishqa Ve by Zeeshan Ali") return route.fulfill({ json: [
      { ...song("Ishqa Ve (Extended)"), artist: "Zeeshan Ali" },
      { id: "yt_XffsuRCvg2k", title: "Ishqa Ve", artist: "Zeeshan Ali", provider: "YouTube Music",
        externalUrl: "https://music.youtube.com/watch?v=XffsuRCvg2k" }
    ] });
    if (params.get("q") === "Unknown #曲 & artist") return route.fulfill({ status: 502, json: [] });
    const second = params.get("page") === "2";
    return route.fulfill({
      json: second ? [song("Delta")] : [song("Alpha"), song("Bravo"), song("Charlie"), {
        id: "apple_123", title: "Apple-only track", artist: "Elsewhere", externalUrl: "https://music.apple.com/in/song/example/123"
      }, {
        id: "yt_-tsE6cIcRrM", title: "YouTube Music-only track", artist: "Elsewhere", provider: "YouTube Music",
        externalUrl: "https://music.youtube.com/watch?v=-tsE6cIcRrM"
      }],
      headers: { "X-Dhwani-More": String(!second) }
    });
  });
  let radioCalls = 0;
  await page.route("**/api/radio?*", (route) => {
    radioCalls += 1;
    return route.fulfill({ json: {
      tracks: Array.from({ length: 3 }, (_, index) => song(`Radio ${radioCalls}-${index + 1}`)), more: true
    } });
  });

  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page.locator("#search").fill("test");
  await page.route("https://www.youtube.com/iframe_api", (route) => route.fulfill({
    contentType: "application/javascript", body: `
      window.YT = { Player: class {
        constructor(frame, options) {
          this.frame = frame;
          this.events = options.events;
          this.seconds = 0;
          queueMicrotask(() => this.events.onReady({ target: this }));
        }
        playVideo() {
          if (this.frame.src.includes("/embed/blocked0000")) this.events.onError({ target: this, data: 150 });
          else this.events.onStateChange({ target: this, data: 1 });
        }
        pauseVideo() { this.events.onStateChange({ target: this, data: 2 }); }
        getDuration() { return 180; }
        getCurrentTime() { return this.seconds; }
        seekTo(time) { this.seconds = time; }
        setVolume() {}
        mute() {}
        unMute() {}
        destroy() { this.frame.remove(); }
      } };
      window.onYouTubeIframeAPIReady();
    `
  }));
  await page.route("https://www.youtube.com/embed/**", (route) => route.fulfill({ body: "Embedded player fixture" }));
  await page.route("**/api/youtube-match?*", (route) => {
    const title = new URL(route.request().url()).searchParams.get("title");
    const video = title === "Restricted chart recording" ? "blocked0000" : "abcdefghijk";
    return route.fulfill({ json: {
      provider: "YouTube Music", externalUrl: `https://music.youtube.com/watch?v=${video}`, duration: 180
    } });
  });
  await page.route("**/api/resolve?*", (route) => route.fulfill({ json: { stream: "/queue-fixture.wav", duration: 0, preview: true } }));
  const youtube = page.getByRole("button", { name: "Play YouTube Music-only track by Elsewhere" });
  await youtube.click();
  await page.locator("#youtube-dock iframe").waitFor();
  assert.equal(new URL(await page.locator("#youtube-dock iframe").getAttribute("src")).pathname, "/embed/-tsE6cIcRrM");
  await page.locator("#play[aria-label='Pause']").waitFor();
  await page.locator("#seek").fill("42");
  assert.equal(await page.locator("#elapsed").textContent(), "0:42");
  assert.equal(await page.locator("audio").evaluate((audio) => audio.paused), true);
  await page.locator("#play").click();
  await page.locator("#play[aria-label='Play']").waitFor();
  await page.getByRole("button", { name: "Play Apple-only track by Elsewhere" }).click();
  await page.waitForFunction(() => document.querySelector("#youtube-dock iframe")?.src.includes("/embed/abcdefghijk"));
  assert.equal(await page.locator("#current-title").textContent(), "Apple-only track");
  await page.getByRole("button", { name: "Close YouTube player" }).click();
  assert.equal(await page.locator("#youtube-dock iframe").count(), 0);
  await page.locator("#search").fill("Restricted chart recording");
  await page.getByRole("button", { name: "Play Restricted chart recording by Test artist" }).click();
  await page.waitForFunction(() => !document.querySelector("audio").paused &&
    document.querySelector("#current-artist").textContent.includes("Preview"));
  assert.equal(await page.locator("#youtube-dock iframe").count(), 0);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator("#search").fill("test");
  await page.getByRole("button", { name: "Load more tracks" }).click();
  await page.getByRole("button", { name: "Play Delta by Test artist" }).waitFor();

  const actions = (label) => page.getByRole("button", { name: `Actions for ${label}`, exact: true }).first().click();
  const select = (name) => page.getByRole("button", { name, exact: true }).click();
  const queueNames = () => page.locator("#queue-list .track-text strong").allTextContents();
  await actions("Alpha");
  await select("Add to queue");
  await actions("Bravo");
  await select("Play next");
  await page.locator("#queue-open").click();
  assert.deepEqual(await queueNames(), ["Bravo", "Alpha"]);
  await page.locator('[data-close="queue-dialog"]').click();
  for (const label of ["Charlie", "Delta"]) {
    await actions(label);
    await select("Add to queue");
  }
  await page.locator("#queue-open").click();
  await page.getByRole("button", { name: "Move Delta up", exact: true }).click();
  assert.deepEqual(await queueNames(), ["Bravo", "Alpha", "Delta", "Charlie"]);
  await page.getByRole("button", { name: /Reorder Charlie/ }).dragTo(page.locator("#queue-list .queue-upcoming").first());
  assert.deepEqual(await queueNames(), ["Bravo", "Charlie", "Alpha", "Delta"]);
  await select("Save as playlist");
  await page.locator("#playlist-name").fill("Saved test queue");
  await page.locator("#playlist-submit").click();
  assert.equal(await page.locator("#page-title").textContent(), "Saved test queue");
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("dhwani-web-library-v1")).playlists[0].tracks.map((track) => track.title)),
    ["Bravo", "Charlie", "Alpha", "Delta"]);

  await page.locator("#search").fill("test again");
  await page.locator("#search").press("Enter");
  await page.getByText(/results for “test again”/).waitFor();
  await page.locator("#page-content").getByRole("button", { name: "Actions for Alpha", exact: true }).waitFor();
  await actions("Alpha");
  await select("Start Song Radio");
  await page.locator("#queue-open").click();
  await page.getByText("Radio 1-1", { exact: true }).waitFor();
  await select("Load similar songs");
  await page.getByText("Radio 2-1", { exact: true }).waitFor();
  await page.getByLabel("Endless autoplay").check();
  await page.getByRole("button", { name: "Play Radio 2-3 by Test artist" }).click();
  await page.getByText("Radio 3-1", { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector("audio").duration === 12);
  await page.locator("audio").evaluate((element) => { element.currentTime = 11.8; });
  await page.waitForFunction(() => document.querySelector("#current-title").textContent === "Radio 3-1");
  assert.equal(await page.locator("audio").count(), 1);
  await page.locator('[data-close="queue-dialog"]').click();
  const missingQuery = "Unknown #曲 & artist";
  await page.locator("#search").fill(missingQuery);
  await page.getByText("The online catalog is temporarily unavailable. Try again in a moment.").waitFor();
  assert.equal(await page.locator(".search-tracks").count(), 0);
  await page.locator("#search").fill("Ishqa Ve by Zeeshan Ali");
  const first = page.locator(".search-tracks > *").first();
  await first.getByRole("button", { name: "Play Ishqa Ve by Zeeshan Ali" }).waitFor();
  assert.equal(await first.locator("strong").textContent(), "Ishqa Ve");
  assert.equal(new URL(page.url()).origin, origin);
  assert.deepEqual(exceptions, []);
  console.log("Search pagination, native and embedded playback, Apple lookup and blocked-embed preview recovery, Play Next, queue drag and move, queue saving, Song Radio, manual refill, and endless playback passed.");
} finally {
  await browser.close();
}
