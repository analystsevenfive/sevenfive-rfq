-- =============================================================================
-- 003 — เฟส 2: แผนกต่างประเทศ + แผนกต้นทุน บนเว็บ (รันหลัง 001, 002 · รันซ้ำได้)
--
-- เส้นทางงาน SQ:
--   ขายเปิดงาน (เตรียมส่ง RFQ)
--   → ต่างประเทศกด "รับงาน"                         สถานะ รอราคาโรงงาน / รอ Freight
--   → ต่างประเทศส่งหัวหน้า                          สถานะ รอหัวหน้าต่างประเทศอนุมัติ
--   → หัวหน้าต่างประเทศอนุมัติ (ตีกลับได้)            สถานะ รอคำนวณราคาขาย
--   → ต้นทุนใส่ราคาขาย แล้วส่งอนุมัติ                สถานะ รออนุมัติราคาขาย
--   → หัวหน้าต้นทุนอนุมัติ (ตีกลับได้)                สถานะ แจ้งราคาขายแล้ว + ราคาขายลงรายการสินค้า
--
-- ข้อมูลต้นทุน (ราคาโรงงาน ส่วนลด ค่าขนส่ง ฯลฯ) ฝ่ายขายมองไม่เห็น เห็นเฉพาะราคาขายสุดท้าย
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1) ผู้ใช้: เพิ่มแผนกต้นทุน และสิทธิ์หัวหน้า
-- -----------------------------------------------------------------------------
alter table rfq.app_users drop constraint if exists app_users_dept_check;
alter table rfq.app_users add constraint app_users_dept_check
  check (dept in ('SALES','TECH','INTER75','INTERNTS','COST','ADMIN'));
alter table rfq.app_users add column if not exists is_manager boolean not null default false;

create or replace function rfq.current_is_manager()
returns boolean language sql stable security definer set search_path = rfq as $$
  select coalesce((select is_manager from app_users where email = current_email() and active), false)
$$;

create or replace function rfq.is_inter_dept(d text)
returns boolean language sql immutable as $$ select d in ('INTER75','INTERNTS') $$;

-- -----------------------------------------------------------------------------
-- 2) ตารางใหม่
-- -----------------------------------------------------------------------------
create table if not exists rfq.job_costing (
  job_no              text primary key references rfq.jobs(job_no) on delete cascade,
  team                text not null check (team in ('INTER75','INTERNTS')),
  assignee_email      text not null,
  assigned_at         timestamptz not null default now(),
  -- ขนส่ง/หีบห่อ (ใส่ครั้งเดียวต่องาน)
  ship_mode           text,
  incoterm            text,
  origin_country      text,
  packages            text,
  gross_kg            numeric,
  inland              numeric,
  inland_cur          text not null default 'EUR',
  freight             numeric,
  freight_cur         text not null default 'USD',
  local_thb           numeric,
  crate_thb           numeric,
  other               numeric,
  other_cur           text not null default 'THB',
  ship_days           int,
  inter_note          text,
  -- ขั้นต่างประเทศ
  inter_state         text not null default 'working'
                      check (inter_state in ('working','submitted','returned','approved')),
  inter_submitted_at  timestamptz,
  inter_submitted_by  text,
  inter_reviewed_at   timestamptz,
  inter_reviewed_by   text,
  inter_review_note   text,
  -- ขั้นต้นทุน
  price_state         text check (price_state in ('pending','submitted','returned','approved')),
  cost_note           text,
  price_submitted_at  timestamptz,
  price_submitted_by  text,
  price_reviewed_at   timestamptz,
  price_reviewed_by   text,
  price_review_note   text,
  updated_at          timestamptz not null default now(),
  updated_by          text
);

create table if not exists rfq.job_item_costing (
  job_no       text not null,
  line_no      int  not null,
  factory      text,
  currency     text not null default 'EUR',
  price_list   numeric,
  d1 numeric, d2 numeric, d3 numeric, d4 numeric, d5 numeric,
  net_fc       numeric generated always as (round(
                 price_list * (1 - coalesce(d1,0)/100) * (1 - coalesce(d2,0)/100) * (1 - coalesce(d3,0)/100)
                            * (1 - coalesce(d4,0)/100) * (1 - coalesce(d5,0)/100), 4)) stored,
  confirm      text not null default 'รอยืนยัน' check (confirm in ('รอยืนยัน','ยืนยันแล้ว','ขอไม่ได้')),
  prod_days    int,
  hs_code      text,
  duty_pct     numeric,
  form_pct     numeric,          -- อากรตามสิทธิ์ Form (FTA) ถ้ามี ใช้แทน duty_pct
  remark       text,
  landed_unit  numeric,          -- ต้นทุนถึงคลังต่อหน่วย (บาท) บันทึกตอนหัวหน้าต่างประเทศอนุมัติ
  margin_pct   numeric,
  selling_unit numeric,          -- ราคาขายต่อหน่วยที่ต้นทุนเสนอ
  updated_at   timestamptz not null default now(),
  primary key (job_no, line_no),
  foreign key (job_no, line_no) references rfq.job_items(job_no, line_no) on delete cascade
);

-- อัตราแลกเปลี่ยน (บาทต่อ 1 หน่วยเงิน) — แผนกต้นทุนเป็นผู้ดูแล
create table if not exists rfq.fx_rates (
  cur        text primary key check (cur ~ '^[A-Z]{3}$'),
  rate_thb   numeric not null check (rate_thb > 0),
  updated_at timestamptz not null default now(),
  updated_by text
);
insert into rfq.fx_rates(cur, rate_thb, updated_by) values ('THB', 1, 'system') on conflict do nothing;

-- กระดิ่งแจ้งเตือนในเว็บ (หนึ่งแถวต่อผู้รับ)
create table if not exists rfq.inbox (
  id              bigint generated always as identity primary key,
  recipient_email text not null,
  job_no          text references rfq.jobs(job_no) on delete cascade,
  kind            text not null,
  message         text not null,
  created_at      timestamptz not null default now(),
  read_at         timestamptz
);
create index if not exists inbox_recipient_idx on rfq.inbox (recipient_email, created_at desc);

-- -----------------------------------------------------------------------------
-- 3) สิทธิ์อ่าน (RLS)
-- -----------------------------------------------------------------------------
-- งาน SQ: ต่างประเทศ/ต้นทุนเห็นทุกงาน (ต้องเห็นเพื่อรับงาน)
drop policy if exists jobs_by_dept on rfq.jobs;
create policy jobs_by_dept on rfq.jobs for select to authenticated
  using (dept = rfq.current_dept() or rfq.current_is_admin()
         or (doc_type = 'SQ' and rfq.current_dept() in ('INTER75','INTERNTS','COST')));

alter table rfq.job_costing      enable row level security;
alter table rfq.job_item_costing enable row level security;
alter table rfq.fx_rates         enable row level security;
alter table rfq.inbox            enable row level security;

drop policy if exists costing_read on rfq.job_costing;
create policy costing_read on rfq.job_costing for select to authenticated
  using (rfq.current_dept() in ('INTER75','INTERNTS','COST') or rfq.current_is_admin());
drop policy if exists item_costing_read on rfq.job_item_costing;
create policy item_costing_read on rfq.job_item_costing for select to authenticated
  using (rfq.current_dept() in ('INTER75','INTERNTS','COST') or rfq.current_is_admin());
drop policy if exists fx_read on rfq.fx_rates;
create policy fx_read on rfq.fx_rates for select to authenticated
  using (rfq.current_dept() in ('INTER75','INTERNTS','COST') or rfq.current_is_admin());
drop policy if exists inbox_own on rfq.inbox;
create policy inbox_own on rfq.inbox for select to authenticated
  using (recipient_email = rfq.current_email());

-- รายชื่อผู้ใช้ (ชื่อ/แผนก) ให้ทุกคนเห็น เพื่อแสดงชื่อผู้รับผิดชอบ
drop policy if exists app_users_self on rfq.app_users;
create policy app_users_self on rfq.app_users for select to authenticated
  using (rfq.current_dept() is not null);

-- -----------------------------------------------------------------------------
-- 4) View
-- -----------------------------------------------------------------------------
create or replace view rfq.v_desk_board with (security_invoker = true) as
select j.job_no, j.request_date, j.status, j.customer_name, j.project_name, j.sales_person,
       j.quote_from, j.created_at, j.updated_at,
       c.team, c.assignee_email, c.assigned_at, c.inter_state, c.price_state,
       c.inter_submitted_at, c.price_submitted_at,
       coalesce(i.item_count, 0) as item_count,
       coalesce(i.brands, '')    as brands
from rfq.jobs j
left join rfq.job_costing c on c.job_no = j.job_no
left join lateral (
  select count(*)::int as item_count,
         string_agg(distinct nullif(btrim(x.brand), ''), ', ') as brands
    from rfq.job_items x where x.job_no = j.job_no
) i on true
where j.doc_type = 'SQ';

-- -----------------------------------------------------------------------------
-- 5) ต้นทุนถึงคลัง (สูตรเดียวกับหน้าเว็บ desk/calc.js)
--   ราคาสินค้า(บาท) = NET FC × จำนวน × อัตรา
--   ค่าขนส่งรวม     = Inland + Freight + Other (แปลงเป็นบาท) + Local + ค่าลัง
--   เฉลี่ยค่าขนส่งตามสัดส่วนมูลค่าสินค้า, อากร = (สินค้า + ค่าขนส่งเฉลี่ย) × (Form% ถ้ามี ไม่งั้น Duty%)
--   รายการที่ "ขอไม่ได้" ไม่นำมาคิด
-- -----------------------------------------------------------------------------
create or replace function rfq.costing_lines(p_job_no text)
returns table(line_no int, qty numeric, fob_thb numeric, ship_thb numeric, duty_thb numeric,
              landed_thb numeric, landed_unit numeric, missing_rate text)
language sql stable security definer set search_path = rfq as $$
  with c as (select * from job_costing where job_no = p_job_no),
  l as (
    select ic.line_no, it.qty, ic.currency, ic.net_fc, coalesce(ic.form_pct, ic.duty_pct, 0) as duty,
           r.rate_thb,
           case when ic.confirm = 'ขอไม่ได้' or ic.net_fc is null then 0
                else ic.net_fc * it.qty * coalesce(r.rate_thb, 0) end as fob
      from job_item_costing ic
      join job_items it on it.job_no = ic.job_no and it.line_no = ic.line_no
      left join fx_rates r on r.cur = ic.currency
     where ic.job_no = p_job_no
       -- ฝ่ายขายต้องไม่เห็นต้นทุน (bridge/ระบบภายในไม่มี email จึงผ่าน)
       and (current_dept() in ('INTER75','INTERNTS','COST') or current_is_admin() or current_email() = '')
  ),
  s as (
    select coalesce(c.inland,0) * coalesce((select rate_thb from fx_rates where cur = c.inland_cur), 0)
         + coalesce(c.freight,0) * coalesce((select rate_thb from fx_rates where cur = c.freight_cur), 0)
         + coalesce(c.other,0) * coalesce((select rate_thb from fx_rates where cur = c.other_cur), 0)
         + coalesce(c.local_thb,0) + coalesce(c.crate_thb,0) as ship,
         (select string_agg(distinct x.cur, ', ') from (
            select c.inland_cur as cur where coalesce(c.inland,0) <> 0
            union select c.freight_cur where coalesce(c.freight,0) <> 0
            union select c.other_cur where coalesce(c.other,0) <> 0) x
          where not exists (select 1 from fx_rates f where f.cur = x.cur)) as ship_missing
      from c
  ),
  t as (select nullif(sum(fob), 0) as total from l)
  select l.line_no, l.qty, round(l.fob, 2),
         round(coalesce(s.ship * l.fob / t.total, 0), 2),
         round((l.fob + coalesce(s.ship * l.fob / t.total, 0)) * l.duty / 100, 2),
         round((l.fob + coalesce(s.ship * l.fob / t.total, 0)) * (1 + l.duty / 100), 2),
         case when l.fob > 0 and l.qty > 0
              then round((l.fob + coalesce(s.ship * l.fob / t.total, 0)) * (1 + l.duty / 100) / l.qty, 2) end,
         nullif(concat_ws(', ', case when l.rate_thb is null and l.net_fc is not null then l.currency end,
                          s.ship_missing), '')
    from l cross join t left join s on true
   order by l.line_no
$$;

-- -----------------------------------------------------------------------------
-- 6) Helper: แจ้งเตือน / ตรวจสิทธิ์ / log
-- -----------------------------------------------------------------------------
create or replace function rfq.notify_users(p_emails text[], p_job text, p_kind text, p_msg text)
returns void language sql security definer set search_path = rfq as $$
  insert into inbox(recipient_email, job_no, kind, message)
  select distinct e, p_job, p_kind, p_msg from unnest(p_emails) e
   where coalesce(e,'') <> '' and e <> current_email()
$$;

-- ผู้ใช้ทุกคนในแผนก (เลือกเฉพาะหัวหน้าได้)
create or replace function rfq.dept_emails(p_depts text[], p_managers_only boolean)
returns text[] language sql stable security definer set search_path = rfq as $$
  select coalesce(array_agg(email), '{}') from app_users
   where active and dept = any (p_depts) and (not p_managers_only or is_manager)
$$;

-- เซลส์เจ้าของงาน: owner_email หรือชื่อที่ตรงกับผู้ใช้แผนกขาย
create or replace function rfq.sales_owner_emails(p_job text)
returns text[] language sql stable security definer set search_path = rfq as $$
  select coalesce(array_agg(distinct e), '{}') from (
    select owner_email as e from jobs where job_no = p_job and owner_email is not null
    union
    select u.email from app_users u join jobs j on j.job_no = p_job
     where u.active and u.dept = 'SALES' and u.display_name is not null
       and btrim(u.display_name) in (btrim(coalesce(j.sales_person,'')), btrim(coalesce(j.created_by,'')))
  ) x
$$;

create or replace function rfq.move_job(p_job text, p_status text, p_remark text)
returns void language plpgsql security definer set search_path = rfq as $$
begin
  update jobs set status = p_status, updated_at = now(), updated_by = current_email(),
                  sheet_dirty = true, dirty_at = clock_timestamp()
   where job_no = p_job;
  insert into job_status_log(job_no, status, remark, updated_by)
  values (p_job, p_status, coalesce(p_remark,''), current_email())
  on conflict do nothing;
end $$;

create or replace function rfq.assert_inter_user()
returns void language plpgsql stable security definer set search_path = rfq as $$
begin
  if not (is_inter_dept(current_dept()) or current_is_admin()) then
    raise exception 'บัญชี % ไม่มีสิทธิ์ใช้งานส่วนของแผนกต่างประเทศ', current_email();
  end if;
end $$;

create or replace function rfq.assert_cost_user()
returns void language plpgsql stable security definer set search_path = rfq as $$
begin
  if not (current_dept() = 'COST' or current_is_admin()) then
    raise exception 'บัญชี % ไม่มีสิทธิ์ใช้งานส่วนของแผนกต้นทุน', current_email();
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 7) RPC แผนกต่างประเทศ
-- -----------------------------------------------------------------------------
create or replace function rfq.inter_take(p_job_no text)
returns text language plpgsql security definer set search_path = rfq as $$
declare
  v_job  text := upper(btrim(coalesce(p_job_no,'')));
  v_stat text;
  v_team text := case when is_inter_dept(current_dept()) then current_dept() else 'INTER75' end;
  v_who  text;
begin
  perform assert_inter_user();
  select status into v_stat from jobs where job_no = v_job and doc_type = 'SQ' for update;
  if not found then raise exception 'ไม่พบเอกสาร %', v_job; end if;
  select assignee_email into v_who from job_costing where job_no = v_job;
  if v_who is not null then
    raise exception 'งานนี้มีผู้รับแล้ว (%)', v_who;
  end if;
  if v_stat in ('แจ้งราคาขายแล้ว','ลูกค้าตอบรับ','สั่งซื้อแล้ว','ปิดงาน','ยกเลิก') then
    raise exception 'งานนี้ได้ราคาแล้วหรือปิด/ยกเลิกแล้ว (สถานะ %)', v_stat;
  end if;

  insert into job_costing(job_no, team, assignee_email, updated_by)
  values (v_job, v_team, current_email(), current_email());
  insert into job_item_costing(job_no, line_no)
  select job_no, line_no from job_items where job_no = v_job
  on conflict do nothing;

  perform move_job(v_job, 'รอราคาโรงงาน', 'แผนกต่างประเทศรับงานแล้ว');
  perform notify_users(sales_owner_emails(v_job), v_job, 'taken',
                       'แผนกต่างประเทศรับงานแล้ว กำลังขอราคาโรงงาน');
  return v_job;
end $$;

-- หัวหน้าโอนงานให้คนอื่นในทีม
create or replace function rfq.inter_assign(p_job_no text, p_email text)
returns text language plpgsql security definer set search_path = rfq as $$
declare v_job text := upper(btrim(coalesce(p_job_no,''))); v_email text := lower(btrim(coalesce(p_email,'')));
begin
  perform assert_inter_user();
  if not (current_is_manager() or current_is_admin()) then raise exception 'เฉพาะหัวหน้าเท่านั้นที่โอนงานได้'; end if;
  if not exists (select 1 from app_users where email = v_email and active and is_inter_dept(dept)) then
    raise exception 'ไม่พบผู้ใช้แผนกต่างประเทศ %', v_email;
  end if;
  update job_costing set assignee_email = v_email, assigned_at = now(), updated_at = now(), updated_by = current_email()
   where job_no = v_job;
  if not found then raise exception 'งานนี้ยังไม่มีผู้รับ'; end if;
  perform notify_users(array[v_email], v_job, 'assigned', 'หัวหน้ามอบงานนี้ให้คุณ');
  return v_job;
end $$;

-- บันทึกข้อมูลทำราคา (p_submit = true คือส่งให้หัวหน้า)
-- p = {shipMode, incoterm, originCountry, packages, grossKg, inland, inlandCur, freight, freightCur,
--      localThb, crateThb, other, otherCur, shipDays, interNote,
--      items:[{lineNo, factory, currency, priceList, d1..d5, confirm, prodDays, hsCode, dutyPct, formPct, remark}]}
create or replace function rfq.inter_save(p_job_no text, p jsonb, p_submit boolean)
returns text language plpgsql security definer set search_path = rfq as $$
declare
  v_job   text := upper(btrim(coalesce(p_job_no,'')));
  c       job_costing;
  it      jsonb;
  v_stat  text;
  v_bad   text;
begin
  perform assert_inter_user();
  select * into c from job_costing where job_no = v_job for update;
  if not found then raise exception 'งานนี้ยังไม่มีผู้รับ กรุณากด "รับงาน" ก่อน'; end if;
  if c.assignee_email <> current_email() and not (current_is_manager() or current_is_admin()) then
    raise exception 'งานนี้อยู่ในความรับผิดชอบของ %', c.assignee_email;
  end if;
  if c.inter_state not in ('working','returned') then
    raise exception 'งานนี้ส่งหัวหน้าแล้ว จึงแก้ไขไม่ได้';
  end if;
  if (select status from jobs where job_no = v_job) in ('ยกเลิก','ปิดงาน') then
    raise exception 'งานนี้ปิดหรือยกเลิกแล้ว';
  end if;

  update job_costing set
    ship_mode = p->>'shipMode', incoterm = p->>'incoterm', origin_country = p->>'originCountry',
    packages = p->>'packages', gross_kg = to_num(p->>'grossKg'),
    inland = to_num(p->>'inland'), inland_cur = coalesce(nullif(upper(p->>'inlandCur'),''), 'EUR'),
    freight = to_num(p->>'freight'), freight_cur = coalesce(nullif(upper(p->>'freightCur'),''), 'USD'),
    local_thb = to_num(p->>'localThb'), crate_thb = to_num(p->>'crateThb'),
    other = to_num(p->>'other'), other_cur = coalesce(nullif(upper(p->>'otherCur'),''), 'THB'),
    ship_days = to_num(p->>'shipDays')::int, inter_note = p->>'interNote',
    updated_at = now(), updated_by = current_email()
  where job_no = v_job;

  for it in select * from jsonb_array_elements(coalesce(p->'items','[]')) loop
    update job_item_costing set
      factory = it->>'factory', currency = coalesce(nullif(upper(it->>'currency'),''), 'EUR'),
      price_list = to_num(it->>'priceList'),
      d1 = to_num(it->>'d1'), d2 = to_num(it->>'d2'), d3 = to_num(it->>'d3'),
      d4 = to_num(it->>'d4'), d5 = to_num(it->>'d5'),
      confirm = coalesce(nullif(it->>'confirm',''), 'รอยืนยัน'),
      prod_days = to_num(it->>'prodDays')::int, hs_code = it->>'hsCode',
      duty_pct = to_num(it->>'dutyPct'), form_pct = to_num(it->>'formPct'), remark = it->>'remark',
      updated_at = now()
    where job_no = v_job and line_no = (it->>'lineNo')::int;
  end loop;

  -- สถานะตามความคืบหน้า
  if exists (select 1 from job_item_costing where job_no = v_job
              and (confirm = 'รอยืนยัน' or (confirm = 'ยืนยันแล้ว' and coalesce(price_list,0) <= 0))) then
    v_stat := 'รอราคาโรงงาน';
  else
    v_stat := 'รอ Freight';
  end if;

  if p_submit then
    select string_agg(msg, ' · ') into v_bad from (
      select 'รายการที่ ' || line_no || ': ยังไม่ได้ระบุผลการยืนยันจาก Supplier' as msg
        from job_item_costing where job_no = v_job and confirm = 'รอยืนยัน'
      union all
      select 'รายการที่ ' || line_no || ': ยังไม่มี Price List'
        from job_item_costing where job_no = v_job and confirm = 'ยืนยันแล้ว' and coalesce(price_list,0) <= 0
      union all
      select 'รายการที่ ' || line_no || ': ยังไม่มีระยะเวลาผลิต'
        from job_item_costing where job_no = v_job and confirm = 'ยืนยันแล้ว' and coalesce(prod_days,0) <= 0
      union all
      select 'ยังไม่ได้ใส่ค่า Freight (ถ้าไม่มีค่าใช้จ่ายให้ใส่ 0)'
        from job_costing where job_no = v_job and freight is null
      union all
      select 'ยังไม่ได้ตั้งอัตราแลกเปลี่ยน: ' || string_agg(distinct m, ', ')
        from costing_lines(v_job), unnest(string_to_array(missing_rate, ', ')) m
      having count(*) > 0
    ) x;
    if v_bad is not null then raise exception 'ยังส่งหัวหน้าไม่ได้: %', v_bad; end if;

    update job_costing set inter_state = 'submitted', inter_submitted_at = now(),
                           inter_submitted_by = current_email()
     where job_no = v_job;
    perform move_job(v_job, 'รอหัวหน้าต่างประเทศอนุมัติ', 'ส่งราคาให้หัวหน้าแผนกต่างประเทศตรวจสอบ');
    perform notify_users(dept_emails(array[c.team], true), v_job, 'review', 'มีงานรอคุณอนุมัติราคา');
  elsif (select status from jobs where job_no = v_job) <> v_stat then
    perform move_job(v_job, v_stat, '');
  end if;
  return v_job;
end $$;

create or replace function rfq.inter_review(p_job_no text, p_approve boolean, p_note text)
returns text language plpgsql security definer set search_path = rfq as $$
declare v_job text := upper(btrim(coalesce(p_job_no,''))); c job_costing;
begin
  perform assert_inter_user();
  if not (current_is_manager() or current_is_admin()) then raise exception 'เฉพาะหัวหน้าแผนกต่างประเทศเท่านั้น'; end if;
  select * into c from job_costing where job_no = v_job for update;
  if not found or c.inter_state <> 'submitted' then raise exception 'งานนี้ไม่ได้อยู่ในขั้นรออนุมัติ'; end if;
  if not current_is_admin() and c.team <> current_dept() then
    raise exception 'งานนี้เป็นของทีม %', c.team;
  end if;

  if p_approve then
    -- บันทึกต้นทุนถึงคลังต่อหน่วย ณ เวลาอนุมัติ (อัตราแลกเปลี่ยนเปลี่ยนภายหลังไม่กระทบ)
    update job_item_costing ic set landed_unit = l.landed_unit, updated_at = now()
      from costing_lines(v_job) l where ic.job_no = v_job and ic.line_no = l.line_no;
    update job_costing set inter_state = 'approved', inter_reviewed_at = now(), inter_reviewed_by = current_email(),
                           inter_review_note = nullif(btrim(coalesce(p_note,'')), ''), price_state = 'pending'
     where job_no = v_job;
    perform move_job(v_job, 'รอคำนวณราคาขาย', coalesce(nullif(btrim(p_note),''), 'หัวหน้าแผนกต่างประเทศอนุมัติแล้ว'));
    perform notify_users(dept_emails(array['COST'], false), v_job, 'pricing', 'มีงานใหม่รอคำนวณราคาขาย');
    perform notify_users(array[c.assignee_email], v_job, 'approved', 'หัวหน้าอนุมัติราคาแล้ว ส่งต่อแผนกต้นทุน');
  else
    if btrim(coalesce(p_note,'')) = '' then raise exception 'กรุณาใส่เหตุผลที่ตีกลับ'; end if;
    update job_costing set inter_state = 'returned', inter_reviewed_at = now(), inter_reviewed_by = current_email(),
                           inter_review_note = btrim(p_note)
     where job_no = v_job;
    perform move_job(v_job, 'รอราคาโรงงาน', 'หัวหน้าตีกลับ: ' || btrim(p_note));
    perform notify_users(array[c.assignee_email], v_job, 'returned', 'หัวหน้าตีกลับ: ' || btrim(p_note));
  end if;
  return v_job;
end $$;

-- -----------------------------------------------------------------------------
-- 8) RPC แผนกต้นทุน
-- -----------------------------------------------------------------------------
create or replace function rfq.set_fx_rate(p_cur text, p_rate numeric)
returns void language plpgsql security definer set search_path = rfq as $$
declare v_cur text := upper(btrim(coalesce(p_cur,'')));
begin
  perform assert_cost_user();
  if v_cur !~ '^[A-Z]{3}$' then raise exception 'รหัสสกุลเงินต้องเป็นตัวอักษร 3 ตัว เช่น EUR'; end if;
  if v_cur = 'THB' then raise exception 'THB เท่ากับ 1 เสมอ'; end if;
  if coalesce(p_rate,0) <= 0 then raise exception 'อัตราต้องมากกว่า 0'; end if;
  insert into fx_rates(cur, rate_thb, updated_at, updated_by) values (v_cur, p_rate, now(), current_email())
  on conflict (cur) do update set rate_thb = excluded.rate_thb, updated_at = now(), updated_by = current_email();
end $$;

-- p = {costNote, items:[{lineNo, marginPct, sellingUnit}]}
create or replace function rfq.cost_save(p_job_no text, p jsonb, p_submit boolean)
returns text language plpgsql security definer set search_path = rfq as $$
declare v_job text := upper(btrim(coalesce(p_job_no,''))); c job_costing; it jsonb; v_bad text;
begin
  perform assert_cost_user();
  select * into c from job_costing where job_no = v_job for update;
  if not found or c.inter_state <> 'approved' or c.price_state not in ('pending','returned') then
    raise exception 'งานนี้ไม่ได้อยู่ในขั้นคำนวณราคาขาย';
  end if;
  update job_costing set cost_note = p->>'costNote', updated_at = now(), updated_by = current_email()
   where job_no = v_job;
  for it in select * from jsonb_array_elements(coalesce(p->'items','[]')) loop
    update job_item_costing set margin_pct = to_num(it->>'marginPct'),
                                selling_unit = to_num(it->>'sellingUnit'), updated_at = now()
     where job_no = v_job and line_no = (it->>'lineNo')::int;
  end loop;

  if p_submit then
    select string_agg('รายการที่ ' || line_no, ', ') into v_bad from job_item_costing
     where job_no = v_job and confirm <> 'ขอไม่ได้' and coalesce(selling_unit,0) <= 0;
    if v_bad is not null then raise exception 'ยังไม่ได้ใส่ราคาขาย: %', v_bad; end if;
    update job_costing set price_state = 'submitted', price_submitted_at = now(), price_submitted_by = current_email()
     where job_no = v_job;
    perform move_job(v_job, 'รออนุมัติราคาขาย', 'ส่งราคาขายให้หัวหน้าแผนกต้นทุนอนุมัติ');
    perform notify_users(dept_emails(array['COST'], true), v_job, 'review', 'มีราคาขายรอคุณอนุมัติ');
  end if;
  return v_job;
end $$;

create or replace function rfq.cost_review(p_job_no text, p_approve boolean, p_note text)
returns text language plpgsql security definer set search_path = rfq as $$
declare v_job text := upper(btrim(coalesce(p_job_no,''))); c job_costing; v_days int;
begin
  perform assert_cost_user();
  if not (current_is_manager() or current_is_admin()) then raise exception 'เฉพาะหัวหน้าแผนกต้นทุนเท่านั้น'; end if;
  select * into c from job_costing where job_no = v_job for update;
  if not found or c.price_state <> 'submitted' then raise exception 'งานนี้ไม่ได้อยู่ในขั้นรออนุมัติราคาขาย'; end if;

  if p_approve then
    -- ส่งราคาขายให้ฝ่ายขาย: ลงรายการสินค้า แล้วให้ bridge เขียนลงชีตเดิม
    update job_items it set
      selling_price  = case when ic.confirm = 'ขอไม่ได้' then null else ic.selling_unit end,
      lead_time      = case when ic.confirm = 'ขอไม่ได้' then null
                            when coalesce(ic.prod_days,0) + coalesce(c.ship_days,0) > 0
                            then 'ประมาณ ' || (coalesce(ic.prod_days,0) + coalesce(c.ship_days,0)) || ' วัน' end,
      pricing_remark = case when ic.confirm = 'ขอไม่ได้' then 'โรงงานไม่สามารถเสนอราคาได้'
                            else nullif(btrim(coalesce(c.cost_note,'')), '') end,
      price_date     = (now() at time zone 'Asia/Bangkok')::date,
      updated_at     = now()
    from job_item_costing ic
    where it.job_no = v_job and ic.job_no = it.job_no and ic.line_no = it.line_no;

    update job_costing set price_state = 'approved', price_reviewed_at = now(), price_reviewed_by = current_email(),
                           price_review_note = nullif(btrim(coalesce(p_note,'')), '')
     where job_no = v_job;
    update jobs set items_dirty = true where job_no = v_job;
    perform move_job(v_job, 'แจ้งราคาขายแล้ว', coalesce(nullif(btrim(p_note),''), 'หัวหน้าแผนกต้นทุนอนุมัติราคาขายแล้ว'));
    perform notify_users(sales_owner_emails(v_job), v_job, 'priced', 'ได้ราคาขายแล้ว พร้อมเสนอลูกค้า');
    perform notify_users(array[c.assignee_email, c.price_submitted_by], v_job, 'priced', 'ราคาขายได้รับอนุมัติแล้ว');
  else
    if btrim(coalesce(p_note,'')) = '' then raise exception 'กรุณาใส่เหตุผลที่ตีกลับ'; end if;
    update job_costing set price_state = 'returned', price_reviewed_at = now(), price_reviewed_by = current_email(),
                           price_review_note = btrim(p_note)
     where job_no = v_job;
    perform move_job(v_job, 'รอคำนวณราคาขาย', 'หัวหน้าต้นทุนตีกลับ: ' || btrim(p_note));
    perform notify_users(array[c.price_submitted_by], v_job, 'returned', 'หัวหน้าตีกลับราคาขาย: ' || btrim(p_note));
  end if;
  return v_job;
end $$;

-- -----------------------------------------------------------------------------
-- 9) ปรับของเดิม
-- -----------------------------------------------------------------------------
-- แชท: ทุกแผนกที่เห็นงานคุยได้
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
                 (j.dept = v_dept or current_is_admin() or (j.doc_type = 'SQ' and v_dept in ('INTER75','INTERNTS','COST')))) then
    raise exception 'ไม่พบเอกสาร %', v_job;
  end if;
  v_label := case v_dept when 'SALES' then 'แผนกขาย' when 'INTER75' then 'ต่างประเทศ 75'
                         when 'INTERNTS' then 'ต่างประเทศ NTS' when 'COST' then 'แผนกต้นทุน'
                         else coalesce(nullif(p_dept_label,''), 'ผู้ดูแลระบบ') end;
  insert into job_comments(job_no, sender, dept_label, message, file_link)
  values (v_job, current_email(), v_label, btrim(p_message), coalesce(p_file_link,''))
  on conflict do nothing;
  update jobs set sheet_dirty = true, dirty_at = clock_timestamp() where job_no = v_job;

  -- แจ้งอีกฝั่ง: ขาย → ผู้รับงานต่างประเทศ (ยังไม่มีผู้รับ = ไม่แจ้ง) / ฝั่งอื่น → เซลส์เจ้าของงาน
  if v_dept = 'SALES' then
    v_owner := array(select assignee_email from job_costing where job_no = v_job);
  else
    v_owner := sales_owner_emails(v_job);
  end if;
  perform notify_users(v_owner, v_job, 'chat', v_label || ': ' || left(btrim(p_message), 120));
  return true;
end $$;

-- ฝ่ายขายเปลี่ยนสถานะเองได้เฉพาะหลังได้ราคา (และยกเลิกได้ทุกเมื่อ)
-- ขั้นระหว่างทางเปลี่ยนโดยต่างประเทศ/ต้นทุนเท่านั้น ผู้ดูแลระบบตั้งได้ทุกสถานะ
create or replace function rfq.sales_settable_statuses()
returns text[] language sql immutable as $$
  select array['ลูกค้าตอบรับ','สั่งซื้อแล้ว','ปิดงาน','ยกเลิก']
$$;

create or replace function rfq.set_job_status(p_job_no text, p_status text, p_remark text)
returns text language plpgsql security definer set search_path = rfq as $$
declare
  v_job  text := upper(btrim(coalesce(p_job_no,'')));
  v_user text := current_email();
begin
  perform assert_sales_user();
  if coalesce(p_status,'') = '' then raise exception 'กรุณาระบุสถานะ'; end if;
  if not (p_status = any (sq_statuses())) then raise exception 'สถานะ "%" ไม่ถูกต้อง', p_status; end if;
  if not current_is_admin() and not (p_status = any (sales_settable_statuses())) then
    raise exception 'สถานะ "%" เปลี่ยนโดยแผนกต่างประเทศ/ต้นทุนเท่านั้น', p_status;
  end if;
  update jobs set status = p_status, updated_at = now(), updated_by = v_user,
                  sheet_dirty = true, dirty_at = clock_timestamp()
   where job_no = v_job and dept = 'SALES';
  if not found then raise exception 'ไม่พบเอกสาร %', v_job; end if;
  insert into job_status_log(job_no, status, remark, updated_by)
  values (v_job, p_status, coalesce(p_remark,''), v_user)
  on conflict do nothing;
  if p_status = 'ยกเลิก' then
    perform notify_users(array(select assignee_email from job_costing where job_no = v_job),
                         v_job, 'cancelled', 'ฝ่ายขายยกเลิกงานนี้แล้ว');
  end if;
  return v_job;
end $$;

-- ฝ่ายขายแก้คำขอได้เฉพาะก่อนต่างประเทศรับงาน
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
  if v_stat not in ('เตรียมส่ง RFQ','เปิดงาน','รอดำเนินการ')
     or exists (select 1 from job_costing where job_no = v_job) then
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

-- งานใหม่จากฝ่ายขาย → แจ้งทุกคนในแผนกต่างประเทศ
create or replace function rfq.notify_new_sq() returns trigger
language plpgsql security definer set search_path = rfq as $$
begin
  if new.doc_type = 'SQ' and new.dept = 'SALES' and current_email() <> '' then
    perform notify_users(dept_emails(array['INTER75','INTERNTS'], false), new.job_no, 'new',
                         'งานใหม่จากฝ่ายขาย: ' || coalesce(new.customer_name, ''));
  end if;
  return new;
end $$;
drop trigger if exists jobs_notify_new on rfq.jobs;
create trigger jobs_notify_new after insert on rfq.jobs for each row execute function rfq.notify_new_sq();

-- กระดิ่ง: อ่านแล้ว
create or replace function rfq.inbox_mark_read(p_ids bigint[])
returns void language sql security definer set search_path = rfq as $$
  update inbox set read_at = now()
   where recipient_email = current_email() and read_at is null
     and (p_ids is null or id = any (p_ids))
$$;

-- -----------------------------------------------------------------------------
-- 10) สิทธิ์
-- -----------------------------------------------------------------------------
grant select on rfq.job_costing, rfq.job_item_costing, rfq.fx_rates, rfq.inbox, rfq.v_desk_board to authenticated;
grant all on rfq.job_costing, rfq.job_item_costing, rfq.fx_rates, rfq.inbox to service_role;
grant usage, select on all sequences in schema rfq to service_role;

revoke execute on all functions in schema rfq from public;
grant execute on function
  rfq.current_email(), rfq.current_dept(), rfq.current_is_admin(), rfq.current_is_manager(),
  rfq.peek_next_job_no(text), rfq.create_sales_job(jsonb), rfq.update_sales_job(jsonb),
  rfq.set_job_status(text,text,text), rfq.add_job_comment(text,text,text,text),
  rfq.to_num(text), rfq.to_date_or_null(text), rfq.sq_statuses(), rfq.sales_settable_statuses(),
  rfq.is_inter_dept(text), rfq.costing_lines(text),
  rfq.inter_take(text), rfq.inter_assign(text,text), rfq.inter_save(text,jsonb,boolean),
  rfq.inter_review(text,boolean,text), rfq.set_fx_rate(text,numeric),
  rfq.cost_save(text,jsonb,boolean), rfq.cost_review(text,boolean,text), rfq.inbox_mark_read(bigint[])
to authenticated;
grant execute on all functions in schema rfq to service_role;
