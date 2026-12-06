import assert from "node:assert/strict";
import test from "node:test";
import { durationSummary, recordInk, visibleRecords } from "../vinyl-library.mjs";

test("long shelves mount only nearby records and retain the active keyboard target", () => {
  assert.deepEqual(visibleRecords(10000, 25, 24900, 100, 2, 4), [4, 994, 995, 996, 997, 998, 999, 1000, 1001]);
  assert.deepEqual(visibleRecords(0, 25, 0, 100, 2, 4), []);
  assert.deepEqual(visibleRecords(1, 25, 0, 100, 2, 0), [0]);
});

test("collection duration is truthful when tracks have missing metadata", () => {
  assert.equal(durationSummary([]), "0:00 total");
  assert.equal(durationSummary([{ duration: 20 }, { duration: 31 }]), "0:51 total");
  assert.equal(durationSummary([{ duration: 20 }, { duration: 0 }]), "0:20 known · 1 unknown");
  assert.equal(durationSummary([{ duration: -5 }]), "Duration unavailable");
  assert.equal(durationSummary([{ duration: 3665 }]), "1:01:05 total");
});

test("fallback cover colours are stable per recording", () => {
  assert.equal(recordInk({ id: "track-123", title: "Different spelling" }), recordInk({ id: "track-123" }));
  assert.notEqual(recordInk({ id: "track-0" }), recordInk({ id: "track-1" }));
});
