import { createServer } from "node:http";
import { createDecipheriv } from "node:crypto";
import { readFile } from "node:fs/promises";
import { searchYouTubeMusic } from "./youtube-music.mjs";
import { artistsOf } from "./collections.mjs";
import { leadArtist, mergeCatalogResults, moodTag, rankRadio, searchRank, searchText, titleArtistQueries, uniqueRecordings } from "./catalog-tools.mjs";

const files = new Map([
  ["/", ["index.html", "text/html;charset=utf-8"]],
  ["/index.html", ["index.html", "text/html;charset=utf-8"]],
  ["/style.css", ["style.css", "text/css;charset=utf-8"]],
  ["/vinyl-library.css", ["vinyl-library.css", "text/css;charset=utf-8"]],
  ["/vinyl-library.mjs", ["vinyl-library.mjs", "text/javascript;charset=utf-8"]],
  ["/youtube-player.mjs", ["youtube-player.mjs", "text/javascript;charset=utf-8"]],
  ["/player.mjs", ["player.mjs", "text/javascript;charset=utf-8"]],
  ["/library-sync.mjs", ["library-sync.mjs", "text/javascript;charset=utf-8"]],
  ["/library-sync-model.mjs", ["library-sync-model.mjs", "text/javascript;charset=utf-8"]],
  ["/firebase-library.mjs", ["firebase-library.mjs", "text/javascript;charset=utf-8"]],
  ["/collections.mjs", ["collections.mjs", "text/javascript;charset=utf-8"]],
  ["/spectrum.mjs", ["spectrum.mjs", "text/javascript;charset=utf-8"]],
  ["/catalog-tools.mjs", ["catalog-tools.mjs", "text/javascript;charset=utf-8"]],
  ["/catalog.mjs", ["catalog.mjs", "text/javascript;charset=utf-8"]],
  ["/assets/dhwani.webp", ["assets/dhwani.webp", "image/webp"]]
]);

const entities = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };
function text(value) {
  return String(value ?? "").replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (source, entity) => {
    if (entity[0] !== "#") return entities[entity.toLowerCase()] ?? source;
    const number = entity[1]?.toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : source;
  }).trim();
}

function cdnUrl(value) {
  try {
    const url = new URL(String(value).replaceAll("\\/", "/").trim());
    if (url.hostname !== "saavncdn.com" && !url.hostname.endsWith(".saavncdn.com")) return "";
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.port) return "";
    url.protocol = "https:";
    return url.href;
  } catch {
    return "";
  }
}

function fullStream(encrypted, highQuality) {
  if (!encrypted) return "";
  try {
    // A repeated three-part key lets the Android catalog's DES wire format use the bundled OpenSSL cipher.
    const key = Buffer.from("38346591".repeat(3));
    const decipher = createDecipheriv("des-ede3", key, null);
    const input = Buffer.from(String(encrypted).replaceAll("\\/", "/"), "base64url");
    const url = Buffer.concat([decipher.update(input), decipher.final()]).toString("utf8");
    return cdnUrl(url).replace(/_(?:96|160|320)(\.mp4(?:\?.*)?)$/, `_${highQuality ? 320 : 160}$1`);
  } catch {
    return "";
  }
}

function songFrom(item) {
  const more = item.more_info ?? {};
  const high = String(item["320kbps"] ?? more["320kbps"]) === "true";
  const full = fullStream(item.encrypted_media_url || more.encrypted_media_url, high);
  const stream = full || cdnUrl(item.media_preview_url || more.media_preview_url);
  const title = text(item.song ?? item.title);
  if (!item.id || !title || !stream) return null;
  return {
    id: `saavn_${item.id}`,
    title,
    artist: text(item.primary_artists || item.singers || more.singers) || "Unknown artist",
    album: text(item.album ?? more.album),
    duration: full ? Number(item.duration ?? more.duration) || 0 : 0,
    art: cdnUrl(item.image).replace(/(?:150|50)x(?:150|50)/, "500x500"),
    stream,
    language: text(item.language || more.language),
    genre: text(item.genre || more.genre),
    mood: text(item.mood || more.mood),
    preview: !full
  };
}

export function songsFrom(result) {
  return Array.isArray(result?.results) ? result.results.map(songFrom).filter(Boolean) : [];
}

async function upstream(url, headers, timeout = 9000) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeout) });
  if (!response.ok) {
    const error = new Error(`Music source returned ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response;
}

function json(res, status, data, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json;charset=utf-8", "Cache-Control": "no-store", ...headers });
  res.end(JSON.stringify(data));
}

async function saavn(call, parameters = {}) {
  const provider = new URL("https://www.jiosaavn.com/api.php");
  provider.search = new URLSearchParams({ __call: call, _format: "json", ...parameters });
  const response = await upstream(provider, {
    Accept: "application/json",
    "Accept-Language": "en-US,en;q=0.9",
    Referer: "https://www.jiosaavn.com/",
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
  });
  return response.json();
}

async function searchTracks(query, limit = "30") {
  return songsFrom(await saavn("search.getResults", { n: limit, p: "1", q: query }));
}

const SEARCH_SIZE = 30;

async function searchPage(query, page) {
  const data = await saavn("search.getResults", { n: SEARCH_SIZE, p: page, q: query });
  const tracks = songsFrom(data);
  const raw = Array.isArray(data?.results) ? data.results : [];
  return { tracks, more: Number(data?.total) > page * SEARCH_SIZE || raw.length === SEARCH_SIZE };
}

async function appleSearch(query) {
  const url = new URL("https://itunes.apple.com/search");
  url.search = new URLSearchParams({ term: query, country: "IN", media: "music", entity: "song", limit: "20" });
  const response = await upstream(url, undefined, 3800);
  const data = await response.json();
  return (data.results ?? []).flatMap((item) => {
    if (item.kind !== "song" || !item.trackId || !item.trackName || !item.artistName ||
      !/^https:\/\/music\.apple\.com\//i.test(item.trackViewUrl ?? "")) return [];
    return [{
      id: `apple_${item.trackId}`, title: item.trackName, artist: item.artistName, album: item.collectionName ?? "",
      duration: Math.round(Number(item.trackTimeMillis || 0) / 1000), externalUrl: item.trackViewUrl
    }];
  });
}

async function catalogSearch(url, res, chartTracks) {
  const query = (url.searchParams.get("q") ?? "").trim().slice(0, 120);
  const page = Math.min(10, Math.max(1, Number.parseInt(url.searchParams.get("page"), 10) || 1));
  if (!searchText(query)) return json(res, 200, []);
  const requested = titleArtistQueries(query).at(-1);
  const providerQuery = requested ? `${requested.title} ${requested.artist}` : query;
  const simplified = searchText(query);
  const alternateQuery = providerQuery !== query ? query : simplified !== query.toLowerCase() ? simplified : "";
  const primary = await searchPage(providerQuery, page).catch(() => null);
  const tracks = primary?.tracks ?? [];
  const rank = (track) => searchRank(track, query);
  if (page > 1) {
    const alternate = alternateQuery ? await searchPage(alternateQuery, page).catch(() => null) : null;
    const matches = uniqueRecordings([...tracks, ...(alternate?.tracks ?? [])]);
    return json(res, primary || alternate ? 200 : 502, matches.sort((a, b) => rank(b) - rank(a)),
      { "X-Dhwani-More": String(Boolean(primary?.more || alternate?.more)) });
  }

  async function searchAlternative(provider) {
    const candidates = await provider(providerQuery).catch(() => null);
    if (providerQuery === query || candidates?.some((track) => rank(track) >= 110)) return candidates;
    const original = await provider(query).catch(() => null);
    return candidates || original ? [...(candidates ?? []), ...(original ?? [])] : null;
  }

  const strong = tracks.some((track) => rank(track) >= 110);
  const strongFull = tracks.some((track) => !track.preview && rank(track) >= 110);
  const [alternate, apple, youtube] = await Promise.all([
    !strong && alternateQuery ? searchPage(alternateQuery, 1).catch(() => null) : null,
    !strong || tracks.length < 5 ? searchAlternative(appleSearch) : [],
    !strongFull ? searchAlternative(searchYouTubeMusic) : []
  ]);
  const chartMatches = chartTracks.filter((track) => rank(track) >= 75);
  const candidates = mergeCatalogResults([...tracks, ...(alternate?.tracks ?? []), ...chartMatches,
    ...(apple ?? []).filter((track) => rank(track) >= 75),
    ...(youtube ?? []).filter((track) => rank(track) >= 75).sort((a, b) => rank(b) - rank(a)).slice(0, 8)]);
  if (!primary && !alternate && !apple && !youtube && !chartMatches.length) return json(res, 502, []);
  return json(res, 200, candidates.sort((a, b) => rank(b) - rank(a)),
    { "X-Dhwani-More": String(Boolean(primary?.more || alternate?.more)), "X-Dhwani-Partial": String(!primary && !alternate) });
}

async function youtubeMatch(url, res) {
  const title = (url.searchParams.get("title") ?? "").trim().slice(0, 150);
  const credit = (url.searchParams.get("artist") ?? "").slice(0, 150);
  const artist = leadArtist(credit);
  const duration = Number(url.searchParams.get("duration")) || 0;
  if (!title || !searchText(artist)) return json(res, 400, { error: "Song and artist are required." });
  const credits = [...new Set([artist, ...artistsOf({ artist: credit })])].slice(0, 4);
  const names = credits.map(searchText).filter(Boolean);
  const matches = (track) => searchText(track.title) === searchText(title) &&
    names.some((name) => ` ${searchText(track.artist)} `.includes(` ${name} `)) &&
    (!duration || !track.duration || Math.abs(track.duration - duration) <= 18);
  const tracks = await searchYouTubeMusic(`${title} ${artist}`);
  let match = tracks.find(matches);
  if (!match) {
    const alternatives = await Promise.all(credits.slice(1).map((name) =>
      searchYouTubeMusic(`${title} ${name}`).catch(() => [])));
    match = alternatives.flat().find(matches);
  }
  return match ? json(res, 200, match) : json(res, 404, { error: "No matching YouTube recording." });
}

async function catalogRadio(url, res, chartTracks) {
  const read = (key) => (url.searchParams.get(key) ?? "").trim().slice(0, 120);
  const seed = Object.fromEntries(["id", "title", "artist", "album", "language", "genre", "mood"].map((key) => [key, read(key)]));
  if (!seed.id || !seed.title) return json(res, 400, { error: "A seed track is required." });
  const pid = seed.id.match(/^saavn_([a-z0-9_-]{1,40})$/i)?.[1];
  const page = Math.min(8, Math.max(1, Number.parseInt(read("page"), 10) || 1));
  const artist = leadArtist(seed.artist);
  const vibe = [moodTag(seed) || seed.genre, seed.language].filter(Boolean).join(" ");
  const queries = [...new Set([artist !== "Local audio" && artist, vibe].filter(Boolean))];
  const [recommended, ...pages] = await Promise.all([
    pid && page === 1 ? saavn("reco.getreco", { pid })
      .then((data) => (Array.isArray(data[pid]) ? data[pid] : []).map(songFrom).filter(Boolean)
        .map((track) => ({ ...track, recommended: true }))).catch(() => null) : undefined,
    ...queries.map((query) => searchPage(query, page).catch(() => null))
  ]);
  const relevantCharts = chartTracks.filter((track) =>
    (seed.language && track.language === seed.language) || (artist && leadArtist(track.artist) === artist));
  const attempted = Boolean(pid && page === 1) || queries.length > 0;
  if (attempted && !recommended && !pages.some(Boolean) && !relevantCharts.length) {
    return json(res, 502, { error: "Similar songs are temporarily unavailable." });
  }
  const tracks = rankRadio(seed, [...(recommended ?? []), ...pages.flatMap((result) => result?.tracks ?? []),
    ...(page === 1 ? relevantCharts : [])]).slice(0, 45);
  return json(res, 200, { tracks, more: page < 8 && pages.some((result) => result?.more) });
}

const feeds = [
  ["global", "Global Top 25", "Top songs worldwide", "Apple Music", () =>
    applePlaylist("us", "top-100-global", "pl.d25f5d1181894928af76c85c967f8f31")],
  ["india", "India Superhits", "Top tracks on JioSaavn", "JioSaavn", indiaSuperhits],
  ["uk", "UK Top 25", "Most played in the UK", "Apple Music", () => appleRegional("gb")],
  ["india-hot", "India Hot 25", "Most played in India", "Apple Music", () => appleRegional("in")],
  ["new", "New Releases", "New Music Daily", "Apple Music", () =>
    applePlaylist("in", "new-music-daily", "pl.2b0e6e332fdf4b7a91164da3162127b5")]
];
const CHART_TTL = 10 * 60 * 1000;

async function applePlaylist(country, slug, id) {
  const response = await upstream(`https://music.apple.com/${country}/playlist/${slug}/${id}`);
  const page = await response.text();
  const payload = page.match(/<script\b[^>]*\bid=["']serialized-server-data["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!payload) throw new Error("Apple Music playlist data was unavailable");
  const data = JSON.parse(payload[1]);
  const items = data.data?.flatMap((entry) => entry.data?.sections ?? [])
    .find((section) => section.id?.startsWith("track-list -"))?.items ?? [];
  return items.flatMap((item) => {
    const trackId = item.contentDescriptor?.identifiers?.storeAdamID;
    const artist = item.artistName || item.subtitleLinks?.map((link) => link.title).filter(Boolean).join(", ");
    if (!trackId || !item.title || !artist) return [];
    return [{
      id: `apple_${trackId}`, title: item.title, artist, country,
      album: item.tertiaryLinks?.[0]?.title || "",
      duration: Math.round(Number(item.duration || 0) / 1000),
      art: item.artwork?.dictionary?.url?.replace("{w}", "500").replace("{h}", "500").replace("{f}", "jpg") || ""
    }];
  }).slice(0, 25);
}

async function appleRegional(country) {
  const modern = await upstream(`https://rss.marketingtools.apple.com/api/v2/${country}/music/most-played/25/songs.json`)
    .then((response) => response.json()).catch(() => null);
  const tracks = (modern?.feed?.results ?? []).flatMap((item) => {
    if (!item.id || !item.name || !item.artistName) return [];
    return [{
      id: `apple_${item.id}`, title: item.name, artist: item.artistName, country,
      art: item.artworkUrl100?.replace("100x100bb", "500x500bb") || ""
    }];
  }).slice(0, 25);
  if (tracks.length) return tracks;
  const response = await upstream(`https://itunes.apple.com/${country}/rss/topsongs/limit=25/json`);
  const result = await response.json();
  const raw = result.feed?.entry;
  const entries = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return entries.slice(0, 25).flatMap((entry) => {
    const id = entry.id?.attributes?.["im:id"];
    const title = entry["im:name"]?.label;
    const artist = entry["im:artist"]?.label;
    if (!id || !title || !artist) return [];
    return [{
      id: `apple_${id}`, title, artist, country,
      album: entry["im:collection"]?.["im:name"]?.label || "",
      art: entry["im:image"]?.at(-1)?.label?.replace(/\d+x\d+bb/, "500x500bb") || ""
    }];
  });
}

async function indiaSuperhits() {
  const details = await saavn("playlist.getDetails", { listid: "1134548194" });
  const items = [details.songs, details.list, details.results].find((value) => Array.isArray(value) && value.length) ?? [];
  return items.map(songFrom).filter(Boolean).slice(0, 50);
}

const normalized = (value) => String(value ?? "").normalize("NFKD").replace(/\p{M}+/gu, "")
  .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const recordingTitle = (value) => normalized(value.replace(/\s*[([](?:feat\.?|ft\.?)[^\])]*[\])]|\s*\((?:single|album) version\)$/gi, ""));

async function resolveLibraryTrack(url, res) {
  const id = url.searchParams.get("id") ?? "";
  if (!/^[\w-]{3,32}$/.test(id)) return json(res, 400, { error: "A library catalog ID is required." });
  const result = await saavn("song.getDetails", { pids: id });
  const track = result?.[id] ? songFrom({ ...result[id], id }) : null;
  if (!track) return json(res, 404, { error: "No playable source was found for this track." });
  return json(res, 200, { stream: track.stream, duration: track.duration, preview: track.preview });
}

async function resolveChartTrack(url, res) {
  const id = (url.searchParams.get("id") ?? "").match(/^apple_(\d{3,16})$/)?.[1];
  const title = (url.searchParams.get("title") ?? "").trim().slice(0, 150);
  const artist = (url.searchParams.get("artist") ?? "").trim().slice(0, 150);
  const country = (url.searchParams.get("country") ?? "").match(/^(us|gb|in)$/)?.[0] ?? "us";
  const duration = Number(url.searchParams.get("duration")) || 0;
  if (!id || !title || !artist) return json(res, 400, { error: "A chart track is required." });
  const lead = artist.split(/,|\s&\s|\sfeat\.?\s/i)[0];
  const primary = normalized(lead);
  const target = recordingTitle(title);
  const tracks = await searchTracks(`${title} ${lead}`, "12").catch(() => []);
  const full = tracks.find((track) => !track.preview && recordingTitle(track.title) === target &&
    normalized(track.artist).includes(primary) && (!duration || !track.duration || Math.abs(track.duration - duration) <= 13));
  if (full) return json(res, 200, { stream: full.stream, duration: full.duration, preview: false });
  const provider = new URL("https://itunes.apple.com/lookup");
  provider.search = new URLSearchParams({ id, country });
  const response = await upstream(provider);
  const item = (await response.json()).results?.find((result) => String(result.trackId) === id);
  if (item?.previewUrl && /^https:\/\/(?:[\w-]+\.)*(?:apple\.com|mzstatic\.com)\//i.test(item.previewUrl)) {
    return json(res, 200, { stream: item.previewUrl, duration: 0, preview: true });
  }
  return json(res, 404, { error: "No playable source was found for this track." });
}

async function lyricsLookup(url, res) {
  const song = (url.searchParams.get("title") ?? "").trim().slice(0, 150);
  const artist = (url.searchParams.get("artist") ?? "").trim().slice(0, 150);
  if (!song || !artist) return json(res, 400, { error: "Song and artist are required." });
  const provider = new URL("https://lrclib.net/api/search");
  provider.search = new URLSearchParams({ track_name: song, artist_name: artist });
  const response = await upstream(provider, { "User-Agent": "Dhwani Web development player" });
  const matches = await response.json();
  if (!Array.isArray(matches)) return json(res, 200, {});
  const duration = Number(url.searchParams.get("duration")) || 0;
  const candidates = matches.filter((match) => match.syncedLyrics || match.plainLyrics);
  const match = candidates.sort((a, b) => {
    const score = (entry) => (entry.syncedLyrics ? 5 : 0) - (duration ? Math.abs(entry.duration - duration) : 0);
    return score(b) - score(a);
  })[0];
  return json(res, 200, { synced: match?.syncedLyrics, plain: match?.plainLyrics });
}

export function createRequestHandler() {
  const cachedCharts = new Map();
  let chartRefresh;

  function refreshCharts(force) {
    if (chartRefresh) return chartRefresh;
    const due = feeds.filter(([id]) => force || (cachedCharts.get(id)?.expires ?? 0) <= Date.now());
    if (!due.length) return Promise.resolve();
    chartRefresh = Promise.all(due.map(async ([id, title, description, source, load]) => {
      try {
        const tracks = await load();
        if (!tracks.length) throw new Error("Empty chart response");
        cachedCharts.set(id, {
          expires: Date.now() + CHART_TTL,
          chart: { id, title, description, source, tracks }
        });
      } catch (error) {
        console.warn(`Failed to refresh ${id}: ${error.message}`);
      }
    })).finally(() => { chartRefresh = undefined; });
    return chartRefresh;
  }

  return async (req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.setHeader("Allow", "GET, HEAD");
      return json(res, 405, { error: "Method not allowed." });
    }
    const url = new URL(req.url, "http://localhost");
    res.setHeader("X-Content-Type-Options", "nosniff");
    try {
      if (url.pathname === "/api/discover") {
        await refreshCharts(url.searchParams.get("refresh") === "1");
        const charts = feeds.flatMap(([id]) => cachedCharts.get(id)?.chart ?? []);
        return json(res, charts.length ? 200 : 503, {
          charts,
          unavailable: feeds.filter(([id]) => !cachedCharts.has(id)).map(([, title]) => title)
        });
      }
      if (url.pathname === "/api/youtube-match") return await youtubeMatch(url, res);
      if (url.pathname === "/api/resolve") return await resolveChartTrack(url, res);
      if (url.pathname === "/api/library-track") return await resolveLibraryTrack(url, res);
      if (url.pathname === "/api/search" || url.pathname === "/api/radio") {
        const chartTracks = [...cachedCharts.values()].flatMap(({ chart }) => chart.tracks);
        return await (url.pathname === "/api/search" ? catalogSearch : catalogRadio)(url, res, chartTracks);
      }
      if (url.pathname === "/api/lyrics") return await lyricsLookup(url, res);
      const asset = files.get(url.pathname);
      if (!asset) return json(res, 404, { error: "Page not found." });
      const body = await readFile(new URL(asset[0], import.meta.url));
      res.writeHead(200, { "Content-Type": asset[1], "Content-Length": body.length });
      res.end(req.method === "HEAD" ? undefined : body);
    } catch (error) {
      console.error(error.message);
      return json(res, 502, { error: "The music source is temporarily unavailable." });
    }
  };
}

export function createApp() {
  return createServer(createRequestHandler());
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 4173);
  const host = process.env.DHWANI_BIND ?? "127.0.0.1";
  createApp().listen(port, host, () => console.log(`Dhwani Web is running at http://${host}:${port}`));
}
