import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  Building2,
  FileText,
  GitBranch,
  GraduationCap,
  LoaderCircle,
  School,
  ChevronLeft,
  Search,
  Users,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { DaftarMascot } from "@/components/app/MosaicWelcome";
import { Squiggle } from "@/components/app/notebook";
import { pastelClass, pastelFor } from "@/components/app/notebook-pastel";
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
  const [kindFilter, setKindFilter] = useState<SearchKind | "all">("all");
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
    const all = rerankSearchHits([...(remote.data ?? []), ...pages], debounced);
    return (kindFilter === "all" ? all : all.filter((hit) => hit.kind === kindFilter)).slice(0, 30);
  }, [debounced, remote.data, perms, memberships.length, t, kindFilter]);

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
        className="flex h-12 min-w-0 flex-1 items-center gap-2 rounded-lg border-[1.5px] border-border bg-card px-4 text-sm text-muted-foreground transition-colors hover:border-border-green focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-chip-green sm:max-w-md"
      >
        <Search className="size-4 shrink-0" aria-hidden />
        <span className="truncate">{t("common.search")}</span>
        <kbd
          data-ux-secondary
          className="ms-auto hidden rounded-full bg-chip-sand px-2 py-0.5 text-[11px] font-semibold text-chip-sand-foreground sm:inline"
          dir="ltr"
        >
          ⌘K
        </kbd>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="top-[12%] max-w-xl translate-y-0 gap-0 overflow-hidden p-0">
          <div className="px-5 pt-5">
            <DialogTitle className="font-display text-[28px] font-extrabold leading-[34px] text-ink-navy">
              {t("search.title")}
            </DialogTitle>
            <Squiggle className="mt-1" />
          </div>
          <div className="mx-4 mt-4 flex items-center gap-2 rounded-lg border-[1.5px] border-border bg-card px-3 focus-within:border-primary focus-within:shadow-[0_0_0_3px_var(--chip-green-bg)]">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-chip-green text-primary">
              <Search className="size-4" aria-hidden />
            </span>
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
              className="h-14 border-0 bg-transparent px-1 text-base shadow-none focus-visible:shadow-none"
            />
            {remote.isFetching ? (
              <LoaderCircle
                className="size-4 shrink-0 animate-spin text-muted-foreground"
                aria-hidden
              />
            ) : query ? (
              <button
                type="button"
                aria-label={t("search.clear")}
                onClick={() => setQuery("")}
                className="grid size-11 shrink-0 place-items-center rounded-full bg-chip-rose text-stamp focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-chip-rose"
              >
                <X className="size-4" aria-hidden />
              </button>
            ) : null}
          </div>
          <div
            className="flex flex-wrap gap-2 px-4 pt-3"
            role="group"
            aria-label={t("search.title")}
          >
            {(
              [
                ["all", "search.filterAll"],
                ["student", "search.filterStudents"],
                ["staff", "search.filterTeachers"],
                ["section", "search.filterSections"],
              ] as const
            ).map(([kind, key]) => (
              <button
                key={kind}
                type="button"
                aria-pressed={kindFilter === kind}
                onClick={() => {
                  setKindFilter(kind);
                  setActive(0);
                }}
                className={
                  kindFilter === kind
                    ? "min-h-11 rounded-full bg-primary px-4 text-sm font-bold text-white focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-chip-green"
                    : "min-h-11 rounded-full border border-border bg-card px-4 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-chip-green"
                }
              >
                {t(key)}
              </button>
            ))}
          </div>
          <div className="max-h-[55dvh] overflow-y-auto p-2">
            {debounced.length < 2 ? (
              <div className="px-3 py-6 text-center">
                <DaftarMascot pose="search" className="mx-auto size-20" />
                <p className="mt-2 text-sm text-muted-foreground">{t("search.hint")}</p>
              </div>
            ) : hits.length === 0 && remote.isError ? (
              <p className="px-3 py-8 text-center text-sm text-destructive" role="alert">
                {t("search.error")}
              </p>
            ) : hits.length === 0 && !remote.isFetching ? (
              <div className="px-3 py-6 text-center">
                <DaftarMascot pose="search" className="mx-auto size-20" />
                <p className="mt-2 text-sm text-muted-foreground">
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
                <p className="flex items-center justify-between px-3 pb-2 pt-1">
                  <span className="font-display text-lg font-bold text-ink-navy">
                    {t("search.results")}
                  </span>
                  <span className="text-sm tabular-nums text-muted-foreground">
                    {t("search.resultsCount", { count: hits.length })}
                  </span>
                </p>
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
                            "notebook-surface mb-2 flex w-full items-center gap-3 px-3 py-2.5 text-start transition-colors",
                            index === active ? "border-primary bg-chip-green/60" : "",
                          )}
                        >
                          <span
                            className={cn(
                              "flex size-12 shrink-0 items-center justify-center rounded-[14px]",
                              pastelClass(pastelFor(hit.kind)),
                            )}
                          >
                            <Icon className="size-5" aria-hidden />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{hit.title}</span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {t(`search.kind.${hit.kind}`)}
                              {hit.subtitle ? ` · ${hit.subtitle}` : ""}
                            </span>
                          </span>
                          <ChevronLeft
                            className="size-5 shrink-0 text-muted-foreground rtl:rotate-0 ltr:rotate-180"
                            aria-hidden
                          />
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
