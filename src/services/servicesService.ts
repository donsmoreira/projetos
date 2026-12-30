import { supabase } from "./supabase";
import { translateCompanyError } from "./companyService";
import { fetchAll } from "./fetchAll";

import type { Service, ServiceFormData } from "../types/service";
import { TAX_NUMBER_COLUMNS, taxFieldsToDb } from "../utils/serviceTax";

const digits = (value: string) => value.replace(/\D/g, "");

function normalizeService(row: Record<string, unknown>): Service {
  const result: Record<string, unknown> = { ...row };

  for (const key of ["unit_price", ...TAX_NUMBER_COLUMNS]) {
    result[key] = Number(row[key] ?? 0);
  }

  result.iss_rate = row.iss_rate == null ? null : Number(row.iss_rate);
  result.unit = row.unit || "UN";
  result.active = row.active !== false;

  return result as unknown as Service;
}

function toDb(form: ServiceFormData) {
  return {
    code: form.code.trim(),
    description: form.description.trim(),
    unit_price: Math.round(Number(form.unitPrice || 0) * 100) / 100,
    national_tax_code: digits(form.nationalTaxCode),
    municipal_tax_code: digits(form.municipalTaxCode) || null,
    nbs_code: digits(form.nbsCode) || null,
    cnae: digits(form.cnae) || null,
    iss_taxation: form.issTaxation,
    iss_rate: form.issRate,
    iss_withheld: form.issTaxation === "tributavel" && form.issWithheld,
    ...taxFieldsToDb(form),
    management_account_id: form.managementAccountId || null,
    category: form.category.trim() || null,
    notes: form.notes.trim() || null
  };
}

function friendlyError(message: string) {
  if (/services_company_code_uidx|duplicate key/i.test(message)) {
    return "Já existe um serviço com esse código.";
  }

  return translateCompanyError(message);
}

export async function listServices(): Promise<Service[]> {
  const rows = await fetchAll<Record<string, unknown>>((from, to) => supabase
    .from("services")
    .select("*")
    .order("code", { ascending: true })
    .order("id")
    .range(from, to));

  return rows.map(normalizeService);
}

export async function createService(form: ServiceFormData): Promise<Service> {
  const { data, error } = await supabase
    .from("services")
    .insert(toDb(form))
    .select()
    .single();

  if (error) {
    throw new Error(friendlyError(error.message));
  }

  return normalizeService(data);
}

export async function updateService(id: string, form: ServiceFormData): Promise<Service> {
  const { data, error } = await supabase
    .from("services")
    .update(toDb(form))
    .eq("id", id)
    .select()
    .single();

  if (error) {
    throw new Error(friendlyError(error.message));
  }

  return normalizeService(data);
}

export async function setServiceActive(id: string, active: boolean): Promise<void> {
  const { error } = await supabase.from("services").update({ active }).eq("id", id);

  if (error) {
    throw new Error(friendlyError(error.message));
  }
}

export async function deleteService(id: string): Promise<void> {
  const { error } = await supabase.from("services").delete().eq("id", id);

  if (error) {
    throw new Error(friendlyError(error.message));
  }
}
