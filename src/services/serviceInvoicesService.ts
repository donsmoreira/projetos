import { FunctionsHttpError } from "@supabase/supabase-js";

import { supabase } from "./supabase";
import { translateCompanyError } from "./companyService";
import { fetchAll } from "./fetchAll";

import type { InvoiceSale, ServiceInvoice, ServiceInvoiceFormData, ServiceInvoiceStatus } from "../types/serviceInvoice";
import { TAX_NUMBER_COLUMNS, taxFieldsToDb } from "../utils/serviceTax";

const NUMBER_FIELDS = [
  "amount", "unconditional_discount", "deductions",
  ...TAX_NUMBER_COLUMNS, "installments", "card_interest_rate", "card_interest_amount",
  "tax_base", "iss_amount", "pis_amount", "cofins_amount", "csll_amount",
  "irrf_amount", "inss_amount", "net_amount"
];

function normalizeSale(value: unknown): InvoiceSale | null {
  const sale = value as { number: number; cash_sale_payments: InvoiceSale["payments"] | null } | null | undefined;

  return sale
    ? {
        number: sale.number,
        payments: (sale.cash_sale_payments ?? [])
          .map(payment => ({ ...payment, amount: Number(payment.amount) }))
          .sort((a, b) => a.position - b.position)
      }
    : null;
}

function normalize(row: Record<string, unknown>): ServiceInvoice {
  const { cash_sales: sale, ...invoice } = row;
  const result: Record<string, unknown> = { ...invoice, sale: normalizeSale(sale) };

  for (const key of NUMBER_FIELDS) {
    result[key] = Number(row[key] ?? 0);
  }

  result.iss_rate = row.iss_rate == null ? null : Number(row.iss_rate);

  return result as unknown as ServiceInvoice;
}

function toDb(form: ServiceInvoiceFormData) {
  const digits = (value: string) => value.replace(/\D/g, "");

  return {
    issue_date: form.issueDate,
    competence_date: form.competenceDate,
    client_id: form.clientId,
    provider_id: form.providerId || null,
    service_city: form.serviceCity || null,
    service_state: form.serviceState || null,
    service_city_code: form.serviceCityCode || null,
    service_id: form.serviceId || null,
    service_code: form.serviceCode.trim(),
    national_tax_code: digits(form.nationalTaxCode),
    municipal_tax_code: digits(form.municipalTaxCode) || null,
    nbs_code: digits(form.nbsCode) || null,
    description: form.description.trim(),
    amount: Number(form.amount || 0),
    unconditional_discount: Number(form.unconditionalDiscount || 0),
    deductions: Number(form.deductions || 0),
    iss_taxation: form.issTaxation,
    iss_rate: form.issRate,
    iss_withheld: form.issTaxation === "tributavel" && form.issWithheld,
    ...taxFieldsToDb(form),
    payment_term: form.paymentTerm,
    payment_method: form.paymentMethod,
    payment_account_id: form.paymentAccountId || null,
    card_machine_id: form.cardMachineId || null,
    card_brand: form.cardBrand || null,
    installments: form.paymentTerm === "a_vista" ? 1 : Math.max(1, Math.floor(Number(form.installments) || 1)),
    first_due_date: form.paymentMethod === "crediario" && form.firstDueDate ? form.firstDueDate : null,
    card_interest_mode: form.paymentMethod === "credito" ? form.cardInterestMode : "sem_juros",
    card_interest_rate: form.paymentMethod === "credito" ? Math.round(Number(form.cardInterestRate || 0) * 1000) / 1000 : 0,
    notes: form.notes.trim() || null
  };
}

const SELECT = `*, clients (id, name),
  cash_sales!sale_id (number, cash_sale_payments (id, position, method, amount, card_brand, installments, parcels))`;

export async function listServiceInvoices(from: string, to: string): Promise<ServiceInvoice[]> {
  const rows = await fetchAll<Record<string, unknown>>((start, end) => supabase
    .from("service_invoices")
    .select(SELECT)
    .gte("issue_date", from)
    .lte("issue_date", to)
    .order("issue_date", { ascending: false })
    .order("created_at", { ascending: false })
    .order("id")
    .range(start, end));

  return rows.map(normalize);
}

/** Notas já montadas de uma venda do Caixa (sem as canceladas). */
export async function listSaleInvoices(
  saleId: string
): Promise<{ sale_item_id: string; status: ServiceInvoiceStatus }[]> {
  const { data, error } = await supabase
    .from("service_invoices")
    .select("sale_item_id, status")
    .eq("sale_id", saleId)
    .neq("status", "cancelada");

  if (error) {
    throw new Error(translateCompanyError(error.message));
  }

  return data ?? [];
}

/**
 * Salva a nota como rascunho (os valores são calculados pelo banco; a série e o
 * ambiente vêm do prestador).
 * "origin" liga a nota nova à venda do Caixa: o banco usa o valor, o desconto e
 * a forma de pagamento da venda, e a nota não lança de novo no Contas a Receber.
 */
export async function saveServiceInvoice(
  id: string | null,
  form: ServiceInvoiceFormData,
  origin?: { saleId: string; saleItemId: string }
): Promise<ServiceInvoice> {
  const query = id
    ? supabase.from("service_invoices").update(toDb(form)).eq("id", id)
    : supabase.from("service_invoices").insert({
        ...toDb(form),
        status: "rascunho",
        ...(origin && { sale_id: origin.saleId, sale_item_id: origin.saleItemId })
      });

  const { data, error } = await query.select(SELECT).single();

  if (error) {
    throw new Error(translateCompanyError(error.message));
  }

  return normalize(data);
}

/** Parcelas que a nota vai gerar no Contas a Receber (conta feita pelo banco). */
export async function getInvoicePaymentPlan(
  id: string
): Promise<{ installment: number; due_date: string; value: number; received: boolean }[]> {
  const { data, error } = await supabase.rpc("service_invoice_payment_plan", { p_invoice_id: id });

  if (error) {
    throw new Error(translateCompanyError(error.message));
  }

  return (data ?? []).map((row: Record<string, unknown>) => ({
    installment: Number(row.installment),
    due_date: String(row.due_date),
    value: Number(row.value),
    received: row.received === true
  }));
}

/** Lança a nota autorizada no Contas a Receber (usado pela emissão). Devolve quantas contas criou. */
export async function postInvoiceReceivables(id: string): Promise<number> {
  const { data, error } = await supabase.rpc("service_invoice_post_receivables", { p_invoice_id: id });

  if (error) {
    throw new Error(translateCompanyError(error.message));
  }

  return Number(data ?? 0);
}

export interface EmissionResult {
  status: ServiceInvoiceStatus;
  /** Motivo da recusa, ou por que ainda está processando */
  reason: string | null;
  nfseNumber: string | null;
  accessKey: string | null;
}

/** Envia a nota ao portal nacional (ou continua um envio que ficou sem resposta). */
export async function emitServiceInvoice(id: string): Promise<EmissionResult> {
  const { data, error } = await supabase.functions.invoke("nfse-emit", { body: { action: "emitir", invoiceId: id } });

  if (error) {
    if (error instanceof FunctionsHttpError) {
      const payload = await error.context.json().catch(() => null) as { error?: string } | null;

      if (payload?.error) {
        throw new Error(translateCompanyError(payload.error));
      }
    }

    throw new Error(
      "Não foi possível falar com a função de emissão. Veja o status da nota na lista: se estiver \"Processando\", clique em Continuar. Se for a primeira vez, confira se a função \"nfse-emit\" foi publicada no Supabase."
    );
  }

  return data as EmissionResult;
}

/** XML da NFS-e autorizada, como o portal devolveu. */
export async function getAuthorizedXml(id: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("service_invoice_emissions")
    .select("nfse_xml")
    .eq("invoice_id", id)
    .maybeSingle();

  if (error) {
    throw new Error(translateCompanyError(error.message));
  }

  return data?.nfse_xml ?? null;
}

export async function deleteServiceInvoice(id: string): Promise<void> {
  const { error } = await supabase.from("service_invoices").delete().eq("id", id);

  if (error) {
    throw new Error(translateCompanyError(error.message));
  }
}
