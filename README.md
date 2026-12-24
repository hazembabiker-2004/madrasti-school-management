# مدرستي — Madrasti

منصة عربية أولاً (RTL) لإدارة المدارس، متعددة المؤسسات والفروع، موجهة
للسودان أولاً وقابلة للتوسع. التطوير مباشر في هذا المستودع: الواجهة
React + TanStack Start + TypeScript + Tailwind + shadcn/ui، والخلفية
Supabase (Postgres + Auth + Storage) بسياسات RLS وRBAC دقيقة النطاق،
وتطبيق هاتف Expo في `expo/` يُبنى بعد استقرار العقود.

> The previous README was the raw master prompt that seeded the project;
> it remains in Git history. This file describes the project as it is.

## الحالة

- الأساس مدمج في `main`: المصادقة والإعداد الآمن لأول مدير منصة، إدارة
  المنصة والمؤسسات والفروع، المستخدمون والأدوار والصلاحيات، أرقام
  التسجيل والتدقيق والاشتراكات والهوية، وإغلاق أمان قاعدة البيانات
  (المرحلة 06)، ونواة المدرسة الأكاديمية (المرحلة 07).
- وحدات المدرسة التالية (حضور، درجات، جدول، رسوم) مبنية في فروع
  مكدّسة بانتظار بوابات المراجعة وإعادة التأسيس على `main` بالترتيب؛
  لا تُعدّ منشورة حتى تندمج وتُختبر على قاعدة حية.
- تطبيق `expo/` هيكل أولي فقط (الاسم Madrasti، والمعرّفات المؤقتة
  `slug`/`scheme`/حزم iOS وAndroid يجب استبدالها قبل أي نشر متجر).

## التشغيل محلياً

```bash
bun install
cp .env.example .env.local   # املأ قيم Supabase المحلية/التطويرية فقط
bun run dev
```

لا تضع أي سر حقيقي في المستودع، ولا تقرأ أو تنسخ ملف `.env` التاريخي؛
القيم المتصفحية هي المفتاح القابل للنشر فقط، ومفتاح `service_role`
لا يدخل كود المتصفح أبداً.

## بوابة الجودة — صفر تحذيرات وصفر أخطاء

```bash
bun run quality        # lint + تنسيق + أنواع + SQL + توثيق + اختبارات + بناء + Expo
bun run quality:db     # قاعدة Postgres مؤقتة: ترحيلات + حزم عزل بعدد مثبت
```

التفاصيل في [docs/quality.md](docs/quality.md)، وحالة CI وملف الـworkflow
الجاهز للرفع في [docs/ci.md](docs/ci.md).

## قاعدة البيانات

- `supabase/migrations/` هي المصدر القانوني الوحيد للترحيلات الجديدة؛
  نسخ `docs/sql/` و`drizzle/` مجمّدة لمرحلة 01 ويحرسها `bun run check:sql`.
- قواعد الإعداد والأمان في [docs/database-security.md](docs/database-security.md).
- قبل أي كتابة على قاعدة حية أو إطلاق: [docs/launch-checklist.md](docs/launch-checklist.md)
  (نسخ احتياطي واستعادة تجريبية وPITR بوابة إطلاق لا خطوة اختيارية).

## التوثيق

- [docs/design-system.md](docs/design-system.md) — نظام التصميم RTL.
- [docs/quality.md](docs/quality.md) — معيار صفر التحذيرات وبواباته.
- [docs/ci.md](docs/ci.md) — التكامل المستمر وعدد التأكيدات المثبت.
- [docs/launch-checklist.md](docs/launch-checklist.md) — بوابات الإطلاق.
- [AGENTS.md](AGENTS.md) — قواعد العمل داخل المستودع.
