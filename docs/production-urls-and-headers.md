# Production URL, redirect and header gate

Launch is **NO-GO** until every item below is verified on the live project.
This document is the gate; it changes no live configuration by itself.
`productionAuthUrlIssues()` in `src/lib/url-safety.ts` encodes the URL rules
and is unit tested — run the intended values through it before applying them.

## Supabase Auth URLs (known gap: `site_url` is localhost, allow list empty, sign-up open)

- [ ] `site_url` is the production origin over HTTPS (never localhost).
- [ ] `uri_allow_list` contains only exact production callback URLs on the
      same origin as `site_url` — no `*` wildcards, no localhost, no
      third-party origins. A wildcard here is an open redirect that can leak
      auth tokens to an attacker site.
- [ ] Public sign-up is disabled (`disable_signup = true`); accounts come
      from invitations/platform provisioning only. Captcha and email rate
      limits are reviewed at the same time.
- [ ] Any future return-to parameter passes `safeInternalPath()`
      (`src/lib/url-safety.ts`); never redirect to a caller-supplied URL.

## Security headers

`src/lib/security-headers.ts` is applied by the server entry to every SSR,
API and error response: CSP, `nosniff`, referrer policy, permissions policy,
COOP/CORP, HSTS on HTTPS, and `Cache-Control: no-store` on HTML.

- [ ] Verify on the deployed origin, including a static asset and an API
      route (assets served outside the server entry need the same headers
      from the host): `curl -sI https://<production-origin>/`.
- [ ] CSP still allows `'unsafe-inline'` scripts/styles for TanStack
      hydration and inline UI styles. Moving to nonces is a tracked
      follow-up; do not widen `script-src`/`connect-src` beyond Supabase and
      Google Fonts without a review.
- [ ] `frame-ancestors` allows the Lovable editor preview. Remove the
      Lovable origins when production no longer needs preview embedding.

## Exports and print

- CSV export must go through `src/lib/csv.ts` (formula-injection safe).
  The reports design branch (PR #20) carries its own `report.ts` CSV helper
  without formula neutralization — adopt `src/lib/csv.ts` there and delete
  the duplicate before merging.
- Printed sheets (fees, grades, timetable) contain student PII by design;
  print CSS must keep navigation/actions off paper and staff must treat
  printouts as records. No print output may include signed URLs or tokens.
