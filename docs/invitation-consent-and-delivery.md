# دعوات المؤسسات: الموافقة الصريحة والتسليم الصادق

الحالة الحالية (wave324، ثغرات 4/7/8): إنشاء الدعوة من الويب يكتب شخصاً
وعضوية `invited` فقط (`invite_member`). التطبيق **لا ينشئ حساب Auth ولا
يرسل بريداً**، ولا يدّعي ذلك في أي واجهة. القبول **ليس تلقائياً**: لا
تسجيل الدخول ولا استعادة الجلسة ولا تعيين كلمة المرور يقبل أي دعوة
(أُزيل استدعاء `accept_invitations()` الجماعي من الويب وExpo، وأُبطل
خادمياً أيضاً). اللوحة تعرض كل دعوة معلّقة لكل مؤسسة على حدة للقبول أو
الرفض الصريح (`PendingInvitations`) — بلا أي رجوع للقبول الجماعي.

## العقد الخادمي (SQL — منفّذ محلياً في `20261225160000`)

العقد أدناه منفّذ في الترحيل المحلي غير المنشور
`20261225160000_wave324_rbac_vuln2_corrective.sql` (مع تراجعه
`supabase/rollback/22_wave324160000_rollback.sql` واختبارات T32a..T32z
في حزمة `wave324_rbac`)، ولم يُطبق حياً بعد:

1. `list_my_invitations() returns jsonb` — `security definer`،
   `authenticated` فقط. يرفض غير المؤكد بريده (`EMAIL_NOT_CONFIRMED`،
   التحقق من `auth.users` لا من JWT وحده كما في `caller_email_confirmed()`).
   يعيد مصفوفة عناصرها:
   `{membership_id, organization_id, organization_name,
organization_name_en, invited_at, expires_at, state}` حيث `state` في
   `pending|expired|blocked|org_inactive`: منتهية بعد 30 يوماً،
   `blocked` عند وجود عضوية أخرى لنفس الحساب في المؤسسة (كانت تُتخطى
   صامتة في القبول الجماعي)، و`org_inactive` لمؤسسة غير نشطة. لا يكشف
   دعوات بريد آخر أبداً.
2. `respond_to_invitation(_membership uuid, _accept boolean) returns text`
   — يقفل صف العضوية، يتحقق أن `invite_email` يطابق البريد المؤكد وأن
   `user_id is null or = auth.uid()` وإلا `INVITATION_NOT_FOUND` (بلا
   كشف وجود). منتهية ⇒ `INVITATION_EXPIRED`؛ مؤسسة غير نشطة ⇒
   `INVITATION_ORG_INACTIVE`؛ قبول مع عضوية سابقة لنفس الحساب ⇒
   `INVITATION_MEMBERSHIP_EXISTS` (لا فشل صامت). القبول يربط `user_id`
   ويجعلها `active` ويعيد `'active'`؛ الرفض يؤرشفها ويعيد `'archived'`
   (قابلة لإعادة الدعوة لاحقاً). يزامن `user_accounts.email` من البريد
   المؤكد عند كل رد. دعوة أجنبية أو معرّف مخترع يجيبان
   `INVITATION_NOT_FOUND` نفسه (لا كشف وجود)، والحساب الموقوف
   `ACCOUNT_SUSPENDED`.
3. إبطال القبول الجماعي خادمياً: `accept_invitations()` ترفع
   `INVITATION_CONSENT_REQUIRED` حتى لا يستطيع عميل قديم تجاوز
   الموافقة.
4. إعادة إصدار ذرية في `invite_member` (قفل استشاري على
   المؤسسة+البريد وقفل الصف): دعوة `invited` منتهية لنفس البريد
   تُجدَّد في مكانها (`invited_at = now()`، الاسم والدور المطلوبان،
   نفس معرّف العضوية وإشعارها يُعاد إصداره) بدل `MEMBER_EXISTS`،
   وعضوية مؤرشفة بلا حساب تُحيا `invited` في مكانها؛ مؤرشفة بحساب
   مرتبط تبقى `MEMBER_EXISTS` صريحاً (إعادة التفعيل هي المسار)،
   ودعوة سارية لا تُكرَّر أبداً.
5. مزامنة بريد `user_accounts`: محفّز `auth_users_email_sync` على
   `auth.users` بعد تحديث `email`/`email_confirmed_at` المؤكد يحدّث
   `user_accounts.email` في المعاملة نفسها، وكل رد على دعوة يزامنه
   أيضاً، فلا يبقى بريد الحساب قديماً بعد تغيير بريد Auth.
6. إزالة منح الحوكمة: `remove_permission_override` (واستبدال المنح
   عبر `set_permission_override`) لمنح صلاحية حوكمة — مؤسسياً أو
   فرعياً — للمالك فقط، إغلاقاً لثغرة إقفال مدير آخر بحذف منحه.
7. اختبارات SQL للحالات أعلاه (T32a..T32z) + سكربت التراجع 22 +
   أنواع Supabase للويب محدّثة (`list_my_invitations` /
   `respond_to_invitation`) وأعداد التوثيق المثبتة محدّثة في التغيير
   نفسه.

## تسليم الدعوة الحقيقي (يحتاج حازماً/المشغّل)

إنشاء حساب Auth وإرسال بريد الدعوة يتطلبان `service_role`، وهو لا
يدخل المتصفح أبداً، ولا توجد بنية API خادمية آمنة في المستودع اليوم
(لا server functions مستعملة، لا إدارة أسرار نشر موثقة). العقد
المطلوب قبل ادعاء «أُرسلت»:

- نقطة خادمية واحدة (server function / Edge Function) تستقبل
  `membership_id` من جلسة مصادقة، تتحقق خادمياً من صلاحية
  `users.create` على مؤسسة العضوية ومن حالتها `invited`، ثم تستدعي
  Auth Admin invite بالبريد `invite_email` مع `redirectTo` على
  `/set-password` المسموح، بسرّ خادمي فقط من بيئة النشر/الخزنة.
- حالات صادقة مربوطة بالعضوية: `not_sent | sending | sent | failed`
  مع سبب فشل قابل للعرض وإعادة إرسال صريحة (rate limit، بريد موجود
  بحساب مؤكد ⇒ لا إنشاء مكرر؛ يُكتفى بإشعار القبول الصريح).
- متطلبات حازم: وضع السر في بيئة النشر الخادمية فقط (لا محادثة ولا
  مستودع)، SMTP إنتاجي ونطاق مرسل، تأكيد روابط إعادة التوجيه،
  وتدوير أي سر سبق كشفه. حتى تكتمل، النص الحالي «لم يُرسل بريد»
  هو الحقيقة الوحيدة المعروضة.

## Magic link

النموذج دعوة/استعادة فقط: محلل روابط `/set-password` يرفض
`type=magiclink` (و`signup`/`email_change`) في كل الأشكال (fragment
tokens و`token_hash` وPKCE `code` مع نوع)، ولا يوجد أي استدعاء
`signInWithOtp` في الويب أو Expo، والتسجيل العام مغلق
(`enable_signup = false`) فلا ينشئ OTP حساباً جديداً. قالب
`magic_link.html` احترازي فقط؛ تفعيل أي مسار OTP لاحقاً قرار مستقل
يحتاج قالباً مطبقاً حياً وإرسالاً حقيقياً مثبتاً ورابط إعادة توجيه
مسموحاً (انظر `supabase/config.toml`).
