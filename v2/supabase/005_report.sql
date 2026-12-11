-- =============================================================================
-- 005 — เฟส 3: รายงานผู้บริหาร (รันหลัง 001–004 · รันซ้ำได้)
--
-- ผู้ดูรายงานได้: ผู้ดูแลระบบ (ADMIN), หัวหน้าทุกแผนก (is_manager) และผู้บริหาร (dept = 'EXEC')
-- dept 'EXEC' ดูรายงานได้อย่างเดียว ไม่มีสิทธิ์เปิด/แก้งานในแผนกใด
-- =============================================================================

alter table rfq.app_users drop constraint if exists app_users_dept_check;
alter table rfq.app_users add constraint app_users_dept_check
  check (dept in ('SALES','TECH','INTER75','INTERNTS','COST','ADMIN','EXEC'));

create or replace function rfq.current_can_report()
returns boolean language sql stable security definer set search_path = rfq as $$
  select current_is_admin() or current_is_manager() or coalesce(current_dept(), '') = 'EXEC'
$$;

-- หนึ่งแถวต่องาน พร้อมเวลาที่ผ่านแต่ละขั้น (จากประวัติสถานะ) — หน้าเว็บนำไปสรุปเอง
create or replace function rfq.report_jobs(p_from date, p_to date)
returns table (
  job_no text, doc_type text, dept text, request_date date, status text, customer_name text,
  person text, brands text, item_count int, priced_items int, quote_value numeric,
  team text, assignee_email text, created_at timestamptz,
  t_taken timestamptz, t_inter_ok timestamptz, t_priced timestamptz, t_won timestamptz,
  t_closed timestamptz, return_count int, has_question boolean, answered_at timestamptz
)
language plpgsql stable security definer set search_path = rfq as $$
#variable_conflict use_column
begin
  if not current_can_report() then
    raise exception 'บัญชี % ไม่มีสิทธิ์ดูรายงาน', current_email();
  end if;
  return query
  select j.job_no, j.doc_type, j.dept, j.request_date, j.status, j.customer_name,
         coalesce(nullif(btrim(case when j.dept = 'TECH' then j.created_by else j.sales_person end), ''),
                  nullif(btrim(j.created_by), ''), '-'),
         coalesce(i.brands, ''), coalesce(i.n, 0), coalesce(i.priced, 0), i.value,
         c.team, c.assignee_email, j.created_at,
         coalesce(c.assigned_at, l.t_taken), l.t_inter_ok, l.t_priced, l.t_won, l.t_closed,
         coalesce(l.returns, 0),
         nullif(btrim(coalesce(j.factory_question, '')), '') is not null, j.answered_at
    from jobs j
    left join job_costing c on c.job_no = j.job_no
    left join lateral (
      select count(*)::int as n,
             count(*) filter (where x.selling_price is not null)::int as priced,
             sum(x.qty * x.selling_price) as value,
             string_agg(distinct nullif(btrim(x.brand), ''), ', ') as brands
        from job_items x where x.job_no = j.job_no
    ) i on true
    left join lateral (
      select min(s.ts) filter (where s.status in ('รอราคาโรงงาน','รอคำตอบโรงงาน')) as t_taken,
             min(s.ts) filter (where s.status = 'รอคำนวณราคาขาย')                as t_inter_ok,
             min(s.ts) filter (where s.status = 'แจ้งราคาขายแล้ว')               as t_priced,
             min(s.ts) filter (where s.status in ('ลูกค้าตอบรับ','สั่งซื้อแล้ว'))      as t_won,
             min(s.ts) filter (where s.status in ('ปิดงาน','ยกเลิก','ซ่อมเสร็จ'))     as t_closed,
             count(*) filter (where s.remark like '%ตีกลับ%')::int              as returns
        from job_status_log s where s.job_no = j.job_no
    ) l on true
   where j.request_date between coalesce(p_from, date '2000-01-01') and coalesce(p_to, date '2999-12-31');
end $$;

revoke execute on function rfq.current_can_report(), rfq.report_jobs(date, date) from public;
grant execute on function rfq.current_can_report(), rfq.report_jobs(date, date) to authenticated, service_role;
