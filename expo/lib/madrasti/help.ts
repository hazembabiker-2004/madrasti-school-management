// دفتر in-context help (wave-uiux audit item 19): a short register-
// margin note the first time a screen opens, and once more when the
// same screen keeps erroring -- always dismissible, and once the
// person says "do not show again" it never auto-appears again on
// this device. A permanent explicit «دفتر يشرح هذه الشاشة» button
// reopens it by hand, so dismissing never locks anyone out of help.
//
// Pure rules + content only; storage and rendering live in
// components/madrasti/daftar-help.tsx. The stored state is screen
// keys and counts only -- no user, no school -- the same
// non-sensitive device flag class as the first-run welcome
// (opening.ts), so it survives sign-out and wipe-all removes it.
// Honest limit of that choice: on a shared device the second person
// does not get the automatic first-time note (the button still
// works); per-user help state would need the encrypted per-user
// store, which is a separate change.
//
// Content is role-shaped: every screen says what it is for, and the
// "next step" line speaks to the member's persona (management /
// staff / family from roles.ts), in Arabic and English.

import type { Locale } from "./logic";
import type { Persona } from "./roles";

export type HelpScreenKey =
  | "dashboard"
  | "me"
  | "attendance"
  | "timetable"
  | "results"
  | "notifications"
  | "more"
  | "search"
  | "invoices";

export const HELP_SCREEN_KEYS: readonly HelpScreenKey[] = [
  "dashboard",
  "me",
  "attendance",
  "timetable",
  "results",
  "notifications",
  "more",
  "search",
  "invoices",
];

type HelpText = { title: string; body: string };
type HelpContent = {
  ar: HelpText;
  en: HelpText;
  /** The next step, spoken to each persona. */
  next: Record<Persona, { ar: string; en: string }>;
};

export const HELP_CONTENT: Record<HelpScreenKey, HelpContent> = {
  dashboard: {
    ar: {
      title: "صباح المدرسة في صفحة واحدة",
      body: "هذه صفحتك الأولى كل يوم: ما وصلك من المدرسة، وحصص اليوم إن كانت تصل حسابك، ومهام اليوم بأسمائها الصريحة. الزر الأخضر هو مهمتك الأولى.",
    },
    en: {
      title: "The school morning on one page",
      body: "This is your first page each day: what reached you from the school, today's lessons if they reach your account, and today's tasks by their plain names. The green button is your first task.",
    },
    next: {
      management: {
        ar: "ابدأ بمهام اليوم، وراجع الإشعارات المهمة أولاً.",
        en: "Start with today's tasks, and check the important notices first.",
      },
      staff: {
        ar: "افتح كشف الحضور من الزر الأخضر وسجّل حصتك.",
        en: "Open the attendance register from the green button and mark your class.",
      },
      family: {
        ar: "افتح صفحتك لترى ما وصلك من المدرسة.",
        en: "Open your page to see what reached you from the school.",
      },
    },
  },
  me: {
    ar: {
      title: "صفحتك في مدرستك",
      body: "هنا ما يصل حسابك من المدرسة فعلاً، أحدثه أولاً. وما لم يصل حسابك بعد نقوله لك صراحة بدل أن نخفيه أو نخترعه.",
    },
    en: {
      title: "Your page in your school",
      body: "Here is what truly reaches your account from the school, newest first. What does not reach your account yet is said plainly, never hidden or invented.",
    },
    next: {
      management: {
        ar: "راجع أحدث الإشعارات، ثم ارجع لمهام اليوم.",
        en: "Check the newest notices, then return to today's tasks.",
      },
      staff: {
        ar: "راجع أحدث الإشعارات، ثم ارجع لمهام اليوم.",
        en: "Check the newest notices, then return to today's tasks.",
      },
      family: {
        ar: "افتح الإشعارات لقراءة أحدث ما أرسلته المدرسة، واسأل الإدارة عما لم يصلك بعد.",
        en: "Open notifications to read the school's latest, and ask the office about anything that has not reached you yet.",
      },
    },
  },
  attendance: {
    ar: {
      title: "كشف الحضور",
      body: "اختر الشعبة ثم افتح الكشف، وعلّم كل طالب: حاضر، غائب، متأخر، أو بعذر. يعمل دون إنترنت: يُحفظ عملك على الجهاز ويُزامن وحده حين يعود الاتصال.",
    },
    en: {
      title: "The attendance register",
      body: "Choose the section, open the register, and mark every student: present, absent, late, or excused. It works without internet: your work is saved on the device and syncs by itself when the connection returns.",
    },
    next: {
      management: {
        ar: "افتح كشف شعبة لمراجعة حضور اليوم قبل إغلاقه.",
        en: "Open a section's register to review today's attendance before it closes.",
      },
      staff: {
        ar: "ابحث عن الطالب باسمه كما تنطقه، وعلّم الجميع ثم احفظ وأغلق اليوم.",
        en: "Find a student by name as you say it, mark everyone, then save and close the day.",
      },
      family: {
        ar: "حضورك أو حضور أبنائك يصلك في الإشعارات متى فعّلته المدرسة لحسابك.",
        en: "Your or your children's attendance reaches you in notifications once the school enables it for your account.",
      },
    },
  },
  timetable: {
    ar: {
      title: "الجدول الأسبوعي",
      body: "جدول الحصص بالشعبة أو بالمعلم، يوماً بيوم. ابحث عن الشعبة أو المعلم بالاسم كما تنطقه، وستجد الاسم ولو اختلفت الهمزة.",
    },
    en: {
      title: "The weekly timetable",
      body: "Lessons by section or by teacher, day by day. Search a section or teacher by name as you say it; hamza spelling differences still match.",
    },
    next: {
      management: {
        ar: "اختر شعبة أو معلماً لمراجعة حصص اليوم وحمل الأسبوع.",
        en: "Pick a section or a teacher to review today's lessons and the week's load.",
      },
      staff: {
        ar: "اختر اسمك في «بالمعلم» لترى حصصك وحملك الأسبوعي.",
        en: "Pick your name under “by teacher” to see your lessons and weekly load.",
      },
      family: {
        ar: "اسأل إدارة المدرسة عن الجدول إن لم يصل حسابك بعد.",
        en: "Ask the school office about the timetable if it has not reached your account yet.",
      },
    },
  },
  results: {
    ar: {
      title: "النتائج المنشورة",
      body: "نتائج الشعبة المنشورة فقط، بمتوسط كل طالب وترتيبه ودرجات مواده. ابحث عن الطالب باسمه كما تنطقه.",
    },
    en: {
      title: "Published results",
      body: "Only the section's published results, with each student's average, rank, and subject marks. Search a student by name as you say it.",
    },
    next: {
      management: {
        ar: "اختر الشعبة وراجع المتوسطات قبل اعتمادها.",
        en: "Choose the section and review the averages before approving them.",
      },
      staff: {
        ar: "اختر شعبتك وراجع نتائج طلابك مادةً مادة.",
        en: "Choose your section and review your students' results subject by subject.",
      },
      family: {
        ar: "نتيجتك أو نتيجة أبنائك تصلك متى نشرتها المدرسة لحسابك.",
        en: "Your or your children's results reach you once the school publishes them to your account.",
      },
    },
  },
  notifications: {
    ar: {
      title: "إشعارات هادئة مجمعة",
      body: "المهم الفوري — كالغياب والخطر — أعلى القائمة دائماً. والباقي يُجمَّع في ملخصات بأوقات معلومة، وساعات الهدوء تحفظ الليل إلا للخطر. الإشعارات داخل التطبيق فقط؛ لا تنبيهات دفع إلى الهاتف بعد.",
    },
    en: {
      title: "Quiet, grouped notifications",
      body: "Urgent items — an absence, a danger — always sit at the top. The rest gather into summaries at known times, and quiet hours guard the night except for danger. Notifications live inside the app only; there are no phone push alerts yet.",
    },
    next: {
      management: {
        ar: "راجع «مهم الآن» أولاً، ثم الملخص، وعلّم الكل مقروءاً متى انتهيت.",
        en: "Check “Important now” first, then the summary, and mark all read when you are done.",
      },
      staff: {
        ar: "راجع «مهم الآن» أولاً، ثم الملخص، وعلّم الكل مقروءاً متى انتهيت.",
        en: "Check “Important now” first, then the summary, and mark all read when you are done.",
      },
      family: {
        ar: "الغياب يظهر أعلى القائمة فور تسجيله؛ اقرأ الملخص في وقته وبهدوء.",
        en: "An absence appears at the top the moment it is recorded; read the summary at its time, calmly.",
      },
    },
  },
  more: {
    ar: {
      title: "المزيد والإعدادات",
      body: "حسابك ومؤسستك، وراحة القراءة: حجم الخط، الوضع المبسط، تباين الشمس، المظهر، وساعات هدوء الإشعارات. كل اختيار يُحفظ على هذا الجهاز ويُطبَّق فوراً.",
    },
    en: {
      title: "More and settings",
      body: "Your account and organization, and reading comfort: font size, simplified mode, sun contrast, appearance, and notification quiet hours. Every choice is saved on this device and applies at once.",
    },
    next: {
      management: {
        ar: "اضبط راحة القراءة كما يناسبك، وبدّل المؤسسة من هنا متى احتجت.",
        en: "Set reading comfort as it suits you, and switch organization here when you need to.",
      },
      staff: {
        ar: "كبّر الخط أو فعّل الوضع المبسط إن أردت شاشات أهدأ وأزراراً أوسع.",
        en: "Enlarge the font or turn on simplified mode for calmer screens and wider buttons.",
      },
      family: {
        ar: "كبّر الخط وفعّل تباين الشمس إن كنت تقرأ في ضوء قوي.",
        en: "Enlarge the font and turn on sun contrast if you read in strong light.",
      },
    },
  },
  search: {
    ar: {
      title: "البحث في المدرسة",
      body: "ابحث عن طالب أو موظف أو شعبة بالاسم كما تنطقه: «احمد» يجد «أحمد» و«فاطمه» تجد «فاطمة». تظهر فقط السجلات التي تسمح بها صلاحيتك.",
    },
    en: {
      title: "Search the school",
      body: "Search a student, staff member, or section by name as you say it: hamza and teh-marbuta spelling differences still match. Only records your permission allows ever appear.",
    },
    next: {
      management: {
        ar: "اكتب حرفين على الأقل، وجرّب الاسم دون همزة إن لم تجده.",
        en: "Type at least two letters, and try the name without hamza if you do not find it.",
      },
      staff: {
        ar: "اكتب حرفين على الأقل، وجرّب الاسم دون همزة إن لم تجده.",
        en: "Type at least two letters, and try the name without hamza if you do not find it.",
      },
      family: {
        ar: "البحث في سجلات المدرسة للعاملين فيها؛ ما يصلك تجده في صفحتك وإشعاراتك.",
        en: "Searching school records is for school staff; what reaches you is on your page and in notifications.",
      },
    },
  },
  invoices: {
    ar: {
      title: "دفتر الرسوم",
      body: "فواتير الطلاب وأرصدتها: المُفوتر والمُحصَّل والمتبقي والمتأخر، ثم كل فاتورة باسم طالبها. ابحث عن الطالب باسمه كما تنطقه أو برقم الفاتورة.",
    },
    en: {
      title: "The fees ledger",
      body: "Student invoices and balances: billed, collected, outstanding, and overdue, then every invoice under its student's name. Search by student name as you say it, or by invoice number.",
    },
    next: {
      management: {
        ar: "راجع المتأخر أولاً، ثم ابحث عن أي طالب باسمه.",
        en: "Review the overdue total first, then search any student by name.",
      },
      staff: {
        ar: "ابحث عن الطالب باسمه لترى رصيده المتبقي.",
        en: "Search the student by name to see their remaining balance.",
      },
      family: {
        ar: "رسومك أو رسوم أبنائك تصلك متى فعّلتها المدرسة لحسابك.",
        en: "Your or your children's fees reach you once the school enables them for your account.",
      },
    },
  },
};

/** The help note for one screen, spoken to one persona, in one locale. */
export function helpFor(
  screen: HelpScreenKey,
  persona: Persona,
  locale: Locale,
): { title: string; body: string; next: string } {
  const content = HELP_CONTENT[screen];
  const text = locale === "ar" ? content.ar : content.en;
  return { title: text.title, body: text.body, next: content.next[persona][locale] };
}

export type HelpState = {
  /** Screens whose first-time note was shown and closed. */
  seenFirst: HelpScreenKey[];
  /** Screens whose repeated-error note was already shown once. */
  errorShown: HelpScreenKey[];
  /** Error episodes counted per screen (capped; only "repeated" matters). */
  errorCounts: Partial<Record<HelpScreenKey, number>>;
  /** "Do not show help again": no automatic note, ever, on this device. */
  dismissedForever: boolean;
};

export const EMPTY_HELP_STATE: Readonly<HelpState> = Object.freeze({
  seenFirst: [],
  errorShown: [],
  errorCounts: {},
  dismissedForever: false,
});

/** Errors on one screen before دفتر offers its note again. */
export const HELP_ERROR_THRESHOLD = 2;

function isHelpScreenKey(value: unknown): value is HelpScreenKey {
  return typeof value === "string" && (HELP_SCREEN_KEYS as readonly string[]).includes(value);
}

function screenList(value: unknown): HelpScreenKey[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(isHelpScreenKey))];
}

/** Validate anything stored into a safe help state; never throws. */
export function normalizeHelpState(value: unknown): HelpState {
  if (typeof value !== "object" || value === null) {
    return { seenFirst: [], errorShown: [], errorCounts: {}, dismissedForever: false };
  }
  const raw = value as Record<string, unknown>;
  const errorCounts: Partial<Record<HelpScreenKey, number>> = {};
  if (typeof raw["errorCounts"] === "object" && raw["errorCounts"] !== null) {
    for (const [key, count] of Object.entries(raw["errorCounts"] as Record<string, unknown>)) {
      if (
        isHelpScreenKey(key) &&
        typeof count === "number" &&
        Number.isFinite(count) &&
        count > 0
      ) {
        errorCounts[key] = Math.min(HELP_ERROR_THRESHOLD, Math.floor(count));
      }
    }
  }
  return {
    seenFirst: screenList(raw["seenFirst"]),
    errorShown: screenList(raw["errorShown"]),
    errorCounts,
    dismissedForever: raw["dismissedForever"] === true,
  };
}

export function parseHelpState(raw: string | null | undefined): HelpState {
  if (!raw) return normalizeHelpState(null);
  try {
    return normalizeHelpState(JSON.parse(raw) as unknown);
  } catch {
    return normalizeHelpState(null);
  }
}

export function serializeHelpState(state: HelpState): string {
  return JSON.stringify({ v: 1, ...normalizeHelpState(state) });
}

export type HelpTrigger = "first" | "error" | null;

/**
 * Whether the automatic note shows for this screen now. First visit
 * wins; a repeated error (threshold reached, note not yet shown for
 * errors) is the only other occasion. "Do not show again" silences
 * both. The manual button is not governed by this -- it always works.
 */
export function helpTrigger(state: HelpState, screen: HelpScreenKey): HelpTrigger {
  const safe = normalizeHelpState(state);
  if (safe.dismissedForever) return null;
  if (!safe.seenFirst.includes(screen)) return "first";
  if (
    (safe.errorCounts[screen] ?? 0) >= HELP_ERROR_THRESHOLD &&
    !safe.errorShown.includes(screen)
  ) {
    return "error";
  }
  return null;
}

/** Close the automatic note: first-time (or error) note never repeats. */
export function closeHelp(
  state: HelpState,
  screen: HelpScreenKey,
  trigger: HelpTrigger,
): HelpState {
  const safe = normalizeHelpState(state);
  if (trigger === "first" && !safe.seenFirst.includes(screen)) {
    return { ...safe, seenFirst: [...safe.seenFirst, screen] };
  }
  if (trigger === "error" && !safe.errorShown.includes(screen)) {
    return { ...safe, errorShown: [...safe.errorShown, screen] };
  }
  return safe;
}

/** "Do not show again": silence every automatic note on this device. */
export function dismissHelpForever(state: HelpState): HelpState {
  return { ...normalizeHelpState(state), dismissedForever: true };
}

/** Count one error episode on a screen (capped at the threshold). */
export function recordHelpError(state: HelpState, screen: HelpScreenKey): HelpState {
  const safe = normalizeHelpState(state);
  const count = Math.min(HELP_ERROR_THRESHOLD, (safe.errorCounts[screen] ?? 0) + 1);
  if (count === safe.errorCounts[screen]) return safe;
  return { ...safe, errorCounts: { ...safe.errorCounts, [screen]: count } };
}
