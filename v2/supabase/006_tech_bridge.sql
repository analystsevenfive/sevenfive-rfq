-- =============================================================================
-- 006 — เฟส 3: เชื่อมชีตเดิมของแผนกช่าง (MASTER_JOB) กับระบบใหม่ (รันหลัง 001–005 · รันซ้ำได้)
--
-- bridge (Apps Script) เรียกด้วย secret key เท่านั้น:
--   bridge_import_tech_jobs : งาน QT/RP ที่เปิดจากแอปเดิมของช่าง → นำเข้าระบบใหม่ (ไม่ทับงานที่มีแล้ว)
--   เลขงานบนเว็บจะต่อจากเลขล่าสุดที่นำเข้าเสมอ (sync_counters_from_jobs)
-- สถานะ/ประวัติสถานะใช้ bridge_apply_status / bridge_ingest_events ตัวเดิม
-- =============================================================================

-- p = [{ job:{jobNo, type, date, status, customer, province, machineBrand, machineModel, serialNo, warranty,
--             createdBy, linkedJob, bkrmNo, purchaseDate, invoiceNo, errorCode, symptom, cause, factoryQuestion,
--             quoteFrom, salesPerson, customerCode, projectName, businessType, shippingAddress, paymentMethod,
--             shippingMethod, deliveryDate, sales2024..2026, techReason, additionalNote, updatedAt},
--        items:[{lineNo, model, name, qty, webPrice, remark, brand}] }]
create or replace function rfq.bridge_import_tech_jobs(p jsonb)
returns int language plpgsql security definer set search_path = rfq as $$
declare r jsonb; j jsonb; v_type text; v_job text; n int := 0;
begin
  for r in select * from jsonb_array_elements(p) loop
    j := r->'job';
    v_job := upper(btrim(coalesce(j->>'jobNo', '')));
    v_type := split_part(v_job, '-', 1);
    if v_job !~ '^(QT|RP)-\d{4}-\d{4}$' then continue; end if;
    if exists (select 1 from jobs where job_no = v_job) then continue; end if;

    insert into jobs(job_no, doc_type, dept, request_date, status, customer_name, customer_code, province,
                     machine_brand, machine_model, serial_no, warranty, created_by, linked_job, bkrm_no,
                     purchase_date, invoice_no, error_code, symptom, cause, factory_question, quote_from,
                     sales_person, project_name, business_type, shipping_address, payment_method,
                     shipping_method, delivery_date, sales_2024, sales_2025, sales_2026, tech_reason,
                     request_note, created_at, updated_at, updated_by,
                     sheet_dirty, items_dirty, sheet_synced_at)
    values (v_job, v_type, 'TECH', coalesce(to_date_or_null(j->>'date'), current_date),
            coalesce(nullif(btrim(j->>'status'), ''), case v_type when 'QT' then 'เตรียมส่ง RFQ' else 'เปิดงาน' end),
            nullif(btrim(j->>'customer'), ''), nullif(btrim(j->>'customerCode'), ''), nullif(btrim(j->>'province'), ''),
            nullif(btrim(j->>'machineBrand'), ''), nullif(btrim(j->>'machineModel'), ''),
            nullif(btrim(j->>'serialNo'), ''), nullif(btrim(j->>'warranty'), ''),
            nullif(btrim(j->>'createdBy'), ''),
            case when v_type = 'QT' and upper(btrim(coalesce(j->>'linkedJob',''))) ~ '^RP-\d{4}-\d{4}$'
                 then upper(btrim(j->>'linkedJob')) end,
            nullif(btrim(j->>'bkrmNo'), ''), to_date_or_null(j->>'purchaseDate'),
            nullif(btrim(j->>'invoiceNo'), ''), nullif(btrim(j->>'errorCode'), ''),
            nullif(btrim(j->>'symptom'), ''), nullif(btrim(j->>'cause'), ''),
            nullif(btrim(j->>'factoryQuestion'), ''),
            nullif(btrim(j->>'quoteFrom'), ''), nullif(btrim(j->>'salesPerson'), ''),
            nullif(btrim(j->>'projectName'), ''), nullif(btrim(j->>'businessType'), ''),
            nullif(btrim(j->>'shippingAddress'), ''), nullif(btrim(j->>'paymentMethod'), ''),
            nullif(btrim(j->>'shippingMethod'), ''), to_date_or_null(j->>'deliveryDate'),
            to_num(j->>'sales2024'), to_num(j->>'sales2025'), to_num(j->>'sales2026'),
            nullif(btrim(j->>'techReason'), ''), nullif(btrim(j->>'additionalNote'), ''),
            coalesce((j->>'createdAt')::timestamptz, (to_date_or_null(j->>'date'))::timestamptz, now()),
            coalesce((j->>'updatedAt')::timestamptz, now()), coalesce(j->>'updatedBy', 'sheet'),
            false, false, now());

    if v_type = 'QT' then
      insert into job_items(job_no, line_no, model, brand, product_name, qty, web_price, item_remark)
      select v_job, (it->>'lineNo')::int, nullif(btrim(it->>'model'), ''), nullif(btrim(it->>'brand'), ''),
             nullif(btrim(it->>'name'), ''), coalesce(to_num(it->>'qty'), 0), coalesce(to_num(it->>'webPrice'), 0),
             nullif(btrim(it->>'remark'), '')
        from jsonb_array_elements(coalesce(r->'items', '[]')) it
      on conflict (job_no, line_no) do nothing;
    end if;
    n := n + 1;
  end loop;
  perform sync_counters_from_jobs();
  return n;
end $$;

revoke execute on function rfq.bridge_import_tech_jobs(jsonb) from public, authenticated;
grant execute on function rfq.bridge_import_tech_jobs(jsonb) to service_role;
