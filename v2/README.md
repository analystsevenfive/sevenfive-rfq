# Inter-Coordination System v2 — เฟส 1: แผนกขาย

ย้ายระบบขอราคาแผนกขาย (SQ) จาก Apps Script + Google Sheets ไปใช้ **Supabase + Cloudflare Pages**
โดยให้ชีตเดิมทำงานต่อคู่ขนาน เพื่อให้แผนกต่างประเทศ (75/NTS) ใช้ระบบเดิมได้ตามปกติ และย้อนกลับได้ทุกเมื่อ

```
ผู้ใช้แผนกขาย ──Google Login──> เว็บ (Cloudflare Pages: web/)
                                   │
                                   ▼
                          Supabase (Postgres + RLS)  ◄── ข้อมูลหลักของงาน SQ
                                   ▲  │
                                   │  ▼
               Apps Script bridge (bridge/)  ทุก 1–5 นาที
                 ├─ อีเมลแจ้งเตือน + ไฟล์แนบ (Gmail)
                 ├─ เก็บไฟล์แนบ/รูปสินค้าใน Google Drive (โฟลเดอร์เดิม)
                 ├─ เขียนงานลงชีตเดิม sales_* (ให้แผนกต่างประเทศเห็น)
                 ├─ ดึงสถานะ/ราคา/คอมเมนต์ที่ต่างประเทศแก้ในชีตกลับเข้า Supabase
                 └─ sync ข้อมูลลูกค้า/สินค้าจากชีตเดิมทุก 1 ชม.
```

| โฟลเดอร์ | คืออะไร |
|---|---|
| `supabase/001_schema.sql` | ตาราง, สิทธิ์ (RLS), ฟังก์ชันออกเลข SQ, RPC ทั้งหมด |
| `bridge/` | Apps Script โปรเจกต์ใหม่ (แยกจากโปรเจกต์เดิม) |
| `web/` | หน้าเว็บ: `sales/index.html` คือหน้าเดิม + `sales-api.js` ที่แทน `google.script.run` |

---

## ขั้นตอนติดตั้ง (ประมาณ 1–2 ชั่วโมง)

### 1. Supabase (ฝากไว้ในโปรเจกต์ที่มีอยู่แล้ว)
ระบบนี้อยู่ใน schema `rfq` แยกจาก `public` จึงใช้โปรเจกต์เดียวกับแอปอื่นได้โดยตารางไม่ชนกัน
(แพ็กเกจฟรีเปิดโปรเจกต์ active ได้ 2 ตัว ซึ่งใช้ครบแล้ว)

1. เลือกโปรเจกต์ที่ **พื้นที่ DB เหลือมากกว่า**: เข้าแต่ละโปรเจกต์ → **Reports → Database** (หรือ Database → ดูขนาด)
   ระบบขายช่วงแรกน่าจะใช้หลักสิบ MB ถ้าเลือกได้ ภูมิภาคที่ใกล้ไทยกว่าจะเร็วกว่าเล็กน้อย
2. **SQL Editor** → วางเนื้อหา `supabase/001_schema.sql` ทั้งไฟล์ → **Run**
3. **Project Settings → Data API → Exposed schemas** → เพิ่ม `rfq` (ต้องมี `public` อยู่เหมือนเดิม) → Save
4. เพิ่มผู้ใช้แผนกขาย (อีเมลตัวเล็กทั้งหมด) — รันใน SQL Editor:
   ```sql
   insert into rfq.app_users (email, display_name, dept) values
     ('korralak.sa@sevenfive.co.th', 'Korralak', 'SALES'),
     ('xxx@sevenfive.co.th', 'ชื่อ', 'SALES');
   -- ผู้ดูแลระบบ: dept = 'ADMIN'
   ```
5. **Project Settings → API Keys** จดไว้ 2 ค่า (ใช้ key ชุดเดียวกับแอปเดิมได้):
   - **Publishable key** (`sb_publishable_...`) → ใส่ใน `web/config.js`
   - **Secret key** (`sb_secret_...`) → ใส่ใน bridge เท่านั้น **ห้ามใส่ในหน้าเว็บ**
     (แนะนำกด **Create new secret key** แยกชื่อ `rfq-bridge` จะได้ยกเลิกได้โดยไม่กระทบแอปเดิม)

### 2. ล็อกอินด้วย Google ของบริษัท
> ระบบล็อกอิน (Authentication) ใช้ร่วมกับแอปเดิมในโปรเจกต์ ระวังอย่าแก้ค่าที่แอปเดิมใช้อยู่

**ถ้าโปรเจกต์นี้เปิด Google provider อยู่แล้ว** → ข้ามไปข้อ 5 ได้เลย

1. https://console.cloud.google.com ด้วยบัญชี @sevenfive.co.th → สร้าง Project ใหม่
2. **OAuth consent screen** → User type
   - **Internal**: ถ้าผู้ใช้ทุกคนเป็นบัญชี Google Workspace ของบริษัท
   - **External**: ถ้ามีบัญชี @gmail.com จากนั้นกด **Publish app** (In production) เพื่อให้ล็อกอินได้ไม่จำกัด 7 วันแบบ Testing
     (ขอแค่ email/profile จึงไม่ต้องส่ง Google ตรวจ) สิทธิ์เข้าใช้จริงคุมด้วยตาราง `rfq.app_users`
3. **Credentials → Create OAuth client ID → Web application**
   - Authorized redirect URI: `https://<project-ref>.supabase.co/auth/v1/callback`
4. Supabase → **Authentication → Sign In / Providers → Google** → เปิด แล้วใส่ Client ID / Secret
5. Supabase → **Authentication → URL Configuration**
   - **Site URL: ไม่ต้องแก้** ถ้าแอปเดิมใช้อยู่ (แก้แล้วลิงก์ในอีเมลของแอปเดิมจะเพี้ยน)
   - **Redirect URLs: เพิ่ม** `https://sevenfive-rfq.pages.dev/sales/` (ได้ URL จริงจากขั้นที่ 4)

> **เช็กแอปเดิมด้วย 1 ข้อ**: พนักงานขายที่ล็อกอินระบบนี้จะกลายเป็นผู้ใช้ (authenticated) ของโปรเจกต์นั้นด้วย
> ถ้าตารางใน `public` ของแอปเดิมมี policy แบบ "authenticated อ่านได้ทุกแถว" พนักงานขายจะอ่านข้อมูลแอปเดิมผ่าน API ได้
> ดูได้ที่ **Database → Policies** (schema public) ถ้าไม่แน่ใจ ส่งภาพหน้านั้นมาให้ตรวจได้

### 3. Apps Script bridge
> ใช้บัญชีบริษัทที่ **เปิดชีตแผนกขาย, ชีตลูกค้า/สินค้า/ยอดขาย และโฟลเดอร์ไฟล์แนบได้** (บัญชีเดียวกับที่ deploy ระบบเดิม)

1. https://script.google.com → **New project** ตั้งชื่อ `sevenfive-rfq-bridge`
2. วาง `bridge/Code.gs` แทนโค้ดเริ่มต้น
3. **Project Settings** → ติ๊ก *Show "appsscript.json"* → วางเนื้อหา `bridge/appsscript.json`
4. **Project Settings → Script Properties** เพิ่ม:

   | Property | ค่า |
   |---|---|
   | `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
   | `SUPABASE_SECRET_KEY` | secret key จากขั้น 1.4 |
   | `SALES_DB_ID` | `1CEcSkuNa2rKGAo5hc1WVzIDPmwuTBMC5aKU2ZItDcn0` |
   | `CUSTOMER_FILE_ID` / `SALES_FILE_ID` / `PRODUCT_FILE_ID` / `ATTACHMENT_FOLDER_ID` | คัดลอกจาก `รหัส.gs` ของระบบเดิม |
   | `APPROVAL_EMAIL` | `korralak.sa@sevenfive.co.th` |
   | `APP_URL` | URL เว็บใหม่ (ใส่ทีหลังได้) |

5. เลือกฟังก์ชัน `checkConfig` → **Run** → อนุญาตสิทธิ์ → ดู log ว่าขึ้น OK ครบ
6. **Deploy → New deployment → Web app** (Execute as: *Me*, Who has access: *Anyone*) → คัดลอก URL `/exec`
   > "Anyone" ปลอดภัย เพราะทุกคำขอต้องแนบ token ที่ล็อกอิน Supabase แล้ว และอีเมลต้องอยู่ใน `app_users`
7. รัน `initialImport` (นำเข้างาน SQ เดิมทั้งหมด + ลูกค้า/สินค้า) — ถ้า timeout ให้รันซ้ำได้ ไม่เกิดข้อมูลซ้ำ
8. รัน `setupTriggers`

### 4. หน้าเว็บ (Cloudflare Pages)
1. แก้ `web/config.js` ใส่ `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `BRIDGE_URL`
2. https://dash.cloudflare.com → **Workers & Pages → Create → Pages → Upload assets**
   → ตั้งชื่อ `sevenfive-rfq` → ลากโฟลเดอร์ `web/` ทั้งโฟลเดอร์ขึ้นไป → Deploy
3. เปิด `https://sevenfive-rfq.pages.dev/sales/` → ล็อกอิน → ทดสอบ
4. กลับไปใส่ URL นี้ใน Supabase (ขั้น 2.5) และ `APP_URL` ของ bridge

### 5. อัปเดตเป็นหน้าแผนกขายแบบใหม่ (เฟส 1)
1. Supabase → SQL Editor → รัน `supabase/002_sales_ui.sql` (รันซ้ำได้)
2. Cloudflare → โปรเจกต์หน้าเว็บ → **New deployment** → ลากโฟลเดอร์ `web/` ทั้งโฟลเดอร์ขึ้นไปใหม่
3. หน้าใหม่อยู่ที่ `/sales/` เหมือนเดิม (ไม่ต้องแก้ Google/Supabase)
4. หน้าแบบเดิมสำรองไว้ที่ `/sales-legacy/` — ถ้าจะใช้ ให้เพิ่ม `https://<โดเมน>/sales-legacy/` ใน Supabase → Redirect URLs

สถานะจริงมี 10 ค่า (ชุดเดียวกับระบบเดิม) หน้าใหม่จัดกลุ่มเป็น 5 ขั้นเพื่อแสดงผล:
เตรียมส่ง RFQ → รอราคา (รอราคาโรงงาน / รอ Freight / รอคำนวณราคาขาย / รออนุมัติราคาขาย) → ได้ราคาแล้ว (แจ้งราคาขายแล้ว) → ลูกค้าตอบรับ (ลูกค้าตอบรับ / สั่งซื้อแล้ว) → ปิดงาน · และ ยกเลิก

### 6. เฟส 2: แผนกต่างประเทศ + แผนกต้นทุน (หน้า `/desk/`)
1. Supabase → SQL Editor → รัน `supabase/003_inter_cost.sql` (รันซ้ำได้)
2. Supabase → Authentication → URL Configuration → **Redirect URLs** เพิ่ม `https://<โดเมน>/desk/`
3. เพิ่มผู้ใช้ใน `app_users` (ตัวอย่าง):
   ```sql
   insert into rfq.app_users (email, display_name, dept, is_manager) values
     ('inter1@...', 'ชื่อ', 'INTER75', false),   -- ต่างประเทศ ทีม 75 (ทีม NTS ใช้ 'INTERNTS')
     ('interhead@...', 'ชื่อ', 'INTER75', true),  -- หัวหน้าต่างประเทศ: อนุมัติ/ตีกลับ/โอนงาน ของทีมตัวเอง
     ('cost1@...', 'ชื่อ', 'COST', false),        -- แผนกต้นทุน
     ('costhead@...', 'ชื่อ', 'COST', true);      -- หัวหน้าแผนกต้นทุน: อนุมัติราคาขาย
   ```
   `display_name` ของเซลส์ต้องตรงกับชื่อในช่อง "พนักงานขาย" ของงาน ระบบจึงส่งแจ้งเตือนถึงเซลส์ได้
4. push ขึ้น GitHub แล้ว Cloudflare deploy ให้เอง

เส้นทางงาน SQ: ขายเปิดงาน → ต่างประเทศ "รับงาน" (รอราคาโรงงาน / รอ Freight) → ส่งหัวหน้า (รอหัวหน้าต่างประเทศอนุมัติ)
→ หัวหน้าอนุมัติ (รอคำนวณราคาขาย) → ต้นทุนใส่ราคาขาย (รออนุมัติราคาขาย) → หัวหน้าต้นทุนอนุมัติ (แจ้งราคาขายแล้ว + ราคาลงรายการสินค้า + เขียนลงชีต)

- ฝ่ายขาย**มองไม่เห็นต้นทุน** (ราคาโรงงาน ส่วนลด ค่าขนส่ง) เห็นเฉพาะราคาขายสุดท้าย
- ฝ่ายขายเปลี่ยนสถานะเองได้เฉพาะ ลูกค้าตอบรับ / สั่งซื้อแล้ว / ปิดงาน / ยกเลิก
- **ตอนนี้ระบบยังไม่คำนวณต้นทุน/ราคาขายให้** แผนกต้นทุนใส่ราคาขายและระยะส่งของเอง สูตรจริงจะเพิ่มหลังคุยกับแผนกต้นทุน
  (ร่างสูตรเดิม `rfq.costing_lines()` และหน้า `/desk/#/rates` ยังอยู่ แต่ไม่ได้ใช้ใน flow)
- **เมื่อเปิดใช้ ต่างประเทศต้องเลิกเปลี่ยนสถานะงาน SQ ในแอป/ชีตเดิม** ไม่งั้น bridge จะดึงสถานะจากชีตมาทับ
- งานช่าง (QT/RP) ดูข้อ 7

### 7. เฟส 3: แผนกช่าง (หน้า `/tech/`)
หน้า `/tech/` ใช้โค้ดชุดเดียวกับ `/sales/` (`web/sales/app.js`) ในโหมดช่าง (`window.APP_MODE = 'tech'`)

1. SQL Editor → รัน `supabase/004_tech.sql` (หลัง 001–003 · รันซ้ำได้)
2. Supabase → Authentication → URL Configuration → Redirect URLs เพิ่ม `https://<โดเมน>/tech/`
3. เพิ่มช่างใน `app_users` ด้วย `dept = 'TECH'`
4. วางโค้ด `bridge/Code.gs` ใหม่ใน Apps Script (ให้ช่างอัปโหลดไฟล์แนบได้)
5. **เชื่อมชีตเดิมของช่าง** (MASTER_JOB) — ทำก่อนให้ช่างเปิดงานจริงบนเว็บ
   1. SQL Editor → รัน `supabase/006_tech_bridge.sql`
   2. วาง `bridge/Code.gs` ใหม่ → รัน `setupDefaultProperties` (เพิ่ม `TECH_DB_ID` = ชีตช่าง)
   3. รัน `checkTechSheet` → ตรวจใน Execution log ว่าหัวคอลัมน์ตรงกับที่ bridge ใช้ (MASTER_JOB A–AN,
      PRICE_REQUEST_DETAIL A–O, SERVICE_DETAIL A–T, JOB_STATUS_LOG A–E) และดูเลข QT/RP ล่าสุด
   4. ลบงานทดสอบของช่างที่สร้างบนเว็บ (ยังไม่เคยลงชีต) ไม่งั้นจะถูกเขียนลงชีตจริง/เลขชน
      ```sql
      select job_no, customer_name from rfq.jobs where dept = 'TECH' and sheet_synced_at is null;  -- ตรวจก่อน
      delete from rfq.jobs where dept = 'TECH' and sheet_synced_at is null;
      ```
   5. Script Properties ตั้ง `TECH_SYNC` = `on` → รัน `pullTick` เองหนึ่งครั้ง (นำเข้างานเดิมทั้งหมด
      และตั้งเลขบนเว็บต่อจากเลขล่าสุดให้อัตโนมัติ)
   ปิด sync ชั่วคราวได้โดยลบ `TECH_SYNC`

เส้นทางงาน:
- **QT ขอราคาอะไหล่**: ช่างเปิดงาน (เตรียมส่ง RFQ) → ใช้ขั้นตอนเดียวกับ SQ ทุกขั้น → ช่างเห็นราคาขาย (ไม่เห็นต้นทุน)
- **RP แจ้งซ่อม**: ช่างเปิดงาน (เปิดงาน) และเปลี่ยนสถานะเองทุกขั้น
  ถ้าใส่คำถามถึงโรงงาน → ต่างประเทศเห็นในคิว `/desk/` กดรับ (รอคำตอบโรงงาน) แล้วตอบ (ได้รับคำตอบโรงงาน)
  ถ้าไม่ใส่คำถาม งานไม่ขึ้นคิวต่างประเทศ
- ช่างกด "ขอราคาอะไหล่จากงานนี้" ในงานซ่อม → เปิด QT ที่ดึงลูกค้า/ข้อมูลเครื่องมาให้ และผูกกับงานซ่อม
  เมื่อช่างตั้ง QT เป็น "สั่งซื้อแล้ว" งานซ่อมจะเป็น "รออะไหล่เข้า" อัตโนมัติ
- sync กับชีตช่าง: เว็บ → ชีต ทุก 1 นาที (MASTER_JOB, อะไหล่, SERVICE_DETAIL, ประวัติสถานะ) /
  ชีต → เว็บ ทุก 5 นาที (งานที่เปิดจากแอปเดิม, สถานะที่เปลี่ยนในชีต, ประวัติสถานะ,
  คำตอบโรงงานในคอลัมน์ AK) — JOB_STATUS_LOG ในชีตช่างไม่มีแถวหัวคอลัมน์ bridge อ่านตั้งแต่แถว 1
  ยังไม่ sync: แชท (JOB_COMMENTS ของแอปช่างอยู่คนละไฟล์) และราคาที่ `syncCostPrices` ของแอปเดิมดึงมา
  งาน SV-… รุ่นเก่ามากไม่นำเข้า

### 8) เฟส 3 (ต่อ): รายงานผู้บริหาร `/report/`

1. รันไฟล์ `supabase/005_report.sql` ใน SQL Editor (รันซ้ำได้)
2. Authentication → URL Configuration → Redirect URLs เพิ่ม `https://snowy-unit-5e0d.mktteamsevenfive.workers.dev/report/`
3. ผู้ที่ดูรายงานได้: ผู้ดูแลระบบ (ADMIN), หัวหน้าทุกแผนก (`is_manager = true`) และผู้บริหาร
   ผู้บริหารที่ไม่ได้อยู่แผนกใด ให้เพิ่มด้วย `dept = 'EXEC'` (ดูรายงานได้อย่างเดียว เปิด/แก้งานไม่ได้)
   ```sql
   insert into rfq.app_users(email, display_name, dept, active) values ('<อีเมล>', '<ชื่อ>', 'EXEC', true)
   on conflict (email) do update set dept = 'EXEC', active = true;
   ```

เนื้อหารายงาน (กรองช่วงเวลาและประเภทงานได้ นับตามวันที่เปิดงาน):
- ตัวเลขสรุป: จำนวนงาน, % แจ้งราคาแล้ว, % ลูกค้าตอบรับ/สั่งซื้อ, มูลค่าราคาขายที่เสนอ, เวลาขอจนได้ราคา, งานค้างเกิน 7 วัน
- จำนวนงานรายเดือนแยก ขาย / อะไหล่ช่าง / ซ่อม
- ขั้นตอนงานขอราคา (ขอ → รับงาน → แจ้งราคา → ตอบรับ) และเวลามัธยฐานของแต่ละขั้น + จำนวนครั้งที่หัวหน้าตีกลับ
- ตารางตามผู้ขอ (เซลส์/ช่าง), ตามผู้รับงานต่างประเทศ, ยี่ห้อยอดนิยม, รายการงานค้าง
- ดาวน์โหลด CSV (เปิดใน Excel ได้) และพิมพ์

หมายเหตุ: เวลาแต่ละขั้นคำนวณจากประวัติสถานะ (`job_status_log`) งานเก่าที่นำเข้าจากชีตอาจมีประวัติไม่ครบ จึงไม่ถูกนับในค่าเวลา
มูลค่าเสนอ = Σ (จำนวน × ราคาขายต่อหน่วย) ของรายการที่ได้ราคา

---

### 9) แจ้งเตือนทางอีเมล

ส่งอีเมลสรุปการแจ้งเตือนจากกระดิ่งที่ "ยังไม่ได้อ่านบนเว็บ" คนละหนึ่งฉบับต่อรอบ (ทุก 10 นาที)
รายการที่เพิ่งเกิดไม่ถึง 3 นาทีจะรอรอบหน้า (ให้โอกาสเห็นบนเว็บก่อน) · ไม่ส่งย้อนหลังของเก่า

1. SQL Editor → รัน `supabase/007_email_notify.sql`
2. วาง `bridge/Code.gs` ใหม่ → รัน `setupDefaultProperties` (เพิ่ม `APP_URL` = ลิงก์เว็บในอีเมล)
3. Script Properties ตั้ง `EMAIL_DIGEST` = `on` (ปรับรอบด้วย `EMAIL_EVERY_MIN` ได้ ค่าเริ่มต้น 10)
4. ทดสอบ: ทำให้มีแจ้งเตือนถึงตัวเอง (เช่นให้อีกบัญชีรับงาน/แชท) รอ 3 นาที แล้วรัน `testInboxDigest`
   ครั้งแรกที่ส่ง Google จะขอสิทธิ์ส่งอีเมลเพิ่ม กดอนุญาต

- ผู้ใช้ปิด/เปิดรับอีเมลเองได้ที่ท้ายกระดิ่งแจ้งเตือน (ค่าเริ่มต้น = รับ)
- Gmail ฟรีส่งได้ประมาณ 100 ฉบับ/วัน: เหลือโควตาน้อยกว่า 10 ระบบหยุดส่งสรุป
  (เก็บไว้ให้อีเมลงานใหม่ของแผนกขาย) แล้วส่งต่อวันถัดไป
- ปิดทั้งระบบชั่วคราว: ลบ `EMAIL_DIGEST`

## แผนเปิดใช้และย้อนกลับ

| ขั้น | ทำอะไร | ย้อนกลับ |
|---|---|---|
| **A. ทดสอบ (1–2 วัน)** | 1–2 คนลองสร้างงานทดสอบในเว็บใหม่ แจ้งต่างประเทศว่างานที่ลูกค้าชื่อ "ทดสอบ" ให้ข้าม แล้วกดยกเลิกงานทดสอบเมื่อเสร็จ ตรวจว่างานไปโผล่ในชีต `sales_Master_Job` ภายใน 1–2 นาที และอีเมลมาถึง | ไม่ต้องทำอะไร ระบบเดิมยังใช้ปกติ |
| **B. เปิดใช้จริง** | ในโปรเจกต์ **เดิม** ตั้ง Script Property `SALES_LEGACY_READONLY` = `true` และ `SALES_V2_URL` = URL ใหม่ (แอปเดิมจะสร้าง/แก้งาน SQ ไม่ได้ ป้องกันเลขชน) → แจ้งฝ่ายขายใช้ URL ใหม่ | ลบ `SALES_LEGACY_READONLY` → ฝ่ายขายกลับไปใช้ URL เดิม ข้อมูลที่สร้างในระบบใหม่อยู่ในชีตครบแล้ว |
| **C. ใช้คู่ขนาน 1 เดือน** | ต่างประเทศทำงานในระบบเดิมตามปกติ bridge sync ไป-กลับ | เหมือนขั้น B |
| **D. เฟสถัดไป** | ย้ายต่างประเทศ / ช่าง มาใช้ระบบใหม่ → ปิดการ sync ชีต | — |

> ต้อง deploy `price inquiry/sales_code.gs` เวอร์ชันที่มี `salesAssertLegacyWritable_()` ขึ้นโปรเจกต์เดิมก่อนขั้น B
> (สวิตช์นี้ปิดอยู่เป็นค่าเริ่มต้น deploy ได้ทันทีโดยไม่กระทบการทำงาน)

## ดูแลประจำ
- **เพิ่ม/ปิดผู้ใช้**: Supabase → Table Editor → `app_users` (ปิดด้วย `active = false`)
- **ดูข้อผิดพลาดของ bridge**: Apps Script → Executions (เช่น อีเมลส่งไม่ได้ จะลองใหม่สูงสุด 5 ครั้ง ดูได้ที่ตาราง `notifications.last_error`)
- **มีคนลบแถวในชีต status/comment**: รัน `resetPullPointers` แล้วรอรอบถัดไป (ไม่เกิดข้อมูลซ้ำ)
- **Backup**: ช่วงคู่ขนาน ชีตเดิมคือสำเนาข้อมูลอยู่แล้ว ก่อนปิดการ sync ชีตต้องตั้ง backup รายวัน (เฟส D)

## ข้อจำกัดที่รู้อยู่
- สต็อก/ราคาสินค้าที่ดึงตอนกรอกฟอร์มอาจช้ากว่าชีตจริงไม่เกิน 1 ชม. (ปรับความถี่ได้ใน `setupTriggers`)
- อีเมลแจ้งเตือนส่งช้ากว่าระบบเดิมไม่เกินประมาณ 1 นาที และถ้าส่งไม่สำเร็จ **งานยังถูกบันทึก** (ระบบเดิมจะไม่บันทึกงานเลย)
- Dashboard แสดงงานล่าสุด 1,000 รายการ
- สถานะ/ราคาที่ต่างประเทศแก้ในชีต จะขึ้นในเว็บใหม่ภายในประมาณ 5 นาที
- ระบบนี้ใช้โปรเจกต์ร่วมกับแอปอื่น จึงใช้พื้นที่ DB และจำนวนผู้ใช้ (MAU) ร่วมกัน ถ้าแอปใดแอปหนึ่งทำให้ DB เต็ม ทั้งสองแอปจะเขียนข้อมูลไม่ได้
- แพ็กเกจฟรีของ Supabase: DB 500 MB, ไม่มี backup อัตโนมัติ, โปรเจกต์ถูกพักถ้าไม่มีการใช้งาน 7 วัน (bridge เรียกทุกนาทีจึงไม่น่าถูกพัก) — ตรวจตัวเลขล่าสุดที่หน้า pricing
