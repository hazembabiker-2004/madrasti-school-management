# Bundled Arabic font

`NotoSansArabic-Regular.ttf` and `NotoSansArabic-Bold.ttf` are Noto Sans
Arabic, licensed under the SIL Open Font License 1.1 (OFL-1.1), bundled
so Arabic text renders identically offline on Android and iOS instead of
depending on each platform's fallback font. They are loaded in
`app/_layout.tsx` via `expo-font` and referenced through the
`fontFamily` tokens in `components/madrasti/ui.tsx`.

Notes for the release owner:

- The web app uses IBM Plex Sans Arabic (Google Fonts). Switching the
  app to the same family means adding the
  `@expo-google-fonts/ibm-plex-sans-arabic` dependency (or licensed
  IBM Plex files) and changing the two `require` paths and family
  names — see `docs/expo-parity.md`. That is a product decision, not a
  code blocker.
- These are binary files. The text-only GitHub snapshot push used for
  this repository cannot carry them (the same limitation the generated
  icon PNG works around in `scripts/generate-icon.mjs`), so they must
  reach the repository through a normal git commit before an EAS build
  from a fresh clone. A build from this working tree includes them.
