const states = new Map([[0, "ended"], [1, "playing"], [2, "paused"], [3, "buffering"], [5, "paused"]]);

export function youtubeVideoId(track) {
  if (track?.provider !== "YouTube Music" || !track.externalUrl) return "";
  try {
    const url = new URL(track.externalUrl);
    const id = url.searchParams.get("v");
    return url.origin === "https://music.youtube.com" && url.pathname === "/watch" && /^[\w-]{11}$/.test(id ?? "") ? id : "";
  } catch {
    return "";
  }
}

function loadAPI(scope) {
  if (scope.YT?.Player) return Promise.resolve(scope.YT);
  if (scope.dhwaniYouTubeAPI) return scope.dhwaniYouTubeAPI;
  scope.dhwaniYouTubeAPI = new Promise((resolve, reject) => {
    const script = scope.document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    const previous = scope.onYouTubeIframeAPIReady;
    const timeout = scope.setTimeout(() => fail(), 12500);
    const ready = () => {
      if (!scope.YT?.Player) return fail();
      scope.clearTimeout(timeout);
      scope.onYouTubeIframeAPIReady = previous;
      resolve(scope.YT);
      previous?.();
    };
    function fail() {
      scope.clearTimeout(timeout);
      if (scope.onYouTubeIframeAPIReady === ready) scope.onYouTubeIframeAPIReady = previous;
      script.remove();
      reject(new Error("YouTube player could not load."));
    }
    scope.onYouTubeIframeAPIReady = ready;
    script.addEventListener("error", fail, { once: true });
    scope.document.head.append(script);
  }).catch((error) => {
    delete scope.dhwaniYouTubeAPI;
    throw error;
  });
  return scope.dhwaniYouTubeAPI;
}

export function createYouTubePlayer(dock, callbacks, scope = window) {
  const host = dock.querySelector("[data-youtube-frame]");
  const status = dock.querySelector("[data-youtube-status]");
  const heading = dock.querySelector("[data-youtube-title]");
  let player;
  let timer;
  let readyTimeout;
  let generation = 0;
  let state = "idle";
  let gain = 80;
  let muted = false;

  function update(next, message) {
    state = next;
    status.textContent = message ?? ({
      loading: "Loading YouTube player…", buffering: "Buffering…", paused: "Paused",
      ended: "Playback ended", playing: "", idle: ""
    }[next] ?? "");
    callbacks.change(next);
  }

  function audioSettings() {
    if (!player?.setVolume) return;
    player.setVolume(gain);
    if (muted) player.mute();
    else player.unMute();
  }

  function clearTimers() {
    scope.clearInterval(timer);
    scope.clearTimeout(readyTimeout);
  }

  function stop() {
    generation += 1;
    clearTimers();
    player?.destroy?.();
    player = undefined;
    host.replaceChildren();
    dock.hidden = true;
    state = "idle";
  }

  function error(message) {
    clearTimers();
    update("error", message);
    callbacks.error?.(message);
  }

  function load(track, autoplay = true) {
    stop();
    const id = youtubeVideoId(track);
    if (!id) return;
    const session = generation;
    dock.hidden = false;
    heading.textContent = track.title;
    update("loading");
    void loadAPI(scope).then((api) => {
      if (session !== generation) return;
      const frame = scope.document.createElement("iframe");
      frame.title = `${track.title} on YouTube`;
      frame.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
      frame.referrerPolicy = "strict-origin-when-cross-origin";
      frame.allowFullscreen = true;
      const url = new URL(`https://www.youtube.com/embed/${id}`);
      url.search = new URLSearchParams({ enablejsapi: "1", origin: scope.location.origin, playsinline: "1" });
      frame.src = url.href;
      host.append(frame);
      readyTimeout = scope.setTimeout(() => {
        if (session === generation && state === "loading") error("YouTube playback could not start. Use the player controls or try again.");
      }, 12500);

      player = new api.Player(frame, { events: {
        onReady(event) {
          if (session !== generation) return;
          player = event.target;
          scope.clearTimeout(readyTimeout);
          audioSettings();
          update("paused", "Ready to play");
          timer = scope.setInterval(() => {
            if (session === generation && (state === "playing" || state === "buffering")) callbacks.progress();
          }, 350);
          if (autoplay && !scope.document.hidden) player.playVideo();
        },
        onStateChange(event) {
          if (session !== generation) return;
          const next = states.get(event.data);
          if (!next) return;
          if (next === "playing" && scope.document.hidden) {
            event.target.pauseVideo();
            return;
          }
          update(next);
          callbacks.progress();
          if (next === "ended") callbacks.ended();
        },
        onAutoplayBlocked() {
          if (session === generation) update("paused", "Press Play in the video to start.");
        },
        onError(event) {
          if (session !== generation) return;
          const restricted = [100, 101, 150].includes(event.data);
          error(restricted ? "YouTube doesn’t allow this recording to play here." : "The embedded YouTube player couldn’t play this recording.");
        }
      } });
    }).catch(() => {
      if (session === generation) error("YouTube player could not load.");
    });
  }

  scope.document.addEventListener("visibilitychange", () => {
    if (scope.document.hidden && (state === "playing" || state === "buffering")) player?.pauseVideo?.();
  });
  scope.addEventListener("pagehide", () => {
    if (state === "playing" || state === "buffering") player?.pauseVideo?.();
  });

  return {
    load, stop,
    get state() { return state; },
    get time() { return player?.getCurrentTime?.() || 0; },
    get duration() { return player?.getDuration?.() || 0; },
    play() { player?.playVideo?.(); },
    pause() { player?.pauseVideo?.(); },
    seek(time) { player?.seekTo?.(time, true); },
    setVolume(volume, isMuted) {
      gain = Math.round(volume * 100);
      muted = isMuted;
      audioSettings();
    }
  };
}
