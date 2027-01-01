import { useEffect, useMemo, useState } from "react";

import CodeSearch from "../../../components/CodeSearch/CodeSearch";
import RateInput from "../../../components/RateInput/RateInput";
import { CFOP_IN_STATE, CFOP_OUT_STATE, ICMS_CSOSN, ICMS_CST, IPI_CST, PRODUCT_ORIGINS } from "../../../data/products";
import type { FiscalTable } from "../../../data/products";
import type { Company } from "../../../types/company";
import type { ProductFormData } from "../../../types/product";
import { PIS_COFINS_CST } from "../../../types/service";
import { formatCest, formatNcm } from "../productFormData";

type ProductFiscalTabProps = {
  form: ProductFormData;
  company: Company | undefined;
  onChange: (changes: Partial<ProductFormData>) => void;
};

type RateKey =
  | "icmsRate" | "icmsBaseReduction" | "icmsStMva" | "icmsStRate" | "fcpRate"
  | "ipiRate" | "pisRate" | "cofinsRate" | "isRate";

type ReformTables = typeof import("../../../data/products/classTrib");

// Nas saídas: 01 a 09, 49 e 99
const SALE_PIS_COFINS = PIS_COFINS_CST.filter(([code]) => code !== "00" && (code <= "49" || code === "99"));

/** Aba Fiscal: classificação, ICMS, IPI, PIS/COFINS e, se a empresa usa, a reforma tributária. */
function ProductFiscalTab({ form, company, onChange }: ProductFiscalTabProps) {
  const isNormal = company?.tax_regime === "normal";
  const usesReform = Boolean(company?.use_tax_reform);

  const [tables, setTables] = useState<ReformTables | null>(null);
  const [tablesError, setTablesError] = useState("");

  useEffect(() => {
    let alive = true;

    if (usesReform) {
      import("../../../data/products/classTrib")
        .then(data => {
          if (alive) setTables(data);
        })
        .catch(() => {
          if (alive) setTablesError("Não foi possível carregar a tabela da reforma tributária. Recarregue a página.");
        });
    }

    return () => {
      alive = false;
    };
  }, [usesReform]);

  const cstOptions = useMemo(
    () => tables && tables.PRODUCT_CST_TABLE.map(([code, description]) => ({ code, display: code, description })),
    [tables]
  );

  const classOptions = useMemo(
    () => tables && tables.PRODUCT_CLASS_TRIB_TABLE
      .filter(([, cst]) => !form.ibsCbsCst || cst === form.ibsCbsCst)
      .map(([code, cst, description, reduction]) => ({
        code,
        display: code,
        description,
        detail: `CST ${cst}${reduction > 0 ? ` · redução de ${reduction.toLocaleString("pt-BR")}%` : ""}`
      })),
    [tables, form.ibsCbsCst]
  );

  const classCst = (code: string) => tables?.PRODUCT_CLASS_TRIB_TABLE.find(row => row[0] === code)?.[1] ?? "";

  function select(key: "icmsCst" | "ipiCst" | "pisCst" | "cofinsCst", label: string, table: FiscalTable) {
    const value = form[key];

    return (
      <div className="arc-field">
        <label htmlFor={`prod-${key}`}>{label}</label>
        <select id={`prod-${key}`} value={value} onChange={event => onChange({ [key]: event.target.value })}>
          <option value="">Não informar</option>
          {value && !table.some(([code]) => code === value) && <option value={value}>{value} (fora da tabela deste regime)</option>}
          {table.map(([code, text]) => <option key={code} value={code}>{code} - {text}</option>)}
        </select>
      </div>
    );
  }

  function rate(key: RateKey, label: string, max = 100) {
    return (
      <div className="arc-field">
        <label htmlFor={`prod-${key}`}>{label}</label>
        <RateInput id={`prod-${key}`} value={form[key]} max={max} onChange={value => onChange({ [key]: value ?? 0 })} />
      </div>
    );
  }

  function cfop(key: "cfopInState" | "cfopOutState", label: string, table: FiscalTable) {
    const known = table.find(([code]) => code === form[key]);

    return (
      <div className="arc-field">
        <label htmlFor={`prod-${key}`}>{label}</label>
        <input
          id={`prod-${key}`}
          list={`prod-${key}-list`}
          inputMode="numeric"
          autoComplete="off"
          value={form[key]}
          onChange={event => onChange({ [key]: event.target.value.replace(/\D/g, "").slice(0, 4) })}
          placeholder={table[1][0]}
        />
        <datalist id={`prod-${key}-list`}>
          {table.map(([code, text]) => <option key={code} value={code}>{text}</option>)}
        </datalist>
        {known && <small className="arc-hint">{known[1]}</small>}
      </div>
    );
  }

  return (
    <>
      <div className="svc-section-title">Classificação</div>
      <div className="arc-form-grid svc-grid-3">
        <div className="arc-field">
          <label htmlFor="prod-ncm">NCM</label>
          <input
            id="prod-ncm"
            inputMode="numeric"
            autoComplete="off"
            value={form.ncm}
            onChange={event => onChange({ ncm: formatNcm(event.target.value) })}
            placeholder="0000.00.00"
          />
        </div>

        <div className="arc-field">
          <label htmlFor="prod-cest">CEST</label>
          <input
            id="prod-cest"
            inputMode="numeric"
            autoComplete="off"
            value={form.cest}
            onChange={event => onChange({ cest: formatCest(event.target.value) })}
            placeholder="00.000.00"
          />
        </div>

        <div className="arc-field">
          <label htmlFor="prod-benefit">Código de benefício fiscal (cBenef)</label>
          <input
            id="prod-benefit"
            autoComplete="off"
            maxLength={10}
            value={form.benefitCode}
            onChange={event => onChange({ benefitCode: event.target.value.toUpperCase().replace(/[^0-9A-Z]/g, "") })}
          />
        </div>

        <div className="arc-field arc-field-full">
          <label htmlFor="prod-origin">Origem da mercadoria</label>
          <select id="prod-origin" value={form.origin} onChange={event => onChange({ origin: Number(event.target.value) })}>
            {PRODUCT_ORIGINS.map(([code, text]) => <option key={code} value={code}>{code} - {text}</option>)}
          </select>
        </div>
      </div>

      <div className="svc-section-title">ICMS</div>
      <div className="arc-form-grid svc-grid-3">
        {cfop("cfopInState", "CFOP dentro do estado", CFOP_IN_STATE)}
        {cfop("cfopOutState", "CFOP fora do estado", CFOP_OUT_STATE)}
        {select("icmsCst", isNormal ? "CST do ICMS" : "CSOSN", isNormal ? ICMS_CST : ICMS_CSOSN)}
        {rate("icmsRate", "Alíquota do ICMS (%)")}
        {rate("icmsBaseReduction", "Redução da base (%)")}
        {rate("fcpRate", "Fundo de pobreza - FCP (%)")}
        {rate("icmsStMva", "MVA da substituição tributária (%)", 999)}
        {rate("icmsStRate", "Alíquota do ICMS-ST (%)")}
      </div>

      <div className="svc-section-title">IPI, PIS e COFINS</div>
      <div className="arc-form-grid">
        {select("ipiCst", "CST do IPI", IPI_CST)}
        {rate("ipiRate", "Alíquota do IPI (%)")}
        {select("pisCst", "CST do PIS", SALE_PIS_COFINS)}
        {rate("pisRate", "Alíquota do PIS (%)")}
        {select("cofinsCst", "CST da COFINS", SALE_PIS_COFINS)}
        {rate("cofinsRate", "Alíquota da COFINS (%)")}
      </div>

      {usesReform && (
        <>
          <div className="svc-section-title">
            Reforma tributária <span className="svc-optional">opcional</span>
          </div>
          {tablesError && <div className="arc-form-error">{tablesError}</div>}
          <div className="arc-form-grid">
            <div className="arc-field">
              <label htmlFor="prod-ibscst">CST do IBS/CBS</label>
              <CodeSearch
                id="prod-ibscst"
                value={form.ibsCbsCst}
                options={cstOptions}
                onChange={code => onChange({
                  ibsCbsCst: code,
                  // A classificação precisa ser do mesmo CST
                  ibsCbsClassTrib: code && classCst(form.ibsCbsClassTrib) === code ? form.ibsCbsClassTrib : ""
                })}
                placeholder="Buscar CST"
              />
            </div>

            <div className="arc-field">
              <label htmlFor="prod-classtrib">Classificação tributária (cClassTrib)</label>
              <CodeSearch
                id="prod-classtrib"
                value={form.ibsCbsClassTrib}
                options={classOptions}
                onChange={code => onChange({ ibsCbsClassTrib: code, ibsCbsCst: classCst(code) || form.ibsCbsCst })}
                placeholder="Buscar classificação"
              />
            </div>
          </div>

          <div className="arc-form-grid svc-grid-3">
            <div className="arc-field">
              <label htmlFor="prod-iscst">CST do Imposto Seletivo</label>
              <input
                id="prod-iscst"
                inputMode="numeric"
                autoComplete="off"
                value={form.isCst}
                onChange={event => onChange({ isCst: event.target.value.replace(/\D/g, "").slice(0, 3) })}
                placeholder="000"
              />
            </div>

            <div className="arc-field">
              <label htmlFor="prod-isclass">Classificação do Imposto Seletivo</label>
              <input
                id="prod-isclass"
                inputMode="numeric"
                autoComplete="off"
                value={form.isClassTrib}
                onChange={event => onChange({ isClassTrib: event.target.value.replace(/\D/g, "").slice(0, 6) })}
                placeholder="000000"
              />
            </div>

            {rate("isRate", "Alíquota do Imposto Seletivo (%)")}
          </div>
        </>
      )}

      <small className="arc-hint">Confirme a tributação com o contador.</small>
    </>
  );
}

export default ProductFiscalTab;
