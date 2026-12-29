// @ts-nocheck
// ARQUIVO GERADO: não edite aqui. O código de trabalho fica em
// supabase/nfse-emit-src/ e o gerador do XML em src/utils/nfseXml.ts.
// Para gerar de novo: npm run build:nfse-emit
//
// Como publicar: Supabase > Edge Functions > Deploy a new function > Via Editor,
// nome "nfse-emit", colar este arquivo inteiro e clicar em Deploy.
// Não precisa de Secret novo: usa a mesma chave da função "nfse-certificate".
import { createClient } from "npm:@supabase/supabase-js@2";
import forge from "npm:node-forge@1.3.1";
// src/types/service.ts
const APPROX_TAX_TYPE_LABELS = {
	simples: "Alíquota do Simples Nacional",
	nao_informar: "Não informar",
	percentual: "Percentual",
	valor: "Valor (R$)"
};
// src/utils/nfseRules.ts
/** CST do IBS/CBS em que há imposto a calcular (400 = isenção; 410 = imunidade e não incidência) */
const ibsCbsTaxed = (cst) => cst !== "400" && cst !== "410";
/** Vem do enquadramento da empresa. null = CNPJ sem enquadramento (não dá para saber). */
function simplesStatus(company) {
	if (company?.tax_regime === "simples") return 3;
	if (company?.tax_regime === "simples_mei") return 2;
	if (company?.tax_regime) return 1;
	return (company?.document ?? "").replace(/\D/g, "").length === 11 ? 1 : null;
}
/** Tipos de tributos aproximados que o portal aceita para cada situação */
function approxTaxTypes(status) {
	if (status === 3) return [
		"simples",
		"percentual",
		"valor"
	];
	if (status === 2) return [
		"nao_informar",
		"percentual",
		"valor"
	];
	return ["percentual", "valor"];
}
/** O que falta nos tributos aproximados para emitir ("" = nada) */
function approxTaxMissing(taxes, status) {
	const type = taxes.approxTaxType;
	if (!type) return "tipo de tributos aproximados";
	if (!approxTaxTypes(status).includes(type)) return `outro tipo de tributos aproximados ("${APPROX_TAX_TYPE_LABELS[type]}" não vale para esta empresa)`;
	if (type === "simples" && !(taxes.simplesRate > 0)) return "percentual aproximado do Simples Nacional";
	if (type === "percentual" && !(taxes.approxTaxFederal + taxes.approxTaxState + taxes.approxTaxMunicipal > 0)) return "percentuais dos tributos aproximados";
	if (type === "valor" && !(taxes.approxTaxFederalAmount + taxes.approxTaxStateAmount + taxes.approxTaxMunicipalAmount > 0)) return "valores dos tributos aproximados";
	return "";
}
/** Por que o ISS não pode ser retido ("" = pode) */
function withholdingBlock(company, taxation) {
	if (taxation !== "tributavel") return "Só há retenção quando o ISS é operação tributável.";
	if (company?.tax_regime === "simples_mei") return "MEI não tem ISS retido.";
	if (hasSpecialRegime(company)) return "Empresa com regime especial de tributação não tem ISS retido.";
	return "";
}
function hasSpecialRegime(company) {
	return Boolean(company?.special_tax_regime) && company?.special_tax_regime !== "nenhum";
}
/** ISS pago dentro do Simples: MEI, ou ME/EPP que apura tudo pelo Simples */
function issInsideSimples(company) {
	return company?.tax_regime === "simples_mei" || company?.tax_regime === "simples" && company.simples_tax_mode === 1;
}
/**
* A alíquota do ISS vai no XML? Com a prefeitura conveniada o portal usa a dela
* e recusa a nossa; na ME/EPP com tudo pelo Simples, só vai quando há retenção.
*/
function issRateGoesInXml(company, taxation, withheld) {
	if (taxation !== "tributavel" || hasSpecialRegime(company) || company?.tax_regime === "simples_mei") return false;
	return issInsideSimples(company) ? withheld : company?.nfse_city_agreement === false;
}
/** Saber se a prefeitura é conveniada muda o XML desta nota */
function cityAgreementMatters(company, taxation) {
	return taxation === "tributavel" && !hasSpecialRegime(company) && !issInsideSimples(company);
}
/** A nota precisa da alíquota do ISS (em branco não serve) */
function issRateNeeded(company, taxation, withheld) {
	if (withholdingBlock(company, taxation)) return false;
	if (withheld) return true;
	return company?.nfse_city_agreement === false && !issInsideSimples(company);
}
// src/utils/serviceTax.ts
const num = (value) => Number(value ?? 0);
/** Cadastros antigos não têm o tipo: vale o que estava preenchido */
function approxTypeOf(row) {
	if (row?.approx_tax_type) return row.approx_tax_type;
	if (num(row?.simples_rate) > 0) return "simples";
	return num(row?.approx_tax_federal) + num(row?.approx_tax_state) + num(row?.approx_tax_municipal) > 0 ? "percentual" : "";
}
function taxFieldsFromRow(row, defaults) {
	return {
		unit: row?.unit || defaults?.unit || "UN",
		issImmunityType: row?.iss_immunity_type ?? "",
		pisCofinsCst: row?.pis_cofins_cst ?? defaults?.pisCofinsCst ?? "",
		pisRate: num(row?.pis_rate),
		cofinsRate: num(row?.cofins_rate),
		pisWithheld: row?.pis_withheld ?? false,
		cofinsWithheld: row?.cofins_withheld ?? false,
		csllWithheld: row?.csll_withheld ?? false,
		csllRate: num(row?.csll_rate),
		irrfRate: num(row?.irrf_rate),
		inssRate: num(row?.inss_rate),
		approxTaxType: approxTypeOf(row),
		approxTaxFederal: num(row?.approx_tax_federal),
		approxTaxState: num(row?.approx_tax_state),
		approxTaxMunicipal: num(row?.approx_tax_municipal),
		approxTaxFederalAmount: num(row?.approx_tax_federal_amount),
		approxTaxStateAmount: num(row?.approx_tax_state_amount),
		approxTaxMunicipalAmount: num(row?.approx_tax_municipal_amount),
		simplesOptant: row ? row.simples_optant === true : defaults?.simplesOptant ?? false,
		simplesRate: num(row?.simples_rate),
		ibsCbsIndOp: row?.ibs_cbs_ind_op ?? "",
		ibsCbsCst: row?.ibs_cbs_cst ?? "",
		ibsCbsClassTrib: row?.ibs_cbs_class_trib ?? ""
	};
}
/**
* Código tpRetPisCofins da NFS-e nacional a partir das marcações de retenção.
* 0 nenhum · 3 todos · 4 PIS+COFINS · 5 só PIS · 6 só COFINS · 7 COFINS+CSLL · 8 só CSLL · 9 PIS+CSLL
*/
function pisCofinsRetentionCode(pis, cofins, csll) {
	return {
		"000": 0,
		"111": 3,
		"110": 4,
		"100": 5,
		"010": 6,
		"011": 7,
		"001": 8,
		"101": 9
	}[`${pis ? 1 : 0}${cofins ? 1 : 0}${csll ? 1 : 0}`];
}
// src/utils/nfseCalc.ts
const onlyDigits = (value) => (value ?? "").replace(/\D/g, "");
/** Maior série que o portal aceita de quem emite pelo próprio sistema (as outras são dos emissores do governo) */
const MAX_API_SERIES = 49999;
/** Notas com competência a partir daqui precisam dos dados de IBS/CBS (regra E0855 do portal) */
const IBS_CBS_REQUIRED_FROM = "2026-10-01";
/** Hoje no horário de Brasília (AAAA-MM-DD), igual no navegador e no servidor */
const todayInBrazil = () => (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
/** O que falta na NOTA para emitir (fora os dados da empresa, do cliente e do pagamento). */
function invoiceMissing(invoice, company) {
	const missing = [];
	if (!invoice.provider_id) missing.push("prestador de serviço");
	if (Number(invoice.series) > 49999) missing.push(`série de 1 a ${MAX_API_SERIES} no cadastro do prestador (as maiores são só dos emissores do governo)`);
	if (!invoice.service_city_code) missing.push("cidade onde o serviço foi feito");
	if (invoice.issue_date > todayInBrazil()) missing.push("data de emissão de hoje ou anterior");
	if (invoice.competence_date > invoice.issue_date) missing.push("competência igual ou anterior à data de emissão");
	const hasIbsCbs = Boolean(invoice.ibs_cbs_cst && invoice.ibs_cbs_class_trib && (invoice.ibs_cbs_ind_op || !ibsCbsTaxed(invoice.ibs_cbs_cst)));
	if (!hasIbsCbs && invoice.competence_date >= IBS_CBS_REQUIRED_FROM) missing.push("dados de IBS/CBS: indicador da operação, CST e classificação (obrigatórios desde 01/10/2026)");
	if (hasIbsCbs && !invoice.nbs_code) missing.push("código NBS (obrigatório com os dados de IBS/CBS)");
	if (invoice.deductions > 0 && (invoice.iss_taxation !== "tributavel" || hasSpecialRegime(company) || simplesStatus(company) === 2)) missing.push("tirar as deduções (não valem para MEI, regime especial ou serviço sem ISS)");
	if (invoice.national_tax_code.startsWith("99") && invoice.iss_taxation !== "nao_incidencia") missing.push("tributação do ISS como \"Não incidência\" (códigos que começam com 99)");
	if (invoice.iss_taxation === "imunidade" && !invoice.iss_immunity_type) missing.push("tipo de imunidade do ISS");
	if (invoice.iss_withheld && withholdingBlock(company, invoice.iss_taxation)) missing.push("retenção do ISS como \"Não retido\"");
	if (invoice.iss_rate === null && issRateNeeded(company, invoice.iss_taxation, invoice.iss_withheld)) missing.push("alíquota do ISS");
	if (invoice.iss_taxation !== "tributavel" && hasSpecialRegime(company)) missing.push("regime especial \"Nenhum\" na empresa (os outros só valem para operação tributável)");
	if (cityAgreementMatters(company, invoice.iss_taxation) && company?.nfse_city_agreement == null) missing.push("se a prefeitura é conveniada (responder no cadastro da empresa)");
	if (invoice.iss_taxation === "exportacao") missing.push("dados do exterior (a exportação de serviço ainda não está pronta no sistema)");
	if (!invoice.pis_cofins_cst && (invoice.pis_rate > 0 || invoice.cofins_rate > 0 || invoice.csll_withheld)) missing.push("CST do PIS/COFINS");
	const approx = approxTaxMissing(taxFieldsFromRow(invoice), simplesStatus(company));
	if (approx) missing.push(approx);
	return missing;
}
/** O que falta no cadastro da EMPRESA (prestador) para emitir a NFS-e. */
function providerMissing(company) {
	if (!company) return ["Abra uma empresa."];
	const missing = [];
	const doc = onlyDigits(company.document);
	if (doc.length !== 11 && doc.length !== 14) missing.push("CPF ou CNPJ da empresa");
	if (!company.nfse_enabled) missing.push("marcar \"Emissão de NFS-e\"");
	if (!company.tax_regime && doc.length === 14) missing.push("enquadramento (regime tributário)");
	if (company.tax_regime === "simples" && !company.simples_tax_mode) missing.push("apuração do Simples (ME/EPP)");
	if (hasSpecialRegime(company) && (company.tax_regime === "simples_mei" || company.tax_regime === "simples" && company.simples_tax_mode === 1)) missing.push("regime especial \"Nenhum\" (MEI e quem paga o ISS pelo Simples não usam outro)");
	if (onlyDigits(company.zip_code).length !== 8) missing.push("CEP");
	if (!company.street?.trim()) missing.push("rua do endereço");
	if (!company.address_number?.trim()) missing.push("número do endereço");
	if (onlyDigits(company.city_code).length !== 7) missing.push("código IBGE da cidade");
	return missing;
}
/** Tudo o que falta para gerar o XML ou emitir (fora o certificado e o pagamento) */
function emissionProblems(invoice, company, client) {
	return [
		...invoiceMissing(invoice, company).map((item) => `Nota: ${item}`),
		...providerMissing(company).map((item) => `Empresa: ${item}`),
		...takerMissing(client).filter((item) => !item.startsWith("e-mail")).map((item) => `Cliente: ${item}`)
	];
}
/** O que falta no cadastro do CLIENTE (tomador). */
function takerMissing(client) {
	if (!client) return ["escolha o cliente (tomador)"];
	const missing = [];
	const doc = onlyDigits(client.document);
	if (doc.length !== 11 && doc.length !== 14) missing.push("CPF ou CNPJ do cliente");
	if (onlyDigits(client.zip_code).length !== 8) missing.push("CEP do cliente");
	if (!client.street?.trim()) missing.push("rua do cliente");
	if (!client.address_number?.trim()) missing.push("número do endereço do cliente");
	if (!client.neighborhood?.trim()) missing.push("bairro do cliente");
	if (onlyDigits(client.city_code).length !== 7) missing.push("código IBGE da cidade do cliente");
	if (!client.email?.trim()) missing.push("e-mail do cliente (para enviar a nota)");
	return missing;
}
// src/utils/nfseXml.ts
/**
* XML da DPS (o pedido da NFS-e), no leiaute nacional 1.02 (NT 009), em
* produção desde 08/12/2026 e o único aceito no ambiente de teste do governo.
* Formato conferido nos esquemas XSD de 08/12/2026 do Portal da NFS-e.
* A ordem dos campos faz parte do formato: não trocar.
*/
const LAYOUT_VERSION = "1.02";
const APP_VERSION = "RazaoFinanceARC_0.1";
const TAXATION_CODES = {
	tributavel: 1,
	imunidade: 2,
	exportacao: 3,
	nao_incidencia: 4
};
const SPECIAL_REGIME_CODES = {
	nenhum: 0,
	cooperativa: 1,
	estimativa: 2,
	microempresa_municipal: 3,
	notario_registrador: 4,
	profissional_autonomo: 5,
	sociedade_profissionais: 6
};
const digits$1 = (value) => (value ?? "").replace(/\D/g, "");
const decimal = (value) => Number(value || 0).toFixed(2);
/** O leiaute só aceita letras e símbolos comuns: troca aspas e traços especiais e tira o resto (ex.: emoji) */
function clean(value, max, keepLines = false) {
	return (value ?? "").normalize("NFC").replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, "\"").replace(/[\u2010-\u2015\u2022]/g, "-").replace(/\u2026/g, "...").replace(/\r\n?/g, "\n").replace(/[^\n\x20-\x7E\u00A1-\u00FF]/g, " ").split("\n").map((line) => line.replace(/ +/g, " ").trim()).join(keepLines ? "\n" : " ").trim().slice(0, max).trim();
}
/** <nome>texto</nome>; vazio não entra no arquivo */
function tag(name, value) {
	if (value === null || value === void 0 || value === "") return "";
	return `<${name}>${String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</${name}>`;
}
/** Grupo com outros campos dentro; sem nada dentro, não entra */
const group = (name, ...children) => {
	const content = children.join("");
	return content && `<${name}>${content}</${name}>`;
};
const document = (value) => tag(digits$1(value).length === 14 ? "CNPJ" : "CPF", digits$1(value));
function phone(value) {
	const number = digits$1(value);
	return tag("fone", number.length >= 6 && number.length <= 20 ? number : "");
}
/** Data e hora da emissão no horário de Brasília: agora, ou meio-dia quando a nota é de um dia anterior */
function emissionMoment(issueDate, now) {
	const [today, time] = now.toLocaleString("sv-SE", { timeZone: "America/Sao_Paulo" }).split(" ");
	return `${issueDate}T${issueDate === today ? time : issueDate > today ? "00:00:00" : "12:00:00"}-03:00`;
}
function takerXml(client) {
	return group("toma", document(client.document), tag("IM", clean(client.municipal_registration, 15)), tag("xNome", clean(client.name, 300)), group("end", group("endNac", tag("cMun", digits$1(client.city_code)), tag("CEP", digits$1(client.zip_code))), tag("xLgr", clean(client.street, 255)), tag("nro", clean(client.address_number, 60)), tag("xCpl", clean(client.complement, 156)), tag("xBairro", clean(client.neighborhood, 60))), phone(client.phone), tag("email", clean(client.email, 80)));
}
function federalTaxesXml(invoice) {
	const hasRates = invoice.pis_rate > 0 || invoice.cofins_rate > 0;
	const amount = (name, value) => tag(name, value > 0 ? decimal(value) : "");
	const contributions = [
		invoice.pis_withheld ? invoice.pis_amount : 0,
		invoice.cofins_withheld ? invoice.cofins_amount : 0,
		invoice.csll_withheld ? invoice.csll_amount : 0
	].reduce((cents, value) => cents + Math.round(value * 100), 0) / 100;
	return group("tribFed", invoice.pis_cofins_cst ? group("piscofins", tag("CST", invoice.pis_cofins_cst), hasRates ? tag("vBCPisCofins", decimal(invoice.tax_base)) + tag("pAliqPis", decimal(invoice.pis_rate)) + tag("pAliqCofins", decimal(invoice.cofins_rate)) + tag("vPis", decimal(invoice.pis_amount)) + tag("vCofins", decimal(invoice.cofins_amount)) : "", hasRates || invoice.csll_withheld ? tag("tpRetPisCofins", pisCofinsRetentionCode(invoice.pis_withheld, invoice.cofins_withheld, invoice.csll_withheld)) : "") : "", amount("vRetCP", invoice.inss_amount), amount("vRetIRRF", invoice.irrf_amount), amount("vRetCSLL", contributions));
}
function approxTaxesXml(invoice) {
	const taxes = taxFieldsFromRow(invoice);
	return group("totTrib", taxes.approxTaxType === "valor" ? group("vTotTrib", tag("vTotTribFed", decimal(taxes.approxTaxFederalAmount)), tag("vTotTribEst", decimal(taxes.approxTaxStateAmount)), tag("vTotTribMun", decimal(taxes.approxTaxMunicipalAmount))) : taxes.approxTaxType === "percentual" ? group("pTotTrib", tag("pTotTribFed", decimal(taxes.approxTaxFederal)), tag("pTotTribEst", decimal(taxes.approxTaxState)), tag("pTotTribMun", decimal(taxes.approxTaxMunicipal))) : taxes.approxTaxType === "simples" ? tag("pTotTribSN", decimal(taxes.simplesRate)) : tag("indTotTrib", 0));
}
/**
* Monta o XML da DPS, ainda sem a assinatura digital.
* Usa o próximo número do prestador sem gastar: outra nota pode ficar com ele.
* Antes de chamar, conferir com emissionProblems() se não falta nada.
*/
function buildDpsXml({ invoice, company, client, provider }, now = /* @__PURE__ */ new Date()) {
	const companyDocument = digits$1(company.document);
	const series = provider.nfse_series ?? "";
	const number = String(provider.nfse_next_number);
	const status = simplesStatus(company);
	const id = [
		"DPS",
		digits$1(company.city_code),
		companyDocument.length === 14 ? "2" : "1",
		companyDocument.padStart(14, "0"),
		series.padStart(5, "0"),
		number.padStart(15, "0")
	].join("");
	const body = [
		tag("tpAmb", provider.nfse_environment === "producao" ? 1 : 2),
		tag("dhEmi", emissionMoment(invoice.issue_date, now)),
		tag("verAplic", APP_VERSION),
		tag("serie", series),
		tag("nDPS", number),
		tag("dCompet", invoice.competence_date),
		tag("tpEmit", 1),
		tag("finNFSe", 0),
		tag("cLocEmi", digits$1(company.city_code)),
		group("prest", document(company.document), tag("IM", company.nfse_send_im === false ? "" : clean(company.municipal_registration, 15)), phone(company.phone), tag("email", clean(company.email, 80)), group("regTrib", tag("opSimpNac", status ?? 1), tag("regApTribSN", status === 3 ? company.simples_tax_mode : ""), tag("regEspTrib", SPECIAL_REGIME_CODES[company.special_tax_regime ?? "nenhum"]))),
		takerXml(client),
		tag("indDest", 0),
		group("serv", group("locPrest", tag("cLocPrestacao", invoice.service_city_code)), group("cServ", tag("cTribNac", digits$1(invoice.national_tax_code)), tag("cTribMun", status === 2 ? "" : digits$1(invoice.municipal_tax_code)), tag("cNBS", digits$1(invoice.nbs_code)), tag("cIntContrib", invoice.service_code.replace(/[^a-zA-Z0-9]/g, "").slice(0, 20)), tag("xDescServ", clean(invoice.description, 2e3, true))), group("infoCompl", tag("xInfComp", clean(invoice.notes, 2e3)))),
		group("valores", group("vServPrest", tag("vServ", decimal(invoice.amount))), group("vDescCondIncond", tag("vDescIncond", invoice.unconditional_discount > 0 ? decimal(invoice.unconditional_discount) : "")), group("vAjusteBC", tag("vAjusteBCISSQN", invoice.deductions > 0 ? decimal(invoice.deductions) : "")), group("trib", group("tribMun", tag("tribISSQN", TAXATION_CODES[invoice.iss_taxation]), tag("tpImunidade", invoice.iss_taxation === "imunidade" ? invoice.iss_immunity_type : ""), tag("tpRetISSQN", invoice.iss_withheld ? 2 : 1), tag("pAliq", invoice.iss_rate !== null && issRateGoesInXml(company, invoice.iss_taxation, invoice.iss_withheld) ? decimal(invoice.iss_rate) : "")), federalTaxesXml(invoice), approxTaxesXml(invoice))),
		invoice.ibs_cbs_cst && invoice.ibs_cbs_class_trib ? group("IBSCBS", tag("cIndOp", ibsCbsTaxed(invoice.ibs_cbs_cst) ? invoice.ibs_cbs_ind_op : ""), group("valores", group("trib", tag("CST", invoice.ibs_cbs_cst), tag("cClassTrib", invoice.ibs_cbs_class_trib)))) : ""
	].join("");
	return `<?xml version="1.0" encoding="UTF-8"?>\n<DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="${LAYOUT_VERSION}"><infDPS Id="${id}">${body}</infDPS></DPS>`;
}
// supabase/nfse-emit-src/certificate.ts
const NFSE_NS = "http://www.sped.fazenda.gov.br/nfse";
const DSIG_NS = "http://www.w3.org/2000/09/xmldsig#";
const EXC_C14N = "http://www.w3.org/2001/10/xml-exc-c14n#";
function toBase64$1(bytes) {
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary);
}
const fromBinary = (text) => Uint8Array.from(text, (char) => char.charCodeAt(0));
function openA1(pfxBase64, password) {
	const p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(forge.util.decode64(pfxBase64)), false, password);
	const bags = (type) => p12.getBags({ bagType: type })[type] ?? [];
	const key = [...bags(forge.pki.oids.pkcs8ShroudedKeyBag), ...bags(forge.pki.oids.keyBag)].map((bag) => bag.key).find(Boolean);
	const certs = bags(forge.pki.oids.certBag).map((bag) => bag.cert).filter((cert) => Boolean(cert));
	const holder = key && certs.find((cert) => cert.publicKey.n.equals(key.n));
	if (!key || !holder) throw new Error("O certificado guardado não tem a chave privada do titular.");
	const subject = String(holder.subject.getField("CN")?.value ?? "");
	const pkcs8 = forge.pki.wrapRsaPrivateKey(forge.pki.privateKeyToAsn1(key));
	return {
		certChainPem: [holder, ...certs.filter((cert) => cert !== holder)].map((cert) => forge.pki.certificateToPem(cert)).join(""),
		keyPem: forge.pki.privateKeyInfoToPem(pkcs8),
		certBase64: forge.util.encode64(forge.asn1.toDer(forge.pki.certificateToAsn1(holder)).getBytes()),
		keyPkcs8: fromBinary(forge.asn1.toDer(pkcs8).getBytes()),
		document: (subject.split(":").pop() ?? "").replace(/\D/g, ""),
		validUntil: holder.validity.notAfter
	};
}
/**
* Assina a DPS: RSA-SHA256 sobre o <infDPS>, com a assinatura logo depois dele.
* O XML vem do nosso próprio gerador, já na forma canônica (sem espaços,
* comentários, prefixos nem elementos vazios). Por isso a forma canônica do
* <infDPS> é ele mesmo com o namespace que herdaria do <DPS>.
*/
async function signDps(xml, a1) {
	const match = /<infDPS Id="(DPS\d{42})">[\s\S]*<\/infDPS>/.exec(xml);
	if (!match || xml.includes("<Signature") || /\r|<!--|\/>/.test(xml)) throw new Error("XML da DPS fora do formato esperado para assinar.");
	const encoder = new TextEncoder();
	const canonical = match[0].replace("<infDPS ", `<infDPS xmlns="${NFSE_NS}" `);
	const digest = toBase64$1(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(canonical))));
	const signedInfo = (ns) => `<SignedInfo${ns}><CanonicalizationMethod Algorithm="${EXC_C14N}"></CanonicalizationMethod><SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"></SignatureMethod><Reference URI="#${match[1]}"><Transforms><Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"></Transform><Transform Algorithm="${EXC_C14N}"></Transform></Transforms><DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></DigestMethod><DigestValue>${digest}</DigestValue></Reference></SignedInfo>`;
	const key = await crypto.subtle.importKey("pkcs8", a1.keyPkcs8, {
		name: "RSASSA-PKCS1-v1_5",
		hash: "SHA-256"
	}, false, ["sign"]);
	const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, encoder.encode(signedInfo(` xmlns="${DSIG_NS}"`)));
	return xml.replace("</infDPS></DPS>", () => `</infDPS><Signature xmlns="${DSIG_NS}">${signedInfo("")}<SignatureValue>${toBase64$1(new Uint8Array(signature))}</SignatureValue><KeyInfo><X509Data><X509Certificate>${a1.certBase64}</X509Certificate></X509Data></KeyInfo></Signature></DPS>`);
}
/** Certificado descartável, só para testar se a conexão com certificado funciona no servidor */
async function throwawayA1() {
	const pair = await crypto.subtle.generateKey({
		name: "RSASSA-PKCS1-v1_5",
		modulusLength: 2048,
		publicExponent: new Uint8Array([
			1,
			0,
			1
		]),
		hash: "SHA-256"
	}, true, ["sign", "verify"]);
	const keyPem = `-----BEGIN PRIVATE KEY-----\n${toBase64$1(new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey))).replace(/(.{64})/g, "$1\n").trimEnd()}\n-----END PRIVATE KEY-----\n`;
	const key = forge.pki.privateKeyFromPem(keyPem);
	const cert = forge.pki.createCertificate();
	cert.publicKey = forge.pki.setRsaPublicKey(key.n, key.e);
	cert.serialNumber = "01";
	cert.validity.notBefore = /* @__PURE__ */ new Date(Date.now() - 36e5);
	cert.validity.notAfter = new Date(Date.now() + 864e5);
	const name = [{
		name: "commonName",
		value: "Teste de conexao"
	}];
	cert.setSubject(name);
	cert.setIssuer(name);
	cert.sign(key, forge.md.sha256.create());
	return {
		certChainPem: forge.pki.certificateToPem(cert),
		keyPem
	};
}
// supabase/nfse-emit-src/main.ts
const ALLOWED_ORIGINS = [
	"https://razao-finance-arc.vercel.app",
	"http://localhost:5173",
	"http://localhost:4173"
];
const PORTAL = "https://sefin.producaorestrita.nfse.gov.br/SefinNacional";
const UUID_RULE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PORTAL_TIMEOUT = 35e3;
var Refusal = class extends Error {
	status;
	constructor(message, status = 400) {
		super(message);
		this.status = status;
	}
};
const digits = (value) => (value ?? "").replace(/\D/g, "");
const errorText = (error) => error instanceof Error ? error.message : String(error);
function corsHeaders(origin) {
	return {
		"Access-Control-Allow-Origin": origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
		"Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
		"Access-Control-Allow-Methods": "POST, OPTIONS",
		Vary: "Origin"
	};
}
/** Primeira chave de uma lista do Supabase (JSON {"default": "..."} ou texto puro) */
function firstKey(name) {
	const raw = Deno.env.get(name) ?? "";
	try {
		const parsed = JSON.parse(raw);
		return parsed.default ?? Object.values(parsed)[0] ?? "";
	} catch {
		return raw;
	}
}
const fromBase64 = (text) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
function toBase64(bytes) {
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary);
}
async function pipe(bytes, stream) {
	return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}
const gzipBase64 = async (text) => toBase64(await pipe(new TextEncoder().encode(text), new CompressionStream("gzip")));
const gunzipBase64 = async (text) => new TextDecoder().decode(await pipe(fromBase64(text), new DecompressionStream("gzip")));
/** Mesma chave da função "nfse-certificate", que guardou o certificado */
async function decryptor(serviceKey) {
	const secret = Deno.env.get("NFSE_CERT_KEY") || serviceKey;
	const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${secret}|nfse-certificate|v1`));
	const key = await crypto.subtle.importKey("raw", hash, "AES-GCM", false, ["decrypt"]);
	return async (text) => {
		const [version, iv, data] = text.split(":");
		if (version !== "v1") throw new Error("Formato do certificado guardado desconhecido.");
		return new TextDecoder().decode(await crypto.subtle.decrypt({
			name: "AES-GCM",
			iv: fromBase64(iv)
		}, key, fromBase64(data)));
	};
}
/** Conexão com o portal: apresenta o certificado e usa HTTP/1.1 (o portal recusa HTTP/2) */
function portalClient(cert) {
	const http = Deno.createHttpClient({
		cert: cert.certChainPem,
		key: cert.keyPem,
		http1: true,
		http2: false
	});
	return async (method, path, body) => {
		const response = await fetch(`${PORTAL}${path}`, {
			method,
			client: http,
			redirect: "manual",
			headers: {
				Accept: "application/json",
				...body ? { "Content-Type": "application/json" } : {}
			},
			body: body ? JSON.stringify(body) : void 0,
			signal: AbortSignal.timeout(PORTAL_TIMEOUT)
		});
		const text = await response.text();
		try {
			return {
				status: response.status,
				body: JSON.parse(text)
			};
		} catch {
			return {
				status: response.status,
				body: null
			};
		}
	};
}
/** Mensagens de erro do portal: vêm em "erros" (lista) ou "erro" (uma ou lista) */
function portalErrors(body) {
	const raw = body?.erros ?? body?.Erros ?? body?.erro ?? body?.Erro;
	return (Array.isArray(raw) ? raw : raw ? [raw] : []).map((item) => ({
		code: item.codigo ?? item.Codigo ?? "",
		text: [item.descricao ?? item.Descricao, item.complemento ?? item.Complemento].filter(Boolean).join(" ")
	})).filter((item) => item.code || item.text);
}
const describe = (errors) => errors.map((item) => [item.code, item.text].filter(Boolean).join(": ")).join("\n");
async function authorized(accessKey, nfseGzip, alerts) {
	const nfseXml = await gunzipBase64(String(nfseGzip ?? "")).catch(() => "");
	return {
		result: "autorizada",
		accessKey,
		nfseXml: nfseXml || void 0,
		nfseNumber: /<(?:\w+:)?nNFSe>(\d+)</.exec(nfseXml)?.[1],
		alerts
	};
}
const signatureOf = (xml) => [...xml.matchAll(/<(?:\w+:)?SignatureValue[^>]*>([^<]+)</g)].map((match) => match[1].replace(/\s/g, ""));
/** O portal já tem esta DPS? null = não tem (pode enviar) */
async function lookup(portal, dpsId, dpsXml) {
	const found = await portal("GET", `/dps/${dpsId}`);
	if (found.status === 404) return null;
	const accessKey = String(found.body?.chaveAcesso ?? "");
	if (found.status !== 200 || !accessKey) return {
		result: "pendente",
		reason: `O portal não respondeu à consulta da nota (código ${found.status}).`
	};
	const nfse = await portal("GET", `/nfse/${accessKey}`);
	if (nfse.status !== 200 || !nfse.body?.nfseXmlGZipB64) return {
		result: "pendente",
		reason: `A nota existe no portal, mas não deu para baixar agora (código ${nfse.status}).`
	};
	const outcome = await authorized(accessKey, nfse.body.nfseXmlGZipB64);
	if (!outcome.nfseXml || !signatureOf(outcome.nfseXml).includes(signatureOf(dpsXml)[0])) return {
		result: "rejeitada",
		releaseNumber: true,
		reason: "Este número da série já foi usado em outra nota no portal. Confira o próximo número no cadastro do prestador e emita de novo."
	};
	return outcome;
}
/** Envia o XML assinado. Só dá "rejeitada" quando é certo que a nota não nasceu. */
async function send(portal, dpsId, dpsXml) {
	const reply = await portal("POST", "/nfse", { dpsXmlGZipB64: await gzipBase64(dpsXml) });
	const accessKey = String(reply.body?.chaveAcesso ?? "");
	if (reply.status >= 200 && reply.status < 300 && accessKey) return authorized(accessKey, reply.body?.nfseXmlGZipB64, reply.body?.alertas);
	const errors = portalErrors(reply.body);
	if (errors.some((item) => item.code === "E0014")) return await lookup(portal, dpsId, dpsXml) ?? {
		result: "rejeitada",
		releaseNumber: true,
		reason: describe(errors)
	};
	if (reply.status >= 400 && reply.status < 500 && reply.status !== 408 && reply.status !== 429) return {
		result: "rejeitada",
		reason: describe(errors) || (reply.status === 401 || reply.status === 403 || reply.status === 495 || reply.status === 496 ? `O portal não aceitou o certificado digital da empresa (código ${reply.status}).` : `O portal recusou o envio (código ${reply.status}).`)
	};
	return {
		result: "pendente",
		reason: describe(errors) || `O portal está instável (código ${reply.status}).`
	};
}
Deno.serve(async (request) => {
	const cors = corsHeaders(request.headers.get("Origin"));
	const reply = (body, status = 200) => new Response(JSON.stringify(body), {
		status,
		headers: {
			...cors,
			"Content-Type": "application/json"
		}
	});
	if (request.method === "OPTIONS") return new Response(null, {
		status: 204,
		headers: cors
	});
	try {
		if (request.method !== "POST") throw new Refusal("Método não permitido.", 405);
		const url = Deno.env.get("SUPABASE_URL");
		const anonKey = firstKey("SUPABASE_PUBLISHABLE_KEYS") || Deno.env.get("SUPABASE_ANON_KEY");
		const serviceKey = firstKey("SUPABASE_SECRET_KEYS") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
		if (!url || !anonKey || !serviceKey) throw new Error("Chaves do Supabase não encontradas na função.");
		const asCaller = createClient(url, anonKey, {
			global: { headers: { Authorization: request.headers.get("Authorization") ?? "" } },
			auth: { persistSession: false }
		});
		const { data: callerData, error: callerError } = await asCaller.auth.getUser();
		if (callerError || !callerData.user) throw new Refusal("Faça login de novo.", 401);
		const userId = callerData.user.id;
		const body = await request.json().catch(() => ({}));
		if (body.action === "testar-conexao") try {
			const answer = await portalClient(await throwawayA1())("GET", `/dps/DPS${"0".repeat(42)}`);
			return reply({
				ok: true,
				status: answer.status,
				erros: describe(portalErrors(answer.body))
			});
		} catch (error) {
			return reply({
				ok: false,
				detalhe: errorText(error)
			});
		}
		if (body.action !== "emitir") throw new Refusal("Ação desconhecida.");
		const invoiceId = String(body.invoiceId ?? "");
		if (!UUID_RULE.test(invoiceId)) throw new Refusal("Nota inválida.");
		const { data, error } = await asCaller.rpc("service_invoice_emission_data", { p_invoice_id: invoiceId });
		if (error) throw new Refusal(error.message);
		const { invoice, company, client, provider } = data;
		const resuming = invoice.status === "processando";
		if ((resuming ? invoice.environment : provider?.nfse_environment) === "producao") throw new Refusal("A emissão em produção ainda não está ligada. Use o ambiente de homologação no cadastro do prestador.");
		if (!resuming) {
			const problems = emissionProblems({
				...invoice,
				series: provider?.nfse_series ?? null
			}, company, client);
			if (problems.length > 0) throw new Refusal(`Antes de emitir, complete:\n• ${problems.join("\n• ")}`);
		}
		const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
		const { data: stored, error: storedError } = await admin.from("company_certificates").select("encrypted_pfx, encrypted_password").eq("company_id", company.id).maybeSingle();
		if (storedError) throw new Error(storedError.message);
		if (!stored) throw new Refusal("Importe o certificado digital A1 no cadastro da empresa antes de emitir.");
		const decrypt = await decryptor(serviceKey);
		const a1 = await (async () => openA1(await decrypt(stored.encrypted_pfx), await decrypt(stored.encrypted_password)))().catch((cause) => {
			console.error(cause);
			throw new Refusal("Não foi possível abrir o certificado guardado. Importe o certificado de novo no cadastro da empresa.");
		});
		if (a1.validUntil.getTime() < Date.now()) throw new Refusal(`O certificado digital venceu em ${a1.validUntil.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}. Importe o novo.`);
		const companyDocument = digits(company.document);
		const sameHolder = companyDocument.length === 14 && a1.document.length === 14 ? companyDocument.slice(0, 8) === a1.document.slice(0, 8) : companyDocument === a1.document;
		if (a1.document && !sameHolder) throw new Refusal("O certificado digital é de outro CPF/CNPJ. Importe o certificado desta empresa.");
		const buildSigned = async (series, number) => {
			const xml = buildDpsXml({
				invoice,
				company,
				client,
				provider: {
					...provider,
					nfse_series: series,
					nfse_next_number: number,
					nfse_environment: "homologacao"
				}
			}, /* @__PURE__ */ new Date(Date.now() - 3e4));
			return {
				id: /Id="(DPS\d{42})"/.exec(xml)?.[1] ?? "",
				xml: await signDps(xml, a1)
			};
		};
		if (!resuming) await buildSigned(provider.nfse_series, 1);
		const portal = portalClient(a1);
		const { data: started, error: startError } = await admin.rpc("service_invoice_start_emission", {
			p_invoice_id: invoiceId,
			p_user_id: userId,
			p_updated_at: invoice.updated_at
		});
		if (startError) throw new Refusal(startError.message);
		let outcome;
		try {
			let dps = {
				id: String(started.dps_id ?? ""),
				xml: String(started.dps_xml ?? "")
			};
			let known = null;
			if (dps.xml) known = await lookup(portal, dps.id, dps.xml);
			else {
				dps = await buildSigned(started.series, Number(started.number));
				const { error: saveError } = await admin.from("service_invoice_emissions").update({
					dps_id: dps.id,
					dps_xml: dps.xml
				}).eq("invoice_id", invoiceId).select("invoice_id").single();
				if (saveError) throw new Error(`o XML não foi guardado (${saveError.message})`);
			}
			outcome = known ?? await send(portal, dps.id, dps.xml);
		} catch (cause) {
			console.error(cause);
			outcome = {
				result: "pendente",
				reason: `Sem resposta do portal: ${errorText(cause)}`
			};
		}
		const { data: status, error: finishError } = await admin.rpc("service_invoice_finish_emission", {
			p_invoice_id: invoiceId,
			p_user_id: userId,
			p_result: outcome.result,
			p_reason: outcome.reason ?? null,
			p_access_key: outcome.accessKey ?? null,
			p_nfse_number: outcome.nfseNumber ?? null,
			p_nfse_xml: outcome.nfseXml ?? null,
			p_alerts: outcome.alerts ?? null,
			p_release_number: outcome.releaseNumber ?? false
		});
		if (finishError) throw new Error(finishError.message);
		return reply({
			status,
			reason: outcome.reason ?? null,
			nfseNumber: outcome.nfseNumber ?? null,
			accessKey: outcome.accessKey ?? null
		});
	} catch (error) {
		if (error instanceof Refusal) return reply({ error: error.message }, error.status);
		console.error(error);
		return reply({ error: "Erro inesperado na emissão. Atualize a tela e veja o status da nota antes de tentar de novo." }, 500);
	}
});
