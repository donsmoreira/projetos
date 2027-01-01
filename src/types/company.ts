import type { AddressFields, AddressFormData } from "./address";
import type { ModuleKey, ModulePermissions } from "./permissions";

export type PersonType = "PF" | "PJ";

export type TaxRegime =
  | "simples"
  | "simples_mei"
  | "normal"
  | "nao_contribuinte";

export const TAX_REGIME_LABELS: Record<TaxRegime, string> = {
  simples: "Simples Nacional",
  simples_mei: "Simples Nacional – MEI",
  normal: "Regime Normal",
  nao_contribuinte: "Não contribuinte"
};

/** Regime especial de tributação municipal (NFS-e) */
export type SpecialTaxRegime =
  | "nenhum"
  | "cooperativa"
  | "estimativa"
  | "microempresa_municipal"
  | "notario_registrador"
  | "profissional_autonomo"
  | "sociedade_profissionais";

export const SPECIAL_TAX_REGIME_LABELS: Record<SpecialTaxRegime, string> = {
  nenhum: "Nenhum",
  cooperativa: "Ato cooperado (cooperativa)",
  estimativa: "Estimativa",
  microempresa_municipal: "Microempresa municipal",
  notario_registrador: "Notário ou registrador",
  profissional_autonomo: "Profissional autônomo",
  sociedade_profissionais: "Sociedade de profissionais"
};

/** Como a ME/EPP do Simples apura os impostos (regApTribSN da NFS-e nacional) */
export type SimplesTaxMode = 1 | 2 | 3;

export const SIMPLES_TAX_MODE_LABELS: Record<SimplesTaxMode, string> = {
  1: "Tudo pelo Simples (federais e ISS)",
  2: "Federais pelo Simples e ISS por fora",
  3: "Federais e ISS por fora do Simples"
};

/** Ambiente da nota: homologação = testes sem valor fiscal */
export type NfseEnvironment = "homologacao" | "producao";

export interface Company extends AddressFields {
  id: string;
  /** ID EMPRESA (grupo) a que pertence */
  group_id: number;
  /** Código da empresa dentro do ID: 1, 2, 3... */
  code: number;
  /** Nome (CPF) ou razão social (CNPJ) */
  name: string;
  trade_name: string | null;
  /** Só números: 11 = CPF, 14 = CNPJ */
  document: string | null;
  person_type: PersonType | null;
  tax_regime: TaxRegime | null;
  state_registration: string | null;
  municipal_registration: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  /** Emissão de NFS-e habilitada para esta empresa */
  nfse_enabled?: boolean;
  /** NFS-e: CNAE principal (7 números) */
  cnae?: string | null;
  cnae_description?: string | null;
  special_tax_regime?: SpecialTaxRegime;
  /** Só ME/EPP do Simples */
  simples_tax_mode?: SimplesTaxMode | null;
  /** A inscrição municipal, quando preenchida, vai na nota (padrão: sim) */
  nfse_send_im?: boolean;
  /** Prefeitura conveniada ao sistema nacional (null = não sei) */
  nfse_city_agreement?: boolean | null;
  /** Mostra os campos da reforma tributária no cadastro de produtos */
  use_tax_reform?: boolean;
  /** Deixa vender e dar saída sem ter estoque */
  allow_negative_stock?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface CompanyFormData {
  document: string;
  personType: PersonType | "";
  name: string;
  tradeName: string;
  taxRegime: TaxRegime | "";
  stateRegistration: string;
  municipalRegistration: string;
  phone: string;
  email: string;
  website: string;
  address: AddressFormData;
  /** NFS-e */
  nfseEnabled: boolean;
  cnae: string;
  cnaeDescription: string;
  specialTaxRegime: SpecialTaxRegime;
  simplesTaxMode: SimplesTaxMode | null;
  nfseSendIm: boolean;
  nfseCityAgreement: boolean | null;
  /** Produtos e estoque */
  useTaxReform: boolean;
  allowNegativeStock: boolean;
}

/** O que o usuário pode fazer na empresa */
export interface CompanyPermissions {
  /** Administrador: pode tudo em todas as telas */
  isAdmin: boolean;
  /** Permissões por tela */
  modules: ModulePermissions;
  /** Telas desligadas no plano do cliente (vale até para o administrador) */
  disabled?: string[];
}

/** O que o usuário pode fazer numa tela (já considerando o administrador) */
export interface ScreenPermissions {
  isAdmin: boolean;
  canView: boolean;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  /** Baixar = pagar, receber e estornar */
  canSettle: boolean;
}

export function screenPermissions(
  permissions: CompanyPermissions,
  module: ModuleKey
): ScreenPermissions {
  const own = permissions.modules[module];
  const admin = permissions.isAdmin;

  // Tela fora do plano do cliente: ninguém usa (o banco também recusa)
  if (permissions.disabled?.includes(module)) {
    return { isAdmin: admin, canView: false, canCreate: false, canUpdate: false, canDelete: false, canSettle: false };
  }

  return {
    isAdmin: admin,
    canView: admin || Boolean(own?.view),
    canCreate: admin || Boolean(own?.create),
    canUpdate: admin || Boolean(own?.update),
    canDelete: admin || Boolean(own?.delete),
    canSettle: admin || Boolean(own?.settle)
  };
}

/** Empresa de que o usuário participa, com as permissões dele nela */
export interface CompanyMembership {
  company: Company;
  permissions: CompanyPermissions;
}

/** Usuário da empresa (tela de usuários e permissões) */
export interface CompanyMember extends CompanyPermissions {
  userId: string;
  fullName: string;
  email: string;
  createdAt: string;
}

export interface CompanyInvite extends CompanyPermissions {
  id: string;
  code: string;
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
}

export interface UserProfile extends AddressFields {
  user_id: string;
  full_name: string | null;
  phone: string | null;
  cpf: string | null;
  active_company_id: string | null;
}

export interface ProfileFormData {
  fullName: string;
  phone: string;
  cpf: string;
  address: AddressFormData;
}

export const NO_PERMISSIONS: CompanyPermissions = {
  isAdmin: false,
  modules: {}
};
