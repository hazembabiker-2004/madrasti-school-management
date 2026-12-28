import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Pages split for the file-size standard (docs/clean-code-standard.md)
// keep their container in the route and move tabs/dialogs to
// src/components/org/<page>/; source assertions read both together so
// they keep pinning the whole page surface, wherever a chunk now lives.
const SPLIT_PAGES = new Set([
  "academics",
  "attendance",
  "fees",
  "grades",
  "registration",
  "students",
  "timetable",
  "users",
]);
const readPageSource = (path: string): string => {
  const base = readFileSync(path, "utf8");
  const page = /^src\/routes\/org\/(\w+)\.tsx$/.exec(path)?.[1];
  if (!page || !SPLIT_PAGES.has(page)) return base;
  const dir = `src/components/org/${page}`;
  const parts = readdirSync(dir)
    .sort()
    .map((name) => readFileSync(`${dir}/${name}`, "utf8"));
  return [base, ...parts].join("\n");
};
const read = readPageSource;
const styles = read("src/styles.css");

describe("«دفتر المدرسة» identity tokens", () => {
  it("derives the palette from paper, ink, chalkboard green and stamp red", () => {
    expect(styles).toContain("--background: oklch(0.965 0.028 88.7)"); // paper #FBF3DF (16 sheets)
    expect(styles).toContain("--foreground: oklch(0.297 0.024 164.5)"); // ink #22312A
    expect(styles).toContain("--primary: oklch(0.461 0.091 163.6)"); // green #14684A
    expect(styles).toContain("--stamp: oklch(0.507 0.147 30.6)"); // stamp #A93B2C
    expect(styles).toContain("--background: oklch(0.234 0.021 162.6)"); // night #15211B
    expect(styles).not.toContain("deep navy, modern blue");
    expect(styles).not.toContain("oklch(0.5 0.19 258)"); // old SaaS blue
  });

  it("keeps pictured geometry: 14/18/22 radii, paper lift, named notebook patterns", () => {
    expect(styles).toContain("--radius: 0.875rem");
    expect(styles).toContain("@utility notebook-surface");
    expect(styles).toContain("@utility ledger-margin");
    expect(styles).toContain("@utility double-rule");
    expect(styles).toContain("@utility stamp-outline");
    expect(styles).toContain("border-inline-start: 1.5px solid");
  });

  it("draws the brand as a register page, not a generic open book", () => {
    const brand = read("src/components/app/Brand.tsx");
    expect(brand).toContain("stroke-stamp");
    expect(brand).toContain("fill-chip-green");
    expect(brand).toContain('rx="14"');
  });
});

describe("design22 surfaces carry no generic AI skin", () => {
  const surfaces = [
    "src/routes/org/registration.tsx",
    "src/routes/org/audit.tsx",
    "src/routes/org/branding.tsx",
    "src/routes/org/subscription.tsx",
  ];
  it.each(surfaces)("%s uses notebook patterns without gradients or bubble cards", (path) => {
    const source = read(path);
    expect(source).toContain("notebook-surface");
    expect(source).not.toContain("rounded-3xl");
    expect(source).not.toContain("bg-gradient");
    expect(source).not.toContain("shadow-[var(--shadow-card)]");
    expect(source).not.toContain("tracking-tight");
  });

  it("keeps the engineering mechanisms of the old polish", () => {
    const registration = read("src/routes/org/registration.tsx");
    expect(registration).toContain('aria-live="polite"');
    expect(registration).toContain("tabular-nums");
    expect(registration).toContain("min-h-11");
    const audit = read("src/routes/org/audit.tsx");
    expect(audit).toContain('aria-live="polite"');
    expect(audit).toContain("h-11 w-56");
  });
});

describe("design23 forms and dialogs", () => {
  it("keeps confirmation pending state and touch targets without an icon chip", () => {
    const shared = read("src/components/org/shared.tsx");
    expect(shared).toContain("aria-busy={pending || undefined}");
    expect(shared).toContain("motion-reduce:animate-none");
    expect(shared).toContain("ledger-margin max-w-md");
    expect(shared).not.toContain("rounded-2xl bg-accent");
  });

  it("gives fields a paper surface, stamp invalid state and 56px height", () => {
    for (const path of [
      "src/components/ui/input.tsx",
      "src/components/ui/select.tsx",
      "src/components/ui/textarea.tsx",
    ]) {
      const source = read(path);
      expect(source).toContain("rounded-lg");
      expect(source).toContain("aria-invalid:border-margin-red");
      expect(source).not.toContain("placeholder:text-muted-foreground/70");
    }
    expect(read("src/components/ui/input.tsx")).toContain("h-14");
    expect(read("src/components/ui/select.tsx")).toContain("min-h-10");
    expect(read("src/components/ui/select.tsx")).toContain("absolute end-2.5");
  });

  it("bounds dialogs on phones and starts text at the logical edge", () => {
    for (const path of ["src/components/ui/dialog.tsx", "src/components/ui/alert-dialog.tsx"]) {
      const source = read(path);
      expect(source).toContain("max-h-[92dvh]");
      expect(source).toContain("w-[calc(100vw-2rem)]");
      expect(source).toContain("text-start");
      expect(source).not.toContain("backdrop-blur");
      expect(source).not.toContain("sm:space-x-2");
      expect(source).not.toContain("tracking-tight");
    }
    expect(read("src/components/ui/dialog.tsx")).toContain("absolute end-3 top-3");
    expect(read("src/components/ui/dialog.tsx")).toContain("size-11");
  });

  it("announces field errors and expands small control hit areas", () => {
    expect(read("src/components/ui/form.tsx")).toContain('role="alert"');
    expect(read("src/components/platform/shared.tsx")).toContain('role="alert"');
    expect(read("src/components/ui/checkbox.tsx")).toContain("before:-inset-3");
    expect(read("src/components/ui/radio-group.tsx")).toContain("before:-inset-3");
    expect(read("src/components/ui/switch.tsx")).toContain(
      "rtl:data-[state=checked]:-translate-x-5",
    );
  });
});

describe("wave-notebook remaining surfaces", () => {
  const webSurfaces = [
    "src/routes/dashboard.tsx",
    "src/routes/login.tsx",
    "src/routes/setup.tsx",
    "src/routes/org/index.tsx",
    "src/routes/org/attendance.tsx",
    "src/routes/org/branches.tsx",
    "src/routes/org/departments.tsx",
    "src/routes/org/fees.tsx",
    "src/routes/org/grades.tsx",
    "src/routes/org/profile.tsx",
    "src/routes/org/roles.tsx",
    "src/routes/org/timetable.tsx",
    "src/routes/org/users.tsx",
    "src/routes/org/reports.tsx",
    "src/routes/platform/index.tsx",
    "src/routes/platform/organizations/index.tsx",
    "src/routes/platform/organizations/new.tsx",
    "src/routes/platform/organizations/$orgId.tsx",
    "src/components/app/states.tsx",
    "src/components/ui/card.tsx",
  ];
  it.each(webSurfaces)("%s has no bubble card, gradient or Arabic tracking", (path) => {
    const source = read(path);
    expect(source).not.toContain("rounded-3xl");
    expect(source).not.toContain("rounded-2xl");
    expect(source).not.toContain("bg-gradient");
    expect(source).not.toContain("blur-3xl");
    expect(source).not.toContain("tracking-tight");
    expect(source).not.toContain("shadow-[var(--shadow-card)]");
  });

  it("prints as an A4 form with light tokens and a receipt slip", () => {
    expect(styles).toContain("size: A4");
    expect(styles).toContain("@utility receipt-slip");
    expect(styles).toContain("@utility sign-line");
    expect(read("src/routes/org/fees.tsx")).toContain("receipt-slip");
  });

  it("carries the notebook into Expo, light and night-ink dark", () => {
    // Palette lives in theme.ts since the mosaic welcome split it out
    // of ui.tsx to avoid an import cycle; ui.tsx re-exports it.
    const theme = read("expo/components/madrasti/theme.ts");
    expect(theme).toContain('bg: "#FBF3DF"');
    expect(theme).toContain('bg: "#15211B"');
    expect(read("expo/components/madrasti/ui.tsx")).toContain("useMadrastiColors");
    const css = read("expo/global.css");
    expect(css).toContain("--primary: 20 104 74");
    expect(css).toContain("--primary: 127 191 151");
    expect(css).not.toContain("0 64 221"); // iOS blue
    expect(read("expo/lib/theme.ts")).not.toContain("#0040dd");
    expect(read("expo/lib/radius.ts")).toContain("control: 14, card: 18, hero: 22");
    expect(read("expo/app.json")).toContain('"userInterfaceStyle": "automatic"');
  });
});

describe("wave-agents design audit: no generic residue", () => {
  it("defaults branding to chalkboard and brass, never SaaS blue/violet", () => {
    const phase5 = read("src/lib/phase5.ts");
    expect(phase5).toContain('primaryColor: "#175c3a", accentColor: "#8a6414"');
    expect(phase5).not.toContain("#1d4ed8");
    expect(phase5).not.toContain("#7c3aed");
  });

  it("keeps notification severity on identity tokens, not the stock palette", () => {
    const notifications = read("src/lib/notifications.ts");
    expect(notifications).toContain('success: "bg-chip-green text-chip-green-foreground"');
    expect(notifications).toContain('warning: "bg-chip-amber text-chip-amber-foreground"');
    expect(notifications).not.toContain("emerald-");
    expect(notifications).not.toContain("bg-amber-");
  });

  it("serves the last-resort error page as an Arabic RTL register sheet", () => {
    const page = read("src/lib/error-page.ts");
    expect(page).toContain('<html lang="ar" dir="rtl">');
    expect(page).toContain("background: #fbf3df");
    expect(page).toContain("border-inline-start: 1.5px solid");
    expect(page).toContain("#e7dcc0 28px");
    expect(page).not.toContain("#fafafa");
    expect(page).not.toContain('lang="en"');
  });

  it("gives popovers the one notebook shadow and logical RTL spacing", () => {
    for (const path of [
      "src/components/ui/chart.tsx",
      "src/components/ui/context-menu.tsx",
      "src/components/ui/dropdown-menu.tsx",
      "src/components/ui/menubar.tsx",
      "src/components/ui/hover-card.tsx",
      "src/components/ui/popover.tsx",
      "src/components/ui/sheet.tsx",
      "src/components/ui/sonner.tsx",
    ]) {
      const source = read(path);
      expect(source).toContain("shadow-[var(--shadow-pop)]");
      expect(source).not.toMatch(/shadow-(md|lg|xl)\b/);
      expect(source).not.toContain("space-x-");
    }
    for (const path of [
      "src/components/ui/context-menu.tsx",
      "src/components/ui/dropdown-menu.tsx",
      "src/components/ui/menubar.tsx",
    ]) {
      const source = read(path);
      expect(source).not.toContain("pl-8");
      expect(source).not.toContain("absolute left-2");
    }
    expect(read("expo/components/native/MenuButton.tsx")).toContain("absolute end-0");
  });

  it("prints a signature place on the receipt slip and the report card", () => {
    expect(read("src/routes/org/fees.tsx")).toContain("sign-line");
    const grades = read("src/routes/org/grades.tsx");
    expect(grades).toContain("notebook-surface ledger-margin");
    expect(grades).toContain("sign-line");
  });

  it("keeps the Expo notebook palette identical to the web tokens", () => {
    const theme = read("expo/components/madrasti/theme.ts");
    expect(theme).toContain('muted: "#5C6B60"');
    expect(theme).toContain('primary: "#7FBF97"');
    expect(theme).toContain('text: "#EDE8DA"');
    expect(theme).not.toContain("#7ac79b");
    expect(theme).not.toContain("#ede6d6");
  });
});

describe("wave-agents design audit: chips, warning ink, logical auto margins", () => {
  it("marks dashboard sections with a stamp outline, not a tinted icon chip", () => {
    for (const path of [
      "src/routes/dashboard.tsx",
      "src/routes/platform/organizations/$orgId.tsx",
    ]) {
      const source = read(path);
      expect(source).toContain("stamp-outline grid size-9");
      expect(source).not.toContain("rounded-xl bg-accent");
    }
    // Org home's section marks now live in the shared dashboard kit
    // (salvaged PR #16): same stamp outline, asserted in its new home.
    const orgHome = read("src/routes/org/index.tsx");
    expect(orgHome).toContain("dashboard-ui");
    expect(orgHome).not.toContain("rounded-xl bg-accent");
    const kit = read("src/components/app/dashboard-ui.tsx");
    expect(kit).toContain("stamp-outline grid size-9");
    expect(kit).not.toContain("rounded-xl bg-accent");
  });

  it("inks warning icons in brass, never the pale warning ground", () => {
    // The home attention block is now the shared AttentionQueue; its
    // warning mark is brass ink in the kit, never the pale warning ground.
    const dashboard = read("src/routes/dashboard.tsx");
    expect(dashboard).toContain("AttentionQueue");
    expect(dashboard).not.toContain("text-warning");
    const kit = read("src/components/app/dashboard-ui.tsx");
    expect(kit).toContain('iconInk={items.length > 0 ? "text-brass" : "text-primary"}');
    expect(kit).not.toContain("text-warning");
    // Org home's old attention block is now the first-run guide; its brass
    // warning ink lives in the shared states (permission-denied stamp).
    const orgHome = read("src/routes/org/index.tsx");
    expect(orgHome).toContain("FirstRunGuide");
    expect(orgHome).not.toContain("text-warning");
    expect(read("src/components/app/states.tsx")).toContain('brass: "text-brass"');
  });

  it("pushes menu shortcuts and chevrons with logical margins", () => {
    for (const path of [
      "src/components/ui/command.tsx",
      "src/components/ui/context-menu.tsx",
      "src/components/ui/dropdown-menu.tsx",
      "src/components/ui/menubar.tsx",
    ]) {
      const source = read(path);
      expect(source).toContain("ms-auto");
      expect(source).not.toContain("ml-auto");
    }
    expect(read("src/components/ui/drawer.tsx")).not.toContain("tracking-tight");
  });
});

describe("wave322 authenticity gate: no template creep", () => {
  it("keeps Expo screens on the notebook kit, never the dead template library", () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory() ? walk(`${dir}/${entry.name}`) : [`${dir}/${entry.name}`],
      );
    const screens = [...walk("expo/app"), ...walk("expo/components/madrasti")].filter((path) =>
      path.endsWith(".tsx"),
    );
    expect(screens.length).toBeGreaterThan(15);
    for (const path of screens) {
      const source = readFileSync(path, "utf8");
      expect(source, path).not.toMatch(/@\/components\/(ui|native|os)\//);
      expect(source, path).not.toContain("floating-tab-bar");
      expect(source, path).not.toContain("bg-gradient");
      expect(source, path).not.toContain("linear-gradient");
    }
  });

  it("lands a lost Expo route on a register sheet, not the stock template", () => {
    const notFound = readFileSync("expo/app/+not-found.tsx", "utf8");
    expect(notFound).not.toContain("Oops!");
    expect(notFound).not.toContain("Screen not found");
    expect(notFound).toContain("notFoundTitle");
    expect(notFound).toContain("@/components/madrasti/ui");
  });

  it("keeps Expo fees the pictured pastel KPI trio with tilted stamps", () => {
    // Image 15 / SPEC §8.15: billed/collected/outstanding as pastel
    // KPI cards (not the old divided ledger strip), invoice cards
    // stamped مدفوع/متأخر. Tabular figures live in KpiCard itself.
    const invoices = readFileSync("expo/app/invoices.tsx", "utf8");
    expect(invoices.match(/<KpiCard/g)).toHaveLength(3);
    for (const key of ['"billed"', '"collected"', '"outstanding"']) {
      expect(invoices).toContain(`t(locale, ${key})`);
    }
    expect(invoices).toContain('tone="sand"');
    expect(invoices).toContain('tone="green"');
    expect(invoices).toContain('totals.overdueAmount > 0 ? "rose" : "amber"');
    expect(invoices).toContain('label={t(locale, "stampPaid")} rect');
    expect(invoices).toContain('label={t(locale, "stampOverdue")} tone="rose" rect');
    expect(invoices).not.toContain("styles.figure");
    const ui = readFileSync("expo/components/madrasti/ui.tsx", "utf8");
    expect(ui).toMatch(/kpiValue: \{[^}]*fontVariant: \["tabular-nums"\]/s);
    expect(ui).toContain('rect ? "-6deg" : "-8deg"');
    expect(ui).toContain('tone === "rose" ? palette.stamp : palette.primary');
    const tabs = readFileSync("expo/app/(tabs)/_layout.tsx", "utf8");
    expect(tabs).toContain("tabBarBadgeStyle");
    expect(tabs).toContain("colors.stamp");
  });
});

describe("Nabil blocker 3: web attendance sheet on mobile", () => {
  const sheet = readFileSync("src/components/org/attendance/sheet.tsx", "utf8");

  it("leads with the present/absent/late KPI triple, the rest secondary", () => {
    expect(sheet).not.toContain("sm:grid-cols-6");
    const primary = sheet.indexOf('data-attendance-kpi="primary"');
    const secondary = sheet.indexOf('data-attendance-kpi="secondary"');
    expect(primary).toBeGreaterThan(-1);
    expect(secondary).toBeGreaterThan(primary);
    const primaryBlock = sheet.slice(primary, secondary);
    for (const key of ['"present"', '"absent"', '"late"']) {
      expect(primaryBlock).toContain(key);
    }
    expect(primaryBlock).not.toContain('"total"');
    const secondaryBlock = sheet.slice(secondary, sheet.indexOf("attendance.rate", secondary));
    for (const key of ['"total"', '"excused"', '"unmarked"']) {
      expect(secondaryBlock).toContain(key);
    }
    // Secondary figures render smaller than the primary triple.
    expect(primaryBlock).toContain("text-[30px]");
    expect(secondaryBlock).toContain("text-lg");
    expect(secondaryBlock).not.toContain("text-[30px]");
  });

  it("renders row cards below md and keeps the table for wide/print", () => {
    expect(sheet).toContain(
      '<ul className="space-y-2.5 md:hidden print:hidden" data-attendance-view="cards">',
    );
    expect(sheet).toContain(
      '<div className="hidden md:block print:block" data-attendance-view="table">',
    );
    const cards = sheet.slice(
      sheet.indexOf('data-attendance-view="cards"'),
      sheet.indexOf('data-attendance-view="table"'),
    );
    // Pastel avatar + name + coloured status buttons per student.
    expect(cards).toContain("notebook-surface");
    expect(cards).toContain("pastelClass(pastelFor(mark.studentId))");
    expect(cards).toContain("initials(studentName(mark.studentId))");
    expect(cards).toContain('statusButtons(mark, "card")');
    // Late minutes and note stay editable on the card itself.
    expect(cards).toContain('mark.status === "late"');
    expect(cards).toContain("att-card-err-");
    // One shared button set: the table uses the same helper.
    expect(sheet).toContain('statusButtons(mark, "table")');
    for (const tone of ["bg-chip-green", "bg-chip-rose", "bg-chip-amber", "bg-chip-sand"]) {
      expect(sheet).toContain(tone);
    }
  });

  it("keeps the sticky save bar above the mobile bottom nav", () => {
    expect(sheet).toContain("sticky bottom-20");
    expect(sheet).toContain("md:bottom-4");
    expect(sheet).toMatch(/sticky bottom-20[^"]*print:hidden/);
  });
});

describe("Nabil blocker 1: Kufi/Plex fonts actually load, self-hosted", () => {
  const faces: Array<[string, string, string]> = [
    ["IBM Plex Sans Arabic", "400", "/fonts/ibm-plex-sans-arabic-400.woff2"],
    ["IBM Plex Sans Arabic", "500", "/fonts/ibm-plex-sans-arabic-500.woff2"],
    ["IBM Plex Sans Arabic", "600", "/fonts/ibm-plex-sans-arabic-600.woff2"],
    ["Noto Kufi Arabic", "700", "/fonts/noto-kufi-arabic-700.woff2"],
    ["Noto Kufi Arabic", "800", "/fonts/noto-kufi-arabic-800.woff2"],
  ];

  it("declares a local @font-face for every SPEC weight, no third party", () => {
    for (const [family, weight, url] of faces) {
      expect(styles).toContain(`font-family: "${family}";`);
      expect(styles).toContain(`src: url("${url}") format("woff2");`);
      expect(styles).toContain(`font-weight: ${weight};`);
    }
    expect(styles.match(/@font-face/g)).toHaveLength(5);
    expect(styles).not.toContain("fonts.googleapis.com");
    expect(styles).not.toContain("fonts.gstatic.com");
    // Tokens name the loaded families first, system stack only as fallback.
    expect(styles).toContain('--font-display:\n    "Noto Kufi Arabic"');
    expect(styles).toContain('--font-sans:\n    "IBM Plex Sans Arabic"');
  });

  it("ships real subset woff2 files (assembled from fonts-src) with OFL licences", () => {
    for (const [, , url] of faces) {
      const bytes = readFileSync(`public${url}`);
      expect(bytes.subarray(0, 4).toString("latin1")).toBe("wOF2");
      // Subset, not the ~240KB full fonts: each weight stays lean.
      expect(bytes.length).toBeGreaterThan(20_000);
      expect(bytes.length).toBeLessThan(60_000);
    }
    for (const licence of ["OFL-NotoKufiArabic.txt", "OFL-IBMPlexSansArabic.txt"]) {
      expect(readFileSync(`public/fonts/${licence}`, "utf8")).toContain(
        "SIL Open Font License, Version 1.1",
      );
    }
  });

  it("preloads first-paint weights and precaches all five offline", () => {
    const root = readFileSync("src/routes/__root.tsx", "utf8");
    expect(root).toContain('href: "/fonts/ibm-plex-sans-arabic-400.woff2"');
    expect(root).toContain('href: "/fonts/noto-kufi-arabic-800.woff2"');
    expect(root).not.toContain("fonts.googleapis.com");
    const sw = readFileSync("public/sw.js", "utf8");
    for (const [, , url] of faces) expect(sw).toContain(`"${url}"`);
    const errorPage = readFileSync("src/lib/error-page.ts", "utf8");
    expect(errorPage).toContain('url("/fonts/ibm-plex-sans-arabic-400.woff2")');
    expect(errorPage).toContain('url("/fonts/noto-kufi-arabic-800.woff2")');
  });
});
