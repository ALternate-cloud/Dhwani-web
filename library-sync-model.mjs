const providers = [["saavn", /^saavn_(.+)$/], ["ytmusic", /^yt_([\w-]{11})$/], ["deezer", /^deezer_(\d+)$/],
  ["itunes", /^(?:apple|itunes)_(\d+)$/]];

export async function libraryHash(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sourceIds(track) {
  const ids = {};
  for (const [provider, prefix] of providers) {
    const id = track.sourceIds?.[provider] || track.id?.match(prefix)?.[1];
    if (id) ids[provider] = id;
  }
  return ids;
}

function songIdentity(track) {
  const ids = sourceIds(track);
  const match = providers.find(([provider]) => ids[provider]);
  if (!match) return `id:${track.cloudSongId ?? track.id}`;
  const provider = match[0];
  return `${provider === "ytmusic" ? "yt" : provider}:${ids[provider]}`;
}

export async function localCloudSongId(id, deviceId) {
  return id.startsWith("unavailable_local:") ? id : `unavailable_local:${await libraryHash(deviceId + id)}`;
}

export async function androidSong(track, deviceId) {
  const local = !!track.local;
  const id = local ? await localCloudSongId(track.cloudSongId ?? track.id, deviceId) : track.cloudSongId ?? track.id;
  const ids = local ? {} : sourceIds(track);
  return {
    id, internalId: id, title: track.title, artist: track.artist ?? "", album: track.album ?? "",
    durationMs: Math.max(0, Math.round((Number(track.duration) || 0) * 1000)),
    artworkUrl: /^https?:\/\//i.test(track.art ?? "") ? track.art : null,
    language: track.language ?? null, genre: track.genre ?? null,
    sourceIds: ids, isLocal: local, isPlayable: !local && Object.keys(ids).length > 0
  };
}

function webSong(song, favoriteKey) {
  const ids = sourceIds(song);
  const { saavn, itunes, ytmusic, deezer } = ids;
  const local = !!song.isLocal;
  const id = local ? song.id : saavn ? `saavn_${saavn}` : ytmusic ? `yt_${ytmusic}`
    : itunes ? `apple_${itunes}` : deezer ? `deezer_${deezer}` : song.id;
  const track = {
    id, favoriteKey, cloudSongId: song.id, sourceIds: ids,
    title: song.title, artist: song.artists?.length ? song.artists.join(", ") : song.artist || "Unknown artist",
    album: song.album, duration: song.durationSec || (Number(song.durationMs) || 0) / 1000,
    art: /^https?:\/\//i.test(song.artworkUrl ?? "") ? song.artworkUrl : "",
    language: song.language, genre: song.genre, local
  };
  if (!local && ytmusic && !saavn && /^[\w-]{11}$/.test(ytmusic)) {
    track.provider = "YouTube Music";
    track.externalUrl = `https://music.youtube.com/watch?v=${ytmusic}`;
  }
  if (!local && itunes && !saavn && !ytmusic) track.country = "us";
  return track;
}

export function webLibrary(records) {
  const library = { liked: [], playlists: [] };
  for (const [key, record] of Object.entries(records)) {
    if (record.deleted || !record.item) continue;
    const item = record.item;
    if (key.startsWith("p:")) {
      library.playlists.push({
        id: item.id.startsWith("list-") ? item.id : `list-cloud-${encodeURIComponent(item.id)}`,
        cloudId: item.id, name: item.name, createdAt: item.createdAt,
        tracks: (item.songs ?? []).map((song) => webSong(song))
      });
    } else if (key.startsWith("f:")) library.liked.push(webSong(item, key));
  }
  return library;
}

function editableItems(library, deviceId) {
  return new Map([
    ...library.playlists.map((playlist) => [`p:${playlist.cloudId ?? playlist.id}`, playlist]),
    ...library.liked.map((track) => [
      track.favoriteKey ?? (track.local ? `f:local:${deviceId}:${track.id}` : `f:${songIdentity(track)}`),
      track
    ])
  ]);
}

export function diffLibrary(before, after, deviceId, records) {
  const previous = editableItems(before, deviceId);
  const next = editableItems(after, deviceId);
  const edits = [];
  for (const key of new Set([...previous.keys(), ...next.keys()])) {
    const old = previous.get(key) ?? null;
    const item = next.get(key) ?? null;
    if (JSON.stringify(old) !== JSON.stringify(item)) edits.push({ key, before: old, item, observedRevision: records[key]?.revision ?? 0 });
  }
  return edits;
}

export async function applyLibraryEdit(remote, operation, deviceId) {
  if (remote?.deleted && operation.observedRevision < remote.revision &&
    (!operation.predecessor || operation.predecessor !== remote.operationId)) return null;
  if (!operation.item) return { deleted: true, item: null };
  if (operation.key.startsWith("f:")) {
    return { deleted: false, item: remote && !remote.deleted ? remote.item : await androidSong(operation.item, deviceId) };
  }
  const { before, item } = operation;
  const previous = await Promise.all((before?.tracks ?? []).map((track) => androidSong(track, deviceId)));
  const next = await Promise.all(item.tracks.map((track) => androidSong(track, deviceId)));
  const newKeys = new Set(next.map(songIdentity));
  const oldKeys = new Set(previous.map(songIdentity));
  const removed = new Set([...oldKeys].filter((key) => !newKeys.has(key)));
  const current = remote?.deleted ? null : remote?.item;
  const songs = (current?.songs ?? []).filter((song) => !removed.has(songIdentity(song)));
  const present = new Set(songs.map(songIdentity));
  for (const song of next) {
    const key = songIdentity(song);
    if (present.has(key) || (current && oldKeys.has(key))) continue;
    songs.push(song);
    present.add(key);
  }
  return {
    deleted: false,
    item: {
      ...current, id: operation.key.slice(2), name: !current || (before && before.name !== item.name) ? item.name : current.name,
      createdAt: current?.createdAt ?? item.createdAt ?? operation.createdAt ?? Date.now(), updatedAt: operation.createdAt ?? Date.now(), songs
    }
  };
}

export function chunkLibraryPayload(payload) {
  const chunks = [];
  for (let start = 0; start < payload.length;) {
    let end = Math.min(start + 40000, payload.length);
    if (end < payload.length && /[\uD800-\uDBFF]/.test(payload[end - 1])) end -= 1;
    chunks.push(payload.slice(start, end));
    start = end;
  }
  return chunks;
}

export function validateLibraryItem(key, item) {
  if (key.startsWith("p:")) {
    return item?.id === key.slice(2) && typeof item.name === "string" &&
      (item.songs === undefined || Array.isArray(item.songs) && item.songs.every(validSong));
  }
  return key.startsWith("f:") && validSong(item);
}

function validSong(song) {
  return typeof song?.id === "string" && typeof song.title === "string";
}
