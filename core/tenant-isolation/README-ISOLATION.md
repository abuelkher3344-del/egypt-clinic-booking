# القالب المعماري المشترك لعزل البيانات وفصل الكود — منظومة أبو الخير للتقنية
**Reusable Multi-Tenant Isolation & Code-vs-Data Separation Module (`core/tenant-isolation`)**

> **الإصدار المعياري:** `v2.0.0`  
> **الهدف:** قاعدة معمارية ثابتة ومشتركة تُنسخ وتُطبَّق في **جميع تطبيقات منظومة أبو الخير للتقنية** (الحالية والسابقة والمستقبلية على القرص `D:\`) لضمان:
> 1. **فصل تام بين الكود والبيانات (Code vs. Data Separation)**
> 2. **صفر تسرب بيانات بين العملاء (Zero Cross-Tenant Leakage)**

---

## 1. القواعد المعمارية الملزمة لكل تطبيق

### أ. فصل طبقة الكود عن طبقة البيانات والمفاتيح
- **طبقة الكود (`app/`, `server/src/`, `core/`):** قابلة للتحديث في أي وقت من «أبو الخير للتقنية» دون لمس أو حذف أو دمج أي بيانات أو ملفات عملاء.
- **طبقة البيانات (`DATA_ROOT` أو مساحة `localStorage/IndexedDB` المعزولة):** تحتوي على قواعد بيانات العملاء، ملفات الإعدادات الخاصة، والمفاتيح السرية، وتُحفظ خارج مجلد الكود المصدري.
- **ممنوع:** تضمين بيانات عملاء حقيقيين داخل ملفات `defaultConfig.ts` أو `seed` أو رفع `.env` أو `*.db` أو `*.keystore` إلى مستودعات GitHub.

### ب. العزل الرباعي الصارم (4-Layer Zero Cross-Tenant Leakage)
1. **عزل فيزيائي لقواعد البيانات (DB-per-Tenant):**
   كل عميل يحصل على ملف SQLite مستقل تماماً داخل `<dataRoot>/tenants/<tenant_id>.db`، وملف سجل تعريفي مستقل `tenants-registry.json`.
2. **عزل منطقي في كل جدول (`tenant_id`):**
   كل جدول تشغيلي يحتوي على عمود `tenant_id NOT NULL` وجميع الاستعلامات والأقفال الذرية تُقيَّد بـ `tenant_id`.
3. **عزل تشفيري بمفاتيح مشتقة لكل عميل (HKDF Per-Tenant Key Derivation):**
   تُشفَّر الحقول الحساسة بـ `AES-256-GCM` عبر مفتاح مشتق باستخدام `HKDF-SHA256(masterKey, tenantId, 'aek-tenant-data-v2')`؛ لذلك **لا يمكن فك تشفير بيانات العميل (أ) بمفتاح العميل (ب) حتى لو نُسخت الصفوف!**
4. **ربط الجلسات والنسخ الاحتياطية بهوية العميل (JWT & Backup Binding):**
   - كل توكن JWT يحمل `tenantId`؛ أي محاولة استخدام توكن العميل (أ) للوصول إلى مسار العميل (ب) تُرفض فوراً بـ `HTTP 403` وتُسجَّل في `audit_logs` بحدث `CROSS_TENANT_ACCESS_DENIED`.
   - على المتصفح/الأوفلاين، النسخة الاحتياطية المشفرة (`PBKDF2-SHA256` 120,000 دورة + `AES-256-GCM` + `SHA-256`) مختومة بـ `(appId, tenantId)` ويُرفض استيرادها في أي عميل آخر.

---

## 2. أوضاع التشغيل الثلاثة (Deployment Editions)

| الوضع | `edition` | وصف العزل |
|---|---|---|
| **نسخة العرض الأونلاين (Demo/Portal)** | `demo_portal` | مساحة `tenant_demo_portal` معزولة بالكامل تحتوي على بيانات تجريبية مُصفّرة وقابلة لإعادة التصفير، **بدون أي بيانات حقيقية**. |
| **نسخة العميل الكاملة أونلاين** | `client_online` | قاعدة بيانات مستقلة خاصة بالعميل + مفتاح وصول `X-Tenant-Key` مستقل. |
| **نسخة العميل الأوفلاين المحلية** | `client_offline` | تخزين محلي معزول تحت بادئة `aek::<appId>::t::<tenantId>::*` مع نسخ احتياطي مشفّر بـ `AES-256-GCM`. |

---

## 3. محتويات هذه الوحدة (`core/tenant-isolation/`)

| الملف | الوظيفة |
|---|---|
| `types.ts` | الأنواع الموحدة (`DeploymentEdition`, `TenantProfile`, `EncryptedBackupEnvelope`, `IsolationAuditReport`). |
| `browserTenantStore.ts` | إدارة العزل في المتصفح/PWA (`aek::<appId>::t::<tenantId>::*`) + إنشاء عملاء + تبديل مع مسح فوري للجلسة + نسخ احتياطي مشفّر + فحص ذاتي للعزل. |
| `serverTenantManager.ts` | مدير قواعد البيانات المستقلة لكل عميل على Node.js (`node:sqlite` + `HKDF` + `X-Tenant-Key` + `assertTokenMatchesTenant`). |
| `index.ts` | تصدير موحد للوحدة. |
| `README-ISOLATION.md` | هذا الدليل المرجعي. |

---

## 4. خطوات نسخ وتطبيق القالب في أي تطبيق جديد أو سابق على `D:\`

1. انسخ مجلد `core/tenant-isolation/` بالكامل إلى جذر المشروع الجديد (مثل `D:\<AppName>\core\tenant-isolation\`).
2. في الواجهة الأمامية (React/Vite)، أضف الملفات إلى `tsconfig.app.json` تحت `include`، واستبدل أي استدعاء مباشر لـ `localStorage.getItem/setItem` بـ `tenantGetItem(APP_ID, key)` و `tenantSetItem(APP_ID, key, value)`.
3. اربط تبديل العميل أو تسجيل الخروج بدالة `onTenantSwitchPurge(...)` لمسح الذاكرة المؤقتة في React فوراً.
4. في الخادم الخلفي (Express + `node:sqlite`)، استخدم `ServerTenantManager` وحدد `DATA_ROOT` خارج مجلد الكود المصدري، وفعّل وسطاء التحقق من `X-Tenant-Id` و `X-Tenant-Key` و `assertTokenMatchesTenant`.
5. فعّل شاشة فحص العزل الذاتي (`runIsolationSelfCheck`) وأزرار التصدير والاستيراد المشفّر (`exportEncryptedTenantBackup` / `importEncryptedTenantBackup`).
6. في الاختبارات الآلية، أضف دائماً اختبار عزل بين عميلين (`Tenant A` و `Tenant B`) للتأكد من عدم تسرب أي سجل أو مفتاح تشفير أو نسخة احتياطية.
