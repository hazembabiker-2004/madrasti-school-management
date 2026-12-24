import { Link, useRouterState } from "@tanstack/react-router";
import {
  Award,
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  CalendarCheck,
  CalendarDays,
  ClipboardCheck,
  GraduationCap,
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
import { CommandSearch } from "@/components/app/CommandSearch";
import { NotificationCenter } from "@/components/app/NotificationCenter";
import { OrgSwitcher } from "@/components/org/OrgSwitcher";
import { Button } from "@/components/ui/button";
import { usePrefs } from "@/lib/prefs";
import { hasPlatformPerm, PLATFORM_PERMS } from "@/lib/platform";
import { useCtx, useSignOut } from "@/lib/session";
import { cn } from "@/lib/utils";

type NavItem = { to: string; key: string; shortKey?: string; icon: typeof LayoutDashboard };
type NavGroup = { key: string; items: NavItem[] };

function isActive(item: NavItem, pathname: string) {
  return item.to === "/platform" || item.to === "/org"
    ? pathname === item.to
    : pathname === item.to ||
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
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { lang, theme, setLang, setTheme } = usePrefs();
  const signOut = useSignOut();
  const ctx = useCtx();
  const perms = ctx.data?.platform_permissions;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerRef = useRef<HTMLElement | null>(null);
  const drawerTriggerRef = useRef<HTMLElement | null>(null);

  // The drawer is a modal sheet: remember which index button opened
  // it so focus returns there on close, trap Tab inside it while it
  // covers the page, lock body scroll, and close on Escape,
  // navigation, or widening past the drawer breakpoint (where the
  // in-flow index takes over and a stuck scroll lock would strand
  // the page). Mounted only while open, so its links can never be
  // tabbed to while hidden.
  const openDrawer = (event: { currentTarget: HTMLElement }) => {
    drawerTriggerRef.current = event.currentTarget;
    setDrawerOpen(true);
  };
  const closeDrawer = () => {
    setDrawerOpen(false);
    drawerTriggerRef.current?.focus();
  };
  useEffect(() => setDrawerOpen(false), [pathname]);
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setDrawerOpen(false);
        drawerTriggerRef.current?.focus();
        return;
      }
      if (event.key !== "Tab" || !drawerRef.current) return;
      const focusable = drawerRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    const wide = window.matchMedia("(min-width: 1024px)");
    const onWide = () => {
      if (wide.matches) setDrawerOpen(false);
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    wide.addEventListener("change", onWide);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKey);
      wide.removeEventListener("change", onWide);
    };
  }, [drawerOpen]);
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
  const orgNav: NavItem[] = hasMembership
    ? [
        { to: "/org", key: "nav.orgHome", icon: Building2 },
        { to: "/org/profile", key: "nav.orgProfile", icon: Settings2 },
        { to: "/org/branches", key: "nav.branches", icon: GitBranch },
        { to: "/org/departments", key: "nav.departments", icon: Network },
        { to: "/org/users", key: "nav.users", icon: Users },
        { to: "/org/roles", key: "nav.roles", icon: KeyRound },
        { to: "/org/academics", key: "nav.academics", icon: BookOpen },
        {
          to: "/org/students",
          key: "nav.students",
          shortKey: "nav.studentsShort",
          icon: GraduationCap,
        },
        { to: "/org/staff", key: "nav.staff", icon: School },
        { to: "/org/enrollments", key: "nav.enrollments", icon: CalendarCheck },
        {
          to: "/org/attendance",
          key: "nav.attendance",
          shortKey: "nav.attendanceShort",
          icon: ClipboardCheck,
        },
        { to: "/org/grades", key: "nav.grades", icon: Award },
        { to: "/org/timetable", key: "nav.timetable", icon: CalendarDays },
        { to: "/org/fees", key: "nav.fees", shortKey: "nav.feesShort", icon: Wallet },
        { to: "/org/reports", key: "nav.reports", icon: BarChart3 },
        { to: "/org/notifications", key: "nav.notifications", icon: Bell },
        { to: "/org/registration", key: "nav.registration", icon: Hash },
        { to: "/org/subscription", key: "nav.subscription", icon: CreditCard },
        { to: "/org/audit", key: "nav.audit", icon: ScrollText },
        { to: "/org/branding", key: "nav.branding", icon: Palette },
      ]
    : [];

  const groups: NavGroup[] = [{ key: "nav.overview", items: overviewNav }];
  if (platformNav.length > 0) groups.push({ key: "nav.platform", items: platformNav });
  if (hasMembership) groups.push({ key: "nav.organization", items: orgNav });

  // One-thumb destinations for the phone bar; the last slot always
  // opens the drawer with the complete register index.
  const primaryNav: NavItem[] = [
    ...overviewNav.slice(0, 1),
    ...(hasMembership
      ? orgNav.filter((item) => ["/org/students", "/org/attendance", "/org/fees"].includes(item.to))
      : platformNav.slice(0, 3)),
  ].slice(0, 4);

  return (
    <div className="min-h-dvh overflow-x-clip bg-background text-foreground md:grid md:grid-cols-[4.75rem_minmax(0,1fr)] lg:grid-cols-[17rem_minmax(0,1fr)] print:block">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:start-4 focus:top-4 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:font-semibold focus:text-primary-foreground"
      >
        {t("common.skipToContent")}
      </a>

      {/* Tablet icon rail / desktop index (in flow from md up). */}
      <aside className="sticky top-0 hidden h-dvh min-w-0 flex-col border-e border-sidebar-border bg-sidebar text-sidebar-foreground md:flex print:hidden">
        <SidebarBody groups={groups} pathname={pathname} variant="rail-or-full" />
      </aside>

      {/* Phone/tablet drawer: the same index with full labels, over
          the sheet. Mounted only while open. */}
      {drawerOpen ? (
        <>
          <button
            type="button"
            aria-label={t("common.close")}
            tabIndex={-1}
            onClick={closeDrawer}
            className="fixed inset-0 z-30 bg-foreground/50 lg:hidden print:hidden"
          />
          <aside
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label={t("nav.index")}
            className="fixed inset-y-0 start-0 z-40 flex h-dvh w-[min(19rem,88vw)] flex-col border-e border-sidebar-border bg-sidebar text-sidebar-foreground shadow-2xl lg:hidden print:hidden"
          >
            <SidebarBody
              groups={groups}
              pathname={pathname}
              variant="drawer"
              onClose={closeDrawer}
            />
          </aside>
        </>
      ) : null}

      <div className="min-w-0">
        <header className="pt-safe sticky top-0 z-20 flex items-center gap-1.5 border-b bg-background px-3 pb-3 sm:gap-2 sm:px-6 print:hidden">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("nav.index")}
            aria-expanded={drawerOpen}
            onClick={openDrawer}
            className="size-11 shrink-0 lg:hidden"
          >
            <Menu className="size-5" aria-hidden />
          </Button>
          <CommandSearch />
          <div className="ms-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
            <NotificationCenter />
            <Button
              variant="ghost"
              size="sm"
              aria-label={t("common.language")}
              onClick={() => setLang(lang === "ar" ? "en" : "ar")}
              className="min-h-11 min-w-11 px-2"
            >
              {lang === "ar" ? "EN" : "عربي"}
            </Button>
            <Button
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
              onClick={() => void signOut()}
              className="min-h-11 min-w-11 px-2.5 sm:px-3"
            >
              <LogOut className="size-4 rtl:-scale-x-100" aria-hidden />
              <span className="hidden sm:inline">{t("common.signOut")}</span>
            </Button>
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full min-w-0 max-w-6xl scroll-mt-24 px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-5 outline-none sm:px-6 sm:pt-8 md:pb-10 lg:pb-12 print:max-w-none print:px-0 print:pb-0"
        >
          <div className="double-rule mb-6 pb-4 print:mb-4">
            <h1 className="text-2xl font-bold leading-tight sm:text-3xl">{title}</h1>
            {subtitle ? (
              <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">{subtitle}</p>
            ) : null}
          </div>
          {children}
        </main>
      </div>

      {/* Phone thumb bar: the register cover's edge, brass-ruled,
          primary destinations within reach and the index at the end. */}
      <nav
        aria-label={t("nav.primary")}
        className="fixed inset-x-0 bottom-0 z-20 border-t-2 border-brass/60 bg-sidebar pb-[env(safe-area-inset-bottom)] text-sidebar-foreground md:hidden print:hidden"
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
                    "flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[11px] font-medium leading-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring motion-reduce:transition-none",
                    active
                      ? "bg-sidebar-accent font-semibold text-sidebar-primary"
                      : "text-sidebar-foreground/80 active:bg-sidebar-accent/60",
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
              onClick={openDrawer}
              className="flex min-h-14 w-full flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[11px] font-medium leading-4 text-sidebar-foreground/80 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring active:bg-sidebar-accent/60 motion-reduce:transition-none"
            >
              <Menu className="size-5 shrink-0" aria-hidden />
              <span className="w-full truncate text-center">{t("nav.index")}</span>
            </button>
          </li>
        </ul>
      </nav>
    </div>
  );
}

function SidebarBody({
  groups,
  pathname,
  variant,
  onClose,
}: {
  groups: NavGroup[];
  pathname: string;
  variant: "drawer" | "rail-or-full";
  onClose?: () => void;
}) {
  const { t } = useTranslation();
  const drawer = variant === "drawer";
  return (
    <>
      <div
        className={cn(
          "flex items-center justify-between gap-2 px-4 pb-3 pt-[max(1.25rem,env(safe-area-inset-top))] sm:px-5",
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
            className="flex size-11 shrink-0 items-center justify-center rounded-lg text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring motion-reduce:transition-none"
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
                />
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div
        className={cn(
          "border-t border-sidebar-border px-5 py-4 text-xs text-sidebar-foreground/70",
          drawer ? "block" : "hidden lg:block",
        )}
      >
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
}: {
  item: NavItem;
  pathname: string;
  label: string;
  rail: boolean;
}) {
  const active = isActive(item, pathname);
  const Icon = item.icon;
  return (
    <li>
      <Link
        to={item.to}
        aria-current={active ? "page" : undefined}
        aria-label={label}
        title={label}
        className={cn(
          "flex min-h-11 items-center gap-3 whitespace-nowrap rounded-lg border-s-[3px] px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring motion-reduce:transition-none",
          rail && "md:max-lg:justify-center md:max-lg:px-0",
          active
            ? "border-sidebar-primary bg-sidebar-accent font-semibold text-sidebar-accent-foreground"
            : "border-transparent text-sidebar-foreground/85 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
        )}
      >
        <Icon className="size-5 shrink-0 lg:size-4" aria-hidden />
        <span className={cn("min-w-0 truncate", rail && "md:max-lg:hidden")}>{label}</span>
      </Link>
    </li>
  );
}
