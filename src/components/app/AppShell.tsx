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
} from "lucide-react";
import type { ReactNode } from "react";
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

type NavItem = { to: string; key: string; icon: typeof LayoutDashboard };

/**
 * Madrasti shell as a bound register: the sidebar is the cover and section
 * index (right in RTL), the page is a sheet on paper, and the title sits
 * over the brass double rule of an official form. Command search,
 * notifications, language, theme and account keep their behaviour.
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
        { to: "/org/reports", key: "nav.reports", icon: BarChart3 },
        { to: "/org/notifications", key: "nav.notifications", icon: Bell },
        { to: "/org/registration", key: "nav.registration", icon: Hash },
        { to: "/org/subscription", key: "nav.subscription", icon: CreditCard },
        { to: "/org/audit", key: "nav.audit", icon: ScrollText },
        { to: "/org/branding", key: "nav.branding", icon: Palette },
      ]
    : [];

  return (
    <div className="min-h-dvh bg-background text-foreground lg:grid lg:grid-cols-[17rem_1fr] print:block">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:start-4 focus:top-4 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:font-semibold focus:text-primary-foreground"
      >
        {t("common.skipToContent")}
      </a>
      <aside className="print:hidden border-e border-sidebar-border bg-sidebar text-sidebar-foreground lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col">
        <div className="flex items-center justify-between gap-3 px-5 py-5">
          <Brand />
        </div>
        <OrgSwitcher />
        <nav
          aria-label={t("nav.overview")}
          className="no-scrollbar overflow-x-auto px-3 pb-4 pt-1 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pb-5"
        >
          <p className="hidden px-2 pb-2 text-xs font-semibold text-sidebar-foreground/70 lg:block">
            {t("nav.overview")}
          </p>
          <ul className="flex flex-nowrap gap-1 py-1 lg:flex-col lg:py-0">
            {overviewNav.map((item) => (
              <NavLink key={item.to} item={item} pathname={pathname} label={t(item.key)} />
            ))}
          </ul>
          {platformNav.length > 0 ? (
            <>
              <p className="hidden px-2 pb-2 pt-6 text-xs font-semibold text-sidebar-foreground/70 lg:block">
                {t("nav.platform")}
              </p>
              <ul className="flex flex-nowrap gap-1 py-1 lg:flex-col lg:py-0">
                {platformNav.map((item) => (
                  <NavLink key={item.to} item={item} pathname={pathname} label={t(item.key)} />
                ))}
              </ul>
            </>
          ) : null}
          {hasMembership ? (
            <>
              <p className="hidden px-2 pb-2 pt-6 text-xs font-semibold text-sidebar-foreground/70 lg:block">
                {t("nav.organization")}
              </p>
              <ul className="flex flex-nowrap gap-1 py-1 lg:flex-col lg:py-0">
                {orgNav.map((item) => (
                  <NavLink key={item.to} item={item} pathname={pathname} label={t(item.key)} />
                ))}
              </ul>
            </>
          ) : null}
        </nav>
        <div className="hidden border-t border-sidebar-border px-5 py-4 text-xs text-sidebar-foreground/70 lg:block">
          {t("common.tagline")}
        </div>
      </aside>

      <div className="min-w-0">
        <header className="pt-safe print:hidden sticky top-0 z-20 flex items-center gap-2 border-b bg-background px-4 pb-3 sm:px-6">
          <CommandSearch />
          <div className="ms-auto flex items-center gap-1">
            <NotificationCenter />
            <Button
              variant="ghost"
              size="sm"
              aria-label={t("common.language")}
              onClick={() => setLang(lang === "ar" ? "en" : "ar")}
            >
              {lang === "ar" ? "EN" : "عربي"}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("common.theme")}
              aria-pressed={theme === "dark"}
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            >
              {theme === "dark" ? (
                <Sun className="size-5" aria-hidden />
              ) : (
                <Moon className="size-5" aria-hidden />
              )}
            </Button>
            <Button variant="outline" size="sm" onClick={() => void signOut()}>
              <LogOut className="size-4 rtl:-scale-x-100" aria-hidden />
              <span className="hidden sm:inline">{t("common.signOut")}</span>
            </Button>
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="pb-safe mx-auto w-full max-w-6xl scroll-mt-24 px-4 pt-6 outline-none sm:px-6 sm:pt-8 print:max-w-none print:px-0"
        >
          <div className="double-rule mb-6 pb-4 print:mb-4">
            <h1 className="text-2xl font-bold leading-tight sm:text-3xl">{title}</h1>
            {subtitle ? (
              <p className="mt-1 text-sm leading-6 text-muted-foreground">{subtitle}</p>
            ) : null}
          </div>
          {children}
        </main>
      </div>
    </div>
  );
}

function NavLink({ item, pathname, label }: { item: NavItem; pathname: string; label: string }) {
  const active =
    item.to === "/platform" || item.to === "/org"
      ? pathname === item.to
      : pathname === item.to ||
        (item.to === "/platform/organizations" &&
          pathname.startsWith("/platform/organizations/") &&
          pathname !== "/platform/organizations/new");
  const Icon = item.icon;
  return (
    <li>
      <Link
        to={item.to}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex min-h-11 items-center gap-3 whitespace-nowrap rounded-lg border-s-[3px] px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
          active
            ? "border-sidebar-primary bg-sidebar-accent font-semibold text-sidebar-accent-foreground"
            : "border-transparent text-sidebar-foreground/85 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
        )}
      >
        <Icon className="size-4 shrink-0" aria-hidden />
        {label}
      </Link>
    </li>
  );
}
