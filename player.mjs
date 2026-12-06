import { leadArtist, measureAudio, mergeCatalogResults, moodTag, rankRadio, searchRank, uniqueRecordings } from "./catalog-tools.mjs";
import { createYouTubePlayer, youtubeVideoId } from "./youtube-player.mjs";
import { featured } from "./catalog.mjs";
import { createSpectrum } from "./spectrum.mjs";
import { durationSummary, mountVinylLibrary } from "./vinyl-library.mjs";
import { artistsOf, getCollections, trackCount } from "./collections.mjs";
import { createLibrarySync } from "./library-sync.mjs";

const $ = (selector) => document.querySelector(selector);
const audio = $("#audio");
const shelf = $("#shelf");
const search = $("#search");
const recordDialog = $("#record-dialog");
const queueDialog = $("#queue-dialog");
const actionsDialog = $("#actions-dialog");
const playlistDialog = $("#playlist-dialog");
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const spectrum = createSpectrum(audio, $("#record-spectrum"), reduceMotion);
const previewBackups = new Map();
const embedded = createYouTubePlayer($("#youtube-dock"), {
  change(state) {
    if (!isEmbeddedTrack()) return;
    if (state === "error") {
      if (restoreNativePreview()) return;
      playFailed = true;
    } else if (state === "playing") {
      playFailed = false;
      const track = currentTrack();
      knownTracks.set(track.id, track);
    }
    updatePlaying();
    updateProgress();
  },
  progress: updateProgress,
  ended: () => { if (isEmbeddedTrack()) void stepPlayback(1, true); }
});
const knownTracks = new Map(featured.map((track) => [track.id, track]));
const localTrackAliases = new Map();
const DURATION = /_(320|160|96)(\.mp4(?:\?.*)?)$/;
const STORAGE = "dhwani-web-library-v1";
const PLAYLIST_VIEW = "dhwani-playlist-view";
const cabinetPositions = new Map();
let cabinet;
let queueCollection;
let playlistMode = "records";
try { if (localStorage.getItem(PLAYLIST_VIEW) === "tracks") playlistMode = "tracks"; } catch {}

function loadLibrary() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE));
    if (stored && Array.isArray(stored.liked) && Array.isArray(stored.playlists)) return stored;
  } catch {}
  return { liked: [], playlists: [] };
}

const library = loadLibrary();
let cloudLibrary;
let libraryUid;
const localTracks = [];
let currentView = "discover";
let searchResults = [];
let searchMessage = "";
let searchPage = 1;
let searchMore = false;
let searchQuery = "";
let loadingMoreSearch = false;
let searching = false;
let libraryFilter = "all";
let librarySort = "recent";
let localLoading = true;
let shuffle = false;
let repeat = 0;
let shuffleHistory = [];
let shuffleRemaining = [];
let shuffleCursor = 0;
let recordMode = "shelf";
let editingPlaylist;
let searchTimer;
let searchRequest;
let queue = [];
let queueIndex = -1;
let recordTrack;
let recordContext;
let menuTrack;
let playlistTracks = [];
let queueDragIndex;
let autoplay = false;
let radio;
const radioAnalysis = new Map();
try { autoplay = localStorage.getItem("dhwani-autoplay") === "true"; } catch {}
let networkCandidates = [];
let sourceIndex = 0;
let playFailed = false;
let lyricsRequest;
let lyricSeekListener;
let lyricButtons = [];
let highlightedLyric;
let toastTimer;
let toastOutput;
let dragging = null;
let ignoreShelfClickUntil = 0;
let charts = [];
let discoveryTracks = [];
let heroTrack;
let trendingChart;
let loadingDiscover = false;
let resolutionRequest;
let resumeListener;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS(svg.namespaceURI, "use");
  svg.classList.add("icon");
  svg.setAttribute("aria-hidden", "true");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

function iconButton(name, label, callback) {
  const control = element("button", "icon-button");
  control.type = "button";
  control.setAttribute("aria-label", label);
  control.title = label;
  control.append(icon(name));
  control.addEventListener("click", callback);
  return control;
}

function action(label, callback, glyph) {
  const button = element("button", "action-button");
  button.type = "button";
  if (glyph) button.append(icon(glyph));
  button.append(element("span", "", label));
  button.addEventListener("click", callback);
  return button;
}

function paintArt(container, track, eager = false) {
  const placeholder = icon("note");
  container.replaceChildren(placeholder);
  if (!track?.art) return;
  const image = element("img");
  image.alt = "";
  image.draggable = false;
  image.decoding = "async";
  if (!eager) image.loading = "lazy";
  image.addEventListener("load", () => placeholder.remove(), { once: true });
  image.addEventListener("error", () => image.remove(), { once: true });
  image.src = track.art;
  container.append(image);
}

function paintAtmosphere(container, track) {
  container.replaceChildren();
  if (!track?.art) return;
  const image = element("img");
  image.alt = "";
  image.decoding = "async";
  image.addEventListener("error", () => image.remove(), { once: true });
  image.src = track.art;
  container.append(image);
}

function animateIn(node) {
  if (reduceMotion.matches || !node.animate) return;
  node.getAnimations().filter((animation) => animation.id === "entrance").forEach((animation) => animation.cancel());
  const animation = node.animate([{ opacity: .55, translate: "0 8px" }, { opacity: 1, translate: "0 0" }],
    { duration: 420, easing: "cubic-bezier(.22, 1, .36, 1)" });
  animation.id = "entrance";
}

function artwork(track) {
  const node = element("span", "artwork");
  paintArt(node, track);
  return node;
}

function toast(message) {
  clearTimeout(toastTimer);
  if (toastOutput) toastOutput.textContent = "";
  toastOutput = [...document.querySelectorAll("dialog[open] .dialog-toast")].at(-1) ?? $("#toast");
  toastOutput.textContent = message;
  toastTimer = setTimeout(() => { toastOutput.textContent = ""; }, 3200);
}

function saveLibrary() {
  if (cloudLibrary?.update(library)) return;
  try {
    localStorage.setItem(STORAGE, JSON.stringify(library));
  } catch {
    toast("Browser storage is full or unavailable.");
  }
}

function snapshot(track) {
  const { id, title, artist, album, duration, art, preview, country, language, genre, mood, provider, externalUrl,
    favoriteKey, cloudSongId, sourceIds } = track;
  return { id, title, artist, album, duration, art, preview, country, language, genre, mood, provider, externalUrl,
    favoriteKey, cloudSongId, sourceIds, stream: track.local ? "" : track.stream, local: !!track.local };
}

function resolveTrack(track) {
  if (!track) return track;
  const known = knownTracks.get(track.id) ?? localTrackAliases.get(track.id);
  if (!known) return track;
  if (!track.cloudSongId && !track.favoriteKey && !track.sourceIds) return known;
  return { ...known, ...track, stream: known.stream || track.stream, preview: known.stream ? known.preview : track.preview,
    externalUrl: known.externalUrl || track.externalUrl, provider: known.provider || track.provider,
    sourceIds: { ...known.sourceIds, ...track.sourceIds } };
}

function liked(track) {
  return !!track && library.liked.some((item) => sameLibraryTrack(item, track));
}

function sameLibraryTrack(item, track) {
  return item.id === track.id || Boolean(item.cloudSongId && item.cloudSongId === track.cloudSongId);
}

function paintHeart(button, track) {
  const saved = liked(track);
  button.setAttribute("aria-pressed", String(saved));
  button.setAttribute("aria-label", saved ? "Remove from Liked Songs" : "Add to Liked Songs");
  button.title = saved ? "Remove from Liked Songs" : "Add to Liked Songs";
}

function toggleLike(track) {
  if (!track) return;
  const index = library.liked.findIndex((item) => sameLibraryTrack(item, track));
  if (index < 0) library.liked.unshift(snapshot(track));
  else library.liked.splice(index, 1);
  saveLibrary();
  paintHeart($("#feature-like"), heroTrack);
  paintHeart($("#current-like"), currentTrack());
  paintHeart($("#record-like"), recordTrack);
  if (currentView === "liked" || currentView === "library") renderView();
  else cabinet?.update();
  toast(index < 0 ? "Added to Liked Songs" : "Removed from Liked Songs");
}

function stamp(seconds) {
  const whole = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function trackRow(track, selectTrack, rank = 0) {
  const row = element("div", "track-row");
  row.dataset.track = track.id;
  const play = element("button", "track-play");
  play.type = "button";
  play.dataset.trackLabel = `${track.title} by ${track.artist}`;
  const image = element("span", "track-image-wrap");
  const overlay = element("span", "row-play-icon");
  overlay.append(icon("play"));
  image.append(artwork(track), overlay);
  const caption = element("span", "track-text");
  caption.append(element("strong", "", track.title), element("small", "", `${track.artist}${track.preview ? " · Preview" : youtubeVideoId(track) ? " · YouTube" : ""}`));
  play.append(image, caption);
  play.addEventListener("click", selectTrack);
  const album = element("span", "track-album", track.album || (track.local ? "Audio file" : "—"));
  const duration = element("span", "track-duration", track.duration ? stamp(track.duration) : "—");
  const options = iconButton("more", `Actions for ${track.title}`, () => openActions(track));
  if (rank) {
    row.classList.add("ranked");
    row.append(element("span", "track-rank", String(rank)));
  }
  row.append(play, album, duration, options);
  return row;
}

function renderTracks(container, tracks, emptyText, playContext = tracks, ranked = false, playlist) {
  const resolved = tracks.map(resolveTrack);
  const context = playContext === tracks ? resolved : playContext;
  container.replaceChildren(...resolved.map((track, index) => {
    const row = trackRow(track, () => playFrom(track, context, playlist, playlist ? index : undefined), ranked ? index + 1 : 0);
    if (playlist) row.dataset.collection = playlist;
    return row;
  }));
  container.classList.toggle("track-list", resolved.length > 0);
  if (!resolved.length && emptyText) container.append(element("p", "empty", emptyText));
  paintCurrentRows();
}

function makeCollectionButton(label, destination, glyph, grid = false, tracks = []) {
  const button = element("button", grid ? "library-card" : "collection-item");
  button.type = "button";
  button.dataset.view = destination;
  const mark = element("span", `playlist-symbol${glyph === "heart" ? " favorites" : ""}`);
  mark.append(icon(glyph));
  if (grid) {
    if (glyph !== "heart" && tracks.some((track) => track.art)) paintArt(mark, tracks.find((track) => track.art));
    const caption = element("span", "collection-copy");
    caption.append(element("strong", "", label), element("small", "", trackCount(tracks)));
    button.append(mark, caption);
  } else button.append(mark, element("span", "", label));
  return button;
}

function recordSleeve(jacket, className = "") {
  const sleeve = element("span", `record-sleeve ${className}`);
  const disc = element("span", "sleeve-disc");
  disc.setAttribute("aria-hidden", "true");
  disc.append(element("span", "sleeve-label"));
  jacket.classList.add("sleeve-jacket");
  jacket.setAttribute("aria-hidden", "true");
  sleeve.append(disc, jacket);
  return sleeve;
}

function playlistCover(name, id, tracks, index) {
  const card = element("button", "playlist-cover");
  card.type = "button";
  card.dataset.view = id;
  card.dataset.depth = "";
  card.style.setProperty("--order", Math.min(index, 7));
  const images = [...new Map(tracks.map(resolveTrack).filter((track) => track.art)
    .map((track) => [track.art, track])).values()].slice(0, 4);
  const jacket = element("span", `playlist-jacket cover-${images.length}${id === "liked" ? " liked-jacket" : ""}`);
  if (images.length) {
    jacket.append(...images.map(artwork));
    if (id === "liked") {
      const mark = element("span", "jacket-badge");
      mark.append(icon("heart"));
      jacket.append(mark);
    }
  } else jacket.append(icon(id === "liked" ? "heart" : "note"));
  const caption = element("span", "collection-copy");
  caption.append(element("strong", "", name), element("small", "", trackCount(tracks)));
  card.append(recordSleeve(jacket), caption);
  return card;
}

function renderPlaylistRack(content, playlists) {
  const wall = libraryFilter === "playlists";
  const rack = element("section", "playlist-rack");
  rack.setAttribute("aria-labelledby", "playlist-rack-title");
  const header = element("header", "section-heading playlist-rack-heading");
  const heading = element("h2", "", wall ? "Playlist Wall" : "Playlist Shelf");
  heading.id = "playlist-rack-title";
  header.append(heading);
  const cards = element("div", wall ? "playlist-wall" : "playlist-shelf");
  cards.id = "playlist-covers";
  cards.append(playlistCover("Liked Songs", "liked", library.liked, 0), ...playlists.map((list, index) =>
    playlistCover(list.name, list.id, list.tracks, index + 1)));
  if (!wall) {
    const controls = element("div", "shelf-controls");
    const previous = iconButton("left", "Previous playlists", () => scrollRecords(cards, -1));
    const next = iconButton("right", "Next playlists", () => scrollRecords(cards, 1));
    previous.setAttribute("aria-controls", cards.id);
    next.setAttribute("aria-controls", cards.id);
    controls.append(action("View record wall", () => $("#page-content [data-filter=playlists]").click()), previous, next);
    header.append(controls);
    cards.tabIndex = 0;
    cards.setAttribute("aria-label", "Scrollable playlist covers");
    cards.addEventListener("scroll", updatePlaylistControls, { passive: true });
  }
  rack.append(header, cards);
  content.append(rack);
  if (!wall) updatePlaylistControls();
}

function updatePlaylistControls() {
  const rack = $(".playlist-shelf");
  if (!rack) return;
  $("[aria-label='Previous playlists']").disabled = rack.scrollLeft < 2;
  $("[aria-label='Next playlists']").disabled = rack.scrollLeft + rack.clientWidth >= rack.scrollWidth - 2;
}

function renderCollections() {
  $("#playlists").replaceChildren(...library.playlists.map((list) =>
    makeCollectionButton(list.name, list.id, "note")));
}

function savedTracks() {
  return [...library.liked, ...library.playlists.flatMap((list) => list.tracks)].map(resolveTrack);
}

function knownCollection(id) {
  const type = id.startsWith("album:") ? "album" : "artist";
  return getCollections([...knownTracks.values(), ...savedTracks()], type)
    .find((group) => group.id === id || group.aliases?.has(id));
}

function collectionCard(group) {
  const node = makeCollectionButton(group.name, group.id, group.type === "artist" ? "person" : "disc", true, group.tracks);
  node.classList.add(group.type === "artist" ? "artist-card" : "album-card");
  return node;
}

function appendCollectionGrid(parent, label, cards) {
  if (!cards.length) return;
  if (label) parent.append(element("h2", "subheading", label));
  const grid = element("div", "library-grid");
  grid.append(...cards);
  parent.append(grid);
}

function chooseView(next, focusSearch = false) {
  const changed = next !== currentView;
  if (changed) window.scrollTo({ top: 0, behavior: "instant" });
  currentView = next;
  if (next !== "search") cancelSearch();
  renderView();
  if (changed) animateIn(next === "discover" ? $("#discover") : $("#secondary"));
  if (focusSearch) search.focus();
  else if (changed && next !== "search") (next === "discover" ? $("#main") : $("#page-title")).focus({ preventScroll: true });
}

function paintPageArt(track, type, glyph = "disc") {
  $("#page-heading").classList.toggle("has-art", !!type);
  $("#page-heading").classList.toggle("artist-heading", type === "Artist");
  $("#page-kicker").hidden = !type;
  $("#page-kicker").textContent = type || "";
  const art = $("#page-art");
  art.hidden = !type;
  art.replaceChildren();
  if (type && track?.art) paintArt(art, track, true);
  else if (type) art.append(icon(glyph));
  paintAtmosphere($("#page-atmosphere"), track);
}

function placeholderCards(count, className = "skeleton-grid") {
  const skeleton = element("div", className);
  skeleton.setAttribute("aria-hidden", "true");
  for (let index = 0; index < count; index++) skeleton.append(element("span", "skeleton"));
  return skeleton;
}

function renderSearch(content) {
  if (searching) return content.append(placeholderCards(5, "skeleton-rows"));
  if (!search.value.trim()) {
    const options = element("div", "suggestion-list");
    for (const artist of [...new Set(featured.flatMap(artistsOf))].slice(0, 6)) {
      options.append(action(artist, () => { search.value = artist; void performSearch(); }, "search"));
    }
    content.append(element("h2", "subheading", "Try a search"), options);
    appendCollectionGrid(content, "Browse charts", charts.map(chartCard));
    return;
  }
  const videos = searchResults.filter((track) => youtubeVideoId(track));
  const results = searchResults.filter((track) => !isAppleListing(track) || !videos.some((video) =>
    searchRank(video, `${track.title} by ${track.artist}`) >= 110 &&
    (!track.duration || !video.duration || Math.abs(track.duration - video.duration) <= 18)));
  if (results.length) {
    const tracks = element("div", "track-list search-tracks");
    const ordered = [...results].sort((a, b) =>
      searchRank(b, searchQuery) - searchRank(a, searchQuery) ||
      Number(Boolean(b.stream && !b.preview)) - Number(Boolean(a.stream && !a.preview)) ||
      Number(Boolean(youtubeVideoId(b))) - Number(Boolean(youtubeVideoId(a))));
    const playable = ordered.filter(hasSource);
    tracks.append(...ordered.map((track) => trackRow(track, () => playFrom(track, playable))));
    content.append(element("h2", "subheading", "Tracks"), tracks);
    paintCurrentRows();
  } else {
    content.append(element("p", "empty", "Try another song title, album, or artist."));
  }
  const tools = element("div", "search-result-tools");
  if (searchMore) {
    const more = action(loadingMoreSearch ? "Loading more tracks…" : "Load more tracks", () => void performSearch(true), "plus");
    more.id = "search-more";
    more.disabled = loadingMoreSearch;
    tools.append(more);
  }
  if (tools.childElementCount) content.append(tools);
  for (const [type, label] of [["artist", "Artists"], ["album", "Albums"]]) {
    appendCollectionGrid(content, label, getCollections(results.filter(hasSource), type).slice(0, 6).map(collectionCard));
  }

}

function renderLibrary(content) {
  const toolbar = element("div", "library-toolbar");
  const filters = element("div", "filter-list");
  filters.setAttribute("role", "group");
  filters.setAttribute("aria-label", "Filter your library");
  const choices = [["all", "All"], ["playlists", "Playlists"], ["albums", "Albums"], ["artists", "Artists"], ["files", "Audio files"]];
  for (const [value, label] of choices) {
    const filter = action(label, () => {
      libraryFilter = value;
      renderView();
      $("#page-content").querySelector(`[data-filter="${value}"]`)?.focus();
    });
    filter.dataset.filter = value;
    filter.setAttribute("aria-pressed", String(libraryFilter === value));
    filters.append(filter);
  }
  const sort = element("select", "library-sort");
  sort.setAttribute("aria-label", "Sort library");
  for (const [value, label] of [["recent", "Recently added"], ["name", "Name A–Z"]]) {
    const option = element("option", "", label);
    option.value = value;
    sort.append(option);
  }
  sort.value = librarySort;
  sort.addEventListener("change", () => {
    librarySort = sort.value;
    renderView();
    $("#page-content .library-sort").focus();
  });
  toolbar.append(filters, sort);
  content.append(toolbar);
  const order = (items, name) => librarySort === "name" ? [...items].sort((a, b) => name(a).localeCompare(name(b))) : items;
  const visible = (type) => libraryFilter === "all" || libraryFilter === type;
  if (visible("playlists")) {
    renderPlaylistRack(content, order([...library.playlists].reverse(), (list) => list.name));
  }
  const saved = [...library.liked, ...[...library.playlists].reverse().flatMap((playlist) => playlist.tracks)].map(resolveTrack);
  for (const [type, label] of [["album", "Albums"], ["artist", "Artists"]]) {
    if (!visible(label.toLowerCase())) continue;
    const groups = order(getCollections(saved, type), (group) => group.name);
    appendCollectionGrid(content, label, groups.map(collectionCard));
    if (!groups.length && libraryFilter !== "all") content.append(element("p", "empty", `Like tracks or add them to a playlist to see ${label.toLowerCase()} here.`));
  }
  if (visible("files")) {
    const filesHeader = element("header", "section-heading");
    filesHeader.append(element("h2", "", "Audio files"), action("Add files", () => $("#files").click(), "file"));
    const files = element("div");
    content.append(filesHeader, files);
    if (localLoading) files.append(placeholderCards(3, "skeleton-rows"));
    else renderTracks(files, order([...localTracks].reverse(), (track) => track.title), "Add music from this device to play it in Dhwani.");
  }
}

function collectionPlayback(id) {
  const track = currentTrack();
  const owns = queueCollection === id;
  const status = !track ? "Ready to play"
    : resolutionRequest ? "Finding audio…"
    : playFailed ? "Playback error"
    : playbackEnded() ? "Finished"
    : isEmbeddedTrack()
      ? ({ playing: "Playing", buffering: "Buffering", loading: "Finding audio…" }[embedded.state] ?? "Paused")
      : audio.paused ? "Paused" : audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA ? "Buffering" : "Playing";
  return {
    id: track?.id, owns, status, time: playbackTime(),
    duration: playbackDuration(),
    volume: audio.muted ? 0 : audio.volume,
    repeat: $("#record-repeat").getAttribute("aria-label"),
    hasNext: !$("#next").disabled
  };
}

function enqueueTrack(track, next = false) {
  track = resolveTrack(track);
  if (!hasSource(track)) return toast("Add this audio file again to play it.");
  if (next && !currentTrack()) {
    queue.unshift(track);
    resetShuffle(0);
    void setQueueIndex(0);
    return;
  }
  const position = next ? queueIndex + 1 : queue.length;
  queue.splice(position, 0, track);
  if (shuffle && next) {
    const shift = (index) => index >= position ? index + 1 : index;
    shuffleRemaining = [position, ...shuffleHistory.slice(shuffleCursor + 1).map(shift), ...shuffleRemaining.map(shift)];
    shuffleHistory = shuffleHistory.slice(0, shuffleCursor + 1).map(shift);
  } else if (shuffle) shuffleRemaining.push(position);
  updateTransport();
  if (queueDialog.open) renderQueue();
  toast(next ? "Added to play next" : "Added to queue");
}

function renderPlaylist(title, detail, actions, content) {
  const id = currentView;
  const list = library.playlists.find((item) => item.id === id);
  const isLiked = id === "liked";
  const tracks = (isLiked ? library.liked : list?.tracks ?? []).map(resolveTrack);
  $("#page-heading").classList.add("playlist-heading");
  title.textContent = isLiked ? "Liked Songs" : list?.name ?? "Playlist";
  detail.textContent = `${trackCount(tracks)} · ${durationSummary(tracks)}`;
  paintPageArt(tracks.find((track) => track.art), "Playlist", isLiked ? "heart" : "note");

  const availablePositions = tracks.flatMap((track, index) => hasSource(track) ? [index] : []);
  if (availablePositions.length) {
    actions.append(action("Play collection", () => {
      setShuffle(false);
      playFrom(tracks[availablePositions[0]], tracks, id, availablePositions[0], true);
    }, "play"), action("Shuffle collection", () => {
      const index = availablePositions[Math.floor(Math.random() * availablePositions.length)];
      setShuffle(true);
      playFrom(tracks[index], tracks, id, index, true);
    }, "shuffle"));
  }
  if (list) actions.append(action("Rename playlist", () => openPlaylistForm(undefined, list), "edit"));
  const modes = element("div", "playlist-modes");
  modes.setAttribute("role", "group");
  modes.setAttribute("aria-label", "Playlist view");
  for (const [mode, label, glyph] of [["records", "Records", "disc"], ["tracks", "Tracks", "queue"]]) {
    const button = action(label, () => {
      if (playlistMode === mode) return;
      playlistMode = mode;
      try { localStorage.setItem(PLAYLIST_VIEW, mode); } catch {}
      renderView();
      $(`[data-playlist-mode="${mode}"]`)?.focus({ preventScroll: true });
    }, glyph);
    button.dataset.playlistMode = mode;
    button.setAttribute("aria-pressed", String(playlistMode === mode));
    modes.append(button);
  }
  actions.append(modes);

  if (!cabinetPositions.has(id)) {
    if (cabinetPositions.size >= 24) cabinetPositions.delete(cabinetPositions.keys().next().value);
    cabinetPositions.set(id, {});
  }
  const position = cabinetPositions.get(id);
  if (playlistMode === "tracks") {
    const table = element("div", "playlist-table");
    content.append(table);
    renderTracks(table, tracks, "Save tracks from Discover or Search to fill this collection.", tracks, false, id);
    return;
  }

  cabinet = mountVinylLibrary(content, tracks, position, {
    state: () => collectionPlayback(id),
    play: (index) => playFrom(tracks[index], tracks, id, index),
    enqueue: enqueueTrack,
    available: (track) => hasSource(resolveTrack(track)),
    liked, toggleLike, options: openActions,
    step: stepPlayback, repeat: cycleRepeat,
    seek: seekPlayback,
    volume: setVolume
  }, reduceMotion, icon);
}

function renderView() {
  cabinet?.destroy();
  cabinet = undefined;
  $("#page-heading").classList.remove("playlist-heading");
  const isDiscover = currentView === "discover";
  $("#discover").hidden = !isDiscover;
  $("#secondary").hidden = isDiscover;
  $("#library-account").hidden = currentView !== "library";
  document.querySelectorAll("[data-view]").forEach((button) => {
    const current = button.dataset.view === currentView ||
      (button.dataset.view === "library" && (currentView === "liked" || currentView.startsWith("list-")));
    if (current && !button.classList.contains("brand")) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  const path = $("#path");
  path.hidden = !isDiscover;
  $("#search-form").classList.toggle("wide", !isDiscover);
  if (isDiscover) {
    updateShelfControls();
    return;
  }
  const title = $("#page-title");
  title.tabIndex = -1;
  const detail = $("#page-detail");
  const actions = $("#page-actions");
  const content = $("#page-content");
  actions.replaceChildren();
  content.replaceChildren();
  content.classList.remove("track-list");
  content.removeAttribute("aria-busy");
  detail.textContent = "";
  paintPageArt();
  if (currentView.startsWith("chart-")) {
    const chart = charts.find((item) => `chart-${item.id}` === currentView);
    title.textContent = chart?.title ?? "Charts";
    if (!chart) return renderTracks(content, [], "This chart is temporarily unavailable.");
    detail.textContent = chartCaption(chart, true);
    paintPageArt(chart.tracks[0], "Chart");
    actions.append(action("Play chart", () => playFrom(chart.tracks[0], chart.tracks), "play"));
    renderTracks(content, chart.tracks, undefined, chart.tracks, chart.id !== "new");
    return;
  }
  if (currentView === "search") {
    title.textContent = "Search";
    detail.textContent = searchMessage;
    content.setAttribute("aria-busy", String(searching));
    renderSearch(content);
    return;
  }
  if (currentView === "library") {
    title.textContent = "Your Library";
    actions.append(action("Create playlist", () => openPlaylistForm(), "plus"));
    renderLibrary(content);
    return;
  }
  if (currentView.startsWith("album:") || currentView.startsWith("artist:")) {
    const group = knownCollection(currentView);
    title.textContent = group?.name ?? "Collection";
    if (!group) return renderTracks(content, [], "No tracks are available for this collection.");
    const artistPage = group.type === "artist";
    detail.textContent = artistPage ? trackCount(group.tracks) : `${group.tracks[0].artist} · ${trackCount(group.tracks)}`;
    paintPageArt(group.tracks.find((track) => track.art), artistPage ? "Artist" : "Album", artistPage ? "person" : "disc");
    actions.append(action("Play", () => playFrom(group.tracks[0], group.tracks), "play"));
    if (!artistPage) {
      const artist = getCollections(group.tracks, "artist")[0];
      if (artist) {
        actions.append(action("View artist", () => chooseView(artist.id), "person"));
      }
    } else {
      const groupIds = new Set(group.tracks.map((track) => track.id));
      const popular = [...new Map(charts.flatMap((chart) => chart.tracks.slice(0, 10))
        .filter((track) => groupIds.has(track.id)).map((track) => [track.id, track])).values()];
      if (popular.length) {
        const popularList = element("div");
        content.append(element("h2", "subheading", "Popular in charts"), popularList);
        renderTracks(popularList, popular, undefined, popular, true);
      }
      appendCollectionGrid(content, "Albums & releases", getCollections(group.tracks, "album").map(collectionCard));
    }
    content.append(element("h2", "subheading", artistPage ? "Available tracks" : "Tracks"));
    const list = element("div");
    content.append(list);
    renderTracks(list, group.tracks, undefined, group.tracks, true);
    return;
  }
  renderPlaylist(title, detail, actions, content);
}

function buildShelf() {
  const context = discoveryTracks;
  shelf.replaceChildren(...context.map((track, index) => {
    const button = element("button", "shelf-card");
    button.dataset.depth = "";
    button.style.setProperty("--order", Math.min(index, 7));
    button.setAttribute("aria-label", `Pull ${track.album || track.title} from the shelf`);
    const affordance = element("span", "shelf-play");
    affordance.append(icon("disc"));
    const cover = element("span", "artwork");
    paintArt(cover, track, index < 6);
    const sleeve = recordSleeve(cover, "shelf-art");
    sleeve.append(affordance);
    button.append(sleeve, element("strong", "", track.album || track.title), element("small", "", track.artist));
    button.addEventListener("click", () => {
      if (performance.now() >= ignoreShelfClickUntil) openRecord(resolveTrack(track), context);
    });
    return button;
  }));
}

function shuffled(items) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const choice = Math.floor(Math.random() * (index + 1));
    [result[index], result[choice]] = [result[choice], result[index]];
  }
  return result;
}

function mixDiscovery(sourceCharts) {
  if (!sourceCharts.length) return shuffled(featured);
  const unique = new Map();
  const stacks = sourceCharts.map(({ tracks }) => shuffled(tracks.slice(0, 18)));
  const trackKey = (track) => track.title.normalize("NFKC").toLowerCase().trim();
  for (let index = 0; index < 18 && unique.size < 16; index += 1) {
    for (const stack of stacks) {
      const track = stack[index];
      if (!track || unique.has(trackKey(track))) continue;
      unique.set(trackKey(track), track);
      if (unique.size === 16) break;
    }
  }
  return shuffled([...unique.values()]);
}

function paintHero() {
  const track = heroTrack;
  $("#feature").hidden = !track;
  if (!track) return;
  $("#feature-title").textContent = track.title;
  $("#feature-title").classList.toggle("long-title", track.title.length > 24);
  const album = track.album !== track.title ? track.album : "";
  $("#feature-artist").textContent = [track.artist, album].filter(Boolean).join(" · ");
  paintAtmosphere($("#feature-bg"), track);
  paintArt($("#feature-cover"), track, true);
  paintAtmosphere($("#feature-label"), track);
  animateIn($(".feature-copy"));
  animateIn($("#feature-cover"));
  paintHeart($("#feature-like"), track);
  updatePlaying();
}

function chartCaption(chart, includeDescription = false) {
  const indiaSuperhits = chart.id === "india";
  const description = indiaSuperhits ? "Top tracks in India" : chart.description;
  const count = trackCount(chart.tracks);
  const source = indiaSuperhits ? "" : chart.source;
  return (includeDescription ? [description, source, count] : [count, source]).filter(Boolean).join(" · ");
}

function chartCard(chart, index = 0) {
  const button = element("button", `chart-card chart-${chart.id}`);
  button.type = "button";
  button.dataset.view = `chart-${chart.id}`;
  button.style.setProperty("--order", index);
  const art = element("span", "artwork");
  paintArt(art, chart.tracks.find((track) => track.art), true);
  const body = element("span", "chart-card-copy");
  body.append(element("strong", "", chart.title), element("small", "", chartCaption(chart)));
  button.append(art, body, icon("right"));
  return button;
}

function paintDiscover(unavailable = []) {
  const prior = heroTrack?.id;
  discoveryTracks = mixDiscovery(charts);
  heroTrack = discoveryTracks.find((track) => track.art && track.id !== prior) ?? discoveryTracks[0];
  if (heroTrack && heroTrack !== discoveryTracks[0]) {
    discoveryTracks = [heroTrack, ...discoveryTracks.filter((track) => track.id !== heroTrack.id)];
  }
  $("#charts-grid").replaceChildren(...charts.map(chartCard));
  const status = $("#discover-status");
  status.hidden = charts.length > 0 && unavailable.length === 0;
  status.textContent = charts.length ? `Temporarily unavailable: ${unavailable.join(", ")}.`
    : "Live charts are temporarily unavailable. Showing picks from Dhwani’s catalog.";
  paintHero();
  buildShelf();
  shelf.scrollLeft = 0;
  updateShelfControls();
  trendingChart = charts.find(({ id }) => id === "global") ?? charts.find(({ id }) => id !== "new");
  $("#trending-section").hidden = !trendingChart;
  if (trendingChart) {
    renderTracks($("#featured"), trendingChart.tracks.slice(0, 8), undefined, trendingChart.tracks, true);
  }
}

async function loadDiscover(refresh = false) {
  if (loadingDiscover) return;
  loadingDiscover = true;
  const button = $("#refresh-discover");
  button.disabled = true;
  $("#charts-grid").setAttribute("aria-busy", "true");
  if (!charts.length) $("#charts-grid").replaceChildren(...placeholderCards(5, "chart-placeholder").children);
  try {
    const response = await fetch(`./api/discover${refresh ? "?refresh=1" : ""}`, {
      signal: AbortSignal.timeout(24000)
    });
    if (!response.ok) throw new Error("Charts unavailable");
    const result = await response.json();
    charts = result.charts.filter((chart) => chart.tracks.length);
    for (const chart of charts) for (const track of chart.tracks) {
      if (!knownTracks.has(track.id)) knownTracks.set(track.id, track);
    }
    paintDiscover(result.unavailable);
  } catch {
    if (charts.length) toast("The latest charts couldn’t be fetched.");
    else {
      $("#charts-grid").replaceChildren();
      $("#discover-status").hidden = false;
      $("#discover-status").textContent = "Live charts are temporarily unavailable.";
    }
  } finally {
    button.disabled = false;
    loadingDiscover = false;
    $("#charts-grid").removeAttribute("aria-busy");
  }
}

function scrollRecords(rack, direction) {
  const card = rack.firstElementChild;
  if (!card) return;
  const gap = parseFloat(getComputedStyle(rack).columnGap) || 0;
  rack.scrollBy({ left: direction * (card.offsetWidth + gap) * 2, behavior: reduceMotion.matches ? "instant" : "smooth" });
}

function updateShelfControls() {
  $("#shelf-prev").disabled = shelf.scrollLeft < 2;
  $("#shelf-next").disabled = shelf.scrollLeft + shelf.clientWidth >= shelf.scrollWidth - 2;
}

function cancelSearch() {
  clearTimeout(searchTimer);
  searchRequest?.abort();
  searching = false;
  loadingMoreSearch = false;
}

async function performSearch(more = false) {
  const query = search.value.trim();
  if (more && (loadingMoreSearch || query !== searchQuery || !searchMore)) return;
  cancelSearch();
  if (currentView !== "search") chooseView("search");
  if (!more) {
    searchQuery = query;
    searchPage = 1;
    searchMore = false;
    searchResults = [];
  }
  if (!query) {
    searchMessage = "Search for a song, artist, or album.";
    renderView();
    return;
  }
  searching = !more;
  loadingMoreSearch = more;
  if (!more) searchMessage = `Searching for “${query}”…`;
  renderView();
  const controller = new AbortController();
  searchRequest = controller;
  const page = more ? searchPage + 1 : 1;
  const fromLibrary = [...featured, ...savedTracks(), ...localTracks, ...charts.flatMap((chart) => chart.tracks)]
    .filter((track) => searchRank(track, query) > 0);
  try {
    const response = await fetch(`./api/search?${new URLSearchParams({ q: query, page })}`, { signal: controller.signal });
    if (!response.ok) throw new Error("Catalog unavailable");
    const results = await response.json();
    if (controller.signal.aborted || currentView !== "search") return;
    for (const track of results) {
      if (!track.externalUrl && (track.stream || !knownTracks.get(track.id)?.stream)) knownTracks.set(track.id, track);
    }
    const previous = searchResults.length;
    searchResults = mergeCatalogResults([...searchResults, ...results, ...fromLibrary])
      .sort((a, b) => searchRank(b, query) - searchRank(a, query));
    searchPage = page;
    searchMore = page < 10 && response.headers.get("X-Dhwani-More") === "true";
    searchMessage = searchResults.length ? `${searchResults.length} results for “${query}”` : `No tracks found for “${query}”.`;
    if (more && searchResults.length === previous) searchMessage += " This page had no additional matches.";
    if (response.headers.get("X-Dhwani-Partial") === "true") searchMessage += " The streaming catalog is temporarily unavailable.";
  } catch {
    if (controller.signal.aborted || currentView !== "search") return;
    if (!more) searchResults = uniqueRecordings(fromLibrary).sort((a, b) => searchRank(b, query) - searchRank(a, query));
    searchMessage = more ? "Couldn’t load more tracks. Try again." : searchResults.length
      ? "The online catalog is temporarily unavailable. Showing matches already in Dhwani."
      : "The online catalog is temporarily unavailable. Try again in a moment.";
  }
  searching = false;
  loadingMoreSearch = false;
  renderView();
  if (more) ($("#search-more") ?? $("#page-title")).focus({ preventScroll: true });
}

function currentTrack() {
  return queue[queueIndex];
}

function isEmbeddedTrack() {
  const track = currentTrack();
  return !!youtubeVideoId(track) && !track.stream;
}

function playbackTime() {
  return isEmbeddedTrack() ? embedded.time : audio.currentTime;
}

function playbackDuration() {
  return isEmbeddedTrack() ? embedded.duration : Number.isFinite(audio.duration) ? audio.duration : 0;
}

function playbackEnded() {
  return isEmbeddedTrack() ? embedded.state === "ended" : audio.ended;
}

function playbackActive() {
  return isEmbeddedTrack() ? ["playing", "buffering"].includes(embedded.state) : !audio.paused && !audio.ended;
}

function seekPlayback(time) {
  if (!playbackDuration()) return;
  if (isEmbeddedTrack()) embedded.seek(time);
  else audio.currentTime = time;
}

function resumePlayback() {
  if (!isEmbeddedTrack()) return playAudio();
  if (embedded.state === "idle" || embedded.state === "error") {
    playFailed = false;
    embedded.load(currentTrack());
  } else embedded.play();
}

function pausePlayback() {
  if (isEmbeddedTrack()) embedded.pause();
  else audio.pause();
}

function isAppleListing(track) {
  return !!track?.externalUrl && /^apple_\d+$/.test(track.id);
}

async function findYouTubeMatch(track, signal) {
  if (track.local || !track.title || !track.artist) return null;
  const video = track.sourceIds?.ytmusic;
  if (/^[\w-]{11}$/.test(video ?? "")) {
    return { provider: "YouTube Music", externalUrl: `https://music.youtube.com/watch?v=${video}` };
  }
  const { title, artist, duration = 0 } = track;
  const response = await fetch(`./api/youtube-match?${new URLSearchParams({ title, artist, duration })}`, { signal })
    .catch(() => null);
  if (!response?.ok) return null;
  const match = await response.json().catch(() => null);
  return youtubeVideoId(match) ? match : null;
}

function streamCandidates(track) {
  if (!track.stream) return [];
  const match = track.stream.match(DURATION);
  if (!match) return [track.stream];
  const cap = Math.min(Number(match[1]), navigator.connection?.saveData ? 96 : 320);
  return [320, 160, 96].filter((bitrate) => bitrate <= cap).map((bitrate) =>
    track.stream.replace(DURATION, `_${bitrate}$2`));
}

function hasSource(track) {
  return track?.stream || track?.country || youtubeVideoId(track) || isAppleListing(track) ||
    Boolean(!track?.local && track?.cloudSongId);
}

function playFrom(track, context, playlist, position, restart = false) {
  track = resolveTrack(track);
  if (!track) return;
  if (!restart && currentTrack()?.id === track.id &&
    (!playlist || playlist === queueCollection)) {
    togglePlayback();
    return;
  }
  if (!hasSource(track)) return toast(track.local ? "Add this audio file again to play it." : "No playable source is available.");
  const candidates = context?.map(resolveTrack) ?? [];
  queue = candidates.some((item) => item.id === track.id) ? candidates : [track];
  queueCollection = playlist;
  resetRadio();
  const index = queue[position]?.id === track.id ? position : queue.findIndex((item) => item.id === track.id);
  resetShuffle(index);
  setQueueIndex(index);
}

async function setQueueIndex(index, onlyFallback = false) {
  let track = resolveTrack(queue[index]);
  if (!hasSource(track)) return;
  resolutionRequest?.abort();
  resolutionRequest = undefined;
  resumeListener?.abort();
  lyricSeekListener?.abort();
  spectrum.stop();
  embedded.stop();
  queueIndex = index;
  queue[index] = track;
  sourceIndex = 0;
  playFailed = false;
  networkCandidates = [];
  if (onlyFallback || !track.stream) {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
  }
  if (onlyFallback || (!track.stream && !youtubeVideoId(track))) {
    const controller = new AbortController();
    resolutionRequest = controller;
    updatePlayer();
    let source;
    if (!onlyFallback && track.sourceIds?.saavn) {
      const params = new URLSearchParams({ id: track.sourceIds.saavn });
      const response = await fetch(`./api/library-track?${params}`, { signal: controller.signal }).catch(() => null);
      if (response?.ok) source = await response.json().catch(() => null);
    }
    if (!onlyFallback && !source?.stream && track.country) {
      const { id, title, artist, country, duration = 0 } = track;
      const params = new URLSearchParams({ id, title, artist, country, duration });
      const response = await fetch(`./api/resolve?${params}`, { signal: controller.signal }).catch(() => null);
      if (response?.ok) source = await response.json().catch(() => null);
    }
    if (controller.signal.aborted) return;
    if (!source?.stream || source.preview) {
      const match = await findYouTubeMatch(track, controller.signal);
      if (match) {
        if (source?.stream && source.preview) {
          if (previewBackups.size >= 32) previewBackups.delete(previewBackups.keys().next().value);
          previewBackups.set(track.id, source);
        }
        source = {
          stream: "", provider: match.provider, externalUrl: match.externalUrl, duration: match.duration || track.duration,
          preview: false
        };
      }
    }
    if (controller.signal.aborted) return;
    resolutionRequest = undefined;
    if (!source) {
      playFailed = true;
      updatePlayer();
      toast("Dhwani couldn’t find a playable source for this recording.");
      return;
    }
    track = { ...track, ...source };
    if (!youtubeVideoId(track)) knownTracks.set(track.id, track);
    queue[index] = track;
    if (recordTrack?.id === track.id) {
      const reloadLyrics = track.preview && $("#lyrics").open;
      recordTrack = track;
      if (reloadLyrics) {
        lyricsRequest?.abort();
        lyricButtons = [];
        highlightedLyric = undefined;
        $("#lyrics-lines").replaceChildren();
        void loadLyrics();
      }
    }
    if (track.preview) toast("Playing a preview. Full track unavailable.");
  }
  if (isEmbeddedTrack()) {
    embedded.setVolume(audio.volume, audio.muted);
    embedded.load(track);
  } else {
    networkCandidates = streamCandidates(track);
    startSource();
  }
  updatePlayer();
  updateMediaSession(track);
  if (queueDialog.open) renderQueue();
  if (autoplay && !repeat && upcomingIndices().length < 3) void loadRadioTracks();
}

function restoreNativePreview() {
  const current = currentTrack();
  const preview = previewBackups.get(current.id);
  if (!preview) return false;
  previewBackups.delete(current.id);
  embedded.stop();
  const track = { ...current, ...preview, provider: undefined, externalUrl: undefined };
  queue[queueIndex] = track;
  knownTracks.set(track.id, track);
  networkCandidates = streamCandidates(track);
  sourceIndex = 0;
  playFailed = false;
  startSource();
  updatePlayer();
  updateMediaSession(track);
  toast("YouTube playback is restricted. Playing the available preview.");
  return true;
}

function startSource(resumeAt = 0) {
  audio.src = networkCandidates[sourceIndex];
  const expected = audio.src;
  resumeListener?.abort();
  if (resumeAt > 0) {
    resumeListener = new AbortController();
    audio.addEventListener("loadedmetadata", () => {
      if (audio.src === expected && Number.isFinite(audio.duration)) audio.currentTime = Math.min(resumeAt, audio.duration);
    }, { once: true, signal: resumeListener.signal });
  }
  playAudio(expected);
}

function playAudio(expected = audio.src) {
  audio.play().catch((error) => {
    if (audio.src !== expected || error.name === "AbortError") return;
    if (error.name === "NotAllowedError") toast("Press Play to start listening.");
  });
}

function togglePlayback() {
  if (!currentTrack()) {
    const first = queue.findIndex((track) => hasSource(resolveTrack(track)));
    if (first >= 0) {
      if (shuffle) resetShuffle(first);
      void setQueueIndex(first);
    }
    return;
  }
  if (resolutionRequest) return;
  if (playbackActive()) pausePlayback();
  else if (playFailed && !isEmbeddedTrack()) void setQueueIndex(queueIndex);
  else resumePlayback();
}

function resetShuffle(index) {
  shuffleHistory = index >= 0 ? [index] : [];
  shuffleCursor = 0;
  shuffleRemaining = shuffled(queue.flatMap((track, position) =>
    position !== index && hasSource(resolveTrack(track)) ? [position] : []));
}

function shuffledStep(direction) {
  if (direction < 0) return shuffleCursor > 0 ? shuffleHistory[--shuffleCursor] : undefined;
  if (shuffleCursor + 1 < shuffleHistory.length) {
    shuffleCursor += 1;
    return shuffleHistory[shuffleCursor];
  }
  if (!shuffleRemaining.length && repeat === 1) {
    resetShuffle(queueIndex);
    if (!shuffleRemaining.length) return queueIndex;
  }
  const index = shuffleRemaining.shift();
  if (index != null) {
    shuffleHistory.push(index);
    shuffleCursor = shuffleHistory.length - 1;
  }
  return index;
}

function queueStep(direction, ended = false) {
  if (ended && repeat === 2) {
    seekPlayback(0);
    resumePlayback();
    return true;
  }
  if (direction < 0 && playbackTime() > 3) {
    seekPlayback(0);
    return true;
  }
  if (shuffle) {
    const index = shuffledStep(direction);
    if (index == null) return false;
    void setQueueIndex(index);
    return true;
  }
  for (let offset = 1; offset <= queue.length; offset += 1) {
    let index = queueIndex + offset * direction;
    if (index < 0 || index >= queue.length) {
      if (repeat !== 1) return false;
      index = (index + queue.length) % queue.length;
    }
    if (!hasSource(resolveTrack(queue[index]))) continue;
    void setQueueIndex(index);
    return true;
  }
  return false;
}

async function stepPlayback(direction, ended = false) {
  if (queueStep(direction, ended) || direction < 0 || !autoplay || repeat || !currentTrack()) return;
  const current = currentTrack();
  const position = queueIndex;
  const before = queue;
  await loadRadioTracks();
  const stillWaiting = () => autoplay && !repeat && queue === before && queueIndex === position &&
    currentTrack() === current && (!ended || playbackEnded());
  if (!stillWaiting()) return;
  if (radio?.exhausted && radio.seed.id !== current.id && !upcomingIndices().length) {
    resetRadio(current);
    await loadRadioTracks();
  }
  if (stillWaiting()) queueStep(1);
}

function syncSpectrum() {
  spectrum.sync(!isEmbeddedTrack() && recordDialog.open && recordMode === "playing" &&
    !queueDialog.open && !actionsDialog.open && !playlistDialog.open);
}

function updateTransport() {
  const track = currentTrack();
  const hasNext = upcomingIndices().some((position) => hasSource(resolveTrack(queue[position]))) ||
    (autoplay && !repeat && !radio?.exhausted);
  $("#play").disabled = !queue.length || !!resolutionRequest;
  $("#record-toggle").disabled = !track || !!resolutionRequest;
  for (const id of ["#prev", "#record-prev"]) $(id).disabled = !track;
  for (const id of ["#next", "#record-next"]) $(id).disabled = !track || (!hasNext && repeat !== 1);
  $("#record-shuffle").setAttribute("aria-pressed", String(shuffle));
  const repeatLabel = ["Repeat off", "Repeat all", "Repeat one"][repeat];
  $("#record-repeat").setAttribute("aria-pressed", String(repeat > 0));
  $("#record-repeat").setAttribute("aria-label", repeatLabel);
  $("#record-repeat").dataset.repeat = repeat;
  $("#record-repeat").title = repeatLabel;
  cabinet?.update();
}

function renderRange(input, value) {
  input.value = value;
  input.style.setProperty("--progress", `${100 * Number(input.value) / Number(input.max)}%`);
}

function updatePlayer() {
  const track = currentTrack();
  $("#current-title").textContent = track?.title ?? "Choose a track";
  $("#current-artist").textContent = track ? `${track.artist}${track.preview ? " · Preview" : isEmbeddedTrack() ? " · YouTube" : ""}` : "Dhwani Web";
  paintArt($("#current-art"), track, true);
  paintHeart($("#current-like"), track);
  $("#current-open").setAttribute("aria-label", track ? `Open Now Playing: ${track.title} by ${track.artist}` : "Open Now Playing");
  for (const node of [$("#current-open"), $("#current-like")]) node.disabled = !track;
  updateTransport();
  if (recordDialog.open && recordMode === "playing" && track && track.id !== recordTrack?.id) paintRecord(track, true);
  updateProgress();
  updatePlaying();
}

function paintCurrentRows() {
  const id = currentTrack()?.id;
  for (const row of document.querySelectorAll(".track-row")) {
    const ownsCollection = !row.dataset.collection || row.dataset.collection === queueCollection;
    const match = row.dataset.queuePosition == null
      ? ownsCollection && row.dataset.track === id
      : Number(row.dataset.queuePosition) === queueIndex;
    const playing = match && playbackActive();
    row.classList.toggle("is-current", match);
    row.querySelector(".row-play-icon use").setAttribute("href", playing ? "#i-pause" : "#i-play");
    const control = row.querySelector(".track-play");
    control.setAttribute("aria-label", `${playing ? "Pause" : "Play"} ${control.dataset.trackLabel}`);
  }
}

function updatePlaying() {
  const playing = playbackActive();
  for (const button of document.querySelectorAll("[data-youtube-reveal]")) button.hidden = !isEmbeddedTrack();
  for (const control of [$("#play"), $("#record-toggle")]) {
    control.querySelector("use").setAttribute("href", playing ? "#i-pause" : "#i-play");
    control.setAttribute("aria-label", playing ? "Pause" : "Play");
  }
  const heroPlaying = playing && currentTrack()?.id === heroTrack?.id;
  $("#feature").classList.toggle("playing", heroPlaying);
  const heroLoading = resolutionRequest && currentTrack()?.id === heroTrack?.id;
  $("#feature-play").disabled = !!heroLoading;
  $("#feature-play").replaceChildren(icon(heroPlaying ? "pause" : "play"),
    document.createTextNode(heroLoading ? "Finding audio…" : heroPlaying ? "Pause" : resolveTrack(heroTrack)?.preview ? "Play preview" : "Play track"));
  if (recordTrack) {
    const recordPlaying = playing && currentTrack()?.id === recordTrack.id;
    $("#deck").classList.toggle("playing", recordPlaying);
    const recordLoading = resolutionRequest && currentTrack()?.id === recordTrack.id;
    $("#record-play").disabled = !!recordLoading;
    $("#record-play").replaceChildren(icon(recordPlaying ? "pause" : "play"),
      element("span", "", recordLoading ? "Finding audio…" : recordPlaying ? "Pause" : recordTrack.preview ? "Play preview" : "Play track"));
  }
  paintCurrentRows();
  cabinet?.update();
  syncSpectrum();
}

function updateProgress() {
  const availableDuration = playbackDuration();
  const duration = availableDuration || currentTrack()?.duration || 0;
  const time = Number.isFinite(playbackTime()) ? playbackTime() : 0;
  for (const prefix of ["", "record-"]) {
    const seek = $(`#${prefix}seek`);
    seek.max = duration || 1;
    renderRange(seek, time);
    seek.disabled = availableDuration <= 0;
    $(`#${prefix}elapsed`).textContent = stamp(time);
    $(`#${prefix}duration`).textContent = stamp(duration);
  }
  highlightLyrics();
  cabinet?.update();
}

function updateMediaSession(track) {
  if (!("mediaSession" in navigator) || !("MediaMetadata" in window)) return;
  navigator.mediaSession.metadata = track ? new MediaMetadata({
    title: track.title, artist: track.artist, album: track.album, artwork: track.art ? [{ src: track.art }] : []
  }) : null;
  for (const [event, callback] of Object.entries({
    play: resumePlayback, pause: pausePlayback,
    previoustrack: () => queueStep(-1), nexttrack: () => void stepPlayback(1)
  })) {
    try { navigator.mediaSession.setActionHandler(event, track ? callback : null); } catch {}
  }
}

function openTrackCollection(type) {
  const group = recordTrack && getCollections([recordTrack], type)[0];
  if (!group) return;
  recordDialog.close();
  chooseView(group.id);
}

function paintRecord(track, keepLyrics = false) {
  recordTrack = track;
  $("#record-title").textContent = track.title;
  $("#record-album").hidden = !track.album;
  $("#record-album").textContent = track.album || "";
  $("#record-artist").textContent = track.artist;
  $("#record-artist").disabled = !artistsOf(track).length;
  paintArt($("#deck-art"), track, true);
  paintAtmosphere($("#record-label"), track);
  paintAtmosphere($("#record-atmosphere"), track);
  animateIn($("#deck-art"));
  animateIn($(".record-copy"));
  const lyrics = $("#lyrics");
  lyricsRequest?.abort();
  lyricSeekListener?.abort();
  if (!keepLyrics) lyrics.open = false;
  $("#lyrics-lines").replaceChildren();
  lyricButtons = [];
  highlightedLyric = undefined;
  paintHeart($("#record-like"), track);
  if (lyrics.open) void loadLyrics();
}

function openRecord(track, context, mode = "shelf") {
  if (!track) return;
  recordMode = mode;
  recordContext = context;
  const nowPlaying = mode === "playing";
  recordDialog.classList.toggle("now-playing", nowPlaying);
  $("#record-mode").textContent = nowPlaying ? "Now Playing" : "The Record Shelf";
  $("#record-transport").hidden = !nowPlaying;
  $("#record-play").hidden = nowPlaying;
  paintRecord(track);
  if (!recordDialog.open) recordDialog.showModal();
  updatePlayer();
}

async function loadLyrics() {
  if (!$("#lyrics").open || !recordTrack || $("#lyrics-lines").hasChildNodes()) return;
  const track = recordTrack;
  const output = $("#lyrics-lines");
  if (track.local) {
    output.textContent = "Lyrics aren’t available for this audio file.";
    return;
  }
  output.textContent = "Finding lyrics…";
  lyricsRequest?.abort();
  const controller = new AbortController();
  lyricsRequest = controller;
  try {
    const params = new URLSearchParams({
      title: track.title, artist: track.artist.split(/ feat\.| ft\.|,/i)[0], duration: track.duration || ""
    });
    const response = await fetch(`./api/lyrics?${params}`, { signal: controller.signal });
    if (!response.ok) throw new Error("Lyrics unavailable");
    const lyrics = await response.json();
    if (controller.signal.aborted || recordTrack?.id !== track.id) return;
    if (lyrics.synced && !recordTrack.preview) {
      lyricButtons = lyrics.synced.split("\n").flatMap((line) => {
        const match = line.match(/^\[(\d+):(\d+(?:\.\d+)?)\]\s*(.+)/);
        if (!match) return [];
        const time = Number(match[1]) * 60 + Number(match[2]);
        const button = element("button", "lyric-line", match[3]);
        button.addEventListener("click", async () => {
          if (currentTrack()?.id !== track.id) {
            const index = queue.push(track) - 1;
            if (shuffle) resetShuffle(index);
            await setQueueIndex(index);
          }
          if (!recordDialog.open || recordTrack?.id !== track.id ||
            currentTrack()?.id !== track.id || currentTrack()?.preview || playFailed) return;
          lyricSeekListener?.abort();
          if (isEmbeddedTrack() || audio.readyState) {
            seekPlayback(time);
            updateProgress();
          } else {
            lyricSeekListener = new AbortController();
            audio.addEventListener("loadedmetadata", () => {
              if (currentTrack()?.id === track.id) audio.currentTime = time;
            }, { once: true, signal: lyricSeekListener.signal });
          }
        });
        return [{ time, button }];
      }).sort((a, b) => a.time - b.time);
      output.replaceChildren(...lyricButtons.map(({ button }) => button));
      if (lyricButtons.length) {
        highlightLyrics();
        return;
      }
    }
    output.textContent = lyrics.plain || "Lyrics aren’t available for this track.";
  } catch {
    if (!controller.signal.aborted) output.textContent = "The lyrics service is temporarily unavailable.";
  }
}

function highlightLyrics() {
  if (!recordDialog.open || recordTrack?.id !== currentTrack()?.id) return;
  const active = lyricButtons.findLast((line) => line.time <= playbackTime())?.button;
  if (active === highlightedLyric) return;
  highlightedLyric?.removeAttribute("aria-current");
  active?.setAttribute("aria-current", "true");
  if (active && !reduceMotion.matches) {
    const container = $("#lyrics-lines");
    container.scrollTop += active.getBoundingClientRect().top - container.getBoundingClientRect().top - 50;
  }
  highlightedLyric = active;
}

function selectQueueTrack(index) {
  if (index === queueIndex) return togglePlayback();
  if (!hasSource(resolveTrack(queue[index]))) return toast("Add this audio file again to play it.");
  if (shuffle) {
    const visit = shuffleHistory.indexOf(index, shuffleCursor + 1);
    if (visit >= 0) shuffleCursor = visit;
    else {
      shuffleRemaining = [...shuffleHistory.slice(shuffleCursor + 1), ...shuffleRemaining].filter((position) => position !== index);
      shuffleHistory = [...shuffleHistory.slice(0, shuffleCursor + 1), index];
      shuffleCursor = shuffleHistory.length - 1;
    }
  }
  void setQueueIndex(index);
}

function upcomingIndices() {
  if (shuffle && currentTrack()) return [...shuffleHistory.slice(shuffleCursor + 1), ...shuffleRemaining];
  return queue.map((_, index) => index).slice(queueIndex + 1);
}

function moveQueueSlot(from, to, keyboard = false) {
  const indices = upcomingIndices();
  const old = indices.indexOf(from);
  const target = indices.indexOf(to);
  if (old < 0 || target < 0 || old === target) return;
  indices.splice(old, 1);
  indices.splice(target, 0, from);
  if (shuffle && currentTrack()) {
    shuffleHistory = shuffleHistory.slice(0, shuffleCursor + 1);
    shuffleRemaining = indices;
  } else {
    const ordered = indices.map((index) => queue[index]);
    queue.splice(queueIndex + 1, ordered.length, ...ordered);
    if (shuffle) resetShuffle(queueIndex);
  }
  renderQueue();
  if (keyboard) $("#queue-list").querySelectorAll(".queue-upcoming .queue-handle")[target]?.focus();
}

function renderQueueControls() {
  $("#queue-save").disabled = !queue.length;
  $("#radio-more").disabled = !currentTrack() || !!radio?.pending || !!radio?.exhausted;
  $("#radio-more").textContent = radio?.pending ? "Finding similar songs…" : "Load similar songs";
  $("#queue-autoplay").checked = autoplay;
}

function renderQueue() {
  renderQueueControls();
  const output = $("#queue-list");
  if (!queue.length) return renderTracks(output, [], "Play a track or add one to your queue.");
  const upcoming = upcomingIndices();
  const indices = [...(currentTrack() ? [queueIndex] : []), ...upcoming];
  output.replaceChildren(...indices.map((index) => {
    const track = resolveTrack(queue[index]);
    const row = trackRow(track, () => selectQueueTrack(index));
    row.dataset.queuePosition = index;
    const position = upcoming.indexOf(index);
    if (position < 0) return row;
    row.classList.add("queue-upcoming");
    const reorder = element("div", "queue-reorder");
    const handle = iconButton("queue", `Reorder ${track.title}. Use Up and Down arrow keys`, () => {});
    handle.classList.add("queue-handle");
    handle.draggable = true;
    const up = iconButton("left", `Move ${track.title} up`, () => moveQueueSlot(index, upcoming[position - 1], true));
    const down = iconButton("right", `Move ${track.title} down`, () => moveQueueSlot(index, upcoming[position + 1], true));
    up.disabled = position === 0;
    down.disabled = position === upcoming.length - 1;
    handle.addEventListener("keydown", (event) => {
      if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      moveQueueSlot(index, upcoming[position + (event.key === "ArrowUp" ? -1 : 1)], true);
    });
    reorder.append(handle, up, down);
    row.append(reorder);
    return row;
  }));
  output.classList.add("track-list");
  paintCurrentRows();
}

function resetRadio(seed) {
  radio?.controller.abort();
  radio = seed ? { seed, page: 1, seen: [], pool: [], exhausted: false, more: true, controller: new AbortController() } : undefined;
}

function analyseLocal(track) {
  if (!track.file || track.file.size > 12 * 1024 * 1024 || !window.OfflineAudioContext) return Promise.resolve(track);
  if (!radioAnalysis.has(track.id)) {
    if (radioAnalysis.size >= 32) radioAnalysis.delete(radioAnalysis.keys().next().value);
    const measurement = track.file.arrayBuffer().then(async (bytes) => {
      const decoder = new OfflineAudioContext(1, 1, 16000);
      const decoded = await decoder.decodeAudioData(bytes);
      return measureAudio(decoded.getChannelData(0));
    }).catch(() => undefined);
    radioAnalysis.set(track.id, measurement);
  }
  return radioAnalysis.get(track.id).then((audio) => audio ? { ...track, audio } : track);
}

async function fetchRadioPage(session) {
  const { id, title, artist, album = "", language = "", genre = "", mood = "" } = session.seed;
  const params = new URLSearchParams({ id, title, artist, album, language, genre, mood, page: session.page });
  const response = await fetch(`./api/radio?${params}`, { signal: session.controller.signal });
  if (!response.ok) throw new Error("Radio catalog unavailable");
  const data = await response.json();
  if (session.controller.signal.aborted) return;
  for (const track of data.tracks) if (!knownTracks.has(track.id)) knownTracks.set(track.id, track);
  session.pool.push(...data.tracks);
  session.page += 1;
  session.more = data.more;
}

function loadRadioTracks(explicit = false) {
  if (!radio && currentTrack()) resetRadio(currentTrack());
  const session = radio;
  if (!session || session.exhausted) return Promise.resolve(0);
  if (session.pending) {
    session.explicit ||= explicit;
    return session.pending;
  }
  session.explicit = explicit;
  session.pending = (async () => {
    const { seed, controller } = session;
    const local = localTracks.filter((item) => item.id !== seed.id && !queue.some((entry) => entry.id === item.id));
    const library = savedTracks().filter((track) => hasSource(track) && (
      (seed.language && track.language === seed.language) ||
      (moodTag(seed) && moodTag(track) === moodTag(seed)) ||
      (leadArtist(seed.artist) === leadArtist(track.artist) && !seed.local)
    ));
    try {
      if (seed.local) session.more = false;
      const profiledSeed = seed.local ? await analyseLocal(seed) : seed;
      const localMatches = seed.local
        ? [...await Promise.all(local.slice(0, 6).map(analyseLocal)), ...local.slice(6)] : [];
      let candidates = [];
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (session.more && session.pool.length < 8) await fetchRadioPage(session);
        if (controller.signal.aborted || radio !== session) return 0;
        candidates = rankRadio(profiledSeed, [...session.pool, ...library, ...localMatches],
          [...queue, ...session.seen]).filter(hasSource);
        if (candidates.length || !session.more) break;
        session.pool = [];
      }
      if (!session.explicit && (!autoplay || repeat)) return 0;
      const batch = candidates.slice(0, 8);
      session.pool = candidates.slice(8).filter((track) => !track.local);
      session.seen.push(...batch);
      if (!batch.length && !session.more) session.exhausted = true;
      for (const track of batch) {
        if (shuffle) shuffleRemaining.push(queue.length);
        queue.push(track);
      }
      return batch.length;
    } catch {
      if (!controller.signal.aborted) toast("Similar songs are temporarily unavailable.");
      return 0;
    }
  })().finally(() => {
    if (radio !== session) return;
    session.pending = undefined;
    session.explicit = false;
    updateTransport();
    if (queueDialog.open) renderQueue();
  });
  renderQueueControls();
  return session.pending;
}

function startSongRadio(track) {
  if (!hasSource(resolveTrack(track))) return toast("This song has no available audio source.");
  repeat = 0;
  playFrom(track, [track], undefined, 0, true);
  toast("Song Radio started");
  void loadRadioTracks(true).then((count) => {
    if (!count && radio?.seed.id === track.id && radio.exhausted) toast("No similar songs found for this track.");
  });
}

function openActions(track) {
  menuTrack = track;
  $("#actions-title").textContent = track.title;
  const controls = $("#track-actions");
  controls.replaceChildren(
    action("Play next", () => { actionsDialog.close(); enqueueTrack(track, true); }, "queue"),
    action("Add to queue", () => { actionsDialog.close(); enqueueTrack(track); }, "plus"),
    action("Start Song Radio", () => { actionsDialog.close(); startSongRadio(track); }, "disc"),
    action(liked(track) ? "Remove from Liked Songs" : "Add to Liked Songs", () => {
      actionsDialog.close();
      toggleLike(track);
    }, "heart")
  );
  const list = library.playlists.find((item) => item.id === currentView);
  if (list?.tracks.some((item) => item.id === track.id)) controls.append(action("Remove from this playlist", () => {
    list.tracks = list.tracks.filter((item) => item.id !== track.id);
    saveLibrary();
    actionsDialog.close();
    renderView();
    toast(`Removed from ${list.name}`);
  }, "close"));
  for (const playlist of library.playlists) {
    controls.append(action(`Add to ${playlist.name}`, () => {
      addToPlaylist(playlist, track);
      actionsDialog.close();
    }, "note"));
  }
  controls.append(action("Create playlist with this track", () => {
    actionsDialog.close();
    openPlaylistForm(menuTrack);
  }, "plus"));
  if (!actionsDialog.open) actionsDialog.showModal();
  syncSpectrum();
}

function addToPlaylist(playlist, track) {
  if (playlist.tracks.some((item) => item.id === track.id)) return toast(`Already in ${playlist.name}`);
  playlist.tracks.push(snapshot(track));
  saveLibrary();
  if (currentView === playlist.id) renderView();
  toast(`Added to ${playlist.name}`);
}

function openPlaylistForm(track, playlist, tracks) {
  playlistTracks = (tracks ?? (track ? [track] : [])).map(snapshot);
  editingPlaylist = playlist;
  $("#playlist-title").textContent = playlist ? "Rename playlist" : tracks ? "Save queue as playlist" : "New playlist";
  $("#playlist-submit").textContent = playlist ? "Save name" : "Create playlist";
  $("#playlist-name").value = playlist?.name ?? "";
  playlistDialog.showModal();
  syncSpectrum();
  $("#playlist-name").focus();
}

let dbPromise;
function localDatabase() {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("dhwani-web-audio", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("tracks", { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

function rememberAudio({ file, ...track }) {
  const remembered = { ...track, file, stream: URL.createObjectURL(file) };
  localTracks.push(remembered);
  knownTracks.set(track.id, remembered);
  void cloudLibrary.localTrackId(track.id).then((id) => {
    remembered.cloudSongId = id;
    localTrackAliases.set(id, { ...remembered, id });
    if (["library", "liked"].includes(currentView) || currentView.startsWith("list-")) renderView();
  }).catch(() => {});
}

async function loadLocalFiles() {
  try {
    const db = await localDatabase();
    const request = db.transaction("tracks", "readonly").objectStore("tracks").getAll();
    const tracks = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    for (const track of tracks) if (!knownTracks.has(track.id)) rememberAudio(track);
  } catch {} finally {
    localLoading = false;
    if (currentView === "library" || currentView === "liked" || currentView.startsWith("list-")) renderView();
  }
}

async function importFiles(files) {
  let imported = 0;
  let stored = true;
  for (const file of files) {
    if (!file.type.startsWith("audio/") && !/\.(mp3|m4a|flac|wav|ogg|opus|aac)$/i.test(file.name)) continue;
    const id = `file-${file.name}-${file.size}-${file.lastModified}`;
    if (knownTracks.has(id)) continue;
    const track = { id, title: file.name.replace(/\.[^.]+$/, ""), artist: "Local audio", local: true, file };
    rememberAudio(track);
    imported += 1;
    try {
      const db = await localDatabase();
      await new Promise((resolve, reject) => {
        const tx = db.transaction("tracks", "readwrite");
        tx.objectStore("tracks").put(track);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } catch {
      stored = false;
    }
  }
  libraryFilter = "files";
  chooseView("library");
  toast(imported ? `Added ${imported} ${imported === 1 ? "audio file" : "audio files"}${stored ? "" : " for this session"}` : "No new audio files were added.");
}

document.addEventListener("click", (event) => {
  const target = event.target.closest("button");
  if (!target) return;
  if (target.dataset.close) return document.getElementById(target.dataset.close).close();
  if (!target.dataset.view) return;
  if (target.dataset.view === "search") {
    chooseView("search", true);
    void performSearch();
  } else chooseView(target.dataset.view);
});
for (const dialog of document.querySelectorAll("dialog")) {
  const announcement = element("div", "dialog-toast");
  announcement.setAttribute("role", "status");
  dialog.append(announcement);
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  });
}
recordDialog.addEventListener("close", () => {
  lyricsRequest?.abort();
  lyricSeekListener?.abort();
  spectrum.stop();
});
queueDialog.addEventListener("close", syncSpectrum);
actionsDialog.addEventListener("close", syncSpectrum);
playlistDialog.addEventListener("close", syncSpectrum);
document.addEventListener("visibilitychange", syncSpectrum);
reduceMotion.addEventListener("change", syncSpectrum);
window.addEventListener("pagehide", spectrum.stop);
window.addEventListener("pageshow", syncSpectrum);
document.addEventListener("keydown", (event) => {
  if (event.key === "/" && !event.target.closest("input, textarea, [contenteditable], dialog") && !event.metaKey && !event.ctrlKey && !event.altKey) {
    event.preventDefault();
    search.focus();
  } else if (event.code === "Space" && currentTrack() && !event.target.closest("button, input, textarea, summary, [contenteditable]")) {
    event.preventDefault();
    if (!event.repeat) togglePlayback();
  }
});
$("#search-form").addEventListener("submit", (event) => {
  event.preventDefault();
  void performSearch();
});
search.addEventListener("input", () => {
  cancelSearch();
  if (currentView !== "search") {
    searchResults = [];
    searchMessage = "";
    chooseView("search");
  }
  searchTimer = setTimeout(performSearch, 300);
});

if ("IntersectionObserver" in window) {
  const reveal = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      animateIn(target);
      reveal.unobserve(target);
    }
  }, { threshold: .18 });
  for (const section of [$(".charts-section"), $(".shelf-section"), $("#trending-section")]) reveal.observe(section);
}

$("#shelf-prev").addEventListener("click", () => scrollRecords(shelf, -1));
$("#shelf-next").addEventListener("click", () => scrollRecords(shelf, 1));
shelf.addEventListener("scroll", updateShelfControls, { passive: true });
window.addEventListener("resize", () => {
  updateShelfControls();
  updatePlaylistControls();
});
shelf.addEventListener("pointerdown", (event) => {
  if (event.pointerType !== "mouse" || event.button !== 0) return;
  dragging = { left: shelf.scrollLeft, x: event.clientX, moved: false };
});
shelf.addEventListener("pointermove", (event) => {
  if (!dragging) return;
  const distance = event.clientX - dragging.x;
  if (!dragging.moved && Math.abs(distance) < 6) return;
  if (!dragging.moved) shelf.setPointerCapture(event.pointerId);
  dragging.moved = true;
  shelf.classList.add("dragging");
  shelf.scrollLeft = dragging.left - distance;
});
function finishDrag() {
  if (dragging?.moved) ignoreShelfClickUntil = performance.now() + 250;
  dragging = null;
  shelf.classList.remove("dragging");
}
shelf.addEventListener("pointerup", finishDrag);
shelf.addEventListener("pointercancel", finishDrag);
shelf.addEventListener("lostpointercapture", finishDrag);
shelf.addEventListener("pointerleave", () => { if (!dragging?.moved) finishDrag(); });

let depthTarget;
let depthFrame;
let depthX;
let depthY;

function clearDepth() {
  if (depthFrame) cancelAnimationFrame(depthFrame);
  depthFrame = undefined;
  depthTarget?.style.removeProperty("--tilt-x");
  depthTarget?.style.removeProperty("--tilt-y");
  depthTarget = undefined;
}

document.addEventListener("pointermove", (event) => {
  if (event.pointerType !== "mouse" || event.buttons || reduceMotion.matches) return;
  const target = event.target.closest("[data-depth]");
  if (depthTarget && target !== depthTarget) clearDepth();
  if (!target) return;
  depthTarget = target;
  depthX = event.clientX;
  depthY = event.clientY;
  if (depthFrame) return;
  depthFrame = requestAnimationFrame(() => {
    depthFrame = undefined;
    const box = target.getBoundingClientRect();
    if (!target.isConnected || !box.width || !box.height) return clearDepth();
    const x = Math.max(-.5, Math.min(.5, (depthX - box.left) / box.width - .5));
    const y = Math.max(-.5, Math.min(.5, (depthY - box.top) / box.height - .5));
    target.style.setProperty("--tilt-x", `${-y * 24}deg`);
    target.style.setProperty("--tilt-y", `${x * 32}deg`);
  });
}, { passive: true });
document.addEventListener("pointerout", (event) => {
  if (depthTarget && !depthTarget.contains(event.relatedTarget)) clearDepth();
});
document.addEventListener("pointerdown", clearDepth);
reduceMotion.addEventListener("change", clearDepth);
window.addEventListener("pagehide", clearDepth);

const feature = $("#feature");
feature.addEventListener("pointermove", (event) => {
  if (event.pointerType !== "mouse" || reduceMotion.matches) return;
  const box = feature.getBoundingClientRect();
  feature.style.setProperty("--parallax-x", `${(event.clientX - box.left - box.width / 2) * .027}px`);
  feature.style.setProperty("--parallax-y", `${(event.clientY - box.top - box.height / 2) * .04}px`);
});
feature.addEventListener("pointerleave", () => {
  feature.style.removeProperty("--parallax-x");
  feature.style.removeProperty("--parallax-y");
});

$("#feature-open").addEventListener("click", () => openRecord(resolveTrack(heroTrack), discoveryTracks));
$("#feature-play").addEventListener("click", () => playFrom(heroTrack, discoveryTracks));
$("#feature-like").addEventListener("click", () => toggleLike(heroTrack));
$("#refresh-discover").addEventListener("click", () => void loadDiscover(true));
$("#open-trending").addEventListener("click", () => {
  if (trendingChart) chooseView(`chart-${trendingChart.id}`);
});
$("#current-open").addEventListener("click", () => openRecord(currentTrack(), queue, "playing"));
$("#current-like").addEventListener("click", () => toggleLike(currentTrack()));
$("#record-play").addEventListener("click", () => playFrom(recordTrack, recordContext));
$("#record-like").addEventListener("click", () => toggleLike(recordTrack));
$("#record-menu").addEventListener("click", () => openActions(recordTrack));
$("#record-artist").addEventListener("click", () => openTrackCollection("artist"));
$("#record-album").addEventListener("click", () => openTrackCollection("album"));
$("#record-toggle").addEventListener("click", togglePlayback);
$("#record-prev").addEventListener("click", () => queueStep(-1));
$("#record-next").addEventListener("click", () => void stepPlayback(1));
function setShuffle(enabled) {
  shuffle = enabled;
  if (shuffle) resetShuffle(queueIndex);
  updateTransport();
}

function cycleRepeat() {
  repeat = (repeat + 1) % 3;
  updateTransport();
}

$("#record-shuffle").addEventListener("click", () => setShuffle(!shuffle));
$("#record-repeat").addEventListener("click", cycleRepeat);
$("#record-queue").addEventListener("click", openQueue);
$("#lyrics").addEventListener("toggle", loadLyrics);
function openQueue() {
  renderQueue();
  if (!queueDialog.open) queueDialog.showModal();
  syncSpectrum();
}

$("#queue-save").addEventListener("click", () => {
  const tracks = [...(currentTrack() ? [currentTrack()] : []), ...upcomingIndices().map((index) => queue[index])];
  const seen = new Set();
  const distinct = tracks.filter((track) => {
    if (seen.has(track.id)) return false;
    seen.add(track.id);
    return true;
  });
  if (distinct.length) openPlaylistForm(undefined, undefined, distinct);
});
$("#queue-autoplay").addEventListener("change", (event) => {
  autoplay = event.target.checked;
  try { localStorage.setItem("dhwani-autoplay", String(autoplay)); } catch {}
  updateTransport();
  if (autoplay && !repeat && upcomingIndices().length < 3) void loadRadioTracks();
});
$("#radio-more").addEventListener("click", async () => {
  const count = await loadRadioTracks(true);
  if (count) toast(`Added ${count} similar ${count === 1 ? "song" : "songs"}`);
  else if (radio?.exhausted) toast("No more similar songs found.");
});
$("#queue-list").addEventListener("dragstart", (event) => {
  const row = event.target.closest(".queue-handle")?.closest(".queue-upcoming");
  if (!row) return;
  queueDragIndex = Number(row.dataset.queuePosition);
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", String(queueDragIndex));
});
$("#queue-list").addEventListener("dragover", (event) => {
  if (queueDragIndex == null || !event.target.closest(".queue-upcoming")) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
});
$("#queue-list").addEventListener("drop", (event) => {
  const target = event.target.closest(".queue-upcoming");
  if (!target || queueDragIndex == null) return;
  event.preventDefault();
  const from = queueDragIndex;
  queueDragIndex = undefined;
  moveQueueSlot(from, Number(target.dataset.queuePosition));
});
$("#queue-list").addEventListener("dragend", () => { queueDragIndex = undefined; });

for (const button of document.querySelectorAll("[data-youtube-reveal]")) {
  button.addEventListener("click", () => {
    if (queueDialog.open) queueDialog.close();
    if (recordDialog.open) recordDialog.close();
    if (embedded.state === "idle") resumePlayback();
    $("#youtube-close").focus({ preventScroll: true });
  });
}

$("#youtube-close").addEventListener("click", () => {
  embedded.stop();
  updatePlaying();
  updateProgress();
  $("#play").focus({ preventScroll: true });
});
$("#queue-open").addEventListener("click", openQueue);
$("#play").addEventListener("click", togglePlayback);
$("#prev").addEventListener("click", () => queueStep(-1));
$("#next").addEventListener("click", () => void stepPlayback(1));

function setVolume(volume) {
  audio.volume = volume;
  if (volume > 0) audio.muted = false;
}

function updateVolume() {
  const volume = audio.muted ? 0 : audio.volume;
  if (isEmbeddedTrack()) embedded.setVolume(audio.volume, audio.muted);
  for (const prefix of ["", "record-"]) {
    renderRange($(`#${prefix}volume`), volume);
    const mute = $(`#${prefix}mute`);
    mute.querySelector("use").setAttribute("href", volume ? "#i-volume" : "#i-mute");
    mute.title = volume ? "Mute" : "Unmute";
    mute.setAttribute("aria-label", mute.title);
  }
  cabinet?.update();
}

for (const prefix of ["", "record-"]) {
  $(`#${prefix}seek`).addEventListener("input", (event) => {
    seekPlayback(Number(event.target.value));
    updateProgress();
  });
  $(`#${prefix}volume`).addEventListener("input", (event) => {
    setVolume(Number(event.target.value));
  });
  $(`#${prefix}mute`).addEventListener("click", () => {
    if (!audio.muted && audio.volume === 0) audio.volume = .8;
    else audio.muted = !audio.muted;
  });
}
audio.addEventListener("volumechange", updateVolume);
audio.addEventListener("playing", () => { syncSpectrum(); cabinet?.update(); });
audio.addEventListener("waiting", () => cabinet?.update());
audio.addEventListener("seeking", () => cabinet?.update());
audio.addEventListener("loadstart", () => cabinet?.update());
audio.addEventListener("canplay", syncSpectrum);
audio.addEventListener("emptied", spectrum.stop);
audio.addEventListener("play", updatePlaying);
audio.addEventListener("pause", updatePlaying);
audio.addEventListener("loadedmetadata", updateProgress);
audio.addEventListener("timeupdate", updateProgress);
audio.addEventListener("seeked", updateProgress);
audio.addEventListener("ended", () => {
  if (isEmbeddedTrack() || !audio.ended) return;
  updatePlaying();
  void stepPlayback(1, true);
});
audio.addEventListener("error", () => {
  if (!currentTrack() || isEmbeddedTrack() || resolutionRequest || !networkCandidates.length) return;
  if (sourceIndex + 1 < networkCandidates.length) {
    sourceIndex += 1;
    startSource(audio.currentTime);
  } else {
    if (!currentTrack()?.local) {
      void setQueueIndex(queueIndex, true);
      return;
    }
    playFailed = true;
    toast("This audio source couldn’t be played. Try another track or play it again.");
    updatePlaying();
  }
});

$("#new-list").addEventListener("click", () => openPlaylistForm());
$("#playlist-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = $("#playlist-name").value.trim();
  if (!name) return;
  if (editingPlaylist) {
    editingPlaylist.name = name;
    saveLibrary();
    renderCollections();
    playlistDialog.close();
    renderView();
    toast(`Renamed to ${name}`);
    return;
  }
  const id = `list-${crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4)), (value) => value.toString(16)).join("-")}`;
  const list = { id, name, tracks: playlistTracks };
  library.playlists.push(list);
  saveLibrary();
  renderCollections();
  playlistDialog.close();
  if (recordDialog.open) recordDialog.close();
  if (queueDialog.open) queueDialog.close();
  chooseView(id);
  toast(`Created ${name}`);
});
$("#add-files").addEventListener("click", () => $("#files").click());
$("#files").addEventListener("change", (event) => {
  void importFiles([...event.target.files]);
  event.target.value = "";
});

function showSyncLibrary(next, uid) {
  const accountChanged = uid !== libraryUid;
  if (!accountChanged && JSON.stringify(next) === JSON.stringify(library)) return;
  if (accountChanged && libraryUid) {
    resolutionRequest?.abort();
    resumeListener?.abort();
    lyricsRequest?.abort();
    lyricSeekListener?.abort();
    resetRadio();
    for (const dialog of [recordDialog, queueDialog, actionsDialog, playlistDialog]) if (dialog.open) dialog.close();
    queue = [];
    queueIndex = -1;
    queueCollection = undefined;
    recordTrack = undefined;
    recordContext = undefined;
    searchResults = [];
    cancelSearch();
    networkCandidates = [];
    embedded.stop();
    spectrum.stop();
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    for (const [id, track] of knownTracks) if (track.cloudSongId && !track.local) knownTracks.delete(id);
    previewBackups.clear();
    cabinetPositions.clear();
    updateMediaSession();
  }
  libraryUid = uid;
  Object.assign(library, next);
  renderCollections();
  paintHeart($("#feature-like"), heroTrack);
  updatePlayer();
  if (currentView.startsWith("list-") && !library.playlists.some((list) => list.id === currentView)) chooseView("library");
  else if (currentView !== "discover") renderView();
}

cloudLibrary = createLibrarySync({
  readGuest: loadLibrary,
  showLibrary: showSyncLibrary,
  showStatus(message, { account, loading, retry }) {
    const status = $("#library-sync-status");
    if (status.textContent !== message) status.textContent = message;
    const button = $("#library-account-toggle");
    button.disabled = Boolean(loading);
    button.textContent = account ? "Sign out" : "Sign in with Google";
    $("#library-sync-retry").hidden = !retry;
  }
});
$("#library-account-toggle").addEventListener("click", () => void cloudLibrary.toggleAccount());
$("#library-sync-retry").addEventListener("click", () => void cloudLibrary.retry());
window.addEventListener("online", () => void cloudLibrary.retry());
window.addEventListener("storage", (event) => cloudLibrary.browserStorageChanged(event.key, event.newValue));

audio.volume = .8;
renderCollections();
renderView();
updatePlayer();
updateVolume();
paintDiscover();
$("#discover-status").textContent = "Loading live charts…";
void loadDiscover();
setInterval(() => {
  if (currentView === "discover" && !document.hidden) void loadDiscover();
}, 10 * 60 * 1000);
void loadLocalFiles();
void cloudLibrary.start();
