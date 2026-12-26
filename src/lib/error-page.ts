// Last-resort server error page: no bundle, no fonts, no i18n runtime and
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
      body { font: 15px/1.7 "IBM Plex Sans Arabic", system-ui, sans-serif; background: #f6f1e7; color: #1e2b26; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 1.5rem; }
      .sheet { max-width: 28rem; width: 100%; background: #fffdf8; border: 1px solid #d8cfbb; border-inline-start: 3px solid #c98a72; border-radius: 0.625rem; padding: 2rem; }
      h1 { font-size: 1.25rem; margin: 0 0 0.5rem; padding-block-end: 0.75rem; border-block-end: 3px double #8a6414; }
      p { color: #4f5d54; margin: 1rem 0 1.5rem; }
      .actions { display: flex; gap: 0.5rem; flex-wrap: wrap; }
      a, button { padding: 0.625rem 1rem; border-radius: 0.375rem; font: inherit; cursor: pointer; text-decoration: none; border: 1px solid transparent; }
      .primary { background: #175c3a; color: #fffdf8; }
      .secondary { background: #fffdf8; color: #1e2b26; border-color: #7a7261; }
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
