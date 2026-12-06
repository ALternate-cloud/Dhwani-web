import { applyLibraryEdit, diffLibrary, libraryHash, localCloudSongId, webLibrary } from "./library-sync-model.mjs";
import { firebaseLibraryServices } from "./firebase-library.mjs";

const prefix = "dhwani-cloud-v1:";
const empty = { liked: [], playlists: [] };

export function createLibrarySync({
  readGuest, showLibrary, showStatus, storage = localStorage, loadServices = firebaseLibraryServices
}) {
  let services;
  let loading;
  let active;
  let visibleUid;
  let lastEditTime = 0;

  function read(key, fallback) {
    try { return JSON.parse(storage.getItem(key)) ?? fallback; }
    catch { return fallback; }
  }

  function deviceId() {
    const key = prefix + "device";
    let id = storage.getItem(key);
    if (!id) {
      id = crypto.randomUUID();
      storage.setItem(key, id);
    }
    return id;
  }

  function check(session) {
    if (active !== session || services.currentUid() !== session.uid) {
      throw new DOMException("Account changed.", "AbortError");
    }
  }

  function pending(session) {
    const edits = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (!key?.startsWith(session.key + "op:")) continue;
      const edit = read(key, null);
      if (edit?.id && edit.key) edits.push(edit);
    }
    return edits.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }

  async function publish(session) {
    const version = ++session.viewVersion;
    const optimistic = { ...session.records };
    for (const edit of pending(session)) {
      const patch = await applyLibraryEdit(optimistic[edit.key], edit, session.device);
      if (patch) optimistic[edit.key] = { ...optimistic[edit.key], ...patch, operationId: edit.id };
    }
    check(session);
    if (version !== session.viewVersion) return;
    const library = webLibrary(optimistic);
    session.view = library;
    showLibrary(structuredClone(library), session.uid);
  }

  async function stageGuest(session) {
    const guest = readGuest();
    if (!guest.liked.length && !guest.playlists.length) return;
    const ownerKey = prefix + "guest-owner";
    const stagedKey = session.key + "guest-staged";
    const owner = storage.getItem(ownerKey);
    if ((owner && owner !== session.uid) || storage.getItem(stagedKey)) return;
    storage.setItem(ownerKey, session.uid);
    const edits = diffLibrary(empty, guest, session.device, {});
    for (const edit of edits) {
      const id = `web-import-${await libraryHash(session.device + edit.key)}`;
      check(session);
      storage.setItem(session.key + "op:" + id, JSON.stringify({ ...edit, id, createdAt: 0 }));
    }
    storage.setItem(stagedKey, "true");
  }

  async function sync(session = active) {
    if (!session) return;
    session.dirty = true;
    if (session.running) return;
    session.running = true;
    try {
      while (session.dirty) {
        check(session);
        session.dirty = false;
        showStatus("Syncing library…", { account: true });
        const records = await services.read(session.uid, session.records, () => check(session));
        check(session);
        storage.setItem(session.key + "records", JSON.stringify(records));
        session.records = records;
        await stageGuest(session);
        await publish(session);
        while (true) {
          check(session);
          const operation = pending(session)[0];
          if (!operation) break;
          const result = await services.commit(session.uid, operation, session.device, () => check(session));
          check(session);
          if (result) session.records[operation.key] = result;
          else delete session.records[operation.key];
          storage.setItem(session.key + "records", JSON.stringify(session.records));
          storage.removeItem(session.key + "op:" + operation.id);
        }
        await publish(session);
      }
      showStatus("Library synced", { account: true });
    } catch (error) {
      if (active === session && error.name !== "AbortError") {
        showStatus("Sync paused. Changes are saved in this browser.", { account: true, retry: true });
      }
    } finally {
      session.running = false;
    }
  }

  function accountChanged(user) {
    if (active?.uid === user?.uid && active) return;
    const previous = active;
    previous?.unsubscribe?.();
    active = undefined;
    if (!user) {
      showStatus("Sign in to sync playlists", {});
      if (visibleUid) showLibrary(readGuest(), undefined);
      visibleUid = undefined;
      return;
    }
    const uid = user.uid;
    const key = `${prefix}account:${uid}:`;
    visibleUid = uid;
    showLibrary(structuredClone(empty), uid);
    try {
      active = { uid, key, device: deviceId(), records: read(key + "records", {}), view: empty, viewVersion: 0 };
      const session = active;
      showStatus("Syncing library…", { account: true });
      void publish(session).catch(() => {});
      session.unsubscribe = services.listen(uid, () => {
        if (active === session) void sync(session);
      }, () => {
        if (active === session) showStatus("Sync paused. Try again when connected.", { account: true, retry: true });
      });
      void sync(session);
    } catch {
      showStatus("This browser could not save your sync profile.", { account: true, retry: true });
    }
  }

  function start() {
    if (!loading) {
      showStatus("Preparing Google sign-in…", { loading: true });
      loading = loadServices().then((result) => {
        services = result;
        services.onAccount(accountChanged);
      }).catch(() => {
        loading = undefined;
        showStatus("Google sign-in could not load.", { retry: true });
      });
    }
    return loading;
  }

  function toggleAccount() {
    if (!services) return start();
    if (services.currentUid()) {
      return services.signOut().catch(() => showStatus("Could not sign out. Try again.", { account: true }));
    }
    return services.signIn().catch((error) => {
      const message = error.code === "auth/unauthorized-domain"
        ? "Authorize this hostname in Firebase Authentication to sign in."
        : error.code === "auth/popup-closed-by-user" ? "Google sign-in closed. Try again."
        : "Google sign-in could not complete. Try again.";
      showStatus(message, {});
    });
  }

  function update(library) {
    const session = active;
    if (!session) return Boolean(services?.currentUid());
    try {
      check(session);
      const edits = diffLibrary(session.view, library, session.device, session.records);
      const added = [];
      try {
        const previousEdits = new Map(pending(session).map((edit) => [edit.key, edit.id]));
        for (const edit of edits) {
          const id = crypto.randomUUID();
          const createdAt = lastEditTime = Math.max(Date.now(), lastEditTime + 1);
          const key = session.key + "op:" + id;
          storage.setItem(key, JSON.stringify({ ...edit, id, createdAt, predecessor: previousEdits.get(edit.key) }));
          added.push(key);
        }
      } catch (error) {
        added.forEach((key) => storage.removeItem(key));
        throw error;
      }
      session.view = structuredClone(library);
      session.viewVersion++;
      if (edits.length) void sync(session);
    } catch (error) {
      if (error.name !== "AbortError") {
        showStatus("This edit could not be saved. Free browser storage and try again.", { account: true });
        queueMicrotask(() => {
          if (active === session) showLibrary(structuredClone(session.view), session.uid);
        });
      }
    }
    return true;
  }

  return {
    start, toggleAccount, update,
    retry() {
      if (active) return sync(active);
      const uid = services?.currentUid();
      if (uid) return accountChanged({ uid });
      return start();
    },
    localTrackId: (id) => localCloudSongId(id, deviceId()),
    browserStorageChanged: (key, value) => {
      if (value && active && key?.startsWith(active.key + "op:")) void sync(active);
    }
  };
}
