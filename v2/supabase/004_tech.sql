-- =============================================================================
-- 004 — เฟส 3: แผนกช่าง (QT ขอราคาอะไหล่ / RP แจ้งซ่อม) บนเว็บ (รันหลัง 001–003 · รันซ้ำได้)
--
-- QT ขอราคาอะไหล่: ช่างเปิดงาน (เตรียมส่ง RFQ) แล้วใช้ขั้นตอนเดียวกับ SQ
--   ต่างประเทศรับงาน → หัวหน้าต่างประเทศ → ต้นทุนใส่ราคาขาย → หัวหน้าต้นทุน → แจ้งราคาขายแล้ว
--   ช่างเห็นเฉพาะราคาขาย (ไม่เห็นต้นทุน) เหมือนฝ่ายขาย
-- RP แจ้งซ่อม: ช่างเปิดงาน (เปิดงาน) และเปลี่ยนสถานะเองทุกขั้น
--   ถ้ามีคำถามถึงโรงงาน ต่างประเทศกดรับงาน (รอคำตอบโรงงาน) แล้วตอบ (ได้รับคำตอบโรงงาน)
--   QT ที่เปิดจากงานซ่อม เมื่อช่างตั้ง "สั่งซื้อแล้ว" งานซ่อมจะเป็น "รออะไหล่เข้า" อัตโนมัติ
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1) ข้อมูลเครื่อง / งานซ่อม (ใช้เฉพาะงานช่าง)
-- -----------------------------------------------------------------------------
alter table rfq.jobs add column if not exists machine_brand    text;
alter table rfq.jobs add column if not exists machine_model    text;
alter table rfq.jobs add column if not exists serial_no        text;
alter table rfq.jobs add column if not exists warranty         text;
alter table rfq.jobs add column if not exists purchase_date    date;
alter table rfq.jobs add column if not exists invoice_no       text;
alter table rfq.jobs add column if not exists error_code       text;
alter table rfq.jobs add column if not exists symptom          text;
alter table rfq.jobs add column if not exists cause            text;   -- QT: สาเหตุ / RP: ข้อเสนอแนะของช่าง
alter table rfq.jobs add column if not exists tech_reason      text;   -- QT: เหตุผลการขอราคา
alter table rfq.jobs add column if not exists bkrm_no          text;
alter table rfq.jobs add column if not exists province         text;
alter table rfq.jobs add column if not exists factory_question text;   -- RP: คำถามถึงโรงงาน
alter table rfq.jobs add column if not exists factory_answer   text;
alter table rfq.jobs add column if not exists answered_at      timestamptz;
alter table rfq.jobs add column if not exists answered_by      text;
alter table rfq.jobs add column if not exists linked_job       text;   -- QT ที่เปิดจากงานซ่อม → เลข RP
create index if not exists jobs_linked_idx on rfq.jobs (linked_job) where linked_job is not null;

-- สถานะงานซ่อม (ชุดเดียวกับแอปเดิมของช่าง)
create or replace function rfq.rp_statuses()
returns text[] language sql immutable as $$
  select array['เปิดงาน','รอวิเคราะห์สาเหตุ','รอคำตอบโรงงาน','ได้รับคำตอบโรงงาน','รอสั่งอะไหล่',
               'รออะไหล่เข้า','รอซ่อม','ซ่อมเสร็จ','ปิดงาน','ยกเลิก']
$$;

-- -----------------------------------------------------------------------------
-- 2) สิทธิ์อ่าน: ต่างประเทศ/ต้นทุนเห็น SQ + QT, ต่างประเทศเห็น RP ด้วย
-- -----------------------------------------------------------------------------
drop policy if exists jobs_by_dept on rfq.jobs;
create policy jobs_by_dept on rfq.jobs for select to authenticated
  using (dept = rfq.current_dept() or rfq.current_is_admin()
         or (doc_type in ('SQ','QT') and rfq.current_dept() in ('INTER75','INTERNTS','COST'))
         or (doc_type = 'RP' and rfq.is_inter_dept(rfq.current_dept())));

-- -----------------------------------------------------------------------------
-- 3) View (เพิ่มคอลัมน์ต่อท้ายเท่านั้น)
-- -----------------------------------------------------------------------------
create or replace view rfq.v_job_board with (security_invoker = true) as
select j.job_no, j.doc_type, j.dept, j.request_date, j.status, j.customer_code, j.customer_name,
       j.project_name, j.sales_person, j.created_by, j.owner_email, j.created_at, j.updated_at,
       j.updated_by,
       coalesce(i.item_count, 0)   as item_count,
       coalesce(i.priced_count, 0) as priced_count,
       coalesce(i.brands, '')      as brands,
       j.machine_brand, j.machine_model, j.linked_job,
       (j.factory_answer is not null) as answered
from rfq.jobs j
left join lateral (
  select count(*)::int as item_count,
         count(*) filter (where x.selling_price is not null)::int as priced_count,
         string_agg(distinct nullif(btrim(x.brand), ''), ', ') as brands
    from rfq.job_items x where x.job_no = j.job_no
) i on true;

create or replace view rfq.v_desk_board with (security_invoker = true) as
select j.job_no, j.request_date, j.status, j.customer_name, j.project_name, j.sales_person,
       j.quote_from, j.created_at, j.updated_at,
       c.team, c.assignee_email, c.assigned_at, c.inter_state, c.price_state,
       c.inter_submitted_at, c.price_submitted_at,
       coalesce(i.item_count, 0) as item_count,
       coalesce(i.brands, '')    as brands,
       j.doc_type, j.dept, j.created_by, j.machine_brand, j.machine_model,
       nullif(btrim(coalesce(j.factory_question, '')), '') is not null as has_question,
       j.factory_answer is not null as answered
from rfq.jobs j
left join rfq.job_costing c on c.job_no = j.job_no
left join lateral (
  select count(*)::int as item_count,
         string_agg(distinct nullif(btrim(x.brand), ''), ', ') as brands
    from rfq.job_items x where x.job_no = j.job_no
) i on true
where j.doc_type in ('SQ','QT','RP');

-- -----------------------------------------------------------------------------
-- 4) Helper
-- -----------------------------------------------------------------------------
create or replace function rfq.assert_tech_user()
returns void language plpgsql stable security definer set search_path = rfq as $$
begin
  if coalesce(current_dept(), '') not in ('TECH','ADMIN') then
    raise exception 'บัญชี % ไม่มีสิทธิ์ใช้งานระบบแผนกช่าง', current_email();
  end if;
end $$;

-- เจ้าของงาน (เซลส์หรือช่าง): owner_email หรือชื่อที่ตรงกับผู้ใช้แผนกเดียวกับงาน
create or replace function rfq.sales_owner_emails(p_job text)
returns text[] language sql stable security definer set search_path = rfq as $$
  select coalesce(array_agg(distinct e), '{}') from (
    select owner_email as e from jobs where job_no = p_job and owner_email is not null
    union
    select u.email from app_users u join jobs j on j.job_no = p_job
     where u.active and u.dept = j.dept and u.dept in ('SALES','TECH') and u.display_name is not null
       and btrim(u.display_name) in (btrim(coalesce(j.sales_person,'')), btrim(coalesce(j.created_by,'')))
  ) x
$$;

create or replace function rfq.validate_tech_payload(p jsonb, p_type text)
returns void language plpgsql immutable as $$
begin
  if p is null then raise exception 'ไม่พบข้อมูลที่ต้องการบันทึก'; end if;
  if p_type not in ('QT','RP') then raise exception 'ประเภทเอกสารต้องเป็น QT หรือ RP'; end if;
  if coalesce(p->>'date','') = '' then raise exception 'กรุณาระบุวันที่'; end if;
  if btrim(coalesce(p->>'createdBy','')) = '' then
    raise exception '%', case when p_type = 'RP' then 'กรุณาระบุชื่อผู้แจ้ง' else 'กรุณาระบุชื่อผู้จัดทำ' end;
  end if;
  if btrim(coalesce(p->>'customer','')) = '' then raise exception 'กรุณาระบุชื่อลูกค้า'; end if;
  if p_type = 'QT' then
    if jsonb_typeof(p->'items') <> 'array' or jsonb_array_length(p->'items') = 0 then
      raise exception 'กรุณาระบุอะไหล่ที่ต้องการขอราคาอย่างน้อย 1 รายการ';
    end if;
  else
    if btrim(coalesce(p->>'machineBrand','') || coalesce(p->>'machineModel','')) = '' then
      raise exception 'กรุณาระบุยี่ห้อหรือรุ่นของเครื่อง';
    end if;
    if btrim(coalesce(p->>'symptom','')) = '' then raise exception 'กรุณาระบุอาการเสียของเครื่อง'; end if;
  end if;
end $$;

-- เขียนช่องข้อมูลของงานช่างจาก payload (ใช้ทั้งสร้างและแก้ไข)
create or replace function rfq.write_tech_fields(p_job text, p jsonb)
returns void language sql security definer set search_path = rfq as $$
  update jobs set
    request_date = to_date_or_null(p->>'date'), created_by = p->>'createdBy',
    sales_person = nullif(btrim(coalesce(p->>'salesPerson','')), ''),
    customer_code = nullif(btrim(coalesce(p->>'customerCode','')), ''), customer_name = btrim(p->>'customer'),
    project_name = p->>'projectName', business_type = p->>'businessType',
    shipping_address = p->>'shippingAddress', payment_method = p->>'paymentMethod',
    shipping_method = p->>'shippingMethod', delivery_date = to_date_or_null(p->>'deliveryDate'),
    quote_from = coalesce(nullif(p->>'quoteFrom',''), quote_from),
    sales_2024 = to_num(p->>'sales2024'), sales_2025 = to_num(p->>'sales2025'),
    sales_2026 = to_num(p->>'sales2026'), request_note = p->>'additionalNote',
    machine_brand = p->>'machineBrand', machine_model = p->>'machineModel', serial_no = p->>'serialNo',
    warranty = p->>'warranty', purchase_date = to_date_or_null(p->>'purchaseDate'),
    invoice_no = p->>'invoiceNo', error_code = p->>'errorCode', symptom = p->>'symptom',
    cause = p->>'cause', tech_reason = p->>'techReason', bkrm_no = p->>'bkrmNo',
    province = p->>'province', factory_question = p->>'factoryQuestion',
    updated_at = now(), updated_by = current_email(), sheet_dirty = true, items_dirty = true,
    dirty_at = clock_timestamp()
  where job_no = p_job
$$;

-- -----------------------------------------------------------------------------
-- 5) RPC แผนกช่าง
-- -----------------------------------------------------------------------------
-- p = {type:'QT'|'RP', date, createdBy, salesPerson, customerCode, customer, projectName, businessType,
--      shippingAddress, paymentMethod, shippingMethod, deliveryDate, quoteFrom, sales2024..2026, additionalNote,
--      machineBrand, machineModel, serialNo, warranty, purchaseDate, invoiceNo, errorCode, symptom, cause,
--      techReason, bkrmNo, province, factoryQuestion, linkedJob, items:[...เหมือนฝ่ายขาย], attachments:[...]}
create or replace function rfq.create_tech_job(p jsonb)
returns text language plpgsql security definer set search_path = rfq as $$
declare
  v_type   text := upper(btrim(coalesce(p->>'type','')));
  v_job    text;
  v_stat   text;
  v_link   text := nullif(upper(btrim(coalesce(p->>'linkedJob',''))), '');
  v_user   text := current_email();
begin
  perform assert_tech_user();
  perform validate_tech_payload(p, v_type);
  if v_link is not null then
    if v_type <> 'QT' then raise exception 'ผูกงานซ่อมได้เฉพาะเอกสารขอราคาอะไหล่ (QT)'; end if;
    if not exists (select 1 from jobs where job_no = v_link and doc_type = 'RP') then
      raise exception 'ไม่พบงานซ่อม %', v_link;
    end if;
  end if;

  v_job  := next_job_no(v_type);
  v_stat := case v_type when 'QT' then 'เตรียมส่ง RFQ' else 'เปิดงาน' end;
  insert into jobs(job_no, doc_type, dept, request_date, status, customer_name, quote_from, owner_email,
                   linked_job, updated_by)
  values (v_job, v_type, 'TECH', coalesce(to_date_or_null(p->>'date'), current_date), v_stat, btrim(p->>'customer'),
          case v_type when 'QT' then coalesce(nullif(p->>'quoteFrom',''), 'แผนกต่างประเทศ') end,
          v_user, v_link, v_user);
  perform write_tech_fields(v_job, p);

  if v_type = 'QT' then perform write_sales_items(v_job, p->'items'); end if;
  perform write_sales_attachments(v_job, p->'attachments');
  insert into job_status_log(job_no, status, remark, updated_by)
  values (v_job, v_stat, case v_type when 'QT' then 'เปิดงานขอราคาอะไหล่' else 'เปิดงานแจ้งซ่อม' end
          || coalesce(' (งานซ่อม ' || v_link || ')', ''), v_user)
  on conflict do nothing;
  return v_job;
end $$;

-- แก้ไขได้เฉพาะก่อนต่างประเทศรับงาน
create or replace function rfq.update_tech_job(p jsonb)
returns text language plpgsql security definer set search_path = rfq as $$
declare
  v_job  text := upper(btrim(coalesce(p->>'jobNo','')));
  j      jobs;
begin
  perform assert_tech_user();
  select * into j from jobs where job_no = v_job and dept = 'TECH' for update;
  if not found then raise exception 'ไม่พบเอกสาร %', v_job; end if;
  perform validate_tech_payload(p, j.doc_type);
  if j.status not in ('เตรียมส่ง RFQ','เปิดงาน','รอวิเคราะห์สาเหตุ')
     or exists (select 1 from job_costing where job_no = v_job) then
    raise exception 'เอกสารอยู่ระหว่างดำเนินการแล้ว จึงไม่สามารถแก้ไขข้อมูลต้นฉบับได้';
  end if;
  perform write_tech_fields(v_job, p);
  if j.doc_type = 'QT' then perform write_sales_items(v_job, p->'items'); end if;
  perform write_sales_attachments(v_job, p->'attachments');
  insert into job_status_log(job_no, status, remark, updated_by)
  values (v_job, j.status, 'แก้ไขข้อมูลเอกสาร', current_email())
  on conflict do nothing;
  return v_job;
end $$;

-- ช่างเปลี่ยนสถานะ: QT ได้เฉพาะหลังได้ราคา (เหมือนฝ่ายขาย) / RP ได้ทุกสถานะ
create or replace function rfq.set_tech_status(p_job_no text, p_status text, p_remark text)
returns text language plpgsql security definer set search_path = rfq as $$
declare
  v_job  text := upper(btrim(coalesce(p_job_no,'')));
  j      jobs;
  v_user text := current_email();
begin
  perform assert_tech_user();
  select * into j from jobs where job_no = v_job and dept = 'TECH' for update;
  if not found then raise exception 'ไม่พบเอกสาร %', v_job; end if;
  if coalesce(p_status,'') = '' then raise exception 'กรุณาระบุสถานะ'; end if;
  if j.status in ('ปิดงาน','ยกเลิก') and not current_is_admin() then
    raise exception 'งานนี้ปิดหรือยกเลิกแล้ว จึงเปลี่ยนสถานะไม่ได้';
  end if;
  if j.doc_type = 'QT' then
    if not (p_status = any (sq_statuses())) then raise exception 'สถานะ "%" ไม่ถูกต้อง', p_status; end if;
    if not current_is_admin() and not (p_status = any (sales_settable_statuses())) then
      raise exception 'สถานะ "%" เปลี่ยนโดยแผนกต่างประเทศ/ต้นทุนเท่านั้น', p_status;
    end if;
  elsif not (p_status = any (rp_statuses())) then
    raise exception 'สถานะ "%" ไม่ถูกต้อง', p_status;
  end if;

  perform move_job(v_job, p_status, p_remark);

  -- สั่งอะไหล่แล้ว → งานซ่อมที่ผูกไว้รออะไหล่เข้า
  if j.doc_type = 'QT' and p_status = 'สั่งซื้อแล้ว' and j.linked_job is not null
     and exists (select 1 from jobs where job_no = j.linked_job and status not in ('ปิดงาน','ยกเลิก','ซ่อมเสร็จ','รอซ่อม')) then
    perform move_job(j.linked_job, 'รออะไหล่เข้า', 'สั่งอะไหล่แล้ว (' || v_job || ')');
  end if;
  if p_status = 'ยกเลิก' then
    perform notify_users(array(select assignee_email from job_costing where job_no = v_job),
                         v_job, 'cancelled', 'แผนกช่างยกเลิกงานนี้แล้ว');
  end if;
  return v_job;
end $$;

-- -----------------------------------------------------------------------------
-- 6) RPC แผนกต่างประเทศ: รับงาน (SQ/QT/RP) และตอบงานซ่อม
-- -----------------------------------------------------------------------------
create or replace function rfq.inter_take(p_job_no text)
returns text language plpgsql security definer set search_path = rfq as $$
declare
  v_job  text := upper(btrim(coalesce(p_job_no,'')));
  j      jobs;
  v_team text := case when is_inter_dept(current_dept()) then current_dept() else 'INTER75' end;
  v_who  text;
begin
  perform assert_inter_user();
  select * into j from jobs where job_no = v_job and doc_type in ('SQ','QT','RP') for update;
  if not found then raise exception 'ไม่พบเอกสาร %', v_job; end if;
  select assignee_email into v_who from job_costing where job_no = v_job;
  if v_who is not null then raise exception 'งานนี้มีผู้รับแล้ว (%)', v_who; end if;
  if j.doc_type = 'RP' then
    if j.status in ('ปิดงาน','ยกเลิก','ซ่อมเสร็จ') then
      raise exception 'งานซ่อมนี้ปิดแล้ว (สถานะ %)', j.status;
    end if;
  elsif j.status in ('แจ้งราคาขายแล้ว','ลูกค้าตอบรับ','สั่งซื้อแล้ว','ปิดงาน','ยกเลิก') then
    raise exception 'งานนี้ได้ราคาแล้วหรือปิด/ยกเลิกแล้ว (สถานะ %)', j.status;
  end if;

  insert into job_costing(job_no, team, assignee_email, updated_by)
  values (v_job, v_team, current_email(), current_email());

  if j.doc_type = 'RP' then
    perform move_job(v_job, 'รอคำตอบโรงงาน', 'แผนกต่างประเทศรับงานแล้ว');
    perform notify_users(sales_owner_emails(v_job), v_job, 'taken',
                         'แผนกต่างประเทศรับงานแล้ว กำลังสอบถามโรงงาน');
  else
    insert into job_item_costing(job_no, line_no)
    select job_no, line_no from job_items where job_no = v_job
    on conflict do nothing;
    perform move_job(v_job, 'รอราคาโรงงาน', 'แผนกต่างประเทศรับงานแล้ว');
    perform notify_users(sales_owner_emails(v_job), v_job, 'taken',
                         'แผนกต่างประเทศรับงานแล้ว กำลังขอราคาโรงงาน');
  end if;
  return v_job;
end $$;

-- ตอบผลจากโรงงาน (ตอบซ้ำเพื่อแก้ไข/เพิ่มเติมได้)
create or replace function rfq.inter_answer(p_job_no text, p_answer text)
returns text language plpgsql security definer set search_path = rfq as $$
declare
  v_job text := upper(btrim(coalesce(p_job_no,'')));
  j     jobs;
  c     job_costing;
begin
  perform assert_inter_user();
  select * into j from jobs where job_no = v_job and doc_type = 'RP' for update;
  if not found then raise exception 'ไม่พบงานซ่อม %', v_job; end if;
  select * into c from job_costing where job_no = v_job;
  if not found then raise exception 'งานนี้ยังไม่มีผู้รับ กรุณากด "รับงาน" ก่อน'; end if;
  if c.assignee_email <> current_email() and not (current_is_manager() or current_is_admin()) then
    raise exception 'งานนี้อยู่ในความรับผิดชอบของ %', c.assignee_email;
  end if;
  if j.status in ('ปิดงาน','ยกเลิก') then raise exception 'งานนี้ปิดหรือยกเลิกแล้ว'; end if;
  if btrim(coalesce(p_answer,'')) = '' then raise exception 'กรุณาพิมพ์คำตอบจากโรงงาน'; end if;

  update jobs set factory_answer = btrim(p_answer), answered_at = now(), answered_by = current_email(),
                  updated_at = now(), updated_by = current_email(), sheet_dirty = true, dirty_at = clock_timestamp()
   where job_no = v_job;
  if j.status in ('เปิดงาน','รอวิเคราะห์สาเหตุ','รอคำตอบโรงงาน') then
    perform move_job(v_job, 'ได้รับคำตอบโรงงาน', 'ตอบจากโรงงาน: ' || left(btrim(p_answer), 200));
  else
    insert into job_status_log(job_no, status, remark, updated_by)
    values (v_job, j.status, 'แก้ไขคำตอบโรงงาน: ' || left(btrim(p_answer), 200), current_email())
    on conflict do nothing;
  end if;
  perform notify_users(sales_owner_emails(v_job), v_job, 'answered',
                       'ได้รับคำตอบจากโรงงานแล้ว: ' || left(btrim(p_answer), 100));
  return v_job;
end $$;

-- -----------------------------------------------------------------------------
-- 7) ปรับของเดิมให้รองรับงานช่าง
-- -----------------------------------------------------------------------------
create or replace function rfq.add_job_comment(p_job_no text, p_message text,
                                                  p_dept_label text, p_file_link text)
returns boolean language plpgsql security definer set search_path = rfq as $$
declare
  v_job   text := upper(btrim(coalesce(p_job_no,'')));
  v_dept  text := current_dept();
  v_label text;
  v_owner text[];
begin
  if v_dept is null then raise exception 'บัญชี % ไม่มีสิทธิ์ใช้งาน', current_email(); end if;
  if v_job = '' or btrim(coalesce(p_message,'')) = '' then raise exception 'กรุณาระบุ Job No และข้อความ'; end if;
  if not exists (select 1 from jobs j where j.job_no = v_job and
                 (j.dept = v_dept or current_is_admin()
                  or (j.doc_type in ('SQ','QT') and v_dept in ('INTER75','INTERNTS','COST'))
                  or (j.doc_type = 'RP' and is_inter_dept(v_dept)))) then
    raise exception 'ไม่พบเอกสาร %', v_job;
  end if;
  v_label := case v_dept when 'SALES' then 'แผนกขาย' when 'TECH' then 'แผนกช่าง'
                         when 'INTER75' then 'ต่างประเทศ 75' when 'INTERNTS' then 'ต่างประเทศ NTS'
                         when 'COST' then 'แผนกต้นทุน'
                         else coalesce(nullif(p_dept_label,''), 'ผู้ดูแลระบบ') end;
  insert into job_comments(job_no, sender, dept_label, message, file_link)
  values (v_job, current_email(), v_label, btrim(p_message), coalesce(p_file_link,''))
  on conflict do nothing;
  update jobs set sheet_dirty = true, dirty_at = clock_timestamp() where job_no = v_job;

  -- แจ้งอีกฝั่ง: ขาย/ช่าง → ผู้รับงานต่างประเทศ (ยังไม่มีผู้รับ = ไม่แจ้ง) / ฝั่งอื่น → เจ้าของงาน
  if v_dept in ('SALES','TECH') then
    v_owner := array(select assignee_email from job_costing where job_no = v_job);
  else
    v_owner := sales_owner_emails(v_job);
  end if;
  perform notify_users(v_owner, v_job, 'chat', v_label || ': ' || left(btrim(p_message), 120));
  return true;
end $$;

-- งานใหม่จากฝ่ายขาย/ช่าง → แจ้งทุกคนในแผนกต่างประเทศ (งานซ่อมแจ้งเฉพาะเมื่อมีคำถามถึงโรงงาน)
create or replace function rfq.notify_new_sq() returns trigger
language plpgsql security definer set search_path = rfq as $$
begin
  if current_email() = '' then return new; end if;   -- งานที่ bridge นำเข้า ไม่แจ้ง
  if new.doc_type = 'SQ' and new.dept = 'SALES' then
    perform notify_users(dept_emails(array['INTER75','INTERNTS'], false), new.job_no, 'new',
                         'งานใหม่จากฝ่ายขาย: ' || coalesce(new.customer_name, ''));
  elsif new.doc_type = 'QT' and new.dept = 'TECH' then
    perform notify_users(dept_emails(array['INTER75','INTERNTS'], false), new.job_no, 'new',
                         'ขอราคาอะไหล่จากแผนกช่าง: ' || coalesce(new.customer_name, ''));
  end if;
  return new;
end $$;

-- งานซ่อม: แจ้งต่างประเทศเมื่อมีคำถามถึงโรงงาน (หลังบันทึกช่องข้อมูลแล้ว)
create or replace function rfq.notify_rp_question() returns trigger
language plpgsql security definer set search_path = rfq as $$
begin
  if current_email() <> '' and new.doc_type = 'RP' and new.dept = 'TECH'
     and nullif(btrim(coalesce(new.factory_question,'')), '') is not null
     and nullif(btrim(coalesce(old.factory_question,'')), '') is null then
    perform notify_users(dept_emails(array['INTER75','INTERNTS'], false), new.job_no, 'new',
                         'งานซ่อมมีคำถามถึงโรงงาน: ' || coalesce(new.machine_brand, '') || ' ' || coalesce(new.machine_model, ''));
  end if;
  return new;
end $$;
drop trigger if exists jobs_notify_rp_question on rfq.jobs;
create trigger jobs_notify_rp_question after update of factory_question on rfq.jobs
  for each row execute function rfq.notify_rp_question();

-- -----------------------------------------------------------------------------
-- 8) สิทธิ์
-- -----------------------------------------------------------------------------
grant select on rfq.v_job_board, rfq.v_desk_board to authenticated;
revoke execute on all functions in schema rfq from public;
grant execute on function
  rfq.current_email(), rfq.current_dept(), rfq.current_is_admin(), rfq.current_is_manager(),
  rfq.peek_next_job_no(text), rfq.create_sales_job(jsonb), rfq.update_sales_job(jsonb),
  rfq.set_job_status(text,text,text), rfq.add_job_comment(text,text,text,text),
  rfq.to_num(text), rfq.to_date_or_null(text), rfq.sq_statuses(), rfq.sales_settable_statuses(),
  rfq.rp_statuses(), rfq.is_inter_dept(text), rfq.costing_lines(text),
  rfq.inter_take(text), rfq.inter_assign(text,text), rfq.inter_save(text,jsonb,boolean),
  rfq.inter_review(text,boolean,text), rfq.inter_answer(text,text), rfq.set_fx_rate(text,numeric),
  rfq.cost_save(text,jsonb,boolean), rfq.cost_review(text,boolean,text), rfq.inbox_mark_read(bigint[]),
  rfq.create_tech_job(jsonb), rfq.update_tech_job(jsonb), rfq.set_tech_status(text,text,text)
to authenticated;
grant execute on all functions in schema rfq to service_role;
