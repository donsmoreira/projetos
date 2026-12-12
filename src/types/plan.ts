import { ALL_MODULES } from "./permissions";

/** Recursos extras (não são telas com permissão própria) */
export type FeatureKey = "conciliacao" | "open_finance" | "google_agenda";

/** Tudo o que um plano pode liberar: as telas + os recursos extras */
export const PLAN_ITEMS: { key: string; label: string; group: string }[] = [
  ...ALL_MODULES.map(module => ({
    key: module.key as string,
    label: module.label.replace(" (Baixar = emitir e cancelar)", ""),
    group: "Telas"
  })),
  { key: "conciliacao", label: "Conciliação bancária", group: "Recursos" },
  { key: "open_finance", label: "Open Finance (conectar banco)", group: "Recursos" },
  { key: "google_agenda", label: "Google Agenda", group: "Recursos" }
];

export const PLAN_ITEM_KEYS = PLAN_ITEMS.map(item => item.key);

export interface Plan {
  id: string;
  name: string;
  description: string | null;
  price: number;
  max_companies: number | null;
  max_users: number | null;
  modules: string[];
  active: boolean;
}

export interface PlanFormData {
  name: string;
  description: string;
  price: number;
  maxCompanies: number;
  maxUsers: number;
  modules: string[];
  active: boolean;
}

/** Linha do Painel Master: um cliente (ID EMPRESA) */
export interface MasterClient {
  group_id: number;
  group_name: string;
  status: "ativo" | "suspenso";
  plan_id: string | null;
  plan_name: string | null;
  module_overrides: Record<string, boolean>;
  master_notes: string | null;
  created_at: string;
  companies: {
    id: string;
    code: number | null;
    name: string;
    trade_name: string | null;
    document: string | null;
    city: string | null;
    state: string | null;
    email: string | null;
  }[];
  users_count: number;
  last_activity: string | null;
}

/** O que está ligado na empresa aberta (vem do banco) */
export interface CompanyFeatures {
  status: "ativo" | "suspenso";
  plan: string | null;
  isMaster: boolean;
  disabled: string[];
}

export const DEFAULT_FEATURES: CompanyFeatures = {
  status: "ativo",
  plan: null,
  isMaster: false,
  disabled: []
};
