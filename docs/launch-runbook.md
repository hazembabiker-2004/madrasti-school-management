# دليل الإطلاق والتشغيل — Launch runbook

خطوات تنفيذية للإطلاق، لا بديل عن بوابات
[launch-checklist.md](launch-checklist.md): لا خطوة هنا تُنفّذ قبل
إغلاق بواباتها بدليل يراجعه Tech Lead. لا أسرار في هذا الملف ولا في
المستودع؛ الأسماء فقط.

## 0. قرارات مالك محسومة (2026-12-24)

اعتمد حازم توصيات GO الخمس: هوية «دفتر المدرسة» وتعميمها؛ نسخ
يومية + استعادة مجربة بدل PITR للإطلاق الأول؛ إغلاق التسجيل العام
(دعوات فقط)؛ تدوير كل أسرار `.env` التاريخية وتنظيف تاريخ Git؛ منح
صلاحية workflows وحماية `main` باشتراط CI. تنفيذ كل بند يبقى
خاضعاً لبوابات قائمة الإطلاق.

## 1. قبل أي بناء

1. `bun run quality` أخضر صفر أخطاء/تحذيرات على رأس `main`.
2. الملفات الثنائية وصلت المستودع بكوميت Git عادي (دفع اللقطات
   النصي لا يحملها): `expo/assets/fonts/*.ttf`. أيقونات PNG تولّد
   تلقائياً قبل بناء EAS (`eas-build-pre-install`) أو يدوياً
   `cd expo && bun run icon`.
3. متغيرات البيئة بالأسماء فقط من `.env.example` و
   `expo/.env.example`: مفتاح publishable/anon وحده في حزمة العميل،
   ولا `service_role` أبداً.

## 2. Expo / EAS (أول مرة، بيد المالك)

لا يوجد `extra.eas.projectId` في `expo/app.json` قصداً — لا يُخترع
معرّف. الخطوات بحساب Expo الخاص بالمالك:

```sh
cd expo
bunx eas-cli login
bunx eas-cli init          # يكتب projectId الحقيقي في app.json
bunx eas-cli credentials   # شهادات iOS وKeystore أندرويد بإدارة EAS
```

ثم بيئات EAS لكل ملف في `expo/eas.json` (`development`، `preview`،
`production`) بمتغيري `EXPO_PUBLIC_SUPABASE_URL` و
`EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` عبر `eas env:create` — قيم
الإنتاج لا تدخل Git.

```sh
bunx eas-cli build --profile development --platform all
bunx eas-cli build --profile preview --platform all
bunx eas-cli build --profile production --platform all
```

- `development`: عميل تطوير داخلي (APK أندرويد).
- `preview`: توزيع داخلي للتجربة قبل المتجر.
- `production`: حزمة متجر (AAB) وترقيم إصدار تلقائي عن بُعد
  (`appVersionSource: remote`)، و`runtimeVersion` بسياسة
  `appVersion`.
- الإرسال للمتاجر (`eas submit --profile production`) يحتاج حساب
  Apple Developer وGoogle Play للمالك وبياناتهما في ملف الإرسال؛
  غير مضبوط قصداً حتى توفر الحسابين.
- تحديثات OTA غير مفعّلة: `expo-updates` ليست تبعية بعد. تفعيلها
  قرار منفصل (قنوات + runtimeVersion) لا يُدّعى قبل وجودها.

## 3. الويب: ترويسات الأمان وCSP

`src/server.ts` يمرر كل استجابة عبر
`src/lib/security-headers.ts` (CSP، HSTS على HTTPS، منع التأطير،
Referrer-Policy، Permissions-Policy، COOP/CORP، وسياسة تخزين:
HTML/API بلا تخزين، أصول `/assets/` المهشّرة ثابتة سنة).

تحقق بعد النشر (استبدل النطاق):

```sh
curl -sI https://<domain>/ | grep -iE 'content-security|strict-transport|x-frame|referrer|cache-control'
curl -sI https://<domain>/assets/<hashed>.js | grep -i cache-control
```

تنبيهات صادقة:

- الأصول الثابتة التي تخدمها حافة الاستضافة قبل العامل لا تمر به؛
  يجب أن تحمل الترويسات نفسها من إعداد الحافة، ويُتحقق منها بالأمر
  أعلاه على أصل حقيقي.
- CSP تحمل `'unsafe-inline'` للسكربت والأنماط لأن ترطيب SSR والأنماط
  المضمّنة بلا nonce اليوم. إزالتها تحتاج دعم nonce في هيكل SSR
  أولاً؛ حتى ذلك الحين السياسة تحجب الأصول الأجنبية والتأطير
  والإضافات واختطاف base.
- خطوط Google و`*.supabase.co` (HTTPS/WSS) هي الأصول الخارجية
  الوحيدة المسموحة. استضافة الخطوط ذاتياً تخرج نطاقي Google من
  السياسة — قرار أداء/خصوصية للمالك.
- راقب أخطاء CSP في وحدة تحكم المتصفح عند أول نشر، خصوصاً تسجيل
  الدخول ورفع الشعار (روابط موقعة) وأي OAuth.

## 4. اختبار دخان الإطلاق

على بيئة نشر حقيقية وببيانات تجريبية: تسجيل دخول بدعوة، إعداد أول
مدير منصة، إنشاء مؤسسة وفرع، شاشة من كل وحدة مدرسية، كشف حضور
كامل (فتح/علامات/حفظ/إغلاق)، فاتورة، إشعار، تبديل لغة وداكن،
وعلى Expo: دخول، كشف، جدول، نتائج، إشعارات، تبديل مؤسسة، خروج
ودخول (سلامة الجلسة الذرية)، ووضع داكن للنظام.

## 5. التراجع والحوادث

- الويب: إعادة نشر الالتزام السابق؛ الترحيلات لا تتراجع بلا سكربت
  تعويض مجرّب في بروفة clone (انظر قائمة الإطلاق).
- Expo: إيقاف إصدار المتجر وإعادة إرسال السابق؛ لا OTA للتراجع
  الفوري حتى تفعيل `expo-updates`.
- اشتباه تسرب مفتاح: تدوير فوري من لوحة Supabase، إبطال الجلسات،
  ومراجعة سجل التدقيق قبل أي إعادة إطلاق.
- استعادة قاعدة البيانات من النسخة اليومية المجربة؛ زمن الاستعادة
  ونافذة الفقدان موثقان في بوابة النسخ بقائمة الإطلاق.

## 6. بعد الإطلاق

- تفعيل حماية `main` باشتراط CI بعد رفع workflow فعلياً ونجاحه.
- مراجعة Supabase Advisors أسبوعياً؛ صفر تحذيرات هدف دائم.
- تقرير الاكتمال للمالك بعدّ الوكلاء الموثق (إجمالي ومفصّل) كما في
  قائمة الإطلاق.
