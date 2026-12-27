// Screen render smoke for every Expo screen/layout (unit gap G3: previously
// only logic + secure-storage were tested; no screen ever mounted in a
// test). No device/emulator or @testing-library/react-native is available
// offline, so screens are server-rendered with react-dom/server while
// react-native, expo-router, the session and the API are mocked with
// DOM stand-ins. The real screen components, the real madrasti UI kit,
// i18n and logic all execute; useEffect loaders do not run under SSR, so
// data screens assert their loading/denied/empty first frame — the frame
// a slow Sudanese connection actually shows. Device/EAS behaviour
// (gestures, keyboard, secure store, push) still needs a real device.
import { describe, expect, mock, test } from "bun:test";
import type { ComponentType, ReactNode } from "react";
import { renderToString } from "react-dom/server";

type Props = { children?: ReactNode; [key: string]: unknown };
const div = ({ children }: Props) => <div>{children}</div>;
const span = ({ children }: Props) => <span>{children}</span>;

mock.module("react-native", () => ({
  View: div,
  Text: span,
  ScrollView: div,
  Pressable: ({ children, accessibilityLabel }: Props) => (
    <button type="button" aria-label={String(accessibilityLabel ?? "")}>
      {children}
    </button>
  ),
  TextInput: ({ placeholder, accessibilityLabel }: Props) => (
    <input placeholder={String(placeholder ?? "")} aria-label={String(accessibilityLabel ?? "")} />
  ),
  ActivityIndicator: () => <span>…</span>,
  StyleSheet: {
    create: <T,>(styles: T): T => styles,
    hairlineWidth: 1,
    flatten: (style: unknown) => style,
  },
  Platform: { OS: "ios", select: (choices: Record<string, unknown>) => choices["ios"] },
  Linking: {
    getInitialURL: async () => null,
    addEventListener: () => ({ remove: () => {} }),
    openURL: async () => {},
  },
  useColorScheme: () => "light",
  AppState: {
    currentState: "active",
    addEventListener: () => ({ remove: () => {} }),
  },
  I18nManager: { isRTL: true },
  AccessibilityInfo: { isReduceMotionEnabled: async () => true },
  Animated: {
    Value: class {
      constructor(public value: number) {}
      setValue(next: number) {
        this.value = next;
      }
      interpolate() {
        return 0;
      }
    },
    View: div,
    timing: () => ({ start: (done?: () => void) => done?.() }),
  },
}));

mock.module("react-native-safe-area-context", () => ({
  SafeAreaProvider: div,
  SafeAreaView: div,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

mock.module("react-native-svg", () => ({
  default: div,
  Circle: () => null,
  Path: () => null,
  Rect: () => null,
}));

const nav = { push: () => {}, replace: () => {}, back: () => {}, canGoBack: () => false };
mock.module("expo-router", () => {
  const Navigator = Object.assign(div, { Screen: () => null });
  return {
    router: nav,
    Redirect: ({ href }: Props) => <div data-redirect={String(href)} />,
    Link: ({ children, href }: Props) => <a href={String(href)}>{children}</a>,
    Stack: Navigator,
    Tabs: Navigator,
    useRouter: () => nav,
    useLocalSearchParams: () => ({}),
  };
});
mock.module("expo-font", () => ({ useFonts: () => [true, null] }));
mock.module("expo-status-bar", () => ({ StatusBar: () => null }));
mock.module("@expo-google-fonts/noto-sans-arabic/400Regular", () => ({
  NotoSansArabic_400Regular: 400,
}));
mock.module("@expo-google-fonts/noto-sans-arabic/700Bold", () => ({
  NotoSansArabic_700Bold: 700,
}));
mock.module("@/components/ui/Text", () => ({ Text: span }));
// motion.ts pulls gesture-handler/reanimated native code; the layout only
// needs the sync component mounted, which the architecture test pins.
mock.module("@/lib/motion", () => ({
  ReduceMotionSync: () => null,
  useReduceMotion: () => false,
}));

const org = {
  membership_id: "mem-1",
  organization_id: "org-1",
  name: "مدرسة النور",
  name_en: "Al-Noor School",
  slug: "al-noor",
  status: "active",
  locale: "ar",
};
const sessionState = {
  ready: true,
  configured: true,
  session: { user: { id: "user-1" } },
  ctx: {
    user_id: "user-1",
    account: { email: "head@school.edu", display_name: "مديرة", status: "active" },
    platform_permissions: [],
    needs_setup: false,
    memberships: [org],
  },
  org,
  perms: [],
  locale: "ar" as const,
  error: false,
  can: () => true,
  canAll: () => true,
  canAllWithoutDeny: () => true,
  canIn: () => true,
  setOrg: () => {},
  toggleLocale: () => {},
  reload: async () => {},
  signOut: async () => {},
};
mock.module("@/lib/madrasti/session", () => ({
  SessionProvider: div,
  useSession: () => sessionState,
}));
mock.module("@/lib/madrasti/supabase", () => ({
  isConfigured: true,
  supabase: {
    auth: {
      signInWithPassword: async () => ({ data: {}, error: null }),
      setSession: async () => ({ data: {}, error: null }),
      exchangeCodeForSession: async () => ({ data: {}, error: null }),
      updateUser: async () => ({ data: {}, error: null }),
      resetPasswordForEmail: async () => ({ data: {}, error: null }),
    },
  },
}));
mock.module("@/lib/madrasti/api", () => ({
  fetchContext: async () => sessionState.ctx,
  fetchPermissions: async () => [],
  fetchSections: async () => [],
  fetchBranches: async () => [],
  fetchTerms: async () => [],
  fetchSubjects: async () => [],
  fetchStudentNames: async () => new Map(),
  fetchTimetable: async () => [],
  fetchTeachers: async () => [],
  claimInvitations: async () => {},
  fetchResults: async () => [],
  fetchNotifications: async () => [],
  fetchUnreadCount: async () => 0,
  fetchInvoices: async () => [],
  purgeRestrictedScreenCache: async () => 0,
  globalSearch: async () => [],
  openRegister: async () => ({ session: null, records: [], stale: false }),
  saveRegister: async () => ({ queued: false, saved: 0 }),
  closeRegister: async () => ({ queued: false }),
  saveAndCloseRegister: async () => ({ queued: false, partial: false }),
  SaveDoneCloseFailedError: class SaveDoneCloseFailedError extends Error {},
  setNotificationState: async () => ({ queued: false }),
  markAllRead: async () => ({ queued: false, count: 0 }),
}));

const screens: [string, string][] = [
  ["root layout", "../../app/_layout"],
  ["gate", "../../app/index"],
  ["login", "../../app/login"],
  ["set password", "../../app/set-password"],
  ["oauth callback", "../../app/oauth-callback"],
  ["not found", "../../app/+not-found"],
  ["search", "../../app/search"],
  ["invoices", "../../app/invoices"],
  ["download", "../../app/download"],
  ["about", "../../app/about"],
  ["privacy", "../../app/privacy"],
  ["developer", "../../app/developer"],
  ["tabs layout", "../../app/(tabs)/_layout"],
  ["dashboard", "../../app/(tabs)/index"],
  ["my page", "../../app/(tabs)/me"],
  ["attendance", "../../app/(tabs)/attendance"],
  ["timetable", "../../app/(tabs)/timetable"],
  ["results", "../../app/(tabs)/results"],
  ["notifications", "../../app/(tabs)/notifications"],
  ["more", "../../app/(tabs)/more"],
  ["invitations", "../../app/invitations"],
  ["family index", "../../app/family/index"],
  ["family child", "../../app/family/[studentId]"],
];

describe("every Expo screen renders its first frame", () => {
  test("covers all 23 screen/layout files", () => {
    expect(screens).toHaveLength(23);
  });

  for (const [name, path] of screens) {
    test(name, async () => {
      const mod = (await import(path)) as { default: ComponentType };
      expect(typeof mod.default).toBe("function");
      const Screen = mod.default;
      const html = renderToString(<Screen />);
      // oauth-callback intentionally renders null and redirects in effect.
      if (name !== "oauth callback") {
        expect(html.length).toBeGreaterThan(0);
        expect(html).not.toContain("undefined");
        expect(html).not.toContain("NaN");
      }
    });
  }

  test("dashboard and login show Arabic notebook text, not raw keys", async () => {
    const Dashboard = ((await import("../../app/(tabs)/index")) as { default: ComponentType })
      .default;
    expect(renderToString(<Dashboard />)).toContain("صباح المدرسة");
    const Login = ((await import("../../app/login")) as { default: ComponentType }).default;
    const loginHtml = renderToString(<Login />);
    expect(loginHtml).toContain("مدرستي");
    expect(loginHtml).toContain("البريد الإلكتروني");
    expect(loginHtml).toContain("نسيت كلمة المرور؟");
    const SetPassword = ((await import("../../app/set-password")) as { default: ComponentType })
      .default;
    const setHtml = renderToString(<SetPassword />);
    expect(setHtml).toContain("تعيين كلمة المرور");
    expect(setHtml).toContain("كلمة المرور الجديدة");
  });

  test("public pages render Arabic key text and link to each other", async () => {
    const render = async (path: string) => {
      const Page = ((await import(path)) as { default: ComponentType }).default;
      return renderToString(<Page />);
    };
    const downloadHtml = await render("../../app/download");
    expect(downloadHtml).toContain("تنزيل التطبيق");
    expect(downloadHtml).toContain("تطبيق Apple سيظهر قريباً");
    // One human question, both versions published on the page it
    // links to — never the stale "in preparation" wording.
    expect(downloadHtml).toContain("هاتفك قديم أم حديث؟");
    expect(downloadHtml).not.toContain("قيد التجهيز");
    expect(downloadHtml).toContain("الدخول بالدعوة فقط");
    expect(downloadHtml).toContain("فتح صفحة التنزيل");
    // Sibling links and back are present; the open page does not link to itself.
    expect(downloadHtml).toContain("عن مدرستي");
    expect(downloadHtml).toContain("الخصوصية والحماية");
    expect(downloadHtml).toContain("عن المطور");
    expect(downloadHtml).toContain("رجوع");

    const aboutHtml = await render("../../app/about");
    expect(aboutHtml).toContain("عن مدرستي");
    expect(aboutHtml).toContain("مؤسسات وفروع");

    const privacyHtml = await render("../../app/privacy");
    expect(privacyHtml).toContain("الخصوصية والحماية");
    expect(privacyHtml).toContain("RLS");
    expect(privacyHtml).toContain("لا بيع للبيانات ولا إعلانات");

    const developerHtml = await render("../../app/developer");
    expect(developerHtml).toContain("عن المطور");
    expect(developerHtml).toContain("حازم بابكر");
    expect(developerHtml).toContain("السودان");
    // No email address is published on the developer page.
    expect(developerHtml).not.toContain("@");

    // The four links are reachable before sign-in and from "more".
    const loginHtml = await render("../../app/login");
    for (const label of ["تنزيل التطبيق", "عن مدرستي", "الخصوصية والحماية", "عن المطور"]) {
      expect(loginHtml).toContain(label);
    }
    const meHtml = await render("../../app/(tabs)/me");
    expect(meHtml).toContain("صفحتي");
    expect(meHtml).toContain("فتح الإشعارات");
    // First frame is the family register loading (mosaic), with the
    // notifications that truly reach the account beside it; the
    // honest unavailable/no-link state follows the fetch, never an
    // invented child on frame one.
    expect(meHtml).toContain("جارٍ التحميل");
    const moreHtml = await render("../../app/(tabs)/more");
    expect(moreHtml).toContain("صفحات عامة");
    for (const label of ["تنزيل التطبيق", "عن مدرستي", "الخصوصية والحماية", "عن المطور"]) {
      expect(moreHtml).toContain(label);
    }
  });
});
