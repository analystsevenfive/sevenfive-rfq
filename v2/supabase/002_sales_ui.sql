-- =============================================================================
-- 002 — รองรับหน้าแผนกขายแบบใหม่ (รันหลัง 001 ใน SQL Editor, รันซ้ำได้)
--   * view สรุปงานสำหรับแดชบอร์ด (จำนวนรายการ / ได้ราคาแล้วกี่รายการ / แบรนด์)
--   * index ค้นหาลูกค้า/สินค้าแบบพิมพ์บางส่วน
--   * จำกัดค่าสถานะที่ผู้ใช้ตั้งได้ให้ตรงกับรายการที่ใช้จริง
-- =============================================================================

create or replace view rfq.v_job_board with (security_invoker = true) as
select j.job_no, j.doc_type, j.dept, j.request_date, j.status, j.customer_code, j.customer_name,
       j.project_name, j.sales_person, j.created_by, j.owner_email, j.created_at, j.updated_at,
       j.updated_by,
       coalesce(i.item_count, 0)   as item_count,
       coalesce(i.priced_count, 0) as priced_count,
       coalesce(i.brands, '')      as brands
from rfq.jobs j
left join lateral (
  select count(*)::int as item_count,
         count(*) filter (where x.selling_price is not null)::int as priced_count,
         string_agg(distinct nullif(btrim(x.brand), ''), ', ') as brands
    from rfq.job_items x where x.job_no = j.job_no
) i on true;

grant select on rfq.v_job_board to authenticated;

-- ค้นหาแบบพิมพ์บางส่วน (ILIKE '%คำ%') ให้เร็วบนข้อมูลหลายหมื่นแถว
create extension if not exists pg_trgm with schema extensions;
create index if not exists ref_customers_name_trgm on rfq.ref_customers using gin (name extensions.gin_trgm_ops);
create index if not exists ref_customers_code_trgm on rfq.ref_customers using gin (code extensions.gin_trgm_ops);
create index if not exists ref_products_model_trgm on rfq.ref_products using gin (model_key extensions.gin_trgm_ops);
create index if not exists ref_products_name_trgm  on rfq.ref_products using gin (name extensions.gin_trgm_ops);

-- สถานะที่แผนกขายเลือกได้ (ชุดเดียวกับระบบเดิม)
create or replace function rfq.sq_statuses()
returns text[] language sql immutable as $$
  select array['เตรียมส่ง RFQ','รอราคาโรงงาน','รอ Freight','รอคำนวณราคาขาย','รออนุมัติราคาขาย',
               'แจ้งราคาขายแล้ว','ลูกค้าตอบรับ','สั่งซื้อแล้ว','ปิดงาน','ยกเลิก']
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
  update jobs set status = p_status, updated_at = now(), updated_by = v_user,
                  sheet_dirty = true, dirty_at = clock_timestamp()
   where job_no = v_job and dept = 'SALES';
  if not found then raise exception 'ไม่พบเอกสาร %', v_job; end if;
  insert into job_status_log(job_no, status, remark, updated_by)
  values (v_job, p_status, coalesce(p_remark,''), v_user)
  on conflict do nothing;
  return v_job;
end $$;

revoke execute on function rfq.sq_statuses() from public;
grant execute on function rfq.sq_statuses() to authenticated, service_role;
