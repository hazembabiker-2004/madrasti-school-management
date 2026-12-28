import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useRouterState } from "@tanstack/react-router";
import {
  Award,
  ChartNoAxesColumn,
  Bell,
  BookOpen,
  Building2,
  CalendarCheck,
  CalendarDays,
  ClipboardCheck,
  GraduationCap,
  HeartHandshake,
  CreditCard,
  GitBranch,
  Hash,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Network,
  Palette,
  Plus,
  ScrollText,
  School,
  Settings2,
  ShieldCheck,
  Sun,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Brand } from "@/components/app/Brand";
import { pastelClass, pastelFor } from "@/components/app/notebook-pastel";
import { DaftarHelpBanner, DaftarHelpButton } from "@/components/app/DaftarHelp";
import { UndoToast } from "@/components/app/UndoToast";
import { UxComfortButton } from "@/components/app/UxComfort";
import { CommandSearch } from "@/components/app/CommandSearch";
import { NotificationCenter } from "@/components/app/NotificationCenter";
import { SyncBanner, SyncPill } from "@/components/app/SyncStatus";
import { PrintFooter, PrintHeader } from "@/components/app/print";
import { OrgSwitcher } from "@/components/org/OrgSwitcher";
import { ConfirmAction } from "@/components/org/shared";
import { Button } from "@/components/ui/button";
import { useCurrentOrg } from "@/lib/current-org";
import { offlineWorkCount, setOfflineOrg } from "@/lib/offline";
import { flushOfflineQueue, setSyncInvalidator, startOfflineSync } from "@/lib/offline-sync";
import { orgName, usePrefs } from "@/lib/prefs";
import { hasPlatformPerm, PLATFORM_PERMS } from "@/lib/platform";
import { classifyMemberRole, ORG_NAV_GROUPS, primaryOrgNav, visibleOrgNav } from "@/lib/role-nav";
import { selfKind } from "@/lib/self-record";
import { selfIdentityOptions } from "@/lib/self-record-api";
import { portalLinksOptions } from "@/lib/family-api";
import { useCtx, useOrgPerms, useSignOut } from "@/lib/session";
import { trapTabWithin } from "@/lib/focus-trap";
import { cn } from "@/lib/utils";

type NavItem = { to: string; key: string; shortKey?: string; icon: typeof LayoutDashboard };

// Set when a drawer link is followed: the shell remounts with the new
// route, so the closing shell cannot move focus itself -- the next
// shell consumes this flag and focuses its main landmark instead of
// leaving focus on <body> where the unmounted link was.
const FOCUS_MAIN_AFTER_DRAWER_NAV = "madrasti.focusMainAfterDrawerNav";
// A navigation that was cancelled (or targeted the current page)
// must not leave a flag that steals focus from a later, unrelated
// drawer close: the flag carries its timestamp, expires quickly,
// and is only consumed by a shell that never had the drawer open
// (the remounted post-navigation shell). Storage access itself can
// throw (blocked cookies/private modes), so every touch is guarded.
const FOCUS_FLAG_TTL_MS = 10_000;

function writeFocusFlag() {
  try {
    sessionStorage.setItem(FOCUS_MAIN_AFTER_DRAWER_NAV, String(Date.now()));
  } catch {
    // Focus return is best-effort; storage failure must not break nav.
  }
}

function clearFocusFlag() {
  try {
    sessionStorage.removeItem(FOCUS_MAIN_AFTER_DRAWER_NAV);
  } catch {
    // Same best-effort contract as writeFocusFlag.
  }
}

function consumeFocusFlag(): boolean {
  try {
    const raw = sessionStorage.getItem(FOCUS_MAIN_AFTER_DRAWER_NAV);
    if (raw === null) return false;
    sessionStorage.removeItem(FOCUS_MAIN_AFTER_DRAWER_NAV);
    const writtenAt = Number(raw);
    return Number.isFinite(writtenAt) && Date.now() - writtenAt <= FOCUS_FLAG_TTL_MS;
  } catch {
    return false;
  }
}
type NavGroup = { key: string; items: NavItem[] };

/** Icons for the permission-filtered organization index (role-nav). */
const ORG_NAV_ICONS: Record<string, typeof LayoutDashboard> = {
  "/org": Building2,
  "/org/family": HeartHandshake,
  "/org/profile": Settings2,
  "/org/branches": GitBranch,
  "/org/departments": Network,
  "/org/users": Users,
  "/org/roles": KeyRound,
  "/org/academics": BookOpen,
  "/org/students": GraduationCap,
  "/org/staff": School,
  "/org/enrollments": CalendarCheck,
  "/org/attendance": ClipboardCheck,
  "/org/grades": Award,
  "/org/timetable": CalendarDays,
  "/org/fees": Wallet,
  "/org/reports": ChartNoAxesColumn,
  "/org/notifications": Bell,
  "/org/registration": Hash,
  "/org/subscription": CreditCard,
  "/org/audit": ScrollText,
  "/org/branding": Palette,
};

function isActive(item: NavItem, pathname: string) {
  return item.to === "/platform" || item.to === "/org"
    ? pathname === item.to
    : pathname === item.to ||
        (item.to === "/org/family" && pathname.startsWith("/org/family/")) ||
        (item.to === "/platform/organizations" &&
          pathname.startsWith("/platform/organizations/") &&
          pathname !== "/platform/organizations/new");
}

/**
 * Madrasti shell as a bound register, responsive in three bands
 * (salvaged from PR #46, notebook-adapted): the sidebar is the cover
 * and section index (right in RTL), the page is a sheet on paper, and
 * the title sits over the brass double rule of an official form.
 * - phone (<md): the index leaves the flow; a fixed thumb bar in
 *   register-cover green carries the primary destinations and opens
 *   the full index as a drawer from the inline-start edge.
 * - tablet (md–lg): a sticky icon rail; the same drawer, with full
 *   labels and the organization switcher, opens over it.
 * - desktop (lg+): the full grouped index, as before.
 * Touch targets stay at least 44px below lg, safe-area insets keep
 * the chrome clear of notches, and logical properties mirror RTL/LTR.
 * Command search, notifications, language, theme and account keep
 * their behaviour; nothing of the shell prints.
 */
export function AppShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const routerPathname: unknown = useRouterState({ select: (s) => s.location.pathname });
  const pathname = typeof routerPathname === "string" ? routerPathname : "";
  const { lang, theme, setLang, setTheme } = usePrefs();
  const signOut = useSignOut();
  // Signing out purges unsent on-device work: warn with the real
  // count (all organizations) instead of deleting it silently.
  const [signOutConfirm, setSignOutConfirm] = useState<number | null>(null);
  const requestSignOut = () => {
    const pending = offlineWorkCount();
    if (pending > 0) setSignOutConfirm(pending);
    else void signOut();
  };
  const ctx = useCtx();
  const { membership } = useCurrentOrg();
  const queryClient = useQueryClient();

  // Offline layer: the queue/cache follow the current organization,
  // the flush driver runs while the shell is mounted (online event +
  // periodic attempt), and a flushed attendance entry refreshes the
  // attendance screens.
  useEffect(() => {
    setOfflineOrg(membership?.organization_id ?? null);
    // Entries queued under this organization flush as soon as it
    // becomes current again, not only on the periodic attempt.
    void flushOfflineQueue();
  }, [membership?.organization_id]);
  useEffect(() => {
    setSyncInvalidator((orgId) => {
      void queryClient.invalidateQueries({ queryKey: ["org", orgId, "attendance"] });
    });
    const stop = startOfflineSync();
    return () => {
      stop();
      setSyncInvalidator(null);
    };
  }, [queryClient]);
  const perms = ctx.data?.platform_permissions;
  const issuedBy = ctx.data?.account?.display_name ?? ctx.data?.account?.email ?? undefined;
  const onPlatformSurface =
    typeof pathname === "string" && (pathname.startsWith("/platform") || pathname === "/setup");
  const printOrganization =
    !onPlatformSurface && membership ? orgName(membership, lang) : t("common.appName");
  const printScope = subtitle ?? t(onPlatformSurface ? "nav.platform" : "nav.organization");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerRef = useRef<HTMLElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  // Why the drawer closed decides where focus lands: Escape/close/
  // backdrop return to the opener, navigation moves to the new page's
  // main landmark, and growing into the desktop band (where both
  // openers are display:none) moves to main instead of dropping
  // focus to <body> through a hidden button.
  const [closeReason, setCloseReason] = useState<"opener" | "navigation" | "resize">("opener");
  const openDrawer = (event: { currentTarget: HTMLElement }) => {
    // A fresh drawer session supersedes any stale navigation flag.
    clearFocusFlag();
    openerRef.current = event.currentTarget;
    setCloseReason("opener");
    setDrawerOpen(true);
  };
  const [drawerPathname, setDrawerPathname] = useState(pathname);
  if (drawerPathname !== pathname) {
    setDrawerPathname(pathname);
    if (drawerOpen) setCloseReason("navigation");
    setDrawerOpen(false);
  }

  // Close the index drawer on navigation and on Escape, and lock body
  // scroll while it is open so the sheet behind it does not drift
  // under the thumb. The drawer is only mounted while open, so its
  // links can never be tabbed to while hidden. While open it is
  // modal: Tab cycles inside it, every region behind it (skip link,
  // rail, header, main, thumb bar) is inert and aria-hidden, and
  // closing returns focus by cause (opener / new page / desktop
  // band). Growing to the desktop band closes it too, so the scroll
  // lock can never outlive the hidden drawer.
  useEffect(() => {
    if (!drawerOpen) {
      // Only the remounted post-navigation shell (drawer never open
      // in this instance) may consume the flag. A manual close in
      // the same instance -- including after a cancelled or
      // same-page navigation -- clears it and returns focus by
      // close cause below instead of being stolen to main.
      if (!wasOpenRef.current && consumeFocusFlag()) {
        document.getElementById("main-content")?.focus();
        return;
      }
      clearFocusFlag();
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        const reason = closeReason;
        const opener = openerRef.current;
        if (reason === "opener" && opener?.isConnected && opener.getClientRects().length > 0) {
          openerRef.current?.focus();
        } else {
          document.getElementById("main-content")?.focus();
        }
      }
      return;
    }
    wasOpenRef.current = true;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerOpen(false);
      else if (event.key === "Tab" && drawerRef.current) trapTabWithin(event, drawerRef.current);
    };
    const desktop = window.matchMedia("(min-width: 1024px)");
    const onBand = () => {
      if (desktop.matches) {
        setCloseReason("resize");
        setDrawerOpen(false);
      }
    };
    onBand();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    desktop.addEventListener("change", onBand);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKey);
      desktop.removeEventListener("change", onBand);
    };
  }, [drawerOpen, closeReason]);
  const overviewNav: NavItem[] = [
    {
      to: "/dashboard",
      key: "nav.dashboard",
      shortKey: "nav.dashboardShort",
      icon: LayoutDashboard,
    },
  ];
  if (ctx.data?.needs_setup) overviewNav.push({ to: "/setup", key: "nav.setup", icon: Settings2 });
  const platformNav: NavItem[] = [];
  if (hasPlatformPerm(perms, PLATFORM_PERMS.view)) {
    platformNav.push(
      { to: "/platform", key: "nav.platformHome", icon: ShieldCheck },
      { to: "/platform/organizations", key: "nav.organizations", icon: Building2 },
    );
  }
  if (hasPlatformPerm(perms, PLATFORM_PERMS.manage))
    platformNav.push({
      to: "/platform/organizations/new",
      key: "nav.newOrganization",
      icon: Plus,
    });
  const hasMembership = (ctx.data?.memberships.length ?? 0) > 0;
  // Permission-filtered organization index: each destination mirrors
  // its route gate, so a student/guardian never sees subscription,
  // audit, roles or administration, and a teacher sees only their
  // daily work. Fail-closed while permissions load or fail (only
  // the always-open home shows); hiding is UX, RLS stays authority.
  const orgPerms = useOrgPerms(membership?.organization_id ?? "");
  const permsReady = hasMembership && !orgPerms.loading && !orgPerms.error;
  const memberRole = permsReady ? classifyMemberRole(orgPerms.rows) : null;
  // The home destination is named by who the member is: «أبنائي»
  // for a linked guardian, «لي» for a student (or the family shape
  // before linking), «لوحة المؤسسة» for staff/admin. The identity
  // query is shared with the home section and cached.
  // The identity chain (4-5 table reads) exists here only to name
  // the home destination. Staff/admin are named by role alone, so
  // the shell pays it only for the family shape — and on /org,
  // where MyDaySection needs the same query anyway and the two
  // observers dedupe into one chain. Every other page saves it.
  const selfIdentity = useQuery({
    ...selfIdentityOptions(membership?.organization_id ?? "", membership?.membership_id ?? ""),
    enabled: Boolean(membership) && (memberRole === "family" || pathname === "/org"),
  });
  const identityKind = selfKind(selfIdentity.data);
  const homeKey =
    identityKind === "guardian"
      ? "nav.myChildren"
      : identityKind === "student" || memberRole === "family"
        ? "nav.myDay"
        : "nav.orgHome";
  const toNavItem = (item: ReturnType<typeof visibleOrgNav>[number]): NavItem => ({
    to: item.to,
    key: item.to === "/org" ? homeKey : item.key,
    ...(item.shortKey ? { shortKey: item.shortKey } : {}),
    icon: ORG_NAV_ICONS[item.to] ?? Building2,
  });
  const orgNav = hasMembership ? visibleOrgNav(orgPerms.rows, permsReady) : [];

  // A portal link grants no membership: a pure family account
  // still gets its «أبنائي / صفحتي» destination from
  // my_portal_links discovery, fail-closed while it loads or if
  // the portal RPC is not deployed yet.
  // Portal discovery is only needed to offer a destination to an
  // account with no membership; members reach family surfaces
  // through their organization, and the dashboard bundle fetches
  // the links itself when it shows them. Gating on a loaded ctx
  // with no membership saves the RPC on every member page.
  const portalLinks = useQuery({
    ...portalLinksOptions(),
    enabled: Boolean(ctx.data) && !hasMembership,
  });
  const hasPortalLink = (portalLinks.data?.length ?? 0) > 0;
  const portalNav: NavItem[] =
    hasPortalLink && !hasMembership
      ? [{ to: "/org/family", key: "nav.family", icon: HeartHandshake }]
      : [];

  const groups: NavGroup[] = [{ key: "nav.overview", items: overviewNav }];
  if (portalNav.length > 0) groups.push({ key: "nav.family", items: portalNav });
  if (platformNav.length > 0) groups.push({ key: "nav.platform", items: platformNav });
  if (hasMembership) {
    for (const { group, key } of ORG_NAV_GROUPS) {
      const items = orgNav.filter((item) => item.group === group).map(toNavItem);
      if (items.length > 0) groups.push({ key, items });
    }
  }

  // One-thumb destinations for the phone bar, by role: a teacher
  // gets attendance/timetable/grades, finance gets fees, family
  // gets «لي/أبنائي» -- never a fixed admin trio. The last slot
  // always opens the drawer with the complete register index.
  const primaryNav: NavItem[] = [
    ...overviewNav.slice(0, 1),
    ...(hasMembership
      ? primaryOrgNav(orgPerms.rows, permsReady).map(toNavItem)
      : [...portalNav, ...platformNav].slice(0, 3)),
  ].slice(0, 4);

  return (
    <div className="min-h-dvh overflow-x-clip bg-background text-foreground md:grid md:grid-cols-[4.75rem_minmax(0,1fr)] lg:grid-cols-[16.5rem_minmax(0,1fr)] print:block">
      <a
        href="#main-content"
        aria-hidden={drawerOpen || undefined}
        inert={drawerOpen}
        className="sr-only focus:not-sr-only focus:absolute focus:start-4 focus:top-4 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:font-semibold focus:text-primary-foreground"
      >
        {t("common.skipToContent")}
      </a>

      {/* Tablet icon rail / desktop index (in flow from md up). */}
      <aside
        aria-hidden={drawerOpen || undefined}
        inert={drawerOpen}
        className="sticky top-0 hidden h-dvh min-w-0 flex-col border-e border-sidebar-border bg-sidebar text-sidebar-foreground md:flex print:hidden"
      >
        <SidebarBody groups={groups} pathname={pathname} variant="rail-or-full" />
      </aside>

      {/* Phone/tablet drawer: the same index with full labels, over
          the sheet. Mounted only while open. */}
      {drawerOpen ? (
        <>
          <div
            aria-hidden="true"
            onClick={() => setDrawerOpen(false)}
            className="fixed inset-0 z-30 bg-ink-navy/45 lg:hidden print:hidden"
          />
          <aside
            ref={drawerRef}
            id="madrasti-index-drawer"
            role="dialog"
            aria-modal="true"
            aria-label={t("nav.index")}
            className="fixed inset-y-0 start-0 z-40 flex h-dvh w-[min(19rem,88vw)] flex-col border-e border-sidebar-border bg-sidebar text-sidebar-foreground shadow-[var(--shadow-pop)] lg:hidden print:hidden"
          >
            <SidebarBody
              groups={groups}
              pathname={pathname}
              variant="drawer"
              onClose={() => setDrawerOpen(false)}
              onSamePage={() => {
                clearFocusFlag();
                setCloseReason("opener");
                setDrawerOpen(false);
              }}
            />
          </aside>
        </>
      ) : null}

      <div className="min-w-0" aria-hidden={drawerOpen || undefined} inert={drawerOpen}>
        <header className="pt-safe sticky top-0 z-20 flex items-center gap-1.5 bg-background/95 px-3 pb-3 sm:gap-2 sm:px-6 print:hidden">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("nav.index")}
            aria-expanded={drawerOpen}
            aria-controls="madrasti-index-drawer"
            onClick={openDrawer}
            className="size-11 shrink-0 lg:hidden"
          >
            <Menu className="size-5" aria-hidden />
          </Button>
          <CommandSearch disabled={drawerOpen} />
          <div className="ms-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
            <SyncPill />
            <NotificationCenter />
            <Button
              data-ux-secondary
              variant="ghost"
              size="sm"
              aria-label={t("common.language")}
              onClick={() => setLang(lang === "ar" ? "en" : "ar")}
              className="min-h-11 min-w-11 px-2"
            >
              {lang === "ar" ? "EN" : "عربي"}
            </Button>
            <Button
              data-ux-secondary
              variant="ghost"
              size="icon"
              aria-label={t("common.theme")}
              aria-pressed={theme === "dark"}
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              className="size-11"
            >
              {theme === "dark" ? (
                <Sun className="size-5" aria-hidden />
              ) : (
                <Moon className="size-5" aria-hidden />
              )}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={requestSignOut}
              className="min-h-11 min-w-11 border-margin-red/40 bg-chip-rose px-2.5 text-stamp hover:bg-chip-rose hover:text-stamp sm:px-3"
            >
              <LogOut className="size-4 rtl:-scale-x-100" aria-hidden />
              <span className="hidden sm:inline">{t("common.signOut")}</span>
            </Button>
          </div>
        </header>
        <SyncBanner />

        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full min-w-0 max-w-[75rem] scroll-mt-24 px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-5 outline-none sm:px-6 sm:pt-8 md:pb-10 lg:pb-12 print:max-w-none print:px-0 print:pb-0"
        >
          <div className="double-rule mb-6 flex flex-wrap items-start justify-between gap-3 pb-4 print:hidden">
            <div className="min-w-0">
              <h1 className="text-[28px] font-extrabold leading-[34px]">{title}</h1>
              {subtitle ? (
                <p
                  data-ux-secondary
                  className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground"
                >
                  {subtitle}
                </p>
              ) : null}
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <UxComfortButton />
              <DaftarHelpButton
                pathname={pathname}
                role={
                  onPlatformSurface
                    ? "admin"
                    : identityKind === "guardian"
                      ? "guardian"
                      : identityKind === "student"
                        ? "student"
                        : (memberRole ?? "staff")
                }
              />
            </div>
          </div>
          <DaftarHelpBanner pathname={pathname} />
          <PrintHeader
            shell
            title={title}
            organization={printOrganization}
            scope={printScope}
            issuedBy={issuedBy}
          />
          {children}
          <PrintFooter shell issuedBy={issuedBy} />
        </main>
      </div>

      {/* Phone thumb bar: the register cover's edge, brass-ruled,
          primary destinations within reach and the index at the end. */}
      <nav
        data-ux-primary-nav
        aria-label={t("nav.primary")}
        aria-hidden={drawerOpen || undefined}
        inert={drawerOpen}
        className="fixed inset-x-0 bottom-0 z-20 rounded-t-[20px] border-t border-border bg-card pb-[env(safe-area-inset-bottom)] text-foreground shadow-[var(--shadow-pop)] md:hidden print:hidden"
      >
        <ul className="mx-auto flex max-w-md items-stretch px-1">
          {primaryNav.map((item) => {
            const Icon = item.icon;
            const active = isActive(item, pathname);
            return (
              <li key={item.to} className="min-w-0 flex-1">
                <Link
                  to={item.to}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative mx-0.5 my-1.5 flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-[14px] px-1 py-1.5 text-[11px] font-medium leading-4 transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-chip-green motion-reduce:transition-none",
                    active
                      ? "bg-chip-green font-bold text-primary-deep after:absolute after:bottom-1 after:h-[3px] after:w-6 after:rounded-full after:bg-margin-red"
                      : "text-muted-foreground active:bg-chip-sand",
                  )}
                >
                  <Icon className="size-5 shrink-0" aria-hidden />
                  <span className="w-full truncate text-center">
                    {t(item.shortKey ?? item.key)}
                  </span>
                </Link>
              </li>
            );
          })}
          <li className="min-w-0 flex-1">
            <button
              type="button"
              aria-label={t("nav.index")}
              aria-expanded={drawerOpen}
              aria-controls="madrasti-index-drawer"
              onClick={openDrawer}
              className="mx-0.5 my-1.5 flex min-h-14 w-[calc(100%-0.25rem)] flex-col items-center justify-center gap-0.5 rounded-[14px] px-1 py-1.5 text-[11px] font-medium leading-4 text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-chip-green active:bg-chip-sand motion-reduce:transition-none"
            >
              <Menu className="size-5 shrink-0" aria-hidden />
              <span className="w-full truncate text-center">{t("nav.index")}</span>
            </button>
          </li>
        </ul>
      </nav>
      <UndoToast />
      <ConfirmAction
        open={signOutConfirm !== null}
        onOpenChange={(open) => {
          if (!open) setSignOutConfirm(null);
        }}
        title={t("common.signOut")}
        body={t("offline.signOutPending", { count: signOutConfirm ?? 0 })}
        confirmLabel={t("common.signOut")}
        onConfirm={() => {
          setSignOutConfirm(null);
          void signOut();
        }}
      />
    </div>
  );
}

function SidebarBody({
  groups,
  pathname,
  variant,
  onClose,
  onSamePage,
}: {
  groups: NavGroup[];
  pathname: string;
  variant: "drawer" | "rail-or-full";
  onClose?: () => void;
  onSamePage?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const drawer = variant === "drawer";
  return (
    <>
      <div
        className={cn(
          "flex items-center justify-between gap-2 bg-primary-deep px-4 pb-4 pt-[max(1.25rem,env(safe-area-inset-top))] text-white sm:px-5",
          !drawer && "md:max-lg:justify-center md:max-lg:px-2",
        )}
      >
        <Brand hideTextOnTablet={!drawer} />
        {drawer ? (
          <button
            type="button"
            autoFocus
            aria-label={t("common.close")}
            onClick={onClose}
            className="flex size-11 shrink-0 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-chip-green motion-reduce:transition-none"
          >
            <X className="size-5" aria-hidden />
          </button>
        ) : null}
      </div>
      {/* The switcher needs label width, so the tablet rail omits it;
          the drawer (one tap away in the header) always carries it. */}
      <div className={cn(!drawer && "md:max-lg:hidden")}>
        <OrgSwitcher />
      </div>
      <nav
        aria-label={t("nav.index")}
        className={cn(
          "min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-1 [scrollbar-width:thin]",
          !drawer && "md:max-lg:px-2",
        )}
      >
        {groups.map((group, groupIndex) => (
          <div key={group.key} className={cn(groupIndex > 0 && "mt-5 md:max-lg:mt-3")}>
            <p
              className={cn(
                "px-2 pb-2 text-xs font-semibold text-sidebar-foreground/70",
                !drawer && "md:max-lg:hidden",
                groupIndex > 0 &&
                  !drawer &&
                  "md:max-lg:mx-2 md:max-lg:border-t md:max-lg:border-sidebar-border md:max-lg:pb-0 md:max-lg:pt-3",
              )}
            >
              {t(group.key)}
            </p>
            <ul className="flex flex-col gap-1">
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  item={item}
                  pathname={pathname}
                  label={t(item.key)}
                  rail={!drawer}
                  drawer={drawer}
                  onSamePage={onSamePage}
                />
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div
        data-ux-secondary
        className={cn(
          "border-t border-sidebar-border px-5 py-4 text-xs text-sidebar-foreground/70",
          drawer ? "block" : "hidden lg:block",
        )}
      >
        <nav aria-label={t("public.nav.footerNav")} className="mb-2 flex flex-wrap gap-x-3 gap-y-1">
          {(
            [
              ["/download", "public.nav.download"],
              ["/about", "public.nav.about"],
              ["/privacy", "public.nav.privacy"],
              ["/developer", "public.nav.developer"],
            ] as const
          ).map(([to, key]) => (
            <Link
              key={to}
              to={to}
              className="inline-flex min-h-11 items-center py-1 underline-offset-4 hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-chip-green"
            >
              {t(key)}
            </Link>
          ))}
        </nav>
        {t("common.tagline")}
      </div>
    </>
  );
}

function NavLink({
  item,
  pathname,
  label,
  rail,
  drawer,
  onSamePage,
}: {
  item: NavItem;
  pathname: string;
  label: string;
  rail: boolean;
  drawer: boolean;
  onSamePage?: (() => void) | undefined;
}) {
  const active = isActive(item, pathname);
  const Icon = item.icon;
  return (
    <li>
      <Link
        to={item.to}
        onClick={
          drawer
            ? () => {
                // Same page: no navigation will remount the shell,
                // so close the drawer and return focus to the
                // opener instead of arming the focus flag.
                if (active) onSamePage?.();
                else writeFocusFlag();
              }
            : undefined
        }
        aria-current={active ? "page" : undefined}
        aria-label={label}
        title={label}
        className={cn(
          "flex min-h-12 items-center gap-3 whitespace-nowrap rounded-[14px] border-s-[3px] px-2.5 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-chip-green motion-reduce:transition-none",
          rail && "md:max-lg:justify-center md:max-lg:px-0",
          active
            ? "border-margin-red bg-chip-green font-bold text-primary-deep"
            : "border-transparent text-foreground/85 hover:bg-chip-sand hover:text-foreground",
        )}
      >
        <span
          aria-hidden
          className={cn(
            "grid size-9 shrink-0 place-items-center rounded-[10px]",
            active ? "bg-card text-primary" : pastelClass(pastelFor(item.to)),
          )}
        >
          <Icon className="size-5 shrink-0 lg:size-4" aria-hidden />
        </span>
        <span className={cn("min-w-0 truncate", rail && "md:max-lg:hidden")}>{label}</span>
      </Link>
    </li>
  );
}
