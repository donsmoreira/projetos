import { supabase } from "./supabase";
import { translateCompanyError } from "./companyService";

/** Uma linha do registro de atividades (já em frase, gravada pelo banco) */
export interface AuditLog {
  id: number;
  company_id: string;
  user_id: string | null;
  user_name: string;
  module: string;
  action: string;
  message: string;
  entity_id: string | null;
  created_at: string;
}

export type AuditLogFilters = {
  /** AAAA-MM-DD (inclusive) */
  from: string;
  to: string;
  userName: string;
  module: string;
  search: string;
  /** Painel Master: só estas empresas (vazio = todas que a pessoa pode ver) */
  companyIds?: string[];
};

export const AUDIT_PAGE_SIZE = 100;

/** Início do dia em Brasília → instante (o banco guarda em UTC) */
function startOfDay(date: string) {
  return new Date(`${date}T00:00:00-03:00`).toISOString();
}

function endOfDay(date: string) {
  return new Date(`${date}T23:59:59.999-03:00`).toISOString();
}

/** Registros mais novos primeiro, de 100 em 100 (offset = quantos já foram carregados) */
export async function listAuditLogs(filters: AuditLogFilters, offset = 0): Promise<AuditLog[]> {
  let query = supabase
    .from("audit_logs")
    .select("id, company_id, user_id, user_name, module, action, message, entity_id, created_at")
    .gte("created_at", startOfDay(filters.from))
    .lte("created_at", endOfDay(filters.to))
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(offset, offset + AUDIT_PAGE_SIZE - 1);

  if (filters.companyIds?.length) query = query.in("company_id", filters.companyIds);
  if (filters.userName) query = query.eq("user_name", filters.userName);
  if (filters.module) query = query.eq("module", filters.module);

  const search = filters.search.trim().replace(/[%_,()]/g, " ").trim();
  if (search) query = query.ilike("message", `%${search}%`);

  const { data, error } = await query;

  if (error) {
    throw new Error(translateCompanyError(error.message));
  }

  return (data ?? []) as AuditLog[];
}

/** Nomes de quem já aparece no registro (para o filtro) */
export async function listAuditUsers(): Promise<string[]> {
  const { data, error } = await supabase
    .from("audit_logs")
    .select("user_name")
    .order("created_at", { ascending: false })
    .limit(1000);

  if (error) {
    throw new Error(translateCompanyError(error.message));
  }

  return [...new Set((data ?? []).map(row => row.user_name as string))].sort((a, b) => a.localeCompare(b, "pt-BR"));
}

export const AUDIT_MODULES = [
  "Contas a pagar",
  "Contas a receber",
  "Bancos e caixa",
  "Caixa",
  "Conciliação bancária",
  "Cartões",
  "Máquinas de cartão",
  "Cadastros",
  "Contas gerenciais",
  "Cadastros gerenciais",
  "Agenda",
  "Produtos",
  "Estoque",
  "Serviços",
  "Notas de serviço",
  "Psicologia",
  "Usuários",
  "Empresa",
  "Conta master"
];
