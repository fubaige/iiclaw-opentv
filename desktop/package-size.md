# Desktop package size

## Linux x64 measurements

The same Node 24, Electron 43.9.2, electron-builder 26.18.1 and Linux media build were used for both unsigned local builds. The baseline was `7d41d5f2`. Both used `OPENTV_API_ENV=test` and `--linux AppImage --x64 --publish never`. Extract each AppImage with `--appimage-extract` in a fresh directory and sum regular file lengths under `squashfs-root`, excluding symlinks.

| Bytes | Before | After | Saved |
| --- | ---: | ---: | ---: |
| AppImage including block map | 208,114,636 | 191,975,585 | 16,139,051 |
| Extracted files | 488,177,760 | 426,956,550 | 61,221,210 |
| Chromium locales | 48,122,115 | 2,603,670 | 45,518,445 |
| Example videos | 22,300,528 | 11,150,264 | 11,150,264 |
| Example thumbnails | 4,084,340 | 313,118 | 3,771,222 |
| Open Graph images | 779,911 | 0 | 779,911 |
| Media sources and build script | 14,549,016 | 14,549,016 | 0 |

The last five rows are components of the extracted total. Other small differences include the compiled application and crawler files. The PNG originals remain available to the brand asset generator and mounted poster API. Regenerate the four WebP derivatives at original resolution with Pillow 13, quality 82 and method 6 when the corresponding PNGs change.

## DMG format

Keep the current electron-builder default, UDZO (zlib). A local codec comparison used the extracted Linux files above, compressing independent blocks of up to 1 MiB per file and storing incompressible blocks raw. These results describe the codecs only. The macOS binaries, filesystem and disk image overhead will change the results.

| Candidate | Compressed bytes | Full decode in one local run |
| --- | ---: | ---: |
| UDZO / zlib level 9 | 189,283,845 | 1.64 s |
| ULFO / LZFSE | 187,634,729 | 1.58 s |
| UDBZ / bzip2 level 9 | 176,263,076 | 21.99 s |

ULFO is worth measuring on macOS. UDBZ saved the most bytes but took much longer to decode. Before changing the format, use the same unsigned app on each architecture to build all three variants with `-c.dmg.format=<format>` and publishing disabled. Compare bytes, build time, cold mount and copy time, and verify the installed app launches on Monterey and a current macOS version. Check the separate ZIP update path and repeat Gatekeeper and notarization checks on an approved signed candidate.

## Proposal for distributing media sources separately

Keep shipping the archives, build script, notices and macOS archive filtering until legal and release owners approve a replacement.

1. Ask counsel to review LGPL 2.1 §§4 and 6 for the actual binaries and distribution channels, including mirrors and offline redistribution. Confirm the required source access, duration, written offer if applicable, relinking or replacement instructions, and notice text. Review OpenH264, zlib and static runtime obligations too.
2. Prepare an immutable source set for each binary build. Include the exact FFmpeg and zlib archives, OpenH264 build sources, x86-64 patch, build scripts, configuration, licenses and rebuild instructions. Record hashes of the actual distributed files alongside upstream hashes. Key the set by component versions and build digest so patch changes cannot overwrite earlier sources.
3. After approval, publish that set alongside each release under a versioned path such as `desktop/sources/<build-digest>/`. Link it in the download listing, About and `MEDIA.txt`. Verify unauthenticated downloads, hashes, retention for old releases and an offline rebuild from the downloaded set on every platform.
4. Only after those checks pass, consider omitting the archives and retiring the macOS rewrite. Keep local notices and checksums. Block release on unavailable or mismatched sources and restore bundled sources if the distribution guarantee cannot be met.
