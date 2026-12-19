/** Cadastros gerenciais além da conta gerencial (tabela business_dimensions). */
export type BusinessDimensionKind =
  | "centro_custo"
  | "centro_lucro"
  | "unidade_negocio";

export interface BusinessDimension {
  id: string;
  kind: BusinessDimensionKind;
  parent_id: string | null;
  code: string | null;
  name: string;
  description: string | null;
  active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface BusinessDimensionFormData {
  parentId: string;
  code: string;
  name: string;
  description: string;
  active: boolean;
}

/** Textos de cada cadastro (título, item no singular e no plural). */
export const DIMENSION_LABELS: Record<BusinessDimensionKind, {
  title: string;
  singular: string;
  plural: string;
  /** "o" ou "a", para as frases */
  article: "o" | "a";
  newLabel: string;
  description: string;
  example: string;
  /** Tela do cadastro */
  path: string;
}> = {
  centro_custo: {
    title: "Centro de Custos",
    singular: "centro de custos",
    plural: "centros de custos",
    article: "o",
    newLabel: "Novo centro de custos",
    description: "Onde a empresa gasta: setores, departamentos ou projetos que geram despesas.",
    example: "Ex.: Administrativo, Comercial, Produção...",
    path: "/centros-de-custos"
  },
  centro_lucro: {
    title: "Centro de Lucros",
    singular: "centro de lucros",
    plural: "centros de lucros",
    article: "o",
    newLabel: "Novo centro de lucros",
    description: "Onde a empresa ganha: linhas de produto, serviços ou equipes que geram receita.",
    example: "Ex.: Consultoria, Vendas online, Loja física...",
    path: "/centros-de-lucros"
  },
  unidade_negocio: {
    title: "Unidade de Negócios",
    singular: "unidade de negócios",
    plural: "unidades de negócios",
    article: "a",
    newLabel: "Nova unidade de negócios",
    description: "Partes da empresa acompanhadas separadas: filiais, lojas, marcas ou regiões.",
    example: "Ex.: Matriz, Filial Centro, Marca X...",
    path: "/unidades-de-negocios"
  }
};
