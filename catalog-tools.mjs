export function searchText(value) {
  return String(value ?? "").normalize("NFD").replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

export function leadArtist(artist) {
  return (artist ?? "").split(/,|\s+(?:&|feat\.?|ft\.?)\s+/i)[0].trim();
}

export function titleArtistQueries(query) {
  const phrase = String(query ?? "").trim();
  return [...phrase.matchAll(/\s+by\s+/giu)].map((match) => ({
    title: phrase.slice(0, match.index).trim(),
    artist: phrase.slice(match.index + match[0].length).trim()
  }));
}

export function searchRank(track, query) {
  const target = searchText(query);
  if (!target) return 0;
  const title = searchText(track.title);
  const artist = searchText(track.artist);
  const album = searchText(track.album);
  if (title === target) return 120;
  const lead = searchText(leadArtist(track.artist));
  if ([artist, lead].filter(Boolean).some((name) => target === `${title} ${name}` || target === `${name} ${title}`)) return 115;
  let structuredRank = 0;
  for (const requested of titleArtistQueries(query)) {
    const requestedTitle = searchText(requested.title);
    const requestedArtist = searchText(requested.artist);
    const artistMatches = requestedArtist && ` ${artist} `.includes(` ${requestedArtist} `);
    if (artistMatches && title === requestedTitle) return 115;
    if (artistMatches && requestedTitle && title.includes(requestedTitle)) structuredRank = 97;
  }
  if (structuredRank) return structuredRank;
  if (title.includes(target)) return 95;
  if (artist.includes(target) || album.includes(target)) return 85;
  const text = `${title} ${artist} ${album}`;
  return target.split(" ").every((token) => text.includes(token)) ? 75 : 0;
}

function recordingKey(track) {
  return `${searchText(track.title.replace(/\s*[([](?:feat\.?|ft\.?)[^\])]*[\])]/gi, ""))}|${searchText(leadArtist(track.artist))}`;
}

function sameRecording(a, b) {
  return a.id === b.id || (recordingKey(a) === recordingKey(b) &&
    (!a.duration || !b.duration || Math.abs(a.duration - b.duration) <= 13));
}

const sourceRank = (track) => track.stream ? (track.preview ? 2 : 3) : track.country ? 1 : 0;

export function uniqueRecordings(tracks) {
  const kept = [];
  for (const track of tracks) {
    const match = kept.findIndex((item) => sameRecording(item, track));
    if (match < 0) kept.push(track);
    else if (sourceRank(track) > sourceRank(kept[match])) kept[match] = track;
  }
  return kept;
}

export function mergeCatalogResults(tracks) {
  const youtube = tracks.filter((track) => track.provider === "YouTube Music");
  const other = uniqueRecordings(tracks.filter((track) => track.provider !== "YouTube Music"));
  const full = other.filter((track) => track.stream && !track.preview);
  return [...other, ...uniqueRecordings(youtube).filter((track) => !full.some((candidate) => sameRecording(candidate, track)))];
}

export function moodTag(track) {
  const tags = searchText(`${track.mood ?? ""} ${track.genre ?? ""} ${track.album ?? ""} ${track.title ?? ""}`);
  if (/\b(chill|ambient|unplugged|acoustic|lo fi|lofi|piano|sleep|slow|relaxing)\b/.test(tags)) return "chill";
  if (/\b(energetic|upbeat|workout|dance|party|house|edm|metal|club|remix|electronic)\b/.test(tags)) return "energetic";
  if (/\b(mellow|romantic|love|ballad|heartbreak|sad|melancholy)\b/.test(tags)) return "mellow";
  return "";
}

export function rankRadio(seed, candidates, excluded = []) {
  const mood = moodTag(seed);
  const artist = searchText(leadArtist(seed.artist));
  const language = searchText(seed.language);
  const genre = searchText(seed.genre);
  function score(track) {
    let points = track.recommended ? 22 : 0;
    if (language && track.language) points += searchText(track.language) === language ? 16 : -20;
    if (genre && searchText(track.genre) === genre) points += 10;
    if (mood && moodTag(track) === mood) points += 10;
    if (artist && searchText(leadArtist(track.artist)) === artist) points += 12;
    if (seed.audio && track.audio) {
      const energyDistance = Math.abs(seed.audio.energy - track.audio.energy);
      const brightnessDistance = Math.abs(seed.audio.brightness - track.audio.brightness);
      points += 12 + 36 * (1 - energyDistance) + 12 * (1 - brightnessDistance);
    }
    return points;
  }
  return uniqueRecordings(candidates)
    .filter((track) => !sameRecording(track, seed) && !excluded.some((item) => sameRecording(track, item)))
    .sort((a, b) => score(b) - score(a));
}

export function measureAudio(channel) {
  const stride = Math.max(1, Math.floor(channel.length / 24576));
  let squares = 0;
  let changes = 0;
  let count = 0;
  for (let index = 1; index < channel.length; index += stride) {
    squares += channel[index] ** 2;
    changes += (channel[index] < 0) !== (channel[index - 1] < 0) ? 1 : 0;
    count += 1;
  }
  return { energy: Math.min(1, Math.sqrt(squares / Math.max(count, 1)) * 3),
    brightness: Math.min(1, changes / Math.max(count, 1) * 4) };
}
