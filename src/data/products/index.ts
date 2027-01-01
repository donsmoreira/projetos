/** Tabelas fiscais do produto (NF-e). [código, descrição] */
export type FiscalTable = [string, string][];

export const PRODUCT_ORIGINS: FiscalTable = [
  ["0", "Nacional"],
  ["1", "Estrangeira - importação direta"],
  ["2", "Estrangeira - adquirida no mercado interno"],
  ["3", "Nacional - conteúdo de importação acima de 40% até 70%"],
  ["4", "Nacional - processos produtivos básicos"],
  ["5", "Nacional - conteúdo de importação até 40%"],
  ["6", "Estrangeira - importação direta, sem similar nacional"],
  ["7", "Estrangeira - mercado interno, sem similar nacional"],
  ["8", "Nacional - conteúdo de importação acima de 70%"]
];

/** Regime Normal */
export const ICMS_CST: FiscalTable = [
  ["00", "Tributada integralmente"],
  ["02", "Tributação monofásica própria sobre combustíveis"],
  ["10", "Tributada e com cobrança do ICMS por substituição tributária"],
  ["15", "Tributação monofásica própria e com retenção sobre combustíveis"],
  ["20", "Com redução da base de cálculo"],
  ["30", "Isenta ou não tributada e com cobrança do ICMS por substituição tributária"],
  ["40", "Isenta"],
  ["41", "Não tributada"],
  ["50", "Suspensão"],
  ["51", "Diferimento"],
  ["53", "Tributação monofásica sobre combustíveis com recolhimento diferido"],
  ["60", "ICMS cobrado anteriormente por substituição tributária"],
  ["61", "Tributação monofásica sobre combustíveis cobrada anteriormente"],
  ["70", "Com redução da base de cálculo e cobrança do ICMS por substituição tributária"],
  ["90", "Outras"]
];

/** Simples Nacional e MEI */
export const ICMS_CSOSN: FiscalTable = [
  ["101", "Tributada com permissão de crédito"],
  ["102", "Tributada sem permissão de crédito"],
  ["103", "Isenção do ICMS para faixa de receita bruta"],
  ["201", "Com permissão de crédito e cobrança do ICMS por substituição tributária"],
  ["202", "Sem permissão de crédito e com cobrança do ICMS por substituição tributária"],
  ["203", "Isenção para faixa de receita bruta e com cobrança do ICMS por substituição tributária"],
  ["300", "Imune"],
  ["400", "Não tributada"],
  ["500", "ICMS cobrado anteriormente por substituição tributária ou por antecipação"],
  ["900", "Outros"]
];

/** IPI nas saídas */
export const IPI_CST: FiscalTable = [
  ["50", "Saída tributada"],
  ["51", "Saída tributável com alíquota zero"],
  ["52", "Saída isenta"],
  ["53", "Saída não tributada"],
  ["54", "Saída imune"],
  ["55", "Saída com suspensão"],
  ["99", "Outras saídas"]
];

/** Os CFOP de venda mais usados (o campo aceita qualquer outro) */
export const CFOP_IN_STATE: FiscalTable = [
  ["5101", "Venda de produção própria"],
  ["5102", "Venda de mercadoria comprada de terceiros"],
  ["5401", "Venda de produção própria com substituição tributária"],
  ["5403", "Venda de mercadoria de terceiros com substituição tributária (substituto)"],
  ["5405", "Venda de mercadoria de terceiros com substituição tributária (substituído)"],
  ["5656", "Venda de combustível a consumidor final"],
  ["5910", "Bonificação, doação ou brinde"],
  ["5949", "Outra saída não especificada"]
];

export const CFOP_OUT_STATE: FiscalTable = [
  ["6101", "Venda de produção própria"],
  ["6102", "Venda de mercadoria comprada de terceiros"],
  ["6107", "Venda de produção própria a não contribuinte"],
  ["6108", "Venda de mercadoria de terceiros a não contribuinte"],
  ["6401", "Venda de produção própria com substituição tributária"],
  ["6403", "Venda de mercadoria de terceiros com substituição tributária (substituto)"],
  ["6404", "Venda de mercadoria com ICMS já retido por substituição tributária"],
  ["6910", "Bonificação, doação ou brinde"],
  ["6949", "Outra saída não especificada"]
];
