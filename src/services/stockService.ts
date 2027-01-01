import { supabase } from "./supabase";
import { fetchAll } from "./fetchAll";
import { translateCompanyError } from "../utils/companyError";

import type {
  PurchaseInvoice,
  PurchaseInvoiceItem,
  StockMovement,
  StockMovementFormData,
  SupplierProductCode
} from "../types/stock";
import type { NfeImportData } from "../utils/nfeXml";

function fail(error: { message: string }): never {
  throw new Error(translateCompanyError(error.message));
}

/** Movimentações do período, da mais nova para a mais antiga. */
export async function listStockMovements(filters: {
  startDate: string;
  endDate: string;
  productId: string;
}): Promise<StockMovement[]> {
  const rows = await fetchAll<StockMovement>((from, to) => {
    let query = supabase
      .from("stock_movements")
      .select(`id, seq, product_id, movement_date, created_at, direction, origin, document_number, party_name,
        quantity, unit_value, total, balance_after, notes, products (code, description, unit)`)
      .gte("movement_date", filters.startDate)
      .lte("movement_date", filters.endDate);

    if (filters.productId) {
      query = query.eq("product_id", filters.productId);
    }

    return query
      .order("movement_date", { ascending: false })
      .order("seq", { ascending: false })
      .range(from, to);
  });

  return rows.map(row => ({
    ...row,
    quantity: Number(row.quantity),
    unit_value: Number(row.unit_value),
    total: Number(row.total),
    balance_after: Number(row.balance_after)
  }));
}

export async function createStockMovement(form: StockMovementFormData): Promise<void> {
  const isEntry = form.direction === "entrada";

  const { error } = await supabase.rpc("create_stock_movement", {
    p_product_id: form.productId,
    p_direction: form.direction,
    p_date: form.date,
    p_quantity: form.quantity,
    p_unit_value: form.unitValue,
    p_document: form.documentNumber.trim() || null,
    p_supplier_id: isEntry ? form.supplierId || null : null,
    p_client_id: isEntry ? null : form.clientId || null,
    p_notes: form.notes.trim() || null
  });

  if (error) {
    fail(error);
  }
}

/** Exclui uma movimentação manual (ou o estoque inicial); o banco refaz o saldo e o custo médio. */
export async function deleteStockMovement(id: string): Promise<void> {
  const { error } = await supabase.rpc("delete_stock_movement", { p_movement_id: id });

  if (error) {
    fail(error);
  }
}

/** NF-e importadas no período (data de entrada), da mais nova para a mais antiga. */
export async function listPurchaseInvoices(startDate: string, endDate: string): Promise<PurchaseInvoice[]> {
  const rows = await fetchAll<Record<string, unknown>>((from, to) => supabase
    .from("purchase_invoices")
    .select(`*, purchase_invoice_items (id, position, supplier_code, description, unit, quantity, total_cost,
      product_id, stock_quantity, products (code, description, unit))`)
    .gte("entry_date", startDate)
    .lte("entry_date", endDate)
    .order("entry_date", { ascending: false })
    .order("created_at", { ascending: false })
    .order("id")
    .range(from, to));

  return rows.map(({ purchase_invoice_items: items, ...row }) => ({
    ...row,
    total: Number(row.total),
    items: ((items ?? []) as PurchaseInvoiceItem[])
      .map(item => ({
        ...item,
        quantity: Number(item.quantity),
        total_cost: Number(item.total_cost),
        stock_quantity: item.stock_quantity === null ? null : Number(item.stock_quantity)
      }))
      .sort((a, b) => a.position - b.position)
  })) as unknown as PurchaseInvoice[];
}

export async function isInvoiceImported(accessKey: string): Promise<boolean> {
  const { data, error } = await supabase.from("purchase_invoices").select("id").eq("access_key", accessKey).limit(1);

  if (error) {
    fail(error);
  }

  return data.length > 0;
}

/** Ligações "código do fornecedor → produto" lembradas das notas anteriores. */
export async function listSupplierProductCodes(supplierId: string): Promise<SupplierProductCode[]> {
  const rows = await fetchAll<SupplierProductCode>((from, to) => supabase
    .from("supplier_product_codes")
    .select("supplier_id, supplier_code, product_id, factor")
    .eq("supplier_id", supplierId)
    .order("supplier_code")
    .range(from, to));

  return rows.map(row => ({ ...row, factor: Number(row.factor) }));
}

/** Grava a nota inteira numa operação só: fornecedor, produtos, estoque e contas a pagar. */
export async function importPurchaseInvoice(data: NfeImportData): Promise<void> {
  const { error } = await supabase.rpc("import_purchase_invoice", {
    p_invoice: data.invoice,
    p_supplier: data.supplier,
    p_items: data.items,
    p_payables: data.payables
  });

  if (error) {
    fail(error);
  }
}

/** Desfaz a importação: tira do estoque e apaga as contas a pagar da nota (se nenhuma foi paga). */
export async function undoPurchaseInvoice(id: string): Promise<void> {
  const { error } = await supabase.rpc("undo_purchase_invoice", { p_invoice_id: id });

  if (error) {
    fail(error);
  }
}
