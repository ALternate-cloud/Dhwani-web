export const trackCount = (tracks) => `${tracks.length} ${tracks.length === 1 ? "track" : "tracks"}`;
const keyFor = (name) => name?.normalize("NFKC").trim().toLocaleLowerCase() || "";

export function artistsOf(track) {
  if (track.local) return [];
  return (track.artist || "").split(/,|\s+(?:feat\.?|ft\.?|featuring)\s+/i)
    .map((name) => name.trim()).filter(Boolean);
}

function groupAlbums(tracks) {
  const titles = new Map();
  for (const track of tracks) {
    if (!track.album?.trim()) continue;
    const title = keyFor(track.album);
    const id = `album:${title}|${keyFor(artistsOf(track)[0])}`;
    const cover = track.art ? `cover:${track.art}` : "";
    if (!titles.has(title)) titles.set(title, []);
    const editions = titles.get(title);
    // A shared cover identifies releases where the credited artist varies by track.
    const matching = editions.filter((edition) => edition.aliases.has(id) || edition.covers.has(cover));
    const edition = matching.shift() ?? { id, type: "album", name: track.album, aliases: new Set(), covers: new Set(), tracks: [] };
    if (!editions.includes(edition)) editions.push(edition);
    for (const duplicate of matching) {
      editions.splice(editions.indexOf(duplicate), 1);
      duplicate.aliases.forEach((alias) => edition.aliases.add(alias));
      duplicate.covers.forEach((source) => edition.covers.add(source));
      edition.tracks.push(...duplicate.tracks);
    }
    edition.aliases.add(id);
    if (cover) edition.covers.add(cover);
    edition.tracks.push(track);
  }
  return [...titles.values()].flat();
}

export function getCollections(tracks, type) {
  const unique = [...new Map(tracks.map((track) => [track.id, track])).values()];
  if (type === "album") return groupAlbums(unique);
  const grouped = new Map();
  for (const track of unique) {
    for (const artist of new Set(artistsOf(track))) {
      const id = `artist:${keyFor(artist)}`;
      if (!grouped.has(id)) grouped.set(id, { id, name: artist, type, tracks: [] });
      grouped.get(id).tracks.push(track);
    }
  }
  return [...grouped.values()];
}
