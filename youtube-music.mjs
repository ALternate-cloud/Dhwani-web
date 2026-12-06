const endpoint = "https://music.youtube.com/youtubei/v1/search";

function runsAt(renderer, index) {
  const runs = renderer.flexColumns?.[index]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs;
  return Array.isArray(runs) ? runs : [];
}

function pageType(run) {
  return run?.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs
    ?.browseEndpointContextMusicConfig?.pageType;
}

export function parseYouTubeSongs(data) {
  const tracks = new Map();
  const pending = [data?.contents];
  while (pending.length && tracks.size < 25) {
    const node = pending.pop();
    if (!node || typeof node !== "object") continue;
    const renderer = node.musicResponsiveListItemRenderer;
    if (!renderer) {
      for (const child of Object.values(node).reverse()) pending.push(child);
      continue;
    }
    const titleRun = runsAt(renderer, 0)[0];
    const details = runsAt(renderer, 1);
    const linkedArtists = details.filter((run) => ["MUSIC_PAGE_TYPE_ARTIST", "MUSIC_PAGE_TYPE_USER_CHANNEL"].includes(pageType(run)));
    const artist = (linkedArtists.length ? linkedArtists.map((run) => run.text).join(", ") :
      details.find((run) => !pageType(run) && run.text?.trim() && !/^(?:[\d:]+|[•·,&]|Song|Video)$/i.test(run.text.trim()))?.text)?.trim();
    const title = titleRun?.text?.trim();
    const videoId = renderer.playlistItemData?.videoId ?? titleRun?.navigationEndpoint?.watchEndpoint?.videoId;
    if (!title || !artist || typeof videoId !== "string" || !/^[\w-]{11}$/.test(videoId)) continue;
    const watch = new URL("https://music.youtube.com/watch");
    watch.searchParams.set("v", videoId);
    const duration = details.find((run) => /^\d{1,3}(?::\d{2}){1,2}$/.test(run.text ?? ""))?.text
      .split(":").reduce((seconds, part) => seconds * 60 + Number(part), 0) ?? 0;
    const album = details.find((run) => pageType(run) === "MUSIC_PAGE_TYPE_ALBUM")?.text ?? "";
    if (!tracks.has(videoId)) tracks.set(videoId, {
      id: `yt_${videoId}`, title, artist, album, duration, provider: "YouTube Music", externalUrl: watch.href
    });
  }
  return [...tracks.values()];
}

export async function searchYouTubeMusic(query) {
  // Match the catalog client already used by Dhwani Android. This lookup only returns links.
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0", Referer: "https://music.youtube.com/" },
    body: JSON.stringify({
      context: { client: { clientName: "WEB_REMIX", clientVersion: "1.20240101.01.00", hl: "en", gl: "IN" } },
      query, params: "EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D"
    }),
    signal: AbortSignal.timeout(3500)
  });
  if (!response.ok) throw new Error(`YouTube Music catalog returned ${response.status}`);
  return parseYouTubeSongs(await response.json());
}
