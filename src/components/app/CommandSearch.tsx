import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  Building2,
  FileText,
  GitBranch,
  GraduationCap,
  LoaderCircle,
  School,
  Search,
  Users,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useCurrentOrg } from "@/lib/current-org";
import {
  matchPages,
  safeInternalPath,
  SEARCH_PAGES,
  type SearchHit,
  type SearchKind,
} from "@/lib/notifications";
import { globalSearchOptions, SEARCH_MAX_QUERY_LENGTH } from "@/lib/notifications-api";
import { useOrgPerms } from "@/lib/session";
import { rerankSearchHits } from "@/lib/search-rerank";
import { cn } from "@/lib/utils";

const KIND_ICONS: Record<SearchKind, typeof Search> = {
  student: GraduationCap,
  staff: School,
  section: Users,
  branch: GitBranch,
  organization: Building2,
  page: FileText,
};

/**
 * Real ⌘K command search: students, staff, sections, branches and
 * organizations come from the permission-gated global_search RPC;
 * pages are matched locally against the caller's permissions, and
 * the combined hits are re-ranked on the client with forgiving
 * Arabic matching (rerankSearchHits) while the server search itself
 * remains literal — stated in the dialog footer, not hidden.
 * Arrow keys move, Enter opens, Escape closes.
 */
export function CommandSearch({ disabled = false }: { disabled?: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { membership, memberships, setOrg } = useCurrentOrg();
  const orgId = membership?.organization_id ?? "";
  const perms = useOrgPerms(orgId);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [active, setActive] = useState(0);
  const [activeQuery, setActiveQuery] = useState(debounced);
  if (activeQuery !== debounced) {
    setActiveQuery(debounced);
    setActive(0);
  }
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // event.code, not event.key: on an Arabic keyboard layout the
      // physical K key reports "ن", so a key check never fires.
      if (!disabled && (event.metaKey || event.ctrlKey) && event.code === "KeyK") {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [disabled]);

  // Disabling (drawer opened over the shell) closes an already-open
  // dialog too, not just the shortcut: its portal sits outside the
  // inert regions, so a lingering open state would resurface.
  const [wasDisabled, setWasDisabled] = useState(disabled);
  if (disabled !== wasDisabled) {
    setWasDisabled(disabled);
    if (disabled) setOpen(false);
  }

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  const remote = useQuery({
    ...globalSearchOptions(orgId, debounced),
    enabled: open && Boolean(orgId) && debounced.length >= 2,
  });

  const hits = useMemo<SearchHit[]>(() => {
    if (debounced.length < 2) return [];
    const labels = new Map(SEARCH_PAGES.map((page) => [page.to, t(page.labelKey)]));
    const pages = matchPages(debounced, labels, perms.can, memberships.length > 0);
    return rerankSearchHits([...(remote.data ?? []), ...pages], debounced).slice(0, 30);
  }, [debounced, remote.data, perms, memberships.length, t]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const choose = (hit: SearchHit) => {
    const path = safeInternalPath(hit.link_path);
    if (!path) return;
    setOpen(false);
    setQuery("");
    if (hit.kind === "organization" && hit.organization_id) setOrg(hit.organization_id);
    void navigate({ to: path });
  };

  const onInputKey = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((value) => Math.min(value + 1, Math.max(hits.length - 1, 0)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((value) => Math.max(value - 1, 0));
    } else if (event.key === "Enter" && hits[active]) {
      event.preventDefault();
      choose(hits[active]);
    }
  };

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen(true)}
        aria-label={t("search.open")}
        className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg border bg-card px-3 text-sm text-muted-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:max-w-md"
      >
        <Search className="size-4 shrink-0" aria-hidden />
        <span className="truncate">{t("common.search")}</span>
        <kbd
          data-ux-secondary
          className="ms-auto hidden rounded border bg-muted px-1.5 text-[11px] sm:inline"
          dir="ltr"
        >
          ⌘K
        </kbd>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="top-[12%] max-w-xl translate-y-0 gap-0 overflow-hidden p-0">
          <DialogTitle className="sr-only">{t("search.title")}</DialogTitle>
          <div className="flex items-center gap-2 border-b px-4">
            <Search className="size-5 shrink-0 text-muted-foreground" aria-hidden />
            <Input
              autoFocus
              value={query}
              maxLength={SEARCH_MAX_QUERY_LENGTH}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={onInputKey}
              placeholder={t("search.placeholder")}
              aria-label={t("search.title")}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={hits.length > 0}
              aria-controls="command-search-results"
              aria-activedescendant={
                hits.length > 0 ? `command-search-option-${active}` : undefined
              }
              className="h-14 border-0 bg-transparent text-base shadow-none focus-visible:ring-0"
            />
            {remote.isFetching ? (
              <LoaderCircle
                className="size-4 shrink-0 animate-spin text-muted-foreground"
                aria-hidden
              />
            ) : null}
          </div>
          <div className="max-h-[55dvh] overflow-y-auto p-2">
            {debounced.length < 2 ? (
              <p className="px-3 py-8 text-center text-sm text-muted-foreground">
                {t("search.hint")}
              </p>
            ) : hits.length === 0 && remote.isError ? (
              <p className="px-3 py-8 text-center text-sm text-destructive" role="alert">
                {t("search.error")}
              </p>
            ) : hits.length === 0 && !remote.isFetching ? (
              <div className="px-3 py-8 text-center">
                <p className="text-sm text-muted-foreground">
                  {t("search.empty", { query: debounced })}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">{t("search.emptyHint")}</p>
              </div>
            ) : (
              <>
                {remote.isError ? (
                  <p className="px-3 py-2 text-xs text-destructive" role="alert">
                    {t("search.error")}
                  </p>
                ) : null}
                <ul
                  ref={listRef}
                  id="command-search-results"
                  role="listbox"
                  aria-label={t("search.results")}
                >
                  {hits.map((hit, index) => {
                    const Icon = KIND_ICONS[hit.kind];
                    return (
                      <li key={`${hit.kind}-${hit.id}`} role="presentation">
                        <button
                          type="button"
                          tabIndex={-1}
                          id={`command-search-option-${index}`}
                          role="option"
                          aria-selected={index === active}
                          data-index={index}
                          onMouseEnter={() => setActive(index)}
                          onClick={() => choose(hit)}
                          className={cn(
                            "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-start transition-colors",
                            index === active ? "bg-accent text-accent-foreground" : "",
                          )}
                        >
                          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                            <Icon className="size-4" aria-hidden />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{hit.title}</span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {t(`search.kind.${hit.kind}`)}
                              {hit.subtitle ? ` · ${hit.subtitle}` : ""}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </div>
          <div className="border-t px-4 py-2 text-[11px] leading-5 text-muted-foreground">
            {debounced.length >= 2 ? <p>{t("search.clientRerankNote")}</p> : null}
            <p data-ux-secondary>{t("search.keyboardHint")}</p>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
