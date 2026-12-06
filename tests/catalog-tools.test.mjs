import assert from "node:assert/strict";
import test from "node:test";
import { searchRank, uniqueRecordings, rankRadio, measureAudio } from "../catalog-tools.mjs";

test("search matches a title and artist across punctuation and Latin accents", () => {
  const song = { title: "Déjà Vu", artist: "Beyoncé" };
  assert.ok(searchRank(song, "deja vu — beyonce") > searchRank({ title: "Deja Vu Mix", artist: "Other" }, "deja vu — beyonce"));
  assert.equal(searchRank({ title: "बारिश" }, "बुरिश"), 0);
  assert.ok(searchRank({ title: "चिंगारी कोई भड़के" }, "चिंगारी") > 0);
});

test("natural title-by-artist queries retain exact songs and reject different artists", () => {
  const track = { title: "Ishqa Ve", artist: "Zeeshan Ali, Yuvraj Tung" };
  assert.ok(searchRank(track, "Ishqa Ve by Zeeshan Ali") >= 110);
  assert.equal(searchRank({ ...track, artist: "Kanth Kaler" }, "Ishqa Ve by Zeeshan Ali"), 0);
  assert.equal(searchRank({ title: "Stand by Me", artist: "Ben E. King" }, "Stand by Me"), 120);
  assert.ok(searchRank({ title: "Stand by Me", artist: "Ben E. King" }, "Stand by Me by Ben E King") >= 110);
  assert.ok(searchRank({ title: "Game of Pricks", artist: "Guided by Voices" }, "Game of Pricks by Guided by Voices") >= 110);
});

test("deduplication prefers playable tracks but preserves distinct versions", () => {
  const base = { title: "Song", artist: "Artist", duration: 200 };
  const external = { ...base, id: "apple_1", externalUrl: "https://music.apple.com/us/song/1" };
  const playable = { ...base, id: "saavn_1", stream: "/track" };
  const live = { ...base, id: "saavn_2", title: "Song (Live)", stream: "/live" };
  assert.deepEqual(uniqueRecordings([external, playable, live]), [playable, live]);
  const preview = { ...playable, preview: true };
  assert.deepEqual(uniqueRecordings([preview, { ...external, country: "in", externalUrl: undefined }]), [preview]);
});

test("radio prefers similar sound and language, and excludes queued recordings", () => {
  const seed = { id: "seed", title: "Seed", artist: "A", language: "hindi", audio: { energy: .2, brightness: .1 } };
  const quiet = { id: "a", title: "Quiet", artist: "B", language: "hindi", audio: { energy: .22, brightness: .08 } };
  const loud = { id: "b", title: "Loud", artist: "A", language: "hindi", audio: { energy: .9, brightness: .9 } };
  assert.deepEqual(rankRadio(seed, [seed, loud, quiet]), [quiet, loud]);
  assert.deepEqual(rankRadio(seed, [loud, quiet], [quiet]), [loud]);
  const samples = Float32Array.from({ length: 16000 }, (_, index) => Math.sin(index / 8) * .2);
  assert.ok(measureAudio(samples).energy > measureAudio(new Float32Array(16000)).energy);
});
