const inks = ["#744437", "#3a5a51", "#754b56", "#685a3c", "#4c526d", "#66516b", "#78543e", "#3f5964"];
const artworkInks = new Map();

export function recordInk(track) {
  if (artworkInks.has(track.art)) return artworkInks.get(track.art);
  let hash = 0;
  for (const letter of String(track.id)) hash = Math.imul(hash, 31) + letter.codePointAt(0) | 0;
  return inks[(hash >>> 0) % inks.length];
}

export function visibleRecords(count, stride, offset, width, overscan, retained) {
  const first = Math.max(0, Math.floor(offset / stride) - overscan);
  const last = Math.min(count, Math.ceil((offset + width) / stride) + overscan);
  const positions = Array.from({ length: Math.max(0, last - first) }, (_, index) => first + index);
  if (retained >= 0 && retained < count && !positions.includes(retained)) positions.push(retained);
  return positions.sort((a, b) => a - b);
}

export function clock(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const minutes = Math.floor(total / 60);
  const tail = String(total % 60).padStart(2, "0");
  return minutes < 60 ? `${minutes}:${tail}` : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${tail}`;
}

const knownDuration = (value) => Number.isFinite(Number(value)) && Number(value) > 0;

export function durationSummary(tracks) {
  const durations = tracks.filter((track) => knownDuration(track.duration));
  const unknown = tracks.length - durations.length;
  const total = durations.reduce((sum, track) => sum + Number(track.duration), 0);
  if (!unknown) return `${clock(total)} total`;
  return total ? `${clock(total)} known · ${unknown} unknown` : "Duration unavailable";
}

function node(tag, className, text) {
  const item = document.createElement(tag);
  item.className = className;
  if (text != null) item.textContent = text;
  return item;
}

function coverFor(track, eager = false, onInk) {
  const cover = node("span", "cabinet-cover");
  cover.style.setProperty("--record-ink", recordInk(track));
  cover.append(node("strong", "", track.title), node("small", "", track.artist));
  if (!track.art) return cover;
  const image = node("img", "");
  image.alt = "";
  image.draggable = false;
  image.decoding = "async";
  if (!eager) image.loading = "lazy";
  image.addEventListener("error", () => image.remove(), { once: true });
  image.addEventListener("load", () => {
    // Sample only drawable artwork already loaded by the browser.
    if (artworkInks.has(track.art) || new URL(image.src).origin !== location.origin) return;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const drawing = canvas.getContext("2d");
    try {
      drawing.drawImage(image, 0, 0, 1, 1);
      const [r, g, b] = drawing.getImageData(0, 0, 1, 1).data;
      const ink = `rgb(${Math.round(r * .54)} ${Math.round(g * .54)} ${Math.round(b * .54)})`;
      if (artworkInks.size >= 256) artworkInks.delete(artworkInks.keys().next().value);
      artworkInks.set(track.art, ink);
      cover.style.setProperty("--record-ink", ink);
      onInk?.(ink);
    } catch {}
  }, { once: true });
  image.src = track.art;
  cover.append(image);
  return cover;
}

function readout(track) {
  return `${track.title} — ${track.artist} · ${knownDuration(track.duration) ? clock(track.duration) : "Duration unavailable"}`;
}

function createRail(viewport, tracks, type, signal, motion, choose, focusRecord, describe) {
  const rail = node("div", "cabinet-rail");
  viewport.append(rail);
  const covers = type === "cover";
  const mounted = new Map();
  let focused = 0;
  let selected = -1;
  let stride = 1;
  let gutter = 0;
  let frame;
  let manualScroll = false;
  let drag;
  let cancelClick = false;

  function size() {
    stride = parseFloat(getComputedStyle(viewport).getPropertyValue("--record-stride")) || 25;
    gutter = covers ? Math.max(0, (viewport.clientWidth - stride) / 2) : 8;
    rail.style.width = `${Math.max(viewport.clientWidth, gutter * 2 + stride * tracks.length)}px`;
    if (covers && viewport.clientWidth) setFocus(focused, { center: true, instant: true });
    else refresh();
  }

  function refresh() {
    const retained = viewport.contains(document.activeElement) ? Number(document.activeElement.dataset.recordIndex) : focused;
    const visible = visibleRecords(tracks.length, stride, Math.max(0, viewport.scrollLeft - gutter),
      viewport.clientWidth + (covers ? gutter : 0), covers ? 2 : 9, retained);
    const wanted = new Set([...visible, focused]);
    for (const [index, button] of mounted) {
      if (wanted.has(index)) continue;
      button.remove();
      mounted.delete(index);
    }
    for (const index of [...wanted].sort((a, b) => a - b)) {
      const track = tracks[index];
      if (!track) continue;
      if (!mounted.has(index)) {
        const button = node("button", covers ? "cabinet-browse-cover" : "cabinet-spine");
        button.type = "button";
        button.dataset.recordIndex = index;
        button.dataset.trackId = track.id;
        button.setAttribute("aria-label", `${index + 1} of ${tracks.length}. ${readout(track)}`);
        if (covers) button.append(coverFor(track));
        else {
          button.style.setProperty("--record-ink", recordInk(track));
          button.style.setProperty("--spine-height", `${92 + (index % 7) * 3}px`);
          button.append(node("span", "", track.title));
          button.title = readout(track);
        }
        const after = [...mounted].filter(([position]) => position > index).sort(([a], [b]) => a - b)[0];
        rail.insertBefore(button, after?.[1] ?? null);
        mounted.set(index, button);
      }
      const item = mounted.get(index);
      item.style.left = `${gutter + stride * index}px`;
      item.tabIndex = index === focused ? 0 : -1;
      item.classList.toggle("is-focused", index === focused);
      item.setAttribute("aria-pressed", String(covers ? index === focused : index === selected));
    }
  }

  function setFocus(index, { center = false, keyboard = false, instant = false } = {}) {
    focused = index;
    if (center && viewport.clientWidth && index >= 0) {
      const left = gutter + stride * index;
      if (covers || left < viewport.scrollLeft || left + stride > viewport.scrollLeft + viewport.clientWidth) {
        const destination = Math.max(0, left - (viewport.clientWidth - stride) / 2);
        if (covers) manualScroll = false;
        viewport.scrollTo({ left: destination, behavior: instant || motion.matches || !covers ? "instant" : "smooth" });
      }
    }
    refresh();
    if (keyboard) mounted.get(index)?.focus({ preventScroll: true });
  }

  viewport.addEventListener("scroll", () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      refresh();
      if (covers && viewport.clientWidth && manualScroll) focusRecord(Math.round(viewport.scrollLeft / stride), false);
    });
  }, { signal, passive: true });
  for (const event of ["wheel", "touchmove"]) {
    viewport.addEventListener(event, () => { manualScroll = true; }, { signal, passive: true });
  }
  viewport.addEventListener("scrollend", () => {
    if (covers && manualScroll && !drag?.moved) focusRecord(Math.round(viewport.scrollLeft / stride), true);
  }, { signal, passive: true });
  viewport.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button || cancelClick) return;
    const index = Number(button.dataset.recordIndex);
    if (covers && index !== focused) focusRecord(index, true);
    else choose(index, button);
  }, { signal });
  viewport.addEventListener("keydown", (event) => {
    const direction = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!direction && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const start = event.target.dataset.recordIndex == null ? focused : Number(event.target.dataset.recordIndex);
    const index = direction ? Math.max(0, Math.min(start + direction, tracks.length - 1))
      : event.key === "Home" ? 0 : tracks.length - 1;
    if (covers) focusRecord(index, false);
    setFocus(index, { center: true, keyboard: true, instant: true });
    describe(tracks[index]);
  }, { signal });
  viewport.addEventListener("focusin", (event) => {
    if (event.target.dataset.recordIndex == null) return;
    const index = Number(event.target.dataset.recordIndex);
    if (!covers && focused !== index) setFocus(index);
    describe(tracks[index]);
  }, { signal });
  viewport.addEventListener("pointerover", (event) => {
    const button = event.target.closest("button");
    if (!covers && button) describe(tracks[Number(button.dataset.recordIndex)]);
  }, { signal, passive: true });
  viewport.addEventListener("pointerleave", () => describe(), { signal });
  viewport.addEventListener("focusout", (event) => {
    if (!viewport.contains(event.relatedTarget)) describe();
  }, { signal });
  viewport.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    cancelClick = false;
    drag = { id: event.pointerId, x: event.clientX, left: viewport.scrollLeft, moved: false };
  }, { signal });
  viewport.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const distance = event.clientX - drag.x;
    if (!drag.moved && Math.abs(distance) < 6) return;
    if (!drag.moved) viewport.setPointerCapture(event.pointerId);
    manualScroll = true;
    drag.moved = true;
    viewport.classList.add("is-dragging");
    viewport.scrollLeft = drag.left - distance;
  }, { signal, passive: true });
  function finishDrag() {
    if (drag?.moved) cancelClick = true;
    drag = undefined;
    viewport.classList.remove("is-dragging");
  }
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) viewport.addEventListener(event, finishDrag, { signal });
  viewport.addEventListener("pointerleave", () => { if (!drag?.moved) finishDrag(); }, { signal });
  viewport.addEventListener("keydown", () => { cancelClick = false; }, { signal });

  const resize = new ResizeObserver(size);
  resize.observe(viewport);
  signal.addEventListener("abort", () => {
    resize.disconnect();
    if (frame) cancelAnimationFrame(frame);
  }, { once: true });
  return {
    size, setFocus,
    setSelected(index) { selected = index; refresh(); },
    at(index) { return mounted.get(index); }
  };
}

const cabinetTemplate = `
  <div class="cabinet-chamber">
    <div class="cabinet-browser">
      <div class="cabinet-covers" role="group" aria-label="Album covers"></div>
      <div class="cabinet-browse-nav">
        <button type="button" data-cabinet="browse-prev" aria-label="Previous cover">‹</button>
        <div><strong class="cabinet-browse-title"></strong><span class="cabinet-browse-artist"></span></div>
        <button type="button" data-cabinet="browse-next" aria-label="Next cover">›</button>
      </div>
    </div>
    <div class="cabinet-presentation" hidden>
      <div class="cabinet-mechanism">
        <div class="cabinet-vinyl-shell" aria-hidden="true"><div class="cabinet-vinyl"><span class="cabinet-label"></span></div></div>
        <div class="cabinet-tonearm" aria-hidden="true"><span></span></div>
        <button type="button" class="cabinet-jacket" data-cabinet="return" aria-label="Return sleeve to shelf"></button>
      </div>
      <div class="cabinet-info">
        <p class="cabinet-position"></p>
        <h2 class="cabinet-title"></h2>
        <p class="cabinet-artist"></p>
        <p class="cabinet-album"></p>
        <p class="cabinet-status" role="status"></p>
        <div class="cabinet-transport" aria-label="Record controls"></div>
        <div class="cabinet-range"><label>Position <input type="range" data-range="seek" min="0" max="1" value="0" step=".1"></label><output class="cabinet-timer"></output></div>
        <div class="cabinet-range"><label>Volume <input type="range" data-range="volume" min="0" max="1" value=".8" step=".01"></label></div>
      </div>
    </div>
  </div>
  <div class="cabinet-shelf">
    <div class="cabinet-shelf-heading"><h2>Record shelf</h2><span class="cabinet-tooltip" role="tooltip" hidden></span></div>
    <div class="cabinet-spines" role="group" aria-label="Record spines"></div>
  </div>`;

export function mountVinylLibrary(host, tracks, saved, player, motion, glyph) {
  const cabinet = node("section", "vinyl-cabinet");
  cabinet.setAttribute("aria-label", "Vinyl collection");
  host.append(cabinet);
  if (!tracks.length) {
    cabinet.append(node("p", "cabinet-empty", "Your shelf is empty. Add tracks from Discover or Search to fill it."));
    return { update() {}, destroy() { cabinet.remove(); } };
  }

  const lifetime = new AbortController();
  const { signal } = lifetime;
  cabinet.innerHTML = cabinetTemplate;
  const $ = (selector) => cabinet.querySelector(selector);
  const control = (name) => $(`[data-cabinet="${name}"]`);
  const browser = $(".cabinet-browser");
  const presentation = $(".cabinet-presentation");
  const jacket = $(".cabinet-jacket");
  const disc = $(".cabinet-vinyl-shell");
  const info = $(".cabinet-info");
  const tooltip = $(".cabinet-tooltip");
  const coverViewport = $(".cabinet-covers");
  const spineViewport = $(".cabinet-spines");
  const seek = $('[data-range="seek"]');
  const volume = $('[data-range="volume"]');
  let focused = Math.min(saved.focused ?? 0, tracks.length - 1);
  let selected = tracks.findIndex((track) => track.id === saved.selectedId);
  let phase = "browsing";
  let motions = [];
  let lastCurrentId;

  for (const [name, label, image] of [
    ["prev", "Previous track", "prev"], ["play", "Play track", "play"], ["next", "Next track", "next"],
    ["queue", "Add to queue", "queue"], ["like", "Add to Liked Songs", "heart"],
    ["options", "Track options", "more"], ["repeat", "Repeat off", "repeat"], ["put-back", "Return to shelf", "close"]
  ]) {
    const button = node("button", `icon-button cabinet-${name}`);
    button.type = "button";
    button.dataset.cabinet = name;
    button.setAttribute("aria-label", label);
    button.title = label;
    button.append(glyph(image));
    $(".cabinet-transport").append(button);
  }

  function describe(track) {
    tooltip.hidden = !track;
    tooltip.textContent = track ? readout(track) : "";
  }

  function focusCover(index, center) {
    if (index < 0 || index >= tracks.length) return;
    focused = saved.focused = index;
    $(".cabinet-browse-title").textContent = tracks[index].title;
    $(".cabinet-browse-artist").textContent = tracks[index].artist;
    control("browse-prev").disabled = index === 0;
    control("browse-next").disabled = index === tracks.length - 1;
    covers.setFocus(index, { center });
  }

  const covers = createRail(coverViewport, tracks, "cover", signal, motion, extract, focusCover, describe);
  const spines = createRail(spineViewport, tracks, "spine", signal, motion, extract, focusCover, describe);

  function cancelAnimations() {
    motions.forEach((animation) => animation.cancel());
    motions = [];
  }

  function animate(target, keyframes, options) {
    const animation = target.animate(keyframes, { easing: "cubic-bezier(.22,1,.36,1)", fill: "both", ...options });
    motions.push(animation);
    return animation.finished.catch(() => {});
  }

  function setPhase(value) {
    phase = value;
    cabinet.dataset.presentation = value;
  }

  function placeTrack(index) {
    const track = tracks[index];
    if (!track) return;
    selected = index;
    saved.selectedId = track.id;
    spines.setSelected(index);
    const paintLabel = (ink) => {
      if (tracks[selected]?.id !== track.id) return;
      $(".cabinet-label").style.setProperty("--record-ink", ink);
      spines.at(index)?.style.setProperty("--record-ink", ink);
    };
    paintLabel(recordInk(track));
    jacket.replaceChildren(coverFor(track, true, paintLabel));
    $(".cabinet-title").textContent = track.title;
    $(".cabinet-artist").textContent = track.artist;
    $(".cabinet-album").textContent = track.album ?? "";
    $(".cabinet-position").textContent = `Record ${index + 1} of ${tracks.length}`;
    update();
  }

  async function extract(index, origin) {
    if (!tracks[index] || (index === selected && phase !== "returning" && phase !== "browsing")) return;
    const from = origin?.getBoundingClientRect();
    const moveFocus = origin && origin === document.activeElement;
    cancelAnimations();
    setPhase("extracting");
    focusCover(index, false);
    placeTrack(index);
    browser.hidden = true;
    presentation.hidden = false;
    if (moveFocus) {
      const destination = control("play").disabled ? control("put-back") : control("play");
      destination.focus({ preventScroll: true });
    }
    if (!motion.matches && from?.width && jacket.animate) {
      const to = jacket.getBoundingClientRect();
      const transform = `translate(${from.left - to.left}px,${from.top - to.top}px) scale(${from.width / to.width},${from.height / to.height})`;
      const done = [
        animate(jacket, [{ transform, opacity: .75 }, { transform: "none", opacity: 1 }], { delay: 125, duration: 635 }),
        animate(disc, [{ transform: "translateX(-52%)", opacity: 0 }, { transform: "none", opacity: 1 }], { delay: 525, duration: 540 }),
        animate(info, [{ opacity: 0, transform: "translateY(5px)" }, { opacity: 1, transform: "none" }], { delay: 690, duration: 320 })
      ];
      const sequence = motions;
      await Promise.all(done);
      if (motions !== sequence || signal.aborted) return;
      cancelAnimations();
    }
    setPhase("selected");
    update();
  }

  async function returnRecord() {
    if (selected < 0 || phase === "returning") return;
    const index = selected;
    const moveFocus = presentation.contains(document.activeElement);
    cancelAnimations();
    saved.selectedId = undefined;
    setPhase("returning");
    spines.setFocus(index, { center: true, instant: true });
    const to = spines.at(index)?.getBoundingClientRect();
    if (!motion.matches && to?.width && jacket.animate) {
      const from = jacket.getBoundingClientRect();
      const transform = `translate(${to.left - from.left}px,${to.top - from.top}px) scale(${to.width / from.width},${to.height / from.height})`;
      const done = [
        animate(info, [{ opacity: 1 }, { opacity: 0 }], { duration: 160 }),
        animate(disc, [{ transform: "none", opacity: 1 }, { transform: "translateX(-52%)", opacity: 0 }], { duration: 285 }),
        animate(jacket, [{ transform: "none", opacity: 1 }, { transform, opacity: .35 }], { delay: 180, duration: 510 })
      ];
      const sequence = motions;
      await Promise.all(done);
      if (motions !== sequence || signal.aborted) return;
      cancelAnimations();
    }
    const restoreFocus = moveFocus && presentation.contains(document.activeElement);
    selected = -1;
    saved.selectedId = undefined;
    presentation.hidden = true;
    browser.hidden = false;
    setPhase("browsing");
    covers.size();
    covers.setFocus(focused, { center: true, instant: true });
    spines.setSelected(-1);
    if (restoreFocus) spines.at(index)?.focus({ preventScroll: true });
  }

  function update() {
    if (selected < 0) return;
    const playback = player.state();
    const mayFollow = playback.owns && lastCurrentId === tracks[selected].id && playback.id !== lastCurrentId;
    if (!mayFollow || phase !== "extracting") lastCurrentId = playback.owns ? playback.id : undefined;
    if (phase === "selected" && mayFollow) {
      const next = tracks.findIndex((track) => track.id === playback.id);
      if (next >= 0) {
        placeTrack(next);
        spines.setFocus(next, { center: true, instant: true });
      }
    }
    const track = tracks[selected];
    const matches = playback.owns && playback.id === track.id;
    const state = matches ? playback.status : player.available(track) ? "Ready to play" : "Audio unavailable";
    cabinet.classList.toggle("is-playing", state === "Playing" && !document.hidden);
    const status = $(".cabinet-status");
    if (status.textContent !== state) status.textContent = state;
    const playing = state === "Playing" || state === "Buffering";
    control("play").querySelector("use").setAttribute("href", playing ? "#i-pause" : "#i-play");
    control("play").setAttribute("aria-label", playing ? "Pause track" : "Play track");
    control("play").title = playing ? "Pause track" : "Play track";
    control("play").disabled = state === "Finding audio…" || !player.available(track);
    control("prev").disabled = !matches && selected === 0;
    control("next").disabled = matches ? !playback.hasNext : selected === tracks.length - 1;
    control("queue").disabled = !player.available(track);
    control("like").setAttribute("aria-pressed", String(player.liked(track)));
    control("like").setAttribute("aria-label", player.liked(track) ? "Remove from Liked Songs" : "Add to Liked Songs");
    control("repeat").setAttribute("aria-label", playback.repeat);
    control("repeat").title = playback.repeat;
    control("repeat").setAttribute("aria-pressed", String(playback.repeat !== "Repeat off"));
    seek.disabled = !matches || !playback.duration;
    seek.max = matches && playback.duration || 1;
    seek.value = matches ? playback.time : 0;
    volume.value = playback.volume;
    const duration = matches && playback.duration || track.duration;
    $(".cabinet-timer").textContent = knownDuration(duration)
      ? `${clock(matches ? playback.time : 0)} / ${clock(duration)}` : "Duration unavailable";
  }

  cabinet.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && selected >= 0) {
      event.preventDefault();
      event.stopPropagation();
      void returnRecord();
    }
  }, { signal });
  cabinet.addEventListener("click", (event) => {
    const action = event.target.closest("[data-cabinet]")?.dataset.cabinet;
    if (!action) return;
    if (action === "browse-prev" || action === "browse-next") {
      focusCover(focused + (action === "browse-prev" ? -1 : 1), true);
      return;
    }
    if (selected < 0) return;
    const track = tracks[selected];
    if (action === "return" || action === "put-back") void returnRecord();
    if (action === "play") player.play(selected);
    if (action === "queue") player.enqueue(track);
    if (action === "like") { player.toggleLike(track); if (!signal.aborted) update(); }
    if (action === "options") player.options(track);
    if (action === "repeat") { player.repeat(); update(); }
    if (action === "prev" || action === "next") {
      const direction = action === "prev" ? -1 : 1;
      const playback = player.state();
      if (playback.owns && playback.id === track.id) player.step(direction);
      else {
        const index = selected + direction;
        spines.setFocus(index, { center: true, instant: true });
        void extract(index, spines.at(index));
      }
    }
  }, { signal });
  seek.addEventListener("input", () => player.seek(Number(seek.value)), { signal });
  volume.addEventListener("input", () => player.volume(Number(volume.value)), { signal });
  document.addEventListener("visibilitychange", update, { signal });
  motion.addEventListener("change", () => {
    if (!motion.matches) return;
    cancelAnimations();
    if (phase === "extracting") { setPhase("selected"); update(); }
    if (phase === "returning") { setPhase("selected"); void returnRecord(); }
  }, { signal });

  covers.size();
  spines.size();
  if (selected >= 0) {
    placeTrack(selected);
    browser.hidden = true;
    presentation.hidden = false;
    setPhase("selected");
  } else {
    setPhase("browsing");
    focusCover(focused, false);
    covers.setFocus(focused, { center: true, instant: true });
  }
  spineViewport.scrollLeft = saved.spineScroll ?? 0;
  return {
    update,
    destroy() {
      saved.spineScroll = spineViewport.scrollLeft;
      cancelAnimations();
      lifetime.abort();
      cabinet.remove();
    }
  };
}
