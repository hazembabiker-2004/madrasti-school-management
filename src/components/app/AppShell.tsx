import { Link, useRouterState } from "@tanstack/react-router";
import {
  Award,
  Bell,
  BookOpen,
  Building2,
  CalendarCheck,
  CalendarDays,
  ClipboardCheck,
  GraduationCap,
  CircleHelp,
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
  Search,
  Settings2,
  ShieldCheck,
  Sun,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Brand } from "@/components/app/Brand";
import { OrgSwitcher } from "@/components/org/OrgSwitcher";
import { Button } from "@/components/ui/button";
import { usePrefs } from "@/lib/prefs";
import { hasPlatformPerm, isPlatformUser, PLATFORM_PERMS } from "@/lib/platform";
import { useCtx, useSignOut } from "@/lib/session";
import { cn } from "@/lib/utils";

type NavItem = { to: string; key: string; icon: typeof LayoutDashboard };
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
 * Original Madrasti shell, responsive in three bands (inspired by modern
 * school-SaaS patterns; no third-party assets or layouts copied):
 * - phone (<md): off-canvas drawer from the inline-start edge plus a fixed
 *   one-thumb bottom bar with the primary destinations and a menu button.
 * - tablet (md–lg): sticky icon rail; the same drawer (full labels and the
 *   organization switcher) opens over it from the header.
 * - desktop (lg+): full grouped sidebar, wider again at xl.
 * All touch targets are at least 44px below lg; safe-area insets and dvh
 * keep the chrome clear of notches and mobile browser bars, and logical
 * properties (start/end, ps/pe, ms/me) keep RTL and LTR mirrored.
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

  // Close the drawer on navigation, on Escape, and lock body scroll while
  // it is open so the page behind it does not drift under the thumb.
  useEffect(() => setDrawerOpen(false), [pathname]);
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerOpen(false);
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [drawerOpen]);

  const overviewNav: NavItem[] = [
    { to: "/dashboard", key: "nav.dashboard", icon: LayoutDashboard },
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
        { to: "/org/students", key: "nav.students", icon: GraduationCap },
        { to: "/org/staff", key: "nav.staff", icon: School },
        { to: "/org/enrollments", key: "nav.enrollments", icon: CalendarCheck },
        { to: "/org/attendance", key: "nav.attendance", icon: ClipboardCheck },
        { to: "/org/grades", key: "nav.grades", icon: Award },
        { to: "/org/timetable", key: "nav.timetable", icon: CalendarDays },
        { to: "/org/fees", key: "nav.fees", icon: Wallet },
        { to: "/org/registration", key: "nav.registration", icon: Hash },
        { to: "/org/subscription", key: "nav.subscription", icon: CreditCard },
        { to: "/org/audit", key: "nav.audit", icon: ScrollText },
        { to: "/org/branding", key: "nav.branding", icon: Palette },
      ]
    : [];

  const groups: NavGroup[] = [{ key: "nav.overview", items: overviewNav }];
  if (isPlatformUser(perms)) groups.push({ key: "nav.platform", items: platformNav });
  if (hasMembership) groups.push({ key: "nav.organization", items: orgNav });

  // One-thumb destinations for the phone bottom bar; the last slot always
  // opens the drawer with the complete navigation.
  const primaryNav: NavItem[] = [
    ...overviewNav.slice(0, 1),
    ...(hasMembership
      ? orgNav.filter((item) => ["/org/students", "/org/attendance", "/org/fees"].includes(item.to))
      : platformNav.slice(0, 3)),
  ].slice(0, 4);

  return (
    <div className="min-h-dvh overflow-x-clip bg-background text-foreground md:grid md:grid-cols-[4.75rem_minmax(0,1fr)] lg:grid-cols-[16.5rem_minmax(0,1fr)] xl:grid-cols-[17.5rem_minmax(0,1fr)]">
      {/* Tablet icon rail / desktop sidebar (in flow from md up). */}
      <aside className="sticky top-0 hidden h-dvh min-w-0 flex-col bg-sidebar text-sidebar-foreground md:flex">
        <SidebarBody groups={groups} pathname={pathname} variant="rail-or-full" />
      </aside>

      {/* Phone/tablet drawer: same body with full labels, over the content. */}
      <div
        aria-hidden="true"
        onClick={() => setDrawerOpen(false)}
        className={cn(
          "fixed inset-0 z-30 bg-black/50 backdrop-blur-[2px] transition-opacity duration-200 motion-reduce:transition-none lg:hidden",
          drawerOpen ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      />
      <aside
        aria-hidden={!drawerOpen}
        className={cn(
          "fixed inset-y-0 start-0 z-40 flex h-dvh w-[min(19rem,88vw)] flex-col border-e border-sidebar-border bg-sidebar text-sidebar-foreground shadow-2xl transition-[transform,visibility] duration-200 ease-out motion-reduce:transition-none lg:hidden",
          drawerOpen ? "visible translate-x-0" : "invisible -translate-x-full rtl:translate-x-full",
        )}
      >
        <SidebarBody
          groups={groups}
          pathname={pathname}
          variant="drawer"
          onClose={() => setDrawerOpen(false)}
        />
      </aside>

      <div className="min-w-0">
        <header className="sticky top-0 z-20 flex items-center gap-1.5 border-b bg-background/85 px-3 pb-2.5 pt-[max(0.625rem,env(safe-area-inset-top))] backdrop-blur sm:gap-2 sm:px-6 lg:px-8">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("nav.overview")}
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen(true)}
            className="size-11 shrink-0 lg:hidden"
          >
            <Menu className="size-5" aria-hidden />
          </Button>
          <button
            type="button"
            disabled
            title={`${t("common.search")} · ${t("common.soon")}`}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border bg-card px-3 text-sm text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:max-w-md lg:min-h-10"
          >
            <Search className="size-4 shrink-0" aria-hidden />
            <span className="truncate">{t("common.search")}</span>
            <kbd
              className="ms-auto hidden rounded border bg-muted px-1.5 text-[11px] lg:inline"
              dir="ltr"
            >
              ⌘K
            </kbd>
          </button>
          <div className="ms-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
            <Button
              variant="ghost"
              size="icon"
              disabled
              aria-label={t("common.notifications")}
              className="hidden size-11 sm:inline-flex lg:size-9"
            >
              <Bell className="size-5" aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              disabled
              aria-label={t("common.help")}
              className="hidden size-11 md:inline-flex lg:size-9"
            >
              <CircleHelp className="size-5" aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t("common.language")}
              onClick={() => setLang(lang === "ar" ? "en" : "ar")}
              className="min-h-11 min-w-11 px-2 lg:min-h-9 lg:min-w-9"
            >
              {lang === "ar" ? "EN" : "عربي"}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("common.theme")}
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              className="size-11 lg:size-9"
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
              className="min-h-11 min-w-11 px-2.5 sm:px-3 lg:min-h-9"
            >
              <LogOut className="size-4 rtl:-scale-x-100" aria-hidden />
              <span className="hidden sm:inline">{t("common.signOut")}</span>
            </Button>
          </div>
        </header>

        <main className="mx-auto w-full min-w-0 max-w-6xl px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-5 sm:px-6 sm:pt-7 md:pb-10 lg:px-8 lg:pb-12 xl:max-w-7xl">
          <div className="mb-5 sm:mb-6">
            <h1 className="text-[22px] font-bold leading-8 sm:text-3xl sm:leading-tight">
              {title}
            </h1>
            {subtitle ? (
              <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">{subtitle}</p>
            ) : null}
          </div>
          {children}
        </main>
      </div>

      {/* Phone bottom bar: primary destinations within thumb reach. */}
      <nav
        aria-label={t("nav.overview")}
        className="fixed inset-x-0 bottom-0 z-20 border-t bg-background/92 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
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
                    "flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[11px] font-medium leading-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
                    active ? "text-primary" : "text-muted-foreground active:bg-muted",
                  )}
                >
                  <Icon className="size-5 shrink-0" aria-hidden />
                  <span className="w-full truncate text-center">{t(item.key)}</span>
                </Link>
              </li>
            );
          })}
          <li className="min-w-0 flex-1">
            <button
              type="button"
              aria-label={t("nav.overview")}
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen(true)}
              className="flex min-h-14 w-full flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[11px] font-medium leading-4 text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-muted motion-reduce:transition-none"
            >
              <Menu className="size-5 shrink-0" aria-hidden />
              <span className="w-full truncate text-center">{t("nav.overview")}</span>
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
          "flex items-center justify-between gap-2 px-4 pb-3 pt-[max(1rem,env(safe-area-inset-top))] sm:px-5",
          !drawer && "md:max-lg:justify-center md:max-lg:px-2",
        )}
      >
        <Brand hideTextOnTablet={!drawer} />
        {drawer ? (
          <button
            type="button"
            aria-label={t("nav.overview")}
            onClick={onClose}
            className="flex size-11 shrink-0 items-center justify-center rounded-xl opacity-80 transition-colors hover:bg-sidebar-accent hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring motion-reduce:transition-none"
          >
            <X className="size-5" aria-hidden />
          </button>
        ) : null}
      </div>
      {/* The switcher needs label width, so the tablet rail omits it; the
          drawer (one tap away in the header) always carries it. */}
      <div className={cn(!drawer && "md:max-lg:hidden")}>
        <OrgSwitcher />
      </div>
      <nav
        aria-label={t("nav.overview")}
        className={cn(
          "min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] [scrollbar-width:thin]",
          !drawer && "md:max-lg:px-2",
        )}
      >
        {groups.map((group, groupIndex) => (
          <div key={group.key} className={cn(groupIndex > 0 && "mt-5 md:max-lg:mt-3")}>
            <p
              className={cn(
                "px-2 pb-2 text-xs font-semibold uppercase tracking-wide opacity-60",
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
      <div className={cn("px-5 py-4 text-xs opacity-60", drawer ? "hidden" : "hidden lg:block")}>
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
          "flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring motion-reduce:transition-none lg:min-h-10 lg:py-2",
          rail && "md:max-lg:justify-center md:max-lg:px-0",
          active
            ? "bg-sidebar-accent text-sidebar-accent-foreground"
            : "opacity-80 hover:bg-sidebar-accent/60 hover:opacity-100 active:bg-sidebar-accent/60",
        )}
      >
        <Icon className="size-5 shrink-0 lg:size-[18px]" aria-hidden />
        <span className={cn("min-w-0 truncate", rail && "md:max-lg:hidden")}>{label}</span>
      </Link>
    </li>
  );
}
