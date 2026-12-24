# Arabic font

Noto Sans Arabic comes from the `@expo-google-fonts/noto-sans-arabic`
package (SIL Open Font License 1.1, OFL-1.1), not from font binaries
committed to this repository. There are no `.ttf` files under
`assets/fonts/` in the repository, so a fresh clone and an EAS build
need nothing beyond `bun install`.

`app/_layout.tsx` loads `NotoSansArabic_400Regular` and
`NotoSansArabic_700Bold` from the package via `expo-font`'s
`useFonts`, registered under the family names `NotoSansArabic` and
`NotoSansArabic-Bold` that the `fontFamily` tokens in
`components/madrasti/ui.tsx` reference. Arabic text therefore renders
identically offline on Android and iOS instead of depending on each
platform's fallback font.

Notes for the release owner:

- The web app uses IBM Plex Sans Arabic (Google Fonts). Switching the
  app to the same family means swapping this package for
  `@expo-google-fonts/ibm-plex-sans-arabic` and changing the two
  imports in `app/_layout.tsx` — see `docs/expo-parity.md`. That is a
  product decision, not a code blocker.
