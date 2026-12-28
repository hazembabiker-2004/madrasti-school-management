# Arabic fonts — self-hosted subsets (SPEC §3)

Headings: **Noto Kufi Arabic** 700/800. Body: **IBM Plex Sans
Arabic** 400/500/600. Both families are SIL Open Font License 1.1;
the licence texts are committed as plain text beside the generated
binaries (`OFL-NotoKufiArabic.txt`, `OFL-IBMPlexSansArabic.txt`,
also in `public/fonts/` for the web).

## Provenance (fetched 2026-12-28, official google/fonts repo)

- `ofl/notokufiarabic/NotoKufiArabic[wght].ttf` (variable, wght
  100–900) — sha256
  `494f6b61469d7a02a2d63f0fc4930bb007388d8cfe551de5eb98354e100889f3`
- `ofl/ibmplexsansarabic/IBMPlexSansArabic-{Regular,Medium,SemiBold}.ttf`
  — sha256 `6f611412270a132bbac838da9259d4c68569b4175f3b3b8fa3fa36a30b56dab9`,
  `b8363ab9f733dfa4f8e96b8b2102c24b5cf4110fb96d1d3d9a9412f6fb49cf74`,
  `597bd5502e5997be4414e4c9c88834b30ff3784250c84f20bce2b20e53ebd467`

## Subset recipe (fontTools)

Kufi is instantiated at wght 700 and 800
(`fontTools.varLib.instancer`), then every weight is subset with
`python3 -m fontTools.subset`:

- unicodes: `U+0020-007E,U+00A0-00FF,U+0600-06FF,U+0750-077F,`
  `U+08A0-08FF,U+2000-206F,U+20AC,U+2190-2199,U+2212,U+2605,`
  `U+2713,U+2717` (Arabic + Latin + punctuation; presentation-form
  glyphs still arrive through GSUB shaping closure)
- layout features: `kern,liga,clig,calt,ccmp,locl,init,medi,fina,`
  `isol,rlig,mark,mkmk,tnum,lnum`
- `--name-IDs=* --notdef-outline --no-hinting --desubroutinize`

Outputs: subset TTF here for Expo (`app/_layout.tsx` loads them via
`expo-font` `useFonts` under the `fontFamily` token names in
`components/madrasti/theme.ts`; ~502 KB total) and the same subsets
as woff2 in `public/fonts/` for the web (`@font-face` in
`src/styles.css`, ~181 KB total, each weight fetched only when
used). No third-party font host is contacted on either platform.

## Storage: text parts, assembled binaries

The binaries cannot travel through the text-only GitHub channel
(`push_files`), so — exactly like the APKs in `downloads-src/` —
each font is committed as one gzip+base64 text part under
`fonts-src/web/` or `fonts-src/expo/`, and `fonts-src/manifest.json`
pins every part's SHA-256 plus the assembled file's size and
SHA-256. `scripts/assemble-fonts.mjs` decodes the parts back to
`public/fonts/*.woff2` and `expo/assets/fonts/*.ttf` and fails
closed on any mismatch; the generated binaries are gitignored.
Assembly is wired into the web `dev`/`build`/`test`/`quality`
scripts, every Expo `start`/`dev`/`android`/`ios`/`build`/`test`/
`typecheck` script, and the EAS `eas-build-pre-install` hook.
Before a raw `expo prebuild` (or any direct `expo` CLI run outside
those scripts), assemble first: `bun run assemble:fonts` at the
repository root, or `bun run fonts` inside `expo/`. A fresh clone
therefore needs nothing beyond the committed text files.

After re-subsetting, re-encode each changed font and update its
manifest entry (part `chars`/`sha256`, file `sizeBytes`/`sha256`,
`gzipBytes`):

```bash
gzip -9 -n -c <font-file> | base64 -w0 > fonts-src/<web|expo>/<font-file>.b64
sha256sum <font-file> fonts-src/<web|expo>/<font-file>.b64
```

(`chars` is the base64 length without the trailing newline; the
part fingerprint hashes that text.) `scripts/assemble-fonts.test.mjs`
guards the manifest fingerprints and the wiring.
