# معيار الجودة — صفر تحذيرات وصفر أخطاء

أمر حازم: لا تحذيرات في المشروع ولا أخطاء أياً كانت؛ المشروع نقي مكتمل الأركان.
أي تحذير عيب يُصلح، ولا يُوثّق كاستثناء.

## بوابة الجودة

```bash
bun run quality
```

تشغّل بالترتيب، ويجب أن تنتهي كلها بصفر أخطاء وصفر تحذيرات:

1. `bun run lint` — ESLint كامل للويب (قاعدة react-refresh خطأ لا تحذير،
   والمتغيرات غير المستخدمة خطأ).
2. `bun run format:check` — Prettier كامل.
3. `bun run typecheck` — TypeScript للويب.
4. `bun run test` — Vitest.
5. `bun run build` — بناء إنتاجي بلا أي تحذير (Vite/Rolldown/Nitro).
6. `bun run lint:expo` — oxlint لتطبيق Expo (إعداده الخاص في `expo/.oxlintrc.json`).
7. `bun run typecheck:expo` — TypeScript لتطبيق Expo (نوعا الإعدادات).

## استبعادات موثقة (ليست إخفاء مشاكل)

- **الملفات المولّدة** في `eslint.config.js` و`.prettierignore` (متزامنة):
  `src/routeTree.gen.ts` (TanStack Router)،
  `src/integrations/supabase/types.ts` وأنواع/عملاء Supabase وLovable
  المولّدة بترويسة «automatically generated». إعادة توليدها تمحو أي تنسيق
  يدوي، وترويساتها تمنع تحريرها مباشرة؛ استبعادها من الفاحص والمنسّق هو
  الإجراء الصحيح الذي تطلبه ترويسة `routeTree.gen.ts` نفسها.
- **`expo/**` من إعداد ESLint الجذري**: تطبيق منفصل له lint (oxlint)
  وtypecheck خاصان به يعملان في بوابة الجودة؛ قواعد الويب (browser globals،
  react-refresh) لا تنطبق على React Native واتفاقيات expo-router.

## ملاحظات بناء

- إعدادات Vite أصلية في `vite.config.ts` دون غلاف Lovable؛ الغلاف كان
  يحقن `vite-tsconfig-paths` (صار مدمجاً في Vite) وخيارات Nitro مولّدة
  للتحذيرات. Nitro يكتشف منصة النشر تلقائياً ويعود افتراضياً إلى
  `cloudflare-module` كما كان.
