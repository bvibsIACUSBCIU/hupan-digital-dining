/* v77 报价引擎（Agent A）：服务端整数 fils 唯一计算口径。
   订单金额快照字段：subtotal_fils / discount_fils / fee_fils / vat_fils /
   vat_rate_bps / service_charge_fils(=0，本店不收服务费) / total_fils /
   pricing_version。旧单 pricing_version='legacy' 且 vat_fils=0，金额不变。
   VAT 规则（餐厅 2026-12-30 确认）：菜单价不含税，结账另加 5% VAT，不收服务费。
   v78 启用（Beta 2026-12-31 拍板）：vatEnabled 默认 true，税率 500bps(5%)；
   随启用一并生效的口径（A 实现默认，门店如需调整经设置改配置）：
   - 税基 = 商品小计 - 优惠（配送费不计税）；
   - 舍入为四舍五入（half-up）。
   关闭通道保留：老板/店长（settings 权限）可经 POST /api/operations/pricing
   关闭或改税率；已存 commerce_settings 的库以存量配置为准，不被默认值覆盖。
   fxAutoConvert 恒 false：外币只登记原币，汇率未定不自动换算。 */
export const PRICING_VERSION = 'v77.1';
export const defaultPricing = {
  vatEnabled: true,
  vatRateBps: 500,
  fxAutoConvert: false,
  drivers: []
};
const bps = v => Number.isSafeInteger(v) && v >= 0 && v <= 2000 ? v : null;
const str = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';

export function sanitizePricing(x, base = defaultPricing) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const out = { ...base };
  if (x.vatEnabled !== undefined) {
    if (typeof x.vatEnabled !== 'boolean') return null;
    out.vatEnabled = x.vatEnabled;
  }
  if (x.vatRateBps !== undefined) {
    const r = bps(x.vatRateBps);
    if (r === null) return null;
    out.vatRateBps = r;
  }
  /* 汇率未定：拒绝开启自动换算，避免凭猜测折算实收。 */
  if (x.fxAutoConvert === true) return null;
  if (x.drivers !== undefined) {
    if (!Array.isArray(x.drivers) || x.drivers.length > 10) return null;
    const seen = new Set(), drivers = [];
    for (const d of x.drivers) {
      const name = str(d?.name, 40), phone = str(d?.phone, 40);
      if (!name || seen.has(name)) return null;
      seen.add(name);
      drivers.push({ id: str(d?.id, 40) || 'driver-' + drivers.length, name, phone, active: d?.active !== false });
    }
    out.drivers = drivers;
  }
  return out;
}

export async function pricingConfig(e) {
  try {
    const r = await e.DB.prepare('SELECT body FROM commerce_settings WHERE id=1').first();
    if (r) {
      const parsed = sanitizePricing(JSON.parse(r.body), defaultPricing);
      if (parsed) return parsed;
    }
  } catch {}
  return { ...defaultPricing };
}

export async function savePricingConfig(e, cfg) {
  await e.DB.prepare('INSERT INTO commerce_settings(id,body,updated_at) VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,updated_at=excluded.updated_at')
    .bind(JSON.stringify(cfg), Date.now()).run();
  return cfg;
}

/* 纯函数：给定小计/优惠/配送费与配置，产出完整金额快照。整数 fils 运算。 */
export function computeTotals({ subtotalFils, discountFils = 0, feeFils = 0 }, cfg = defaultPricing) {
  const subtotal_fils = subtotalFils, discount_fils = discountFils, fee_fils = feeFils;
  const vat_rate_bps = cfg.vatEnabled ? cfg.vatRateBps : 0;
  const base = subtotal_fils - discount_fils;
  const vat_fils = vat_rate_bps ? Math.floor((base * vat_rate_bps + 5000) / 10000) : 0;
  return {
    subtotal_fils, discount_fils, fee_fils, vat_fils, vat_rate_bps,
    service_charge_fils: 0,
    total_fils: subtotal_fils - discount_fils + fee_fils + vat_fils,
    pricing_version: PRICING_VERSION
  };
}

/* 改配送费时按订单自身快照税率重算总额：VAT 税基不含配送费，故 vat_fils 不变。 */
export function retotalWithFee(order, feeFils) {
  const vat_fils = Number(order.vat_fils) || 0;
  return { fee_fils: feeFils, vat_fils, total_fils: order.subtotal_fils - (Number(order.discount_fils) || 0) + feeFils + vat_fils };
}

export const PLATFORM_SOURCES = ['talabat', 'deliveroo', 'keeta'];
export const MANUAL_SOURCES = ['ipad', 'web', 'telegram', 'whatsapp', 'wechat', 'phone', 'walk_in', ...PLATFORM_SOURCES];
export const isPlatformSource = s => PLATFORM_SOURCES.includes(s);
