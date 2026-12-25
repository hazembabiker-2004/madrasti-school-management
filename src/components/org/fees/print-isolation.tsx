/**
 * Print isolation for finance dialogs (receipt slip, student
 * statement): while such a dialog is open, paper shows only its
 * `.finance-print-area` — never the fees page/table behind it.
 * Everything else at body level (app shell, dialog overlay, toasts)
 * is display:none in print, which also collapses its height so no
 * blank pages follow; the area itself is un-fixed and un-clipped.
 * Radix portals the dialog content straight onto <body>, so the area
 * IS a body child: `:has()` alone would not match it (it only sees
 * descendants) and would hide the slip itself — hence the explicit
 * `:not(.finance-print-area)` guard, plus the ancestor form in case
 * the portal target ever gains a wrapper. The dialog's own close (X)
 * button is a direct child of the area and never reaches paper.
 * Screen rendering is untouched, and the style unmounts with the
 * dialog, restoring normal whole-page printing.
 */
export function FinancePrintIsolation() {
  return (
    <style>{`@media print {
      body > *:not(.finance-print-area):not(:has(.finance-print-area)) { display: none !important; }
      body > *:has(.finance-print-area) > *:not(.finance-print-area):not(:has(.finance-print-area)) { display: none !important; }
      .finance-print-area {
        position: static !important;
        inset: auto !important;
        transform: none !important;
        translate: none !important;
        width: 100% !important;
        max-width: none !important;
        max-height: none !important;
        overflow: visible !important;
        border: none !important;
        box-shadow: none !important;
      }
      .finance-print-area > button { display: none !important; }
    }`}</style>
  );
}
