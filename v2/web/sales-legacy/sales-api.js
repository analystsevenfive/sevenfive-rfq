/*******************************************************************************
 * Sales v2 — เชื่อมหน้าเว็บเดิมเข้ากับ Supabase
 *
 * หน้าเว็บเดิมเรียก google.script.run.xxx() ไฟล์นี้สร้าง google.script.run
 * ตัวแทนที่มีชื่อฟังก์ชันเดิมทุกตัว แต่ไปทำงานกับ Supabase + Apps Script bridge
 * จึงแทบไม่ต้องแก้ HTML/JS ของหน้าเดิม
 ******************************************************************************/
(function () {
  const CFG = window.APP_CONFIG;
  const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_PUBLISHABLE_KEY, {
    db: { schema: CFG.SUPABASE_SCHEMA || 'rfq' },
    auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });
  window.sb = sb;

  /* ===========================================================================
     AUTH GATE
  =========================================================================== */
  let resolveAuth;
  window.authReady = new Promise(r => { resolveAuth = r; });
  let currentUser = null;

  function showGate(html) {
    let gate = document.getElementById('authGate');
    if (!gate) {
      gate = document.createElement('div');
      gate.id = 'authGate';
      gate.style.cssText = 'position:fixed;inset:0;z-index:5000;background:#F4F6F8;display:flex;' +
        'align-items:center;justify-content:center;font-family:Sarabun,sans-serif;';
      document.body.appendChild(gate);
    }
    gate.innerHTML = `<div style="background:#fff;padding:36px 40px;border-radius:14px;max-width:420px;
      text-align:center;box-shadow:0 10px 30px rgba(0,0,0,.08);">
      <div style="font-size:20px;font-weight:700;color:#3C3733;margin-bottom:6px;">ระบบขอราคา (แผนกขาย)</div>
      ${html}</div>`;
  }
  function hideGate() { const g = document.getElementById('authGate'); if (g) g.remove(); }

  async function login() {
    await sb.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: location.origin + location.pathname,
        queryParams: CFG.GOOGLE_HOSTED_DOMAIN
          ? { hd: CFG.GOOGLE_HOSTED_DOMAIN, prompt: 'select_account' }
          : { prompt: 'select_account' }
      }
    });
  }
  async function logout() { await sb.auth.signOut(); location.reload(); }
  window.appLogin = login;
  window.appLogout = logout;

  async function initAuth() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) {
      showGate(`<p style="color:#736C65;">กรุณาเข้าสู่ระบบด้วยบัญชี Google ของบริษัท</p>
        <button onclick="appLogin()" style="margin-top:12px;background:#7A6A5A;color:#fff;border:none;
          padding:12px 28px;border-radius:8px;font-size:15px;font-family:inherit;cursor:pointer;">
          เข้าสู่ระบบด้วย Google</button>`);
      return;
    }
    const email = (session.user.email || '').toLowerCase();
    const { data: me, error } = await sb.from('app_users').select('email,display_name,dept')
      .eq('email', email).eq('active', true).maybeSingle();
    if (error || !me || !['SALES', 'ADMIN'].includes(me.dept)) {
      showGate(`<p style="color:#991B1B;">บัญชี <b>${esc(email)}</b> ยังไม่มีสิทธิ์ใช้งานระบบแผนกขาย</p>
        <p style="color:#736C65;font-size:13px;">กรุณาแจ้งผู้ดูแลระบบให้เพิ่มสิทธิ์</p>
        ${error ? `<p style="color:#736C65;font-size:12px;">(${esc(error.message || error.code || '')})</p>` : ''}
        <button onclick="appLogout()" style="margin-top:8px;background:#fff;border:1px solid #DDD6CE;
          padding:10px 22px;border-radius:8px;font-family:inherit;cursor:pointer;">เปลี่ยนบัญชี</button>`);
      return;
    }
    currentUser = me;
    hideGate();
    const userBox = document.querySelector('.topbar-user');
    if (userBox) {
      userBox.innerHTML = `<i class="ph ph-user"></i> ${esc(me.display_name || me.email)} · แผนกขาย
        <span style="opacity:.7;margin-left:8px;">(ออกจากระบบ)</span>`;
      userBox.title = 'คลิกเพื่อออกจากระบบ';
      userBox.onclick = () => { if (confirm('ออกจากระบบ?')) logout(); };
    }
    resolveAuth(me);
  }
  sb.auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT') location.reload(); });
  document.addEventListener('DOMContentLoaded', () => {
    initAuth().catch(err => showGate(`<p style="color:#991B1B;">${esc(err.message)}</p>`));
  });

  /* ===========================================================================
     HELPERS
  =========================================================================== */
  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c]));
  }
  function normJob(v) {
    return String(v ?? '').normalize('NFKC').replace(/[​-‍⁠﻿]/g, '')
      .replace(/[‐‑‒–—−]/g, '-').replace(/\s+/g, '').toUpperCase();
  }
  function must({ data, error }) {
    if (error) throw new Error(error.message || 'เกิดข้อผิดพลาดจากฐานข้อมูล');
    return data;
  }
  const numText = v => (v === null || v === undefined) ? '' : String(v);

  async function bridge(body) {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) throw new Error('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่');
    const res = await fetch(CFG.BRIDGE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },   // simple request: ไม่ต้อง CORS preflight
      body: JSON.stringify(Object.assign({ token: session.access_token }, body))
    });
    const out = await res.json();
    if (!out.ok) throw new Error(out.error || 'อัปโหลดไฟล์ไม่สำเร็จ');
    return out.data;
  }

  // อัปโหลดรูปสินค้า (data URL) และเอกสารอนุมัติ (base64) ไป Drive ผ่าน bridge
  async function uploadFiles(payload) {
    const uploaded = [];
    try {
      const items = [];
      for (const it of payload.items || []) {
        let imageUrl = it.imageFile || it.imageUrl || '';
        const m = /^data:([^;]+);base64,(.+)$/.exec(imageUrl);
        if (m) {
          const ext = (m[1].split('/')[1] || 'png').replace('jpeg', 'jpg');
          const f = await bridge({ action: 'upload', kind: 'image', name: `${it.partNo || 'item'}.${ext}`, mimeType: m[1], data: m[2] });
          uploaded.push(f.driveFileId);
          imageUrl = f.fileUrl;
        }
        const copy = Object.assign({}, it, { imageUrl });
        delete copy.imageFile;
        items.push(copy);
      }
      const attachments = [];
      for (const a of payload.approvalAttachments || []) {
        const f = await bridge({ action: 'upload', kind: 'approval', name: a.name, mimeType: a.mimeType, data: a.data });
        uploaded.push(f.driveFileId);
        attachments.push(f);
      }
      return { items, attachments, uploaded };
    } catch (err) {
      if (uploaded.length) bridge({ action: 'trash', fileIds: uploaded }).catch(() => {});
      throw err;
    }
  }

  async function saveQuote(rpcName, payload) {
    const { items, attachments, uploaded } = await uploadFiles(payload);
    const p = Object.assign({}, payload, { items, attachments });
    delete p.approvalAttachments;
    const { data, error } = await sb.rpc(rpcName, { p });
    if (error) {
      if (uploaded.length) bridge({ action: 'trash', fileIds: uploaded }).catch(() => {});
      throw new Error(error.message);
    }
    return data;
  }

  /* ===========================================================================
     API — ชื่อฟังก์ชันและรูปแบบข้อมูลตรงกับ sales_code.gs เดิม
  =========================================================================== */
  const SalesApi = {
    async getSalesNextJobNo() {
      return must(await sb.rpc('peek_next_job_no', { p_prefix: 'SQ' }));
    },

    createSalesQuoteJob(payload) { return saveQuote('create_sales_job', payload); },
    updateSalesQuoteJob(payload) { return saveQuote('update_sales_job', payload); },

    async getSalesDashboardData() {
      const rows = must(await sb.from('v_job_list')
        .select('job_no,request_date,status,customer_name,first_brand')
        .eq('doc_type', 'SQ').order('created_at', { ascending: false }).limit(1000));
      return rows.map(r => ({
        jobNo: r.job_no, type: 'SQ', date: r.request_date || '',
        status: r.status || 'เตรียมส่ง RFQ', title: 'ขอราคาเครื่อง / สินค้า / อะไหล่',
        customer: r.customer_name || '', brand: r.first_brand || ''
      }));
    },

    async getSalesJobDetail(jobNo) {
      const jn = normJob(jobNo);
      const j = must(await sb.from('jobs').select('*, job_items(*), job_attachments(*)')
        .eq('job_no', jn).maybeSingle());
      if (!j) throw new Error('ไม่พบเอกสาร ' + jn);
      const items = (j.job_items || []).sort((a, b) => a.line_no - b.line_no).map(it => ({
        lineNo: it.line_no, partNo: it.model || '', model: it.model || '', brand: it.brand || '',
        name: it.product_name || '', qty: it.qty || 0, webPrice: it.web_price || 0,
        stock: it.stock_snapshot || 0, detail: it.reference_detail || '', remark: it.item_remark || '',
        imageUrl: it.image_url || '', price: it.selling_price ?? '', sellingPrice: it.selling_price ?? '',
        leadTime: it.lead_time || '', pricingRemark: it.pricing_remark || '', priceDate: it.price_date || ''
      }));
      const first = key => (items.find(i => String(i[key] || '').trim()) || {})[key] || '';
      return {
        jobNo: j.job_no, type: j.doc_type, date: j.request_date || '', status: j.status,
        quoteFrom: j.quote_from || '', createdBy: j.created_by || '', notifier: j.created_by || '',
        salesPerson: j.sales_person || '', customerCode: j.customer_code || '',
        customer: j.customer_name || '', projectName: j.project_name || '',
        businessType: j.business_type || '', shippingAddress: j.shipping_address || '',
        paymentMethod: j.payment_method || '', shippingMethod: j.shipping_method || '',
        deliveryDate: j.delivery_date || '',
        sales24: numText(j.sales_2024), sales25: numText(j.sales_2025), sales26: numText(j.sales_2026),
        requestNote: j.request_note || '', additionalNote: j.request_note || '',
        title: 'ขอราคาเครื่อง / สินค้า / อะไหล่', brand: items.length ? items[0].brand : '',
        items,
        approvalAttachments: (j.job_attachments || []).map(a => ({
          name: a.file_name, mimeType: a.mime_type, size: Number(a.size_bytes) || 0,
          fileUrl: a.file_url, uploadedAt: a.uploaded_at, uploadedBy: a.uploaded_by
        })),
        leadTime: first('leadTime'), pricingRemark: first('pricingRemark'), priceDate: first('priceDate')
      };
    },

    async insertSalesStatusLog(jobNo, status, remark) {
      return must(await sb.rpc('set_job_status', { p_job_no: normJob(jobNo), p_status: status, p_remark: remark || '' }));
    },

    async getSalesJobComments(jobNo) {
      const rows = must(await sb.from('job_comments').select('ts,sender,dept_label,message,file_link')
        .eq('job_no', normJob(jobNo)).order('ts'));
      return rows.map(r => ({ time: r.ts, sender: r.sender || '-', dept: r.dept_label || 'แผนกขาย',
        message: r.message, fileLink: r.file_link }));
    },

    async addSalesJobComment(data) {
      return must(await sb.rpc('add_job_comment', {
        p_job_no: normJob(data && data.jobNo), p_message: (data && data.message) || '',
        p_dept_label: (data && data.dept) || 'แผนกขาย', p_file_link: (data && data.fileLink) || ''
      }));
    },

    async getSalesCustomerFullData(code) {
      const key = String(code || '').trim();
      if (!key) return null;
      const c = must(await sb.from('ref_customers').select('*').eq('code', key).maybeSingle());
      if (!c || !c.name) return null;
      return { name: c.name, address: c.address || '', businessType: c.business_type || '',
        projectName: c.project_name || '', y2024: c.sales_2024 || 0, y2025: c.sales_2025 || 0, y2026: c.sales_2026 || 0 };
    },

    async getSalesProductByModel(model) {
      const key = String(model || '').trim().toLowerCase();
      if (!key) return null;
      const p = must(await sb.from('ref_products').select('*').eq('model_key', key).maybeSingle());
      if (!p) return null;
      return { name: p.name || '', price: p.price || 0, brand: p.brand || '', stock: p.stock || 0 };
    }
  };

  /* ===========================================================================
     google.script.run ตัวแทน
  =========================================================================== */
  function runner(onOk, onFail) {
    return new Proxy({}, {
      get(_, prop) {
        if (prop === 'withSuccessHandler') return fn => runner(fn, onFail);
        if (prop === 'withFailureHandler') return fn => runner(onOk, fn);
        if (prop === 'withUserObject') return () => runner(onOk, onFail);
        return (...args) => {
          const impl = SalesApi[prop];
          window.authReady
            .then(() => {
              if (!impl) throw new Error('ไม่พบฟังก์ชัน ' + String(prop));
              return impl(...args);
            })
            .then(result => { if (onOk) onOk(result); })
            .catch(e => {
              const err = e instanceof Error ? e : new Error(String(e && e.message || e));
              console.error(prop, err);
              if (onFail) onFail(err);
              else if (window.showToast) window.showToast(err.message, 'error');
            });
        };
      }
    });
  }
  window.google = { script: { run: runner(null, null) } };
})();
