-- =============================================================================
-- Inter-Coordination System v2 — Supabase schema (เฟส 1: แผนกขาย)
-- รันทั้งไฟล์ครั้งเดียวใน Supabase Dashboard > SQL Editor
--
-- ทุกอย่างอยู่ใน schema "rfq" แยกจาก "public" จึงฝากไว้ในโปรเจกต์ Supabase
-- ที่มีแอปอื่นอยู่แล้วได้โดยไม่ชนกัน
-- หลังรัน: Project Settings > Data API > Exposed schemas > เพิ่ม "rfq"
--
-- หลักการ:
--   * ผู้ใช้อ่านข้อมูลผ่าน RLS (เห็นเฉพาะแผนกตัวเอง)
--   * ผู้ใช้เขียนข้อมูลได้ "เฉพาะผ่าน RPC" (security definer) ซึ่งตรวจสิทธิ์และข้อมูลเอง
--   * Apps Script bridge ใช้ secret key (ข้าม RLS) เพื่อ sync กับชีตเดิม
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1) ผู้ใช้และแผนก
-- -----------------------------------------------------------------------------
create schema if not exists rfq;

create table if not exists rfq.app_users (
  email        text primary key check (email = lower(email)),
  display_name text,
  dept         text not null check (dept in ('SALES','TECH','INTER75','INTERNTS','ADMIN')),
  is_admin     boolean not null default false,
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);

create or replace function rfq.current_email()
returns text language sql stable as $$
  select lower(coalesce(auth.jwt() ->> 'email', ''))
$$;

create or replace function rfq.current_dept()
returns text language sql stable security definer set search_path = rfq as $$
  select dept from app_users where email = current_email() and active
$$;

create or replace function rfq.current_is_admin()
returns boolean language sql stable security definer set search_path = rfq as $$
  select coalesce((select is_admin or dept = 'ADMIN' from app_users
                   where email = current_email() and active), false)
$$;

-- -----------------------------------------------------------------------------
-- 2) งาน (ใช้ร่วมทุกแผนกในอนาคต: SQ = ขาย, QT/RP = ช่าง)
-- -----------------------------------------------------------------------------
create table if not exists rfq.jobs (
  job_no             text primary key,
  doc_type           text not null check (doc_type in ('SQ','QT','RP')),
  dept               text not null,
  request_date       date not null,
  status             text not null default 'เตรียมส่ง RFQ',
  quote_from         text,
  created_by         text,
  sales_person       text,
  customer_code      text,
  customer_name      text,
  project_name       text,
  business_type      text,
  shipping_address   text,
  payment_method     text,
  shipping_method    text,
  delivery_date      date,
  sales_2024         numeric,
  sales_2025         numeric,
  sales_2026         numeric,
  request_note       text,
  owner_email        text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  updated_by         text,
  -- สถานะการ sync กับชีตเดิม (ใช้ช่วงรันคู่ขนาน)
  sheet_dirty        boolean not null default true,   -- ต้องเขียน master/log/comment ลงชีต
  items_dirty        boolean not null default true,   -- ต้องเขียนรายการสินค้าลงชีตใหม่
  dirty_at           timestamptz not null default clock_timestamp(), -- เวลาที่ถูก mark dirty ล่าสุด
  sheet_synced_at    timestamptz,
  sheet_pricing_hash text                             -- hash ของช่องราคาในชีต ใช้ตรวจว่าต่างประเทศแก้ราคา
);
create index if not exists jobs_dept_created_idx on rfq.jobs (dept, created_at desc);
create index if not exists jobs_dirty_idx on rfq.jobs (sheet_dirty) where sheet_dirty;

create table if not exists rfq.job_items (
  job_no           text not null references rfq.jobs(job_no) on delete cascade,
  line_no          int  not null,
  model            text,
  brand            text,
  product_name     text,
  qty              numeric not null default 0,
  web_price        numeric not null default 0,
  stock_snapshot   numeric not null default 0,
  reference_detail text,
  item_remark      text,
  image_url        text,
  selling_price    numeric,
  lead_time        text,
  pricing_remark   text,
  price_date       date,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  primary key (job_no, line_no)
);

create table if not exists rfq.job_status_log (
  id              bigint generated always as identity primary key,
  job_no          text not null references rfq.jobs(job_no) on delete cascade,
  ts              timestamptz not null default date_trunc('second', now()),
  status          text not null,
  remark          text not null default '',
  updated_by      text not null default '',
  remark_hash     text generated always as (md5(remark)) stored,
  synced_to_sheet boolean not null default false,
  unique (job_no, ts, status, updated_by, remark_hash)
);

create table if not exists rfq.job_comments (
  id              bigint generated always as identity primary key,
  job_no          text not null references rfq.jobs(job_no) on delete cascade,
  ts              timestamptz not null default date_trunc('second', now()),
  sender          text not null default '',
  dept_label      text not null default '',
  message         text not null,
  file_link       text not null default '',
  msg_hash        text generated always as (md5(message)) stored,
  synced_to_sheet boolean not null default false,
  unique (job_no, ts, sender, msg_hash)
);

create table if not exists rfq.job_attachments (
  id              bigint generated always as identity primary key,
  job_no          text not null references rfq.jobs(job_no) on delete cascade,
  kind            text not null default 'approval',
  file_name       text not null,
  mime_type       text,
  size_bytes      bigint,
  drive_file_id   text not null unique,
  file_url        text not null,
  uploaded_at     timestamptz not null default now(),
  uploaded_by     text,
  email_sent_at   timestamptz,
  email_recipient text,
  synced_to_sheet boolean not null default false
);

-- คิวแจ้งเตือนอีเมล (Apps Script bridge เป็นผู้ส่ง)
create table if not exists rfq.notifications (
  id             bigint generated always as identity primary key,
  job_no         text not null references rfq.jobs(job_no) on delete cascade,
  kind           text not null check (kind in ('new','update')),
  attachment_ids bigint[] not null default '{}',
  created_at     timestamptz not null default now(),
  sent_at        timestamptz,
  attempts       int not null default 0,
  last_error     text
);
create index if not exists notifications_pending_idx on rfq.notifications (created_at) where sent_at is null;

create table if not exists rfq.doc_counters (
  prefix  text not null,
  yr      int  not null,
  last_no int  not null default 0,
  primary key (prefix, yr)
);

-- -----------------------------------------------------------------------------
-- 3) ข้อมูลอ้างอิง (sync จาก Google Sheets เดิมโดย bridge)
-- -----------------------------------------------------------------------------
create table if not exists rfq.ref_customers (
  code          text primary key,
  name          text,
  address       text,
  business_type text,
  project_name  text,
  sales_2024    numeric,
  sales_2025    numeric,
  sales_2026    numeric,
  synced_at     timestamptz not null default now()
);

create table if not exists rfq.ref_products (
  model_key text primary key,      -- lower(trim(model))
  model     text,
  name      text,
  price     numeric,
  brand     text,
  stock     numeric,
  synced_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 4) View สำหรับ Dashboard
-- -----------------------------------------------------------------------------
create or replace view rfq.v_job_list with (security_invoker = true) as
select j.job_no, j.doc_type, j.dept, j.request_date, j.status, j.customer_name,
       j.created_at, j.updated_at,
       (select i.brand from rfq.job_items i
         where i.job_no = j.job_no order by i.line_no limit 1) as first_brand
from rfq.jobs j;

-- -----------------------------------------------------------------------------
-- 5) Row Level Security: อ่านได้เฉพาะแผนกตัวเอง (admin เห็นทั้งหมด)
--    ไม่มี policy สำหรับ insert/update/delete => เขียนตรงไม่ได้ ต้องผ่าน RPC
-- -----------------------------------------------------------------------------
alter table rfq.app_users       enable row level security;
alter table rfq.jobs            enable row level security;
alter table rfq.job_items       enable row level security;
alter table rfq.job_status_log  enable row level security;
alter table rfq.job_comments    enable row level security;
alter table rfq.job_attachments enable row level security;
alter table rfq.notifications   enable row level security;
alter table rfq.doc_counters    enable row level security;
alter table rfq.ref_customers   enable row level security;
alter table rfq.ref_products    enable row level security;

drop policy if exists app_users_self on rfq.app_users;
create policy app_users_self on rfq.app_users for select to authenticated
  using (email = rfq.current_email() or rfq.current_is_admin());

drop policy if exists jobs_by_dept on rfq.jobs;
create policy jobs_by_dept on rfq.jobs for select to authenticated
  using (dept = rfq.current_dept() or rfq.current_is_admin());

drop policy if exists items_by_job on rfq.job_items;
create policy items_by_job on rfq.job_items for select to authenticated
  using (exists (select 1 from rfq.jobs j where j.job_no = job_items.job_no));

drop policy if exists status_by_job on rfq.job_status_log;
create policy status_by_job on rfq.job_status_log for select to authenticated
  using (exists (select 1 from rfq.jobs j where j.job_no = job_status_log.job_no));

drop policy if exists comments_by_job on rfq.job_comments;
create policy comments_by_job on rfq.job_comments for select to authenticated
  using (exists (select 1 from rfq.jobs j where j.job_no = job_comments.job_no));

drop policy if exists attachments_by_job on rfq.job_attachments;
create policy attachments_by_job on rfq.job_attachments for select to authenticated
  using (exists (select 1 from rfq.jobs j where j.job_no = job_attachments.job_no));

-- ข้อมูลลูกค้า (มียอดขาย) ให้เฉพาะแผนกขาย/ช่าง/admin
drop policy if exists customers_read on rfq.ref_customers;
create policy customers_read on rfq.ref_customers for select to authenticated
  using (rfq.current_dept() in ('SALES','TECH','ADMIN'));

drop policy if exists products_read on rfq.ref_products;
create policy products_read on rfq.ref_products for select to authenticated
  using (rfq.current_dept() is not null);

-- -----------------------------------------------------------------------------
-- 6) Helper
-- -----------------------------------------------------------------------------
create or replace function rfq.to_num(v text)
returns numeric language plpgsql immutable as $$
declare t text := nullif(regexp_replace(coalesce(v,''), '[,\s]', '', 'g'), '');
begin
  if t is null then return null; end if;
  return t::numeric;
exception when others then return null;
end $$;

create or replace function rfq.to_date_or_null(v text)
returns date language plpgsql immutable as $$
begin
  if v is null or btrim(v) = '' then return null; end if;
  return left(btrim(v), 10)::date;
exception when others then return null;
end $$;

-- ออกเลขเอกสาร: atomic ด้วย row lock ของ doc_counters และข้ามเลขที่มีอยู่แล้ว
create or replace function rfq.next_job_no(p_prefix text)
returns text language plpgsql security definer set search_path = rfq as $$
declare
  y int := extract(year from (now() at time zone 'Asia/Bangkok'))::int;
  n int;
  candidate text;
begin
  insert into doc_counters(prefix, yr, last_no) values (p_prefix, y, 0)
  on conflict (prefix, yr) do nothing;
  loop
    update doc_counters set last_no = last_no + 1
     where prefix = p_prefix and yr = y
     returning last_no into n;
    candidate := p_prefix || '-' || y || '-' || lpad(n::text, 4, '0');
    exit when not exists (select 1 from jobs where job_no = candidate);
  end loop;
  return candidate;
end $$;

create or replace function rfq.peek_next_job_no(p_prefix text)
returns text language sql stable security definer set search_path = rfq as $$
  select p_prefix || '-' || y || '-' || lpad((coalesce(
           (select last_no from doc_counters where prefix = p_prefix and yr = y), 0) + 1)::text, 4, '0')
  from (select extract(year from (now() at time zone 'Asia/Bangkok'))::int as y) t
$$;

-- ปรับตัวนับให้ไม่ต่ำกว่าเลขสูงสุดที่มีอยู่จริง (bridge เรียกหลังนำเข้างานจากชีต)
create or replace function rfq.sync_counters_from_jobs()
returns void language sql security definer set search_path = rfq as $$
  insert into doc_counters(prefix, yr, last_no)
  select split_part(job_no,'-',1), split_part(job_no,'-',2)::int, max(split_part(job_no,'-',3)::int)
    from jobs where job_no ~ '^[A-Z]{2}-\d{4}-\d{4}$'
   group by 1, 2
  on conflict (prefix, yr) do update set last_no = greatest(doc_counters.last_no, excluded.last_no)
$$;

-- -----------------------------------------------------------------------------
-- 7) RPC สำหรับผู้ใช้แผนกขาย
-- -----------------------------------------------------------------------------
create or replace function rfq.assert_sales_user()
returns void language plpgsql stable security definer set search_path = rfq as $$
begin
  if coalesce(current_dept(), '') not in ('SALES','ADMIN') then
    raise exception 'บัญชี % ไม่มีสิทธิ์ใช้งานระบบแผนกขาย', current_email();
  end if;
end $$;

create or replace function rfq.validate_sales_payload(p jsonb)
returns void language plpgsql immutable as $$
begin
  if p is null then raise exception 'ไม่พบข้อมูลที่ต้องการบันทึก'; end if;
  if coalesce(p->>'date','') = '' then raise exception 'กรุณาระบุวันที่ขอราคา'; end if;
  if btrim(coalesce(p->>'createdBy','')) = '' then raise exception 'กรุณาระบุชื่อผู้จัดทำ'; end if;
  if btrim(coalesce(p->>'salesPerson','')) = '' then raise exception 'กรุณาระบุชื่อพนักงานขาย'; end if;
  if btrim(coalesce(p->>'customerCode','')) = '' then raise exception 'กรุณาระบุรหัสลูกค้า'; end if;
  if btrim(coalesce(p->>'customer','')) = '' then raise exception 'ไม่พบชื่อลูกค้า กรุณาตรวจสอบรหัสลูกค้า'; end if;
  if jsonb_typeof(p->'items') <> 'array' or jsonb_array_length(p->'items') = 0 then
    raise exception 'กรุณาระบุรายการที่ต้องการขอราคาอย่างน้อย 1 รายการ';
  end if;
end $$;

create or replace function rfq.write_sales_items(p_job_no text, p_items jsonb)
returns void language plpgsql security definer set search_path = rfq as $$
begin
  delete from job_items where job_no = p_job_no;
  insert into job_items(job_no, line_no, model, brand, product_name, qty, web_price,
                        stock_snapshot, reference_detail, item_remark, image_url)
  select p_job_no, ord::int,
         it->>'partNo', it->>'brand', it->>'partName',
         coalesce(to_num(it->>'qty'), 0), coalesce(to_num(it->>'oldPrice'), 0),
         coalesce(to_num(it->>'stock'), 0),
         it->>'detail', it->>'remark', coalesce(it->>'imageUrl', '')
    from jsonb_array_elements(p_items) with ordinality as x(it, ord);
end $$;

create or replace function rfq.write_sales_attachments(p_job_no text, p_files jsonb)
returns bigint[] language plpgsql security definer set search_path = rfq as $$
declare ids bigint[];
begin
  with ins as (
    insert into job_attachments(job_no, file_name, mime_type, size_bytes, drive_file_id,
                                file_url, uploaded_by)
    select p_job_no, f->>'name', f->>'mimeType', to_num(f->>'size')::bigint,
           f->>'driveFileId', f->>'fileUrl', current_email()
      from jsonb_array_elements(coalesce(p_files, '[]'::jsonb)) f
     where coalesce(f->>'driveFileId','') <> ''
    returning id
  ) select coalesce(array_agg(id), '{}') into ids from ins;
  return ids;
end $$;

create or replace function rfq.create_sales_job(p jsonb)
returns text language plpgsql security definer set search_path = rfq as $$
declare
  v_job text;
  v_att bigint[];
  v_user text := current_email();
begin
  perform assert_sales_user();
  perform validate_sales_payload(p);
  v_job := next_job_no('SQ');

  insert into jobs(job_no, doc_type, dept, request_date, status, quote_from, created_by,
                   sales_person, customer_code, customer_name, project_name, business_type,
                   shipping_address, payment_method, shipping_method, delivery_date,
                   sales_2024, sales_2025, sales_2026, request_note, owner_email, updated_by)
  values (v_job, 'SQ', 'SALES', to_date_or_null(p->>'date'), 'เตรียมส่ง RFQ',
          p->>'quoteFrom', p->>'createdBy', p->>'salesPerson', btrim(p->>'customerCode'),
          p->>'customer', p->>'projectName', p->>'businessType', p->>'shippingAddress',
          p->>'paymentMethod', p->>'shippingMethod', to_date_or_null(p->>'deliveryDate'),
          to_num(p->>'sales2024'), to_num(p->>'sales2025'), to_num(p->>'sales2026'),
          p->>'additionalNote', v_user, v_user);

  perform write_sales_items(v_job, p->'items');
  v_att := write_sales_attachments(v_job, p->'attachments');
  insert into job_status_log(job_no, status, remark, updated_by)
  values (v_job, 'เตรียมส่ง RFQ', 'เปิดงานขอราคาใหม่', v_user)
  on conflict do nothing;
  insert into notifications(job_no, kind, attachment_ids) values (v_job, 'new', v_att);
  return v_job;
end $$;

create or replace function rfq.update_sales_job(p jsonb)
returns text language plpgsql security definer set search_path = rfq as $$
declare
  v_job  text := upper(btrim(coalesce(p->>'jobNo','')));
  v_stat text;
  v_att  bigint[];
  v_user text := current_email();
begin
  perform assert_sales_user();
  perform validate_sales_payload(p);
  select status into v_stat from jobs where job_no = v_job and dept = 'SALES' for update;
  if not found then raise exception 'ไม่พบเอกสาร %', v_job; end if;
  if v_stat not in ('เตรียมส่ง RFQ','เปิดงาน','รอดำเนินการ') then
    raise exception 'เอกสารอยู่ระหว่างดำเนินการแล้ว จึงไม่สามารถแก้ไขข้อมูลต้นฉบับได้';
  end if;

  update jobs set
    request_date = to_date_or_null(p->>'date'), quote_from = p->>'quoteFrom',
    created_by = p->>'createdBy', sales_person = p->>'salesPerson',
    customer_code = btrim(p->>'customerCode'), customer_name = p->>'customer',
    project_name = p->>'projectName', business_type = p->>'businessType',
    shipping_address = p->>'shippingAddress', payment_method = p->>'paymentMethod',
    shipping_method = p->>'shippingMethod', delivery_date = to_date_or_null(p->>'deliveryDate'),
    sales_2024 = to_num(p->>'sales2024'), sales_2025 = to_num(p->>'sales2025'),
    sales_2026 = to_num(p->>'sales2026'), request_note = p->>'additionalNote',
    updated_at = now(), updated_by = v_user, sheet_dirty = true, items_dirty = true,
    dirty_at = clock_timestamp()
  where job_no = v_job;

  perform write_sales_items(v_job, p->'items');
  v_att := write_sales_attachments(v_job, p->'attachments');
  insert into job_status_log(job_no, status, remark, updated_by)
  values (v_job, v_stat, 'แก้ไขข้อมูลคำขอราคา', v_user)
  on conflict do nothing;
  if array_length(v_att, 1) > 0 then
    insert into notifications(job_no, kind, attachment_ids) values (v_job, 'update', v_att);
  end if;
  return v_job;
end $$;

create or replace function rfq.set_job_status(p_job_no text, p_status text, p_remark text)
returns text language plpgsql security definer set search_path = rfq as $$
declare
  v_job  text := upper(btrim(coalesce(p_job_no,'')));
  v_user text := current_email();
begin
  perform assert_sales_user();
  if coalesce(p_status,'') = '' then raise exception 'กรุณาระบุสถานะ'; end if;
  update jobs set status = p_status, updated_at = now(), updated_by = v_user,
                  sheet_dirty = true, dirty_at = clock_timestamp()
   where job_no = v_job and dept = 'SALES';
  if not found then raise exception 'ไม่พบเอกสาร %', v_job; end if;
  insert into job_status_log(job_no, status, remark, updated_by)
  values (v_job, p_status, coalesce(p_remark,''), v_user)
  on conflict do nothing;
  return v_job;
end $$;

create or replace function rfq.add_job_comment(p_job_no text, p_message text,
                                                  p_dept_label text, p_file_link text)
returns boolean language plpgsql security definer set search_path = rfq as $$
declare v_job text := upper(btrim(coalesce(p_job_no,'')));
begin
  perform assert_sales_user();
  if v_job = '' or btrim(coalesce(p_message,'')) = '' then
    raise exception 'กรุณาระบุ Job No และข้อความ';
  end if;
  if not exists (select 1 from jobs where job_no = v_job and dept = 'SALES') then
    raise exception 'ไม่พบเอกสาร %', v_job;
  end if;
  insert into job_comments(job_no, sender, dept_label, message, file_link)
  values (v_job, current_email(), coalesce(nullif(p_dept_label,''),'แผนกขาย'),
          btrim(p_message), coalesce(p_file_link,''))
  on conflict do nothing;
  update jobs set sheet_dirty = true, dirty_at = clock_timestamp() where job_no = v_job;
  return true;
end $$;

-- -----------------------------------------------------------------------------
-- 8) RPC สำหรับ bridge เท่านั้น (service role) — รับข้อมูลที่แผนกอื่นแก้ในชีตเดิม
-- -----------------------------------------------------------------------------

-- นำเข้างานที่อยู่ในชีตแต่ยังไม่มีใน DB (งานเก่า / งานที่สร้างจากแอปเดิม)
-- p = [{job:{...}, items:[...], attachments:[...], pricingHash:'...'}]
create or replace function rfq.bridge_import_jobs(p jsonb)
returns int language plpgsql security definer set search_path = rfq as $$
declare r jsonb; j jsonb; n int := 0;
begin
  for r in select * from jsonb_array_elements(p) loop
    j := r->'job';
    if exists (select 1 from jobs where job_no = j->>'jobNo') then continue; end if;
    insert into jobs(job_no, doc_type, dept, request_date, status, quote_from, created_by,
                     sales_person, customer_code, customer_name, project_name, business_type,
                     shipping_address, payment_method, shipping_method, delivery_date,
                     sales_2024, sales_2025, sales_2026, request_note, created_at, updated_at,
                     updated_by, sheet_dirty, items_dirty, sheet_synced_at, sheet_pricing_hash)
    values (j->>'jobNo', 'SQ', 'SALES', coalesce(to_date_or_null(j->>'date'), current_date),
            coalesce(nullif(j->>'status',''), 'เตรียมส่ง RFQ'), j->>'quoteFrom', j->>'createdBy',
            j->>'salesPerson', j->>'customerCode', j->>'customer', j->>'projectName',
            j->>'businessType', j->>'shippingAddress', j->>'paymentMethod', j->>'shippingMethod',
            to_date_or_null(j->>'deliveryDate'), to_num(j->>'sales2024'), to_num(j->>'sales2025'),
            to_num(j->>'sales2026'), j->>'requestNote',
            coalesce((j->>'createdAt')::timestamptz, now()),
            coalesce((j->>'updatedAt')::timestamptz, now()), j->>'updatedBy',
            false, false, now(), r->>'pricingHash');

    insert into job_items(job_no, line_no, model, brand, product_name, qty, web_price,
                          stock_snapshot, reference_detail, item_remark, image_url,
                          selling_price, lead_time, pricing_remark, price_date)
    select j->>'jobNo', (it->>'lineNo')::int, it->>'model', it->>'brand', it->>'name',
           coalesce(to_num(it->>'qty'),0), coalesce(to_num(it->>'webPrice'),0),
           coalesce(to_num(it->>'stock'),0), it->>'detail', it->>'remark', it->>'imageUrl',
           to_num(it->>'sellingPrice'), it->>'leadTime', it->>'pricingRemark',
           to_date_or_null(it->>'priceDate')
      from jsonb_array_elements(coalesce(r->'items','[]')) it
    on conflict (job_no, line_no) do nothing;

    insert into job_attachments(job_no, file_name, mime_type, size_bytes, drive_file_id, file_url,
                                uploaded_at, uploaded_by, email_sent_at, email_recipient, synced_to_sheet)
    select j->>'jobNo', a->>'name', a->>'mimeType', to_num(a->>'size')::bigint, a->>'driveFileId',
           a->>'fileUrl', coalesce((a->>'uploadedAt')::timestamptz, now()), a->>'uploadedBy',
           (a->>'emailSentAt')::timestamptz, a->>'emailRecipient', true
      from jsonb_array_elements(coalesce(r->'attachments','[]')) a
     where coalesce(a->>'driveFileId','') <> ''
    on conflict (drive_file_id) do nothing;
    n := n + 1;
  end loop;
  perform sync_counters_from_jobs();
  return n;
end $$;

-- สถานะที่ถูกเปลี่ยนในชีต (โดยต่างประเทศ) ซึ่งใหม่กว่าใน DB
create or replace function rfq.bridge_apply_status(p jsonb)
returns int language plpgsql security definer set search_path = rfq as $$
declare r jsonb; n int := 0;
begin
  for r in select * from jsonb_array_elements(p) loop
    update jobs set status = r->>'status', updated_at = (r->>'updatedAt')::timestamptz,
                    updated_by = r->>'updatedBy'
     where job_no = r->>'jobNo' and updated_at < (r->>'updatedAt')::timestamptz;
    if found then n := n + 1; end if;
  end loop;
  return n;
end $$;

-- ราคา/lead time ที่ต่างประเทศกรอกในชีต
-- p = [{jobNo, hash, items:[{lineNo, sellingPrice, leadTime, pricingRemark, priceDate}]}]
create or replace function rfq.bridge_apply_pricing(p jsonb)
returns int language plpgsql security definer set search_path = rfq as $$
declare r jsonb; it jsonb; n int := 0;
begin
  for r in select * from jsonb_array_elements(p) loop
    if exists (select 1 from jobs where job_no = r->>'jobNo' and items_dirty) then
      continue;  -- DB มีรายการแก้ไขที่ยังไม่ได้เขียนลงชีต ให้ฝั่ง DB ชนะ
    end if;
    for it in select * from jsonb_array_elements(r->'items') loop
      update job_items set selling_price = to_num(it->>'sellingPrice'),
                           lead_time = nullif(it->>'leadTime',''),
                           pricing_remark = nullif(it->>'pricingRemark',''),
                           price_date = to_date_or_null(it->>'priceDate'),
                           updated_at = now()
       where job_no = r->>'jobNo' and line_no = (it->>'lineNo')::int;
    end loop;
    update jobs set sheet_pricing_hash = r->>'hash' where job_no = r->>'jobNo';
    n := n + 1;
  end loop;
  return n;
end $$;

-- แถว status log / comment ใหม่จากชีต (ข้ามแถวที่มีอยู่แล้ว และข้ามงานที่ไม่มีใน DB)
-- p = {status:[{jobNo, ts, status, remark, updatedBy}], comments:[{jobNo, ts, sender, dept, message, fileLink}]}
create or replace function rfq.bridge_ingest_events(p jsonb)
returns void language plpgsql security definer set search_path = rfq as $$
begin
  insert into job_status_log(job_no, ts, status, remark, updated_by, synced_to_sheet)
  select s->>'jobNo', (s->>'ts')::timestamptz, s->>'status', coalesce(s->>'remark',''),
         coalesce(s->>'updatedBy',''), true
    from jsonb_array_elements(coalesce(p->'status','[]')) s
   where exists (select 1 from jobs j where j.job_no = s->>'jobNo') and coalesce(s->>'status','') <> ''
  on conflict (job_no, ts, status, updated_by, remark_hash) do nothing;

  insert into job_comments(job_no, ts, sender, dept_label, message, file_link, synced_to_sheet)
  select c->>'jobNo', (c->>'ts')::timestamptz, coalesce(c->>'sender',''), coalesce(c->>'dept',''),
         c->>'message', coalesce(c->>'fileLink',''), true
    from jsonb_array_elements(coalesce(p->'comments','[]')) c
   where exists (select 1 from jobs j where j.job_no = c->>'jobNo') and coalesce(c->>'message','') <> ''
  on conflict (job_no, ts, sender, msg_hash) do nothing;
end $$;

-- -----------------------------------------------------------------------------
-- 9) สิทธิ์ (schema ใหม่ไม่มีสิทธิ์ตั้งต้น จึงกำหนดเองทั้งหมด)
-- -----------------------------------------------------------------------------
grant usage on schema rfq to authenticated, service_role;

-- ตาราง: ผู้ใช้อ่านได้ (RLS กรองแถว) เขียนตรงไม่ได้ / bridge ทำได้ทุกอย่าง
grant select on all tables in schema rfq to authenticated;
revoke all on rfq.notifications, rfq.doc_counters from authenticated;
grant all on all tables in schema rfq to service_role;
grant usage, select on all sequences in schema rfq to service_role;

-- function: Postgres ให้ PUBLIC เรียกได้เป็นค่าเริ่มต้น จึงปิดก่อนแล้วเปิดเฉพาะที่ต้องใช้
revoke execute on all functions in schema rfq from public;
grant execute on function rfq.current_email(), rfq.current_dept(), rfq.current_is_admin(),
  rfq.peek_next_job_no(text), rfq.create_sales_job(jsonb), rfq.update_sales_job(jsonb),
  rfq.set_job_status(text,text,text), rfq.add_job_comment(text,text,text,text),
  rfq.to_num(text), rfq.to_date_or_null(text)
to authenticated;
grant execute on all functions in schema rfq to service_role;
