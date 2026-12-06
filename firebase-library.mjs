import { applyLibraryEdit, chunkLibraryPayload, libraryHash, validateLibraryItem } from "./library-sync-model.mjs";

const firebaseConfig = {
  apiKey: "AIzaSyDrk1qfTwGTEmo36k_KiIp_UAeu_JT6uv4",
  authDomain: "spotifly-d3135.firebaseapp.com",
  projectId: "spotifly-d3135",
  storageBucket: "spotifly-d3135.firebasestorage.app",
  messagingSenderId: "1012698391407",
  appId: "1:1012698391407:web:96d350d5d217b4a5657e9a"
};

export async function firebaseLibraryServices() {
  const sdk = "https://www.gstatic.com/firebasejs/13.4.0";
  const [apps, authentication, firestore] = await Promise.all([
    import(`${sdk}/firebase-app.js`), import(`${sdk}/firebase-auth.js`), import(`${sdk}/firebase-firestore.js`)
  ]);
  const app = apps.initializeApp(firebaseConfig);
  const auth = authentication.getAuth(app);
  const provider = new authentication.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const database = firestore.getFirestore(app);
  const service = firestoreLibrary(database, firestore);
  return {
    ...service,
    currentUid: () => auth.currentUser?.uid,
    onAccount: (callback) => authentication.onAuthStateChanged(auth, callback),
    signIn: () => authentication.signInWithPopup(auth, provider),
    signOut: () => authentication.signOut(auth)
  };
}

export function firestoreLibrary(database, sdk) {
  const { collection, doc, getDocFromServer, getDocsFromServer, onSnapshot, runTransaction, serverTimestamp } = sdk;
  const items = (uid) => collection(database, "users", uid, "libraryItems");
  const sameVersion = (a, b) => (a?.revision ?? 0) === (b?.revision ?? 0)
    && (a?.operationId ?? "") === (b?.operationId ?? "");

  async function readRecord(snapshot, cached, check) {
    const manifest = snapshot.data();
    if (!manifest) return null;
    const { key, revision, operationId = "", deleted = false, revisionId, chunkCount, payloadHash } = manifest;
    if (typeof key !== "string" || (!key.startsWith("p:") && !key.startsWith("f:"))) return null;
    if (!Number.isSafeInteger(revision) || revision < 1 || await libraryHash(key) !== snapshot.id) {
      throw new Error("The cloud library contains an invalid manifest.");
    }
    if (deleted) return { key, revision, operationId, deleted, item: null };
    if (sameVersion(manifest, cached) && cached.item && !cached.deleted) return cached;
    if (typeof revisionId !== "string" || !revisionId || !Number.isSafeInteger(chunkCount) || chunkCount < 1 || chunkCount > 100000) {
      throw new Error("The cloud library revision is incomplete.");
    }
    const payload = [];
    for (let index = 0; index < chunkCount; index += 20) {
      check();
      const group = await Promise.all(Array.from({ length: Math.min(20, chunkCount - index) }, async (_, offset) => {
        const chunk = await getDocFromServer(doc(snapshot.ref, "revisions", revisionId, "chunks", String(index + offset)));
        const value = chunk.data()?.payload;
        if (typeof value !== "string") throw new Error("A cloud library chunk is missing.");
        return value;
      }));
      payload.push(...group);
    }
    check();
    const json = payload.join("");
    if (await libraryHash(json) !== payloadHash) throw new Error("The cloud library revision failed its checksum.");
    const item = JSON.parse(json);
    if (!validateLibraryItem(key, item)) throw new Error("The cloud library record is invalid.");
    return { key, revision, operationId, deleted, item };
  }

  async function read(uid, cached, check) {
    check();
    const manifests = await getDocsFromServer(items(uid));
    check();
    const results = {};
    for (let index = 0; index < manifests.docs.length; index += 12) {
      const group = await Promise.all(manifests.docs.slice(index, index + 12).map((snapshot) =>
        readRecord(snapshot, cached[snapshot.data()?.key], check)));
      for (const record of group) if (record) results[record.key] = record;
    }
    return results;
  }

  async function commit(uid, operation, deviceId, check) {
    const itemRef = doc(items(uid), await libraryHash(operation.key));
    const receipt = doc(database, "users", uid, "libraryOperations", operation.id);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      check();
      const [base, delivered] = await Promise.all([getDocFromServer(itemRef), getDocFromServer(receipt)]);
      const current = await readRecord(base, null, check);
      if (delivered.exists()) return current;
      const patch = await applyLibraryEdit(current, operation, deviceId);
      const changed = patch && (patch.deleted !== Boolean(current?.deleted) ||
        JSON.stringify(patch.item) !== JSON.stringify(current?.item ?? null));
      const payload = changed && !patch.deleted ? JSON.stringify(patch.item) : "";
      const chunks = chunkLibraryPayload(payload);
      const checksum = await libraryHash(payload);
      const revisionId = crypto.randomUUID();

      for (let index = 0; index < chunks.length; index += 20) {
        check();
        await runTransaction(database, async (transaction) => {
          await transaction.get(itemRef);
          check();
          for (let offset = index; offset < Math.min(chunks.length, index + 20); offset += 1) {
            const ref = doc(itemRef, "revisions", revisionId, "chunks", String(offset));
            transaction.set(ref, { payload: chunks[offset] });
          }
        });
      }
      check();
      const published = await runTransaction(database, async (transaction) => {
        const [previousReceipt, latest] = await Promise.all([transaction.get(receipt), transaction.get(itemRef)]);
        check();
        if (previousReceipt.exists()) return true;
        if (!sameVersion(latest.data(), base.data())) return false;
        const revision = (current?.revision ?? 0) + Number(Boolean(changed));
        if (changed) transaction.set(itemRef, {
          key: operation.key, revision, deleted: patch.deleted, operationId: operation.id,
          revisionId, chunkCount: chunks.length, payloadHash: checksum, committedAt: serverTimestamp()
        });
        transaction.set(receipt, { key: operation.key, revision, accepted: Boolean(patch) });
        return true;
      });
      check();
      if (published) return readRecord(await getDocFromServer(itemRef), null, check);
    }
    throw new Error("The same item is being edited on another device. Try syncing again.");
  }

  function listen(uid, changed, failed) {
    return onSnapshot(items(uid), { includeMetadataChanges: true }, (snapshot) => {
      if (!snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites) changed();
    }, failed);
  }

  return { read, commit, listen };
}
