import { addressFromDb, validateAddress } from "../../utils/address";
import { documentKind, formatDocument, validateDocument } from "../../utils/document";

import { EMPTY_ADDRESS } from "../../types/address";
import type { Company, CompanyFormData } from "../../types/company";

/** "6201501" → "6201-5/01" (enquanto digita, formata o que já tem). */
export function formatCnae(value: string | null | undefined): string {
  const digits = (value ?? "").replace(/\D/g, "").slice(0, 7);

  if (digits.length <= 4) return digits;
  if (digits.length === 5) return `${digits.slice(0, 4)}-${digits.slice(4)}`;

  return `${digits.slice(0, 4)}-${digits.slice(4, 5)}/${digits.slice(5)}`;
}

/** Formulário em branco, para uma empresa nova. */
export function emptyCompanyForm(): CompanyFormData {
  return {
    document: "",
    personType: "",
    name: "",
    tradeName: "",
    taxRegime: "",
    stateRegistration: "",
    municipalRegistration: "",
    phone: "",
    email: "",
    website: "",
    address: { ...EMPTY_ADDRESS },
    nfseEnabled: false,
    cnae: "",
    cnaeDescription: "",
    specialTaxRegime: "nenhum",
    simplesTaxMode: null,
    nfseSendIm: true,
    nfseCityAgreement: null,
    useTaxReform: false,
    allowNegativeStock: false
  };
}

/** Formulário preenchido com os dados de uma empresa já cadastrada. */
export function formFromCompany(company: Company): CompanyFormData {
  return {
    document: formatDocument(company.document),
    personType: company.person_type ?? "",
    name: company.name,
    tradeName: company.trade_name ?? "",
    taxRegime: company.tax_regime ?? "",
    stateRegistration: company.state_registration ?? "",
    municipalRegistration: company.municipal_registration ?? "",
    phone: company.phone ?? "",
    email: company.email ?? "",
    website: company.website ?? "",
    address: addressFromDb(company),
    nfseEnabled: Boolean(company.nfse_enabled),
    cnae: formatCnae(company.cnae),
    cnaeDescription: company.cnae_description ?? "",
    specialTaxRegime: company.special_tax_regime ?? "nenhum",
    simplesTaxMode: company.simples_tax_mode ?? null,
    nfseSendIm: company.nfse_send_im !== false,
    nfseCityAgreement: company.nfse_city_agreement ?? null,
    useTaxReform: Boolean(company.use_tax_reform),
    allowNegativeStock: Boolean(company.allow_negative_stock)
  };
}

/** Confere o formulário; devolve a mensagem do problema ou "" se estiver tudo certo. */
export function validateCompanyForm(form: CompanyFormData): string {
  const kind = documentKind(form.document);
  const isCnpj = kind === "cnpj";

  const documentError = validateDocument(form.document);

  if (documentError) {
    return documentError;
  }

  if (kind === "cpf" && !form.personType) {
    return "Com CPF, escolha se é pessoa física (PF) ou jurídica (PJ).";
  }

  if (!form.name.trim()) {
    return isCnpj ? "Informe a razão social." : "Informe o nome.";
  }

  if (isCnpj && !form.taxRegime) {
    return "Escolha o regime tributário.";
  }

  const cnae = form.cnae.replace(/\D/g, "");

  if (cnae.length > 0 && cnae.length !== 7) {
    return "O CNAE precisa ter 7 números (ex.: 6201-5/01).";
  }

  return validateAddress(form.address);
}
