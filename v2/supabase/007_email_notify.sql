-- =============================================================================
-- 007 — แจ้งเตือนทางอีเมล (รันหลัง 001–006 · รันซ้ำได้)
--
-- ใช้ข้อมูลกระดิ่งเดิม (rfq.inbox): bridge ส่งอีเมลสรุปรายการที่ "ยังไม่ได้อ่านบนเว็บ"
-- คนละไม่เกินหนึ่งฉบับต่อรอบ (ตั้งค่า EMAIL_DIGEST = on ใน Script Properties)
-- ผู้ใช้ปิด/เปิดรับอีเมลเองได้จากกระดิ่ง
-- =============================================================================

alter table rfq.app_users add column if not exists email_notify boolean not null default true;
alter table rfq.inbox     add column if not exists emailed_at   timestamptz;

-- ของเก่าทั้งหมดถือว่าส่งแล้ว (เปิดใช้ครั้งแรกจะไม่ส่งย้อนหลัง)
do $$
begin
  if not exists (select 1 from rfq.inbox where emailed_at is not null) then
    update rfq.inbox set emailed_at = now() where emailed_at is null;
  end if;
end $$;

create index if not exists inbox_pending_email_idx on rfq.inbox (created_at)
  where emailed_at is null and read_at is null;

create or replace function rfq.get_email_notify()
returns boolean language sql stable security definer set search_path = rfq as $$
  select coalesce((select email_notify from app_users where email = current_email()), false)
$$;

create or replace function rfq.set_email_notify(p_on boolean)
returns boolean language plpgsql security definer set search_path = rfq as $$
begin
  update app_users set email_notify = coalesce(p_on, true) where email = current_email();
  if not found then raise exception 'ไม่พบบัญชีผู้ใช้'; end if;
  return coalesce(p_on, true);
end $$;

revoke execute on function rfq.get_email_notify(), rfq.set_email_notify(boolean) from public;
grant execute on function rfq.get_email_notify(), rfq.set_email_notify(boolean) to authenticated, service_role;
