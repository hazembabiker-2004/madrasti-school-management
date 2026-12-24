# التكامل المستمر — CI

## الحالة الصادقة

لا يوجد workflow مرفوع بعد: رفع `.github/workflows/ci.yml` رُفض
بـ403 لأن GitHub App المتصل بلا صلاحية `workflows`. حتى تُمنح
الصلاحية أو يضيف مالك المستودع الملف يدوياً، CI **لا يعمل**،
والبوابة الملزمة هي التشغيل المحلي الموثق في
[quality.md](quality.md). لا يُدّعى غير ذلك في أي تقرير.

## الملف الجاهز

[`docs/ci/ci.yml`](ci/ci.yml) هو الـworkflow الكامل الجاهز للنسخ إلى
`.github/workflows/ci.yml` فور توفر الصلاحية. وظيفتان:

1. **quality** — `bun install --frozen-lockfile` ثم `bun run quality`
   (lint صفر تحذيرات، تنسيق، أنواع ويب وExpo، `check:sql`،
   `check:docs`، اختبارات البوابات السلبية، اختبارات الوحدة، بناء)
   ثم `bun audit` لثغرات الاعتماديات.
2. **db** — خدمة Postgres 16 مؤقتة ثم `bun run quality:db`:
   `scripts/ci-db.sh` الموحّد يطبّق خط الأساس وكل الترحيلات ويشغّل
   كل حزم `supabase/tests/` بعدد `TESTS_PASSED` مثبت في
   `supabase/tests/expected-counts.txt`.

أعداد مثبتة حالية على `main` ‏(`b0b0dc4`، مراحل 06–09 مدموجة):
`tenant_isolation` ‏231 مقاسة فعلياً على Postgres مؤقت. هدف التكامل
بعد هبوط المراحل 10–11 وحزم ما قبل الحي: إعادة قياس وتثبيت في تغيير
الدمج نفسه (قياس int11 المحلي 298)، و`check:sql` يرفض تكرار تسميات
التأكيد آلياً.

## عند منح صلاحية workflows

1. انسخ `docs/ci/ci.yml` إلى `.github/workflows/ci.yml` كما هو.
2. ادفع على فرع وافتح PR وتأكد أن الوظيفتين خضراوان فعلاً.
3. فعّل حماية فرع `main` باشتراط نجاح الوظيفتين قبل الدمج.
4. حدّث هذه الوثيقة و[launch-checklist.md](launch-checklist.md)
   بإغلاق البند، واحذف نسخة `docs/ci/` حتى لا تتفرع الحقيقة.
