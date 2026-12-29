import type { ReceiptMethod } from "../types/cashReceipt";
import type { CashSale, CashSaleItem, SalePaymentMethod } from "../types/cashSale";

import { formatCurrency } from "./currency";

export const METHOD_LABELS: Record<SalePaymentMethod, string> = {
  dinheiro: "Dinheiro",
  pix: "Pix",
  debito: "Cartão de débito",
  credito: "Cartão de crédito",
  crediario: "Crediário"
};

/** Formas de receber um crediário, na ordem dos relatórios */
export const RECEIPT_METHODS: ReceiptMethod[] = ["dinheiro", "pix", "debito", "credito"];

/** Nome da forma nos fechamentos e relatórios, para não confundir com venda */
export const RECEIPT_LABELS: Record<ReceiptMethod, string> = {
  dinheiro: "Rec. crediário dinheiro",
  pix: "Rec. crediário Pix",
  debito: "Rec. crediário débito",
  credito: "Rec. crediário crédito"
};

export const toCents = (value: number) => Math.round(value * 100);

/** Divide em parcelas, em centavos: o que sobra fica na 1ª (igual ao banco de dados). */
export function splitCents(total: number, count: number) {
  const each = Math.floor(total / count);
  return Array.from({ length: count }, (_, index) => (index === 0 ? total - each * (count - 1) : each));
}

/**
 * Parcelas do crediário: "fixed" são as primeiras, já definidas à mão.
 * O que falta para o total é dividido entre as de baixo.
 */
export function parcelCents(total: number, count: number, fixed: number[]) {
  const kept = fixed.slice(0, count - 1);
  const rest = total - kept.reduce((sum, value) => sum + value, 0);
  return [...kept, ...splitCents(rest, count - kept.length)];
}

export function installmentLabel(total: number, count: number) {
  const [first, second] = splitCents(total, count);

  if (count === 1) {
    return `1x de ${formatCurrency(first / 100)}`;
  }

  return first === second
    ? `${count}x de ${formatCurrency(first / 100)}`
    : `1x de ${formatCurrency(first / 100)} + ${count - 1}x de ${formatCurrency(second / 100)}`;
}

/** Ex.: "Dinheiro", "Cartão de crédito Visa em 3x" */
export function paymentLabel(payment: { method: SalePaymentMethod; brand: string | null; installments: number }) {
  return METHOD_LABELS[payment.method]
    + (payment.brand ? ` ${payment.brand}` : "")
    + (payment.installments > 1 ? ` em ${payment.installments}x` : "");
}

/**
 * Parte do desconto da venda que cabe a um serviço (vai na nota dele).
 * Mesma conta do banco (service_invoice_sale_rules): a soma fecha com o desconto.
 */
export function saleItemDiscount(sale: CashSale, item: CashSaleItem) {
  const before = sale.items
    .filter(other => other.position < item.position)
    .reduce((sum, other) => sum + toCents(other.total), 0);
  const share = (cents: number) => Math.round((toCents(sale.discount) * cents) / toCents(sale.subtotal));

  return (share(before + toCents(item.total)) - share(before)) / 100;
}

/** O crediário nunca pode ficar no nome de "Consumidor final". */
export function isFinalConsumer(name: string) {
  return name.trim().toLowerCase().startsWith("consumidor final");
}
