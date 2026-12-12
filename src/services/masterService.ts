import { supabase } from "./supabase";
import { translateCompanyError } from "./companyService";

import type { CompanyFeatures, MasterClient, Plan, PlanFormData } from "../types/plan";
import { DEFAULT_FEATURES } from "../types/plan";

function fail(error: { message: string }): never {
  throw new Error(translateCompanyError(error.message));
}

/** Telas/recursos ligados na empresa aberta e se a pessoa é master */
export async function getMyFeatures(): Promise<CompanyFeatures> {
  const { data, error } = await supabase.rpc("my_company_features");

  // Sem o SQL da conta master ainda: tudo liberado (como antes)
  if (error || !data) return DEFAULT_FEATURES;

  const row = data as { status?: string; plan?: string | null; is_master?: boolean; disabled?: string[] };

  return {
    status: row.status === "suspenso" ? "suspenso" : "ativo",
    plan: row.plan ?? null,
    isMaster: row.is_master === true,
    disabled: Array.isArray(row.disabled) ? row.disabled : []
  };
}

export async function listMasterClients(): Promise<MasterClient[]> {
  const { data, error } = await supabase.rpc("master_overview");
  if (error) fail(error);
  return (data ?? []) as MasterClient[];
}

export async function saveMasterClient(
  groupId: number,
  values: { planId: string | null; status: "ativo" | "suspenso"; overrides: Record<string, boolean>; notes: string }
): Promise<void> {
  const { error } = await supabase.rpc("master_save_group", {
    p_group_id: groupId,
    p_plan_id: values.planId,
    p_status: values.status,
    p_overrides: values.overrides,
    p_notes: values.notes
  });
  if (error) fail(error);
}

/** Uma empresa de qualquer cliente (para o master editar o cadastro) */
export async function getCompanyForMaster(companyId: string) {
  const { data, error } = await supabase.from("companies").select("*").eq("id", companyId).maybeSingle();
  if (error) fail(error);
  return data;
}

function normalizePlan(row: Record<string, unknown>): Plan {
  return {
    ...(row as unknown as Plan),
    price: Number(row.price ?? 0),
    modules: Array.isArray(row.modules) ? (row.modules as string[]) : []
  };
}

export async function listPlans(): Promise<Plan[]> {
  const { data, error } = await supabase.from("plans").select("*").order("price").order("name");
  if (error) fail(error);
  return (data ?? []).map(normalizePlan);
}

function planToDb(form: PlanFormData) {
  return {
    name: form.name.trim(),
    description: form.description.trim() || null,
    price: Math.round(Number(form.price || 0) * 100) / 100,
    max_companies: form.maxCompanies > 0 ? Math.floor(form.maxCompanies) : null,
    max_users: form.maxUsers > 0 ? Math.floor(form.maxUsers) : null,
    modules: form.modules,
    active: form.active,
    updated_at: new Date().toISOString()
  };
}

export async function savePlan(id: string | null, form: PlanFormData): Promise<void> {
  const query = id
    ? supabase.from("plans").update(planToDb(form)).eq("id", id)
    : supabase.from("plans").insert(planToDb(form));
  const { error } = await query;
  if (error) {
    if (/plans_name_uidx|duplicate/i.test(error.message)) throw new Error("Já existe um plano com esse nome.");
    fail(error);
  }
}

export async function deletePlan(id: string): Promise<void> {
  const { error } = await supabase.from("plans").delete().eq("id", id);
  if (error) fail(error);
}
