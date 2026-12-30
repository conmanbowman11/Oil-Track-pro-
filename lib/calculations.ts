import type {
  ServicePartSnapshot,
  OilUsedSnapshot,
  WorkOrderFees,
} from '@/types/database';

// ─── Money rounding (avoid floating-point weirdness) ───
export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// ─── Calculate work order totals ───
// Tax applies ONLY to parts + oil (per CA farm tax rules).
// Labor, travel, env fee, supplies are NOT taxed.
export interface WorkOrderTotals {
  subtotal_parts_oil: number;
  subtotal_fees: number;
  tax_amount: number;
  total_retail: number;
  total_cost: number;
  profit: number;
  profit_margin_percent: number | null;
}

export function calculateWorkOrderTotals(args: {
  parts: ServicePartSnapshot[];
  oil: OilUsedSnapshot | null;
  fees: WorkOrderFees;
  tax_rate_percent: number;
}): WorkOrderTotals {
  const { parts, oil, fees, tax_rate_percent } = args;

  // Taxable portion: parts + oil
  const parts_retail = parts.reduce((sum, p) => sum + p.line_total_retail, 0);
  const parts_cost = parts.reduce((sum, p) => sum + p.line_total_cost, 0);
  const oil_retail = oil?.total_retail ?? 0;
  const oil_cost = oil?.total_cost ?? 0;
  const subtotal_parts_oil = round2(parts_retail + oil_retail);

  // Non-taxable: labor, travel, env fee, supplies, oil sample, other
  const subtotal_fees = round2(
    fees.labor +
      fees.environmental_fee +
      fees.travel_charge +
      fees.service_supplies +
      fees.oil_sample_fee +
      fees.other
  );

  // Tax on parts + oil only
  const tax_amount = round2(subtotal_parts_oil * (tax_rate_percent / 100));

  const total_retail = round2(subtotal_parts_oil + subtotal_fees + tax_amount);
  const total_cost = round2(parts_cost + oil_cost);
  const profit = round2(total_retail - total_cost);
  // Percent of cost. With no cost there is no meaningful percent, so save
  // null (never Infinity or NaN).
  const margin = total_cost > 0 ? round2((profit / total_cost) * 100) : null;
  const profit_margin_percent = Number.isFinite(margin) ? margin : null;

  return {
    subtotal_parts_oil,
    subtotal_fees,
    tax_amount,
    total_retail,
    total_cost,
    profit,
    profit_margin_percent,
  };
}

// ─── Line total recalculation for a single part ───
// The price charged is sell_price (retail minus the customer's discount).
// Old work-order lines saved before discount pricing have no sell_price;
// they keep charging retail_price exactly as before.
export function recalculatePartLine(
  part: ServicePartSnapshot
): ServicePartSnapshot {
  return {
    ...part,
    line_total_retail: round2(partChargePrice(part) * part.qty),
    line_total_cost: round2(part.cost * part.qty),
  };
}

// Price actually charged per unit for a work-order part line
export function partChargePrice(part: ServicePartSnapshot): number {
  return part.sell_price != null ? Number(part.sell_price) : Number(part.retail_price) || 0;
}

// ─── Oil total recalculation ───
export function recalculateOilTotals(oil: OilUsedSnapshot): OilUsedSnapshot {
  return {
    ...oil,
    total_retail: round2(oil.retail_per_gallon * oil.gallons),
    total_cost: round2(oil.cost_per_gallon * oil.gallons),
  };
}

// ─── Format money for display ───
export function formatMoney(n: number): string {
  return `$${n.toFixed(2)}`;
}

// ─── Format profit margin for display ───
// Work orders with no cost have no margin percent.
export function formatMargin(pct: number | null | undefined): string {
  return pct != null && Number.isFinite(pct) ? `${pct.toFixed(1)}% margin` : 'no cost, margin n/a';
}

// ─── Format invoice number ───
export function formatInvoiceNumber(n: number): string {
  return `INV-${n}`;
}

// =============================================
// DISCOUNT PRICING
// sell price = retail × (1 − customer discount % / 100), rounded to the cent
// Applies to every catalog part (filters and lab/testing items) on work
// orders and filter orders. Oil, labor and fees are never discounted.
// =============================================
export function discountedPrice(retail: number, discountPct: number): number {
  return round2((Number(retail) || 0) * (1 - (Number(discountPct) || 0) / 100));
}

// Discount % to use for a part: 0 when the part is marked "No discount"
// (e.g. John Deere parts resold at cost), otherwise the customer's discount.
// Every place that prices a part from a customer/standard discount uses this.
export function partDiscountPct(part: { no_discount?: boolean | null } | null | undefined, customerDiscountPct: number): number {
  return part?.no_discount ? 0 : Number(customerDiscountPct) || 0;
}

// =============================================
// CROSS REFERENCE: which brand is cheapest?
// Compares what you pay (cost). If fewer than two of the parts have a
// cost entered, compares retail instead. Returns null when there is
// nothing to compare (fewer than two priced parts).
// =============================================
export interface CheapestResult {
  by: 'cost' | 'retail';
  min: number; // lowest price
  max: number; // highest price
}

export function xrefCheapest(rows: { cost?: number | null; retail_price?: number | null }[]): CheapestResult | null {
  const costs = rows.map(r => Number(r.cost) || 0).filter(v => v > 0);
  if (costs.length >= 2) return { by: 'cost', min: Math.min(...costs), max: Math.max(...costs) };
  const retails = rows.map(r => Number(r.retail_price) || 0).filter(v => v > 0);
  if (retails.length >= 2) return { by: 'retail', min: Math.min(...retails), max: Math.max(...retails) };
  return null;
}

// The price xrefCheapest compared for one part (0 = not priced).
export function xrefPriceOf(row: { cost?: number | null; retail_price?: number | null }, by: 'cost' | 'retail'): number {
  return by === 'cost' ? Number(row.cost) || 0 : Number(row.retail_price) || 0;
}

// Discount shown on a line: worked out from retail vs. the price charged,
// so a hand-changed price still shows the real discount.
export function effectiveDiscountPct(retail: number, price: number): number | null {
  if (!retail || retail <= 0) return null;
  return Math.round((1 - price / retail) * 1000) / 10;
}
export function formatPct(n: number | null): string {
  if (n == null) return '—';
  return `${Number.isInteger(n) ? n : n.toFixed(1)}%`;
}

// Total saved off retail on discounted work-order part lines
// (no-discount lines, saved with discount_pct 0, add nothing)
export function workOrderPartsSavings(parts: ServicePartSnapshot[]): number {
  return round2(parts
    .filter(p => p.sell_price != null && !p.no_discount && (Number(p.discount_pct) || 0) > 0)
    .reduce((s, p) => s + (Number(p.retail_price) - Number(p.sell_price)) * (Number(p.qty) || 0), 0));
}
// True when any part line on this work order was priced with a discount
// (old work orders print exactly as before)
export function workOrderHasDiscountLines(parts: ServicePartSnapshot[]): boolean {
  return parts.some(p => p.sell_price != null);
}

export interface FilterOrderTotals {
  item_count: number;
  subtotal: number;
  tax_amount: number;
  total: number;
  total_cost: number;
  profit: number;
  savings: number;
}

// Tax applies to every filter line (filters are parts) at the order's own tax rate.
export function calculateFilterOrderTotals(
  items: { quantity: number; unit_price: number; unit_cost: number; retail_price?: number; discount_pct?: number }[],
  tax_rate_percent: number
): FilterOrderTotals {
  const subtotal = round2(items.reduce((s, i) => s + (Number(i.quantity) || 0) * (Number(i.unit_price) || 0), 0));
  const total_cost = round2(items.reduce((s, i) => s + (Number(i.quantity) || 0) * (Number(i.unit_cost) || 0), 0));
  const tax_amount = round2(subtotal * ((Number(tax_rate_percent) || 0) / 100));
  const total = round2(subtotal + tax_amount);
  const savings = round2(items
    // only discounted lines count; no-discount lines are saved with discount_pct 0
    .filter(i => Number(i.retail_price) > 0 && (Number(i.discount_pct) || 0) > 0)
    .reduce((s, i) => s + (Number(i.retail_price) - Number(i.unit_price)) * (Number(i.quantity) || 0), 0));
  return {
    item_count: items.reduce((s, i) => s + (Number(i.quantity) || 0), 0),
    subtotal, tax_amount, total, total_cost,
    profit: round2(subtotal - total_cost),
    savings,
  };
}
