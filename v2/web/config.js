// ค่าตั้งค่าหน้าเว็บ — ค่าทั้งหมดในไฟล์นี้เปิดเผยได้ (publishable) ห้ามใส่ secret key
window.APP_CONFIG = {
  // Supabase > Project Settings > API
  SUPABASE_URL: 'https://nznzayuznqcfvvwydthk.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_dCNkbi8RiW4MTTT2RFLvaQ_ssRzW3xb',   // หรือ anon key แบบเก่า
  SUPABASE_SCHEMA: 'rfq',                           // schema ของระบบนี้ (แยกจากแอปอื่นในโปรเจกต์เดียวกัน)

  // URL ของ Apps Script bridge (Deploy > Web app) ลงท้ายด้วย /exec
  BRIDGE_URL: 'https://script.google.com/macros/s/AKfycbyOd_vGhIqQq9l0P5kT7Q-Vu5vj1kDc0czNy024cIRVPaVMUi0yiA_DMIbDq10oaBXU/exec',

  // จำกัดหน้าเลือกบัญชี Google ให้แสดงเฉพาะโดเมนนี้ ('' = ไม่จำกัด เช่น ใช้ @gmail.com)
  // สิทธิ์จริงตรวจจากตาราง rfq.app_users เสมอ ค่านี้แค่กรองหน้าเลือกบัญชี
  GOOGLE_HOSTED_DOMAIN: ''
};
