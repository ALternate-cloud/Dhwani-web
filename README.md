# Dhwani Web

Start the web player from this directory with Node.js 22.18 or newer.

```sh
node server.mjs
```

Open [Dhwani Web](http://127.0.0.1:4173). Discover refreshes live global and regional charts and new releases from Apple Music and JioSaavn. The Record Shelf rotates through those feeds, and the bundled tracks serve as a fallback when the feeds are unavailable.

JioSaavn powers full-track playback and paginated search. Search also includes chart, saved, and local matches. YouTube Music fallback tracks play inside Dhwani using YouTube’s embedded player when the recording allows embedding. For Apple catalog hits without a native stream, Dhwani tries to locate the matching recording on YouTube Music. Chart songs can fall back to a labeled Apple preview. LRCLIB supplies lyrics, and audio streams directly to the browser.

Queue controls include Play Next, Add to Queue, drag and keyboard reordering, and Save as playlist. Start Song Radio from a track’s actions, or use Load similar songs in the queue. Endless autoplay refills the queue when enabled. Radio uses provider recommendations and catalog metadata for streamed music, plus audio measurements for supported imported files.

Open **Your Library → Sign in with Google** and use the account you use in Dhwani Android to sync playlists and Liked Songs. The first account you sign in with on a browser can import the playlists and likes you saved as a guest. Signing out returns to the guest library. Imported audio files stay in IndexedDB on the device that added them.

For local Google sign-in, open [Dhwani Web on localhost](http://localhost:4173) and add `localhost` to Firebase Authentication under **Settings → Authorized domains** if it is missing. For Cloudflare Pages, add the deployed hostname in the same settings after publishing. Serve the frontend and catalog routes on the same origin.

Open a playlist or Liked Songs to browse its record cabinet. Arrow keys move through a focused cover or spine rail. Enter selects a spine or extracts the focused cover. Escape returns an extracted record to the shelf. The Tracks view preserves the playlist table and its track actions.

Run the cabinet unit tests from the web-player directory with `node --test tests/vinyl-library.test.mjs`. With the local server running and Playwright and Chromium available, run `node tests/vinyl-library.browser.mjs`. Set `DHWANI_TEST_ORIGIN`, `DHWANI_PLAYWRIGHT`, or `DHWANI_CHROME` to use a different server, Playwright installation, or browser executable.

Run the search and radio unit tests with `node --test tests/catalog-tools.test.mjs`. The browser suite for search, queue actions, and autoplay is `node tests/catalog-queue.browser.mjs` and uses the same Playwright environment variables.

## Cloudflare Pages

Import this repository as a Pages project. Leave the root directory blank, use
`npm run build` as the build command, and use `dist` as the output directory.
The build packages the site and the Pages worker that serves the music API.
For a local Pages preview, run `npm ci`, `npm run build`, and
`npx wrangler pages dev dist`.

Add the deployed hostname to Firebase Authentication's authorized domains.
