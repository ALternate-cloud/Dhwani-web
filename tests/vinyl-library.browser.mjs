import assert from "node:assert/strict";

const { chromium } = await import(process.env.DHWANI_PLAYWRIGHT ?? "playwright");
const server = process.env.DHWANI_TEST_ORIGIN ?? "http://127.0.0.1:4173";
const browser = await chromium.launch({ executablePath: process.env.DHWANI_CHROME || undefined, args: ["--no-sandbox"] });

function wav() {
  const rate = 8000;
  const samples = rate * 30;
  const file = Buffer.alloc(44 + samples * 2);
  file.write("RIFF", 0); file.writeUInt32LE(file.length - 8, 4); file.write("WAVEfmt ", 8);
  file.writeUInt32LE(16, 16); file.writeUInt16LE(1, 20); file.writeUInt16LE(1, 22);
  file.writeUInt32LE(rate, 24); file.writeUInt32LE(rate * 2, 28);
  file.writeUInt16LE(2, 32); file.writeUInt16LE(16, 34); file.write("data", 36);
  file.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index++) file.writeInt16LE(Math.round(1000 * Math.sin(index * .34)), 44 + index * 2);
  return file;
}

try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const audio = wav();
  await page.route("**/cabinet-fixture.wav", (route) => {
    const range = route.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/);
    if (!range) {
      return route.fulfill({ status: 200, contentType: "audio/wav", headers: { "Accept-Ranges": "bytes" }, body: audio });
    }
    const start = Number(range[1]);
    const end = range[2] ? Math.min(Number(range[2]), audio.length - 1) : audio.length - 1;
    return route.fulfill({ status: 206, contentType: "audio/wav",
      headers: { "Accept-Ranges": "bytes", "Content-Range": `bytes ${start}-${end}/${audio.length}` },
      body: audio.subarray(start, end + 1) });
  });
  await page.route("**/cabinet-missing.wav", (route) =>
    route.fulfill({ status: 404, contentType: "text/plain", body: "Unavailable" }));
  await page.route("**/api/discover*", (route) => route.fulfill({ status: 503, body: "{}" }));
  await page.addInitScript(() => {
    const makeTrack = (id, title = `Track ${id}`, extra = {}) => ({
      id: `fixture-${id}`, title, artist: "Test artist", album: "Test sessions",
      duration: 30, stream: "/cabinet-fixture.wav", ...extra
    });
    const tracks = [
      makeTrack(1, "First Sleeve", { art: "/assets/dhwani.webp" }),
      makeTrack(2, "Second Sleeve"),
      makeTrack(3, "Missing Audio", { stream: "/cabinet-missing.wav" })
    ];
    localStorage.setItem("dhwani-web-library-v1", JSON.stringify({
      liked: [tracks[0]],
      playlists: [
        { id: "list-cabinet", name: "Test Cabinet", tracks },
        { id: "list-other", name: "Another Cabinet", tracks: [tracks[0]] },
        { id: "list-empty", name: "Empty Cabinet", tracks: [] },
        { id: "list-long", name: "Long Cabinet", tracks: Array.from({ length: 2400 }, (_, index) => makeTrack(index + 10)) }
      ]
    }));
  });

  const click = (selector) => page.locator(selector).click();
  const playlist = (id) => click(`.sidebar [data-view="list-${id}"]`);
  const phase = (name) => page.locator(`.vinyl-cabinet[data-presentation="${name}"]`).waitFor();
  const spine = (index) => page.locator(`.cabinet-spine[data-record-index="${index}"]`);
  const control = (name) => page.locator(`[data-cabinet="${name}"]`);
  const active = () => page.locator("audio").evaluate((element) => !element.paused);
  await page.goto(server, { waitUntil: "domcontentloaded" });
  await playlist("cabinet");
  assert.equal(await page.locator(".cabinet-spine").count(), 3);
  assert.equal(await page.locator("#page-detail").textContent(), "3 tracks · 1:30 total");
  await phase("browsing");
  if (process.env.DHWANI_SCREENSHOTS) await page.screenshot({ path: "/tmp/dhwani-cabinet-browsing.png", animations: "disabled" });
  await spine(0).evaluate((button) => document.addEventListener("click", (event) => {
    if (button.contains(event.target)) window.cabinetTestOrigin = button.getBoundingClientRect().toJSON();
  }, { capture: true, once: true }));
  await spine(0).click();
  await phase("extracting");
  const origin = await page.locator(".cabinet-jacket").evaluate((element) => {
    const box = element.getBoundingClientRect();
    const transform = getComputedStyle(element).transform;
    const matrix = new DOMMatrix(transform);
    return { x: box.x, y: box.y, sx: matrix.a, sy: matrix.d };
  });
  const source = await page.evaluate(() => window.cabinetTestOrigin);
  assert.ok(Math.abs(origin.x - source.x) < 6 && Math.abs(origin.y - source.y) < 16,
    JSON.stringify({ origin, source }));
  assert.ok(origin.sx < .25 && origin.sy < .75);
  await phase("selected");
  if (process.env.DHWANI_SCREENSHOTS) await page.screenshot({ path: "/tmp/dhwani-cabinet-extracted.png", animations: "disabled" });
  assert.equal(await active(), false);
  await control("play").click();
  await page.getByText("Playing", { exact: true }).waitFor();
  assert.equal(await page.locator(".cabinet-vinyl").evaluate((element) => getComputedStyle(element).animationPlayState), "running");
  await page.waitForFunction(() => document.querySelector("audio").seekable.length > 0);
  await page.locator('[data-range="seek"]').fill("10");
  await page.waitForFunction(() => document.querySelector("audio").currentTime >= 9.9);
  await page.locator('[data-range="volume"]').fill("0.43");
  assert.equal(await page.locator("audio").evaluate((element) => element.volume), .43);
  await control("queue").click();
  await click("#queue-open");
  assert.equal(await page.locator("#queue-list .track-row").count(), 4);
  await click('[data-close="queue-dialog"]');
  await control("put-back").click();
  await phase("browsing");
  assert.equal(await active(), true);
  const neighbor = page.locator('.cabinet-browse-cover[data-record-index="1"]');
  await neighbor.click();
  await page.waitForFunction(() => document.querySelector(".cabinet-browse-title").textContent === "Second Sleeve");
  await neighbor.click();
  await phase("selected");
  assert.equal(await page.locator(".cabinet-title").textContent(), "Second Sleeve");
  await control("put-back").press("Escape");
  await phase("browsing");
  assert.equal(await active(), true);

  await playlist("other");
  await spine(0).click();
  await phase("selected");
  assert.equal(await page.locator(".cabinet-status").textContent(), "Ready to play");
  assert.equal(await page.locator(".cabinet-vinyl").evaluate((element) => getComputedStyle(element).animationPlayState), "paused");
  await playlist("cabinet");
  await spine(0).click();
  await spine(1).click();
  await phase("selected");
  assert.equal(await page.locator(".cabinet-title").textContent(), "Second Sleeve");
  assert.equal(await active(), true);
  await click('[data-playlist-mode="tracks"]');
  assert.equal(await page.locator(".playlist-table .track-row").count(), 3);
  assert.equal(await active(), true);
  await click('[data-playlist-mode="records"]');
  assert.equal(await page.locator(".cabinet-title").textContent(), "Second Sleeve");
  await control("options").click();
  await page.getByRole("button", { name: "Remove from this playlist" }).click();
  assert.equal(await page.locator(".cabinet-spine").count(), 2);
  assert.equal(await active(), true);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await spine(1).click();
  await phase("selected");
  await control("play").click();
  await page.getByText("Playback error", { exact: true }).waitFor();
  assert.equal(await page.locator(".cabinet-vinyl").evaluate((element) => getComputedStyle(element).animationName), "none");
  await control("put-back").press("Escape");
  await phase("browsing");

  await playlist("empty");
  await page.getByText(/Your shelf is empty/).waitFor();
  await playlist("long");
  assert.ok(await page.locator(".cabinet-spine").count() < 90);
  assert.ok(await page.locator(".cabinet-browse-cover").count() < 20);
  await page.locator(".cabinet-spines").evaluate((element) => element.scrollIntoView({ block: "center" }));
  const rail = await page.locator(".cabinet-spines").boundingBox();
  assert.ok(await page.evaluate(({ x, y, height }) => Boolean(document.elementFromPoint(x + 190, y + height - 27)?.closest(".cabinet-spines")), rail));
  await page.mouse.move(rail.x + 190, rail.y + rail.height - 27);
  await page.mouse.down();
  await page.mouse.move(rail.x + 65, rail.y + rail.height - 27, { steps: 5 });
  await page.mouse.up();
  assert.ok(await page.locator(".cabinet-spines").evaluate((element) => element.scrollLeft > 80));
  await spine(0).focus();
  await page.keyboard.press("End");
  await page.locator(".cabinet-spine:focus[data-record-index='2399']").waitFor();
  await page.keyboard.press("Enter");
  await phase("selected");
  assert.equal(await page.locator(".cabinet-position").textContent(), "Record 2400 of 2400");
  for (const width of [320, 390, 768, 1366]) {
    await page.setViewportSize({ width, height: 768 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `horizontal overflow at ${width}px`);
  }
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    storageState: await page.context().storageState() });
  await mobile.route("**/api/discover*", (route) => route.fulfill({ status: 503, body: "{}" }));
  await mobile.goto(server, { waitUntil: "domcontentloaded" });
  await mobile.locator('.primary-nav [data-view="library"]').tap();
  await mobile.locator('.playlist-cover[data-view="list-cabinet"]').tap();
  assert.equal(await mobile.locator(".cabinet-spine").first().evaluate((spine) => getComputedStyle(spine).width), "41px");
  await mobile.locator(".cabinet-spine").first().tap();
  await mobile.locator('.vinyl-cabinet[data-presentation="selected"]').waitFor();
  assert.ok(await mobile.locator('[data-cabinet="play"]').isVisible());
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await mobile.locator('[data-cabinet="put-back"]').tap();
  await mobile.locator('.vinyl-cabinet[data-presentation="browsing"]').waitFor();
  await mobile.close();
  assert.deepEqual(errors, []);
  console.log("Cabinet browsing, spine-origin extraction, real audio, volume, seek, queue, return, playlist isolation, rapid selection, modes, removal, playback errors, reduced motion, empty and 2400-track shelves passed.");
} finally {
  await browser.close();
}
