import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { createLibrarySync } from "../library-sync.mjs";
import {
  androidSong, applyLibraryEdit, chunkLibraryPayload, diffLibrary, libraryHash, webLibrary
} from "../library-sync-model.mjs";

test("cloud songs use Android identity and strip device media URLs", async () => {
  const web = { id: "saavn_ref", title: "Track", artist: "Singer", duration: 93, stream: "https://audio.example/track" };
  const song = await androidSong(web, "browser-id");
  assert.deepEqual(song.sourceIds, { saavn: "ref" });
  assert.equal(song.durationMs, 93000);
  assert.equal(song.streamUrl, undefined);
  const local = await androidSong({ id: "file-a", title: "Private", local: true, stream: "blob:test" }, "browser-id");
  assert.equal(local.id, "unavailable_local:" + await libraryHash("browser-idfile-a"));
  assert.equal(local.isPlayable, false);
  assert.equal(local.streamUrl, undefined);
});

test("cloud edits merge remote additions, preserve Android metadata, and honor tombstones", async () => {
  const first = { id: "saavn_a", title: "A" };
  const second = { id: "saavn_b", title: "B" };
  const browser = { liked: [], playlists: [{ id: "list-test", name: "Before", tracks: [first] }] };
  const changed = { liked: [], playlists: [{ id: "list-test", name: "Rename", tracks: [first, second] }] };
  const [operation] = diffLibrary(browser, changed, "browser-id", { "p:list-test": { revision: 2 } });
  const remote = { revision: 3, item: { id: "list-test", name: "Before", description: "Android description",
    songs: [await androidSong(first, "browser-id"), { id: "saavn_c", title: "Android addition", trackNumber: 4 }] } };
  const merged = await applyLibraryEdit(remote, operation, "browser-id");
  assert.deepEqual(merged.item.songs.map(song => song.id), ["saavn_a", "saavn_c", "saavn_b"]);
  assert.equal(merged.item.songs[1].trackNumber, 4);
  assert.equal(merged.item.description, "Android description");
  assert.equal(merged.item.name, "Rename");
  assert.equal(await applyLibraryEdit({ revision: 3, deleted: true }, operation, "browser-id"), null);
});

test("playlist ids round trip and chunks preserve emoji across boundaries", async () => {
  const records = { "p:android-id": { revision: 2, item: { id: "android-id", name: "Native", songs: [
    { id: "itunes_12345", title: "One", sourceIds: { itunes: "12345" } }
  ] } } };
  const library = webLibrary(records);
  assert.deepEqual(library.playlists.map(({ id, cloudId }) => [id.startsWith("list-"), cloudId]), [[true, "android-id"]]);
  assert.equal(library.playlists[0].tracks[0].id, "apple_12345");
  const str = "x".repeat(39999) + "🎵";
  const chunks = chunkLibraryPayload(str);
  assert.equal(chunks[0].length, 39999);
  assert.equal(chunks.join(""), str);
});

test("guest import, offline undo, and account changes preserve independent libraries", async () => {
  const values = new Map();
  const storage = {
    get length() { return values.size; },
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
    key: (index) => [...values.keys()][index]
  };
  const guest = { liked: [], playlists: [{ id: "list-guest", name: "Guest playlist", tracks: [] }] };
  const likedSong = { id: "saavn_native", title: "Native like", sourceIds: { saavn: "native" } };
  const server = { first: {
    "p:phone": { revision: 1, item: { id: "phone", name: "From Android", songs: [] } },
    "f:saavn:native": { revision: 1, item: likedSong }
  }, second: {} };
  let callback;
  let uid;
  let online = true;
  let library;
  let status;
  const controller = createLibrarySync({
    storage, readGuest: () => structuredClone(guest),
    showLibrary: (next) => { library = next; },
    showStatus: (message) => { status = message; },
    loadServices: async () => ({
      currentUid: () => uid,
      onAccount: (changed) => { callback = changed; callback(null); },
      listen: () => () => {},
      read: async (account) => {
        if (!online) throw new Error("Offline");
        return structuredClone(server[account]);
      },
      commit: async (account, operation, device) => {
        const previous = server[account][operation.key];
        const patch = await applyLibraryEdit(previous, operation, device);
        if (!patch) return previous;
        const record = { ...patch, revision: (previous?.revision ?? 0) + 1, operationId: operation.id };
        server[account][operation.key] = record;
        return structuredClone(record);
      }
    })
  });
  const waitFor = async (predicate) => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (predicate()) return;
      await sleep(5);
    }
    assert.fail(`Library did not finish syncing (${status})`);
  };
  const switchAccount = (id) => { uid = id; callback(id ? { uid: id } : null); };
  await controller.start();
  switchAccount("first");
  await waitFor(() => status === "Library synced");
  assert.deepEqual(library.playlists.map((list) => list.name).sort(), ["From Android", "Guest playlist"]);
  const [favorite] = library.liked;
  online = false;
  controller.update({ ...library, liked: [] });
  controller.update({ ...library, liked: [favorite] });
  await waitFor(() => status.startsWith("Sync paused"));
  online = true;
  await controller.retry();
  assert.equal(server.first["f:saavn:native"].revision, 3);
  assert.equal(library.liked[0].id, favorite.id);
  switchAccount("second");
  await waitFor(() => status === "Library synced");
  assert.deepEqual(library, { liked: [], playlists: [] });
  switchAccount();
  assert.deepEqual(library, guest);
});
