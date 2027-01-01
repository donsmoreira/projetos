import { supabase } from "./supabase";
import { fetchAll } from "./fetchAll";
import { translateCompanyError } from "../utils/companyError";

import type { Product, ProductFormData } from "../types/product";

const NUMBER_COLUMNS = [
  "cost_price", "average_cost", "sale_price", "origin",
  "icms_rate", "icms_base_reduction", "icms_st_mva", "icms_st_rate", "fcp_rate",
  "ipi_rate", "pis_rate", "cofins_rate", "is_rate",
  "stock_quantity", "min_stock", "max_stock"
];

const digits = (value: string) => value.replace(/\D/g, "") || null;
const text = (value: string) => value.trim() || null;

function normalizeProduct(row: Record<string, unknown>): Product {
  return {
    ...row,
    ...Object.fromEntries(NUMBER_COLUMNS.map(column => [column, Number(row[column] ?? 0)]))
  } as unknown as Product;
}

export async function listProducts(): Promise<Product[]> {
  const rows = await fetchAll<Record<string, unknown>>((from, to) => supabase
    .from("products")
    .select("*")
    .order("description")
    .order("id")
    .range(from, to));

  return rows.map(normalizeProduct);
}

function toDb(form: ProductFormData) {
  return {
    code: form.code.trim(),
    barcode: digits(form.barcode),
    description: form.description.trim(),
    unit: form.unit,
    category: text(form.category),
    brand: text(form.brand),
    supplier_id: form.supplierId || null,
    notes: text(form.notes),

    cost_price: form.costPrice,
    sale_price: form.salePrice,
    management_account_id: form.managementAccountId || null,
    management_category: form.managementAccountId ? form.managementCategory : null,

    ncm: digits(form.ncm),
    cest: digits(form.cest),
    origin: form.origin,
    benefit_code: text(form.benefitCode.toUpperCase()),
    cfop_in_state: digits(form.cfopInState),
    cfop_out_state: digits(form.cfopOutState),
    icms_cst: form.icmsCst || null,
    icms_rate: form.icmsRate,
    icms_base_reduction: form.icmsBaseReduction,
    icms_st_mva: form.icmsStMva,
    icms_st_rate: form.icmsStRate,
    fcp_rate: form.fcpRate,
    ipi_cst: form.ipiCst || null,
    ipi_rate: form.ipiRate,
    pis_cst: form.pisCst || null,
    pis_rate: form.pisRate,
    cofins_cst: form.cofinsCst || null,
    cofins_rate: form.cofinsRate,

    ibs_cbs_cst: form.ibsCbsCst || null,
    ibs_cbs_class_trib: form.ibsCbsClassTrib || null,
    is_cst: digits(form.isCst),
    is_class_trib: digits(form.isClassTrib),
    is_rate: form.isRate,

    track_stock: form.trackStock,
    min_stock: form.minStock,
    max_stock: form.maxStock,
    location: text(form.location)
  };
}

export async function createProduct(form: ProductFormData): Promise<void> {
  const { error } = await supabase
    .from("products")
    .insert({ ...toDb(form), stock_quantity: form.trackStock ? form.initialStock : 0 });

  if (error) {
    throw new Error(translateCompanyError(error.message));
  }
}

export async function updateProduct(id: string, form: ProductFormData): Promise<void> {
  const { data, error } = await supabase.from("products").update(toDb(form)).eq("id", id).select("id");

  if (error) {
    throw new Error(translateCompanyError(error.message));
  }

  if (data.length === 0) {
    throw new Error("Você não tem permissão para alterar este produto.");
  }
}

export async function setProductActive(id: string, active: boolean): Promise<void> {
  const { error } = await supabase.from("products").update({ active }).eq("id", id);

  if (error) {
    throw new Error(translateCompanyError(error.message));
  }
}

export async function deleteProduct(id: string): Promise<void> {
  const { error } = await supabase.from("products").delete().eq("id", id);

  if (error) {
    throw new Error(translateCompanyError(error.message));
  }
}
