/*******************************************************************************
 * สูตรต้นทุนถึงคลัง — ต้องตรงกับ rfq.costing_lines() ใน 003_inter_cost.sql
 *   ราคาสินค้า(บาท) = NET FC × จำนวน × อัตรา
 *   ค่าขนส่งรวม     = Inland + Freight + Other (แปลงเป็นบาท) + Local + ค่าลัง
 *   เฉลี่ยค่าขนส่งตามสัดส่วนมูลค่าสินค้า
 *   อากร            = (สินค้า + ค่าขนส่งเฉลี่ย) × (Form% ถ้ามี ไม่งั้น Duty%)
 *   รายการที่ "ขอไม่ได้" ไม่นำมาคิด
 ******************************************************************************/
export const num = v => {
  if (v === null || v === undefined || v === '') return null;
  const x = Number(String(v).replace(/[,\s]/g, ''));
  return Number.isFinite(x) ? x : null;
};
const r2 = x => Math.round(x * 100) / 100;

export function netFc(it) {
  const p = num(it.price_list);
  if (p === null) return null;
  let n = p;
  for (const k of ['d1', 'd2', 'd3', 'd4', 'd5']) n *= 1 - (num(it[k]) || 0) / 100;
  return Math.round(n * 10000) / 10000;
}

/**
 * @param lines  [{line_no, qty, currency, price_list, d1..d5, confirm, duty_pct, form_pct}]
 * @param ship   {inland, inland_cur, freight, freight_cur, other, other_cur, local_thb, crate_thb}
 * @param rates  {EUR: 38.2, ...}  (บาทต่อ 1 หน่วย)
 */
export function landed(lines, ship, rates) {
  const rate = c => (c in rates ? Number(rates[c]) : null);
  const missing = new Set();
  const rows = lines.map(it => {
    const net = netFc(it);
    const r = rate(it.currency);
    if (net !== null && r === null) missing.add(it.currency);
    const fob = it.confirm === 'ขอไม่ได้' || net === null ? 0 : net * (num(it.qty) || 0) * (r || 0);
    const duty = num(it.form_pct) ?? num(it.duty_pct) ?? 0;
    return { line_no: it.line_no, qty: num(it.qty) || 0, net, fob, duty };
  });
  const part = (v, c) => {
    const x = num(v) || 0;
    if (x !== 0 && rate(c) === null) missing.add(c);
    return x * (rate(c) || 0);
  };
  const shipT = part(ship.inland, ship.inland_cur) + part(ship.freight, ship.freight_cur) +
    part(ship.other, ship.other_cur) + (num(ship.local_thb) || 0) + (num(ship.crate_thb) || 0);
  const total = rows.reduce((a, x) => a + x.fob, 0);
  const out = rows.map(x => {
    const alloc = total ? shipT * x.fob / total : 0;
    const landedThb = (x.fob + alloc) * (1 + x.duty / 100);
    return { line_no: x.line_no, net: x.net, fob: r2(x.fob), ship: r2(alloc), duty: r2((x.fob + alloc) * x.duty / 100),
      landed: r2(landedThb), unit: x.fob > 0 && x.qty > 0 ? r2(landedThb / x.qty) : null };
  });
  return { rows: out, shipTotal: r2(shipT), total: r2(out.reduce((a, x) => a + x.landed, 0)), missing: [...missing] };
}

// ราคาขายจาก margin (ปัดขึ้นเป็นจำนวนเต็มบาท) และ margin จากราคาขาย
export const sellFromMargin = (unit, m) => (unit && num(m) !== null) ? Math.ceil(unit * (1 + num(m) / 100)) : null;
export const marginFromSell = (unit, s) => (unit && num(s)) ? Math.round((num(s) / unit - 1) * 10000) / 100 : null;
