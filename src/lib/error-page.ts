// Last-resort server error page: no bundle, no i18n runtime and
// no inline script or event handler (production CSP refuses both; the
// retry action is a plain same-URL anchor), so
// it carries the «دفتر المدرسة» identity by hand — paper ground, ink text,
// ledger margin at the start edge, brass double rule, chalkboard-green
// action — and speaks Arabic first, like the rest of the product.
//
// Credential scrub (pentest5): when the failed request URL carried a
// token_hash/code/state, the caller passes the scrubbed path and this
// page meta-refreshes to it immediately (no script needed, CSP-safe),
// so the credential leaves the address bar and history instead of
// resting on a dead-end page. The refresh target is already clean,
// so a still-failing page cannot refresh-loop. The retry anchor
// points at the scrubbed path for the same reason.
export function renderErrorPage(scrubbedPath?: string | null): string {
  const target = scrubbedPath ? escapeAttribute(scrubbedPath) : null;
  return `<!doctype html>
<html lang="ar" dir="rtl">
  <head>
    <meta charset="utf-8" />
    ${target ? `<meta http-equiv="refresh" content="0;url=${target}" />` : ""}
    <title>مدرستي — لم تُحمَّل الصفحة</title>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      @font-face { font-family: "IBM Plex Sans Arabic"; src: url("/fonts/ibm-plex-sans-arabic-400.woff2") format("woff2"); font-weight: 400; font-display: swap; }
      @font-face { font-family: "Noto Kufi Arabic"; src: url("/fonts/noto-kufi-arabic-800.woff2") format("woff2"); font-weight: 800; font-display: swap; }
      body { font: 15px/1.7 "IBM Plex Sans Arabic", system-ui, sans-serif; background: #fbf3df; background-image: repeating-linear-gradient(to bottom, transparent 0, transparent 27px, #e7dcc0 27px, #e7dcc0 28px); color: #22312a; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 1.5rem; }
      .sheet { max-width: 28rem; width: 100%; background: #fffcf3; border: 1px solid #9cc3a8; border-inline-start: 1.5px solid #c14a3a; border-radius: 1.125rem; box-shadow: 0 2px 10px rgba(23,58,94,.07); padding: 2rem; }
      h1 { font-family: "Noto Kufi Arabic", sans-serif; color: #173a5e; font-size: 1.5rem; margin: 0 0 0.5rem; padding-block-end: 0.75rem; border-block-end: 3px wavy #14684a; }
      p { color: #5c6b60; margin: 1rem 0 1.5rem; }
      .actions { display: flex; gap: 0.5rem; flex-wrap: wrap; }
      a, button { padding: 0.625rem 1rem; border-radius: 0.875rem; min-height: 3rem; display: inline-flex; align-items: center; font: inherit; cursor: pointer; text-decoration: none; border: 1px solid transparent; }
      .primary { background: #14684a; color: #ffffff; font-weight: 700; }
      .secondary { background: #fffcf3; color: #14684a; border: 1.5px solid #14684a; font-weight: 700; }
    </style>
  </head>
  <body>
    <div class="sheet">
      <h1>لم تُحمَّل الصفحة</h1>
      <p>حدث خلل من جهتنا. جرّب التحديث أو عد إلى الصفحة الرئيسية.</p>
      <div class="actions">
        <a class="primary" href="${target ?? ""}">حاول مرة أخرى</a>
        <a class="secondary" href="/">العودة إلى الرئيسية</a>
      </div>
    </div>
  </body>
</html>`;
}

/** Attribute-escape a server-computed path before embedding it. */
function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
