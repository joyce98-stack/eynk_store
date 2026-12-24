/**
 * All monetary values are whole Kenyan Shillings stored as integers.
 * Never trust prices sent by the browser — only database prices are used at order time.
 */

export function effectiveUnitPrice(price: number, salePrice: number | null | undefined): number {
  if (
    salePrice !== null &&
    salePrice !== undefined &&
    Number.isFinite(salePrice) &&
    salePrice > 0 &&
    salePrice < price
  ) {
    return Math.round(salePrice);
  }
  return Math.round(price);
}

export function computeDeliveryFee(options: {
  itemsSubtotal: number;
  zoneFee: number;
  zoneFreeAbove?: number | null;
  storeFreeAbove?: number | null;
}): number {
  const threshold =
    options.zoneFreeAbove !== null && options.zoneFreeAbove !== undefined && options.zoneFreeAbove > 0
      ? options.zoneFreeAbove
      : options.storeFreeAbove !== null &&
          options.storeFreeAbove !== undefined &&
          options.storeFreeAbove > 0
        ? options.storeFreeAbove
        : null;
  if (threshold !== null && options.itemsSubtotal >= threshold) return 0;
  return Math.max(0, Math.round(options.zoneFee || 0));
}

export type BulkMode = "percent" | "fixed";

export function applyBulkAmount(
  current: number,
  mode: BulkMode,
  amount: number,
  field: "price" | "salePrice" = "price"
): number {
  let next: number;
  if (mode === "percent") {
    next = Math.round((current * (100 + amount)) / 100);
  } else {
    next = Math.round(current + amount);
  }
  // Prevent nonsensical prices
  if (field === "price" && next < 1) next = 1;
  if (field === "salePrice" && next < 0) next = 0;
  return next;
}

export function calculateTotals(
  lines: { unitPrice: number; quantity: number }[],
  deliveryFee: number
) {
  const itemsSubtotal = lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0);
  const total = itemsSubtotal + deliveryFee;
  return { itemsSubtotal, deliveryFee, total };
}

/** Deposit in whole shillings, rounded up so the balance never exceeds the deposit share. */
export function computeDeposit(total: number, percent: number): number {
  const share = Math.min(100, Math.max(0, Math.round(percent || 0)));
  return Math.min(total, Math.ceil((total * share) / 100));
}

export interface OrderMoney {
  total: number;
  depositAmount: number;
  amountPaid: number;
}

/** What is still owed. The deposit always comes first, then the balance. */
export function moneyDue(order: OrderMoney) {
  const depositDue = Math.max(0, order.depositAmount - order.amountPaid);
  const balanceDue = Math.max(0, order.total - order.amountPaid);
  return {
    depositDue,
    balanceDue,
    dueNow: depositDue > 0 ? depositDue : balanceDue,
    purpose: depositDue > 0 ? ("deposit" as const) : ("balance" as const),
    overpaid: Math.max(0, order.amountPaid - order.total),
  };
}

export function paymentStatusFor(order: Omit<OrderMoney, "amountPaid">, amountPaid: number, waiting: boolean) {
  if (amountPaid >= order.total) return "paid";
  if (order.depositAmount > 0 && amountPaid >= order.depositAmount) return "deposit_paid";
  if (waiting) return "pending";
  return amountPaid > 0 ? "part_paid" : "unpaid";
}
