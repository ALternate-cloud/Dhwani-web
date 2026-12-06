import assert from "node:assert/strict";
import test from "node:test";
import { parseYouTubeSongs } from "../youtube-music.mjs";
import { mergeCatalogResults } from "../catalog-tools.mjs";

test("YouTube Music songs carry recording metadata and a validated watch link", () => {
  const browse = (text, type) => ({ text, navigationEndpoint: { browseEndpoint: {
    browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: type } }
  } } });
  const renderer = {
    playlistItemData: { videoId: "-tsE6cIcRrM" },
    flexColumns: [
      [{ text: "Song To The Siren" }],
      [browse("This Mortal Coil", "MUSIC_PAGE_TYPE_ARTIST"), { text: " • " },
        browse("It’ll End In Tears", "MUSIC_PAGE_TYPE_ALBUM"), { text: " • " }, { text: "3:32" }]
    ].map((runs) => ({ musicResponsiveListItemFlexColumnRenderer: { text: { runs } } }))
  };
  const result = parseYouTubeSongs({ contents: [
    { musicResponsiveListItemRenderer: renderer },
    { musicResponsiveListItemRenderer: { ...renderer, playlistItemData: { videoId: "//evil.test/" } } }
  ] });
  assert.deepEqual(result, [{ id: "yt_-tsE6cIcRrM", title: "Song To The Siren", artist: "This Mortal Coil",
    album: "It’ll End In Tears", duration: 212, provider: "YouTube Music",
    externalUrl: "https://music.youtube.com/watch?v=-tsE6cIcRrM" }]);
});

test("YouTube Music remains an option alongside a preview or other store result", () => {
  const base = { title: "Song", artist: "Artist" };
  const yt = { ...base, id: "yt_1", provider: "YouTube Music", externalUrl: "https://music.youtube.com/watch?v=abcdefghijk" };
  const apple = { ...base, id: "apple_1", externalUrl: "https://music.apple.com/us/song/1" };
  const preview = { ...base, id: "saavn_1", stream: "/preview", preview: true };
  assert.deepEqual(mergeCatalogResults([apple, yt]), [apple, yt]);
  assert.deepEqual(mergeCatalogResults([preview, yt]), [preview, yt]);
  assert.deepEqual(mergeCatalogResults([{ ...preview, preview: false }, yt]), [{ ...preview, preview: false }]);
});
