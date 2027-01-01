import { formatDocument } from "./document";

/** O que a tela usa de uma NF-e (modelo 55) lida do XML */
export type NfeXml = {
  accessKey: string;
  number: string;
  series: string;
  issueDate: string;
  total: number;
  supplier: NfeSupplier;
  /** CNPJ/CPF de quem comprou */
  recipientDocument: string;
  items: NfeXmlItem[];
  installments: { dueDate: string; amount: number }[];
  /** Avisos que não impedem a importação */
  warnings: string[];
};

export type NfeSupplier = {
  document: string;
  name: string;
  trade_name: string;
  state_registration: string;
  type: string;
  phone: string;
  zip_code: string;
  street: string;
  address_number: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
  city_code: string;
};

export type NfeXmlItem = {
  supplierCode: string;
  barcode: string;
  description: string;
  ncm: string;
  cest: string;
  cfop: string;
  origin: string;
  unit: string;
  quantity: number;
  /** Quanto o item custou de verdade: produto − desconto + frete, seguro, outras, IPI e ICMS-ST */
  totalCost: number;
};

/** Dados prontos para a função import_purchase_invoice */
export type NfeImportData = {
  invoice: { access_key: string; number: string; series: string; issue_date: string; entry_date: string; total: number; update_cost: boolean };
  supplier: ({ id: string } | NfeSupplier);
  items: {
    supplier_code: string;
    description: string;
    ncm: string;
    cfop: string;
    unit: string;
    quantity: number;
    total_cost: number;
    factor: number;
    product_id: string | null;
    new_product: {
      code: string;
      barcode: string;
      description: string;
      unit: string;
      ncm: string;
      cest: string;
      origin: string;
      sale_price: number;
    } | null;
  }[];
  payables: {
    management_account_id: string | null;
    category: string;
    is_boleto: boolean;
    parcels: { due_date: string; amount: number }[];
  } | null;
};

function child(parent: Element | null, name: string): Element | null {
  return parent?.getElementsByTagNameNS("*", name)[0] ?? null;
}

function value(parent: Element | null, name: string): string {
  return child(parent, name)?.textContent?.trim() ?? "";
}

const cents = (text: string) => Math.round(Number(text || 0) * 100);

/** Dígito da chave de acesso. Chave com letra (CNPJ alfanumérico) usa o código ASCII menos 48. */
export function isValidAccessKey(key: string): boolean {
  if (!/^[0-9A-Z]{43}[0-9]$/.test(key)) {
    return false;
  }

  let sum = 0;

  for (let index = 42, weight = 2; index >= 0; index -= 1, weight = weight === 9 ? 2 : weight + 1) {
    sum += (key.charCodeAt(index) - 48) * weight;
  }

  const rest = sum % 11;
  return (rest < 2 ? 0 : 11 - rest) === Number(key[43]);
}

/** Lê o XML da NF-e. Lança um erro com explicação se o arquivo não servir. */
export function parseNfeXml(text: string): NfeXml {
  const document = new DOMParser().parseFromString(text, "application/xml");

  if (document.getElementsByTagName("parsererror").length > 0) {
    throw new Error("O arquivo não é um XML válido.");
  }

  const root = document.documentElement;
  const info = child(root, "infNFe");

  if (!info) {
    throw new Error("Este XML não é de uma NF-e. Use o arquivo XML da nota que o fornecedor enviou.");
  }

  const ide = child(info, "ide");

  if (value(ide, "mod") !== "55") {
    throw new Error("Este XML é de outro tipo de nota. Aqui entra só a NF-e de compra (modelo 55).");
  }

  const accessKey = (info.getAttribute("Id") ?? "").replace(/^NFe/, "").toUpperCase();

  if (!isValidAccessKey(accessKey)) {
    throw new Error("A chave de acesso da nota está errada. Peça o XML de novo ao fornecedor.");
  }

  const emit = child(info, "emit");
  const address = child(emit, "enderEmit");
  const recipient = child(info, "dest");
  const document14 = (value(emit, "CNPJ") || value(emit, "CPF")).toUpperCase();

  // O mesmo produto pode vir em várias linhas (lotes): vira um item só
  const merged = new Map<string, NfeXmlItem & { costCents: number }>();

  for (const row of Array.from(info.getElementsByTagNameNS("*", "det"))) {
    const product = child(row, "prod");
    const icms = child(row, "ICMS");
    const barcode = value(product, "cEAN").replace(/\D/g, "");
    const quantity = Number(value(product, "qCom") || 0);

    if (!(quantity > 0)) {
      continue;
    }

    const costCents = Math.max(
      // indTot = 0: o valor do produto não entra no total da nota (brinde, por exemplo)
      (value(product, "indTot") === "0" ? 0 : cents(value(product, "vProd")))
        - cents(value(product, "vDesc"))
        + cents(value(product, "vFrete"))
        + cents(value(product, "vSeg"))
        + cents(value(product, "vOutro"))
        + cents(value(child(row, "IPI"), "vIPI"))
        + cents(value(icms, "vICMSST"))
        + cents(value(icms, "vFCPST")),
      0
    );

    const item = {
      supplierCode: value(product, "cProd"),
      barcode: barcode.length >= 8 && barcode.length <= 14 ? barcode : "",
      description: value(product, "xProd"),
      ncm: value(product, "NCM").replace(/\D/g, ""),
      cest: value(product, "CEST").replace(/\D/g, ""),
      cfop: value(product, "CFOP"),
      origin: value(icms, "orig") || "0",
      unit: value(product, "uCom").toUpperCase().slice(0, 6) || "UN",
      quantity
    };

    // Com código de barras, a descrição pode mudar de um lote para outro
    const key = `${item.supplierCode}|${item.unit}|${item.barcode || item.description}`;
    const same = merged.get(key);

    if (same) {
      same.quantity = Math.round((same.quantity + quantity) * 10000) / 10000;
      same.costCents += costCents;
    } else {
      merged.set(key, { ...item, costCents, totalCost: 0 });
    }
  }

  const items = [...merged.values()].map(({ costCents, ...item }) => ({ ...item, totalCost: costCents / 100 }));

  if (items.length === 0) {
    throw new Error("A nota não tem itens.");
  }

  const installments = Array.from(info.getElementsByTagNameNS("*", "dup"))
    .map(dup => ({ dueDate: value(dup, "dVenc"), amount: cents(value(dup, "vDup")) / 100 }))
    .filter(item => item.amount > 0);

  const status = value(child(root, "infProt"), "cStat");
  const warnings: string[] = [];

  if (value(ide, "tpAmb") === "2") {
    warnings.push("Nota de homologação (teste), sem valor fiscal.");
  }

  if (status !== "100" && status !== "150") {
    warnings.push("O arquivo não traz a autorização da SEFAZ. Confira se a nota foi mesmo autorizada.");
  }

  if (value(ide, "tpNF") === "0") {
    warnings.push("O fornecedor emitiu esta nota como entrada dele, não como venda.");
  }

  if (value(ide, "finNFe") === "4") {
    warnings.push("Esta é uma nota de devolução.");
  }

  return {
    accessKey,
    number: value(ide, "nNF"),
    series: value(ide, "serie"),
    issueDate: (value(ide, "dhEmi") || value(ide, "dEmi")).slice(0, 10),
    total: cents(value(child(info, "ICMSTot"), "vNF")) / 100,
    supplier: {
      // CNPJ com letra fica como veio; só números ganha a pontuação
      document: /^\d+$/.test(document14) ? formatDocument(document14) : document14,
      name: value(emit, "xNome"),
      trade_name: value(emit, "xFant"),
      state_registration: value(emit, "IE"),
      type: value(emit, "CNPJ") ? "Pessoa Jurídica" : "Pessoa Física",
      phone: value(address, "fone"),
      zip_code: value(address, "CEP"),
      street: value(address, "xLgr"),
      address_number: value(address, "nro"),
      complement: value(address, "xCpl"),
      neighborhood: value(address, "xBairro"),
      city: value(address, "xMun"),
      state: value(address, "UF"),
      city_code: value(address, "cMun")
    },
    recipientDocument: (value(recipient, "CNPJ") || value(recipient, "CPF")).toUpperCase(),
    items,
    installments,
    warnings
  };
}
