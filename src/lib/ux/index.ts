/**
 * UX foundations (audit items 1, 3, 4, 8, 9, 10), isolated from the
 * existing screens until each integration change wires one in:
 * - preferences: font size, simple mode, sun contrast.
 * - arabic-search: forgiving Arabic matching/ranking for client lists
 *   and for re-ranking global-search results.
 * - drafts: autosaved form drafts with expiry and user/org isolation.
 * - undo: execute-then-undo window for reversible actions.
 */
export * from "./arabic-search";
export * from "./drafts";
export * from "./preferences";
export * from "./undo";
