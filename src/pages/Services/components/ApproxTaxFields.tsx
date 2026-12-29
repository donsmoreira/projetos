import CurrencyInput from "../../../components/CurrencyInput/CurrencyInput";
import RateInput from "../../../components/RateInput/RateInput";
import type { ApproxTaxType, ServiceTaxFields } from "../../../types/service";
import { APPROX_TAX_TYPE_LABELS } from "../../../types/service";
import { approxTaxTypes } from "../../../utils/nfseRules";
import type { SimplesStatus } from "../../../utils/nfseRules";

type ApproxTaxFieldsProps = {
  /** Começo do id dos campos (cada tela tem o seu) */
  prefix: string;
  value: ServiceTaxFields;
  status: SimplesStatus | null;
  /** No cadastro do serviço, o valor em R$ é de uma unidade */
  perUnit?: boolean;
  onChange: (changes: Partial<ServiceTaxFields>) => void;
};

const PERCENTS = [
  ["approxTaxFederal", "Federal (%)"],
  ["approxTaxState", "Estadual (%)"],
  ["approxTaxMunicipal", "Municipal (%)"]
] as const;

const AMOUNTS = [
  ["approxTaxFederalAmount", "Federal (R$)"],
  ["approxTaxStateAmount", "Estadual (R$)"],
  ["approxTaxMunicipalAmount", "Municipal (R$)"]
] as const;

/** Tributos aproximados (Lei 12.741/2012): o tipo e só os campos dele. */
function ApproxTaxFields({ prefix, value, status, perUnit = false, onChange }: ApproxTaxFieldsProps) {
  const allowed = approxTaxTypes(status);
  const type = value.approxTaxType;

  const options = Object.keys(APPROX_TAX_TYPE_LABELS) as ApproxTaxType[];

  return (
    <>
      <div className="svc-section-title">Tributos aproximados (Lei 12.741/2012)</div>
      <div className="arc-form-grid svc-grid-3">
        <div className="arc-field">
          <label htmlFor={`${prefix}-approxTaxType`}>Tipo de tributos aproximados</label>
          <select
            id={`${prefix}-approxTaxType`}
            value={type}
            onChange={event => onChange({ approxTaxType: event.target.value as ApproxTaxType })}
          >
            {!type && <option value="">Selecione</option>}
            {options.map(key => (
              <option key={key} value={key} disabled={key !== "simples" && !allowed.includes(key)}>{APPROX_TAX_TYPE_LABELS[key]}</option>
            ))}
          </select>
          {!allowed.includes("nao_informar") && (
            <small className="arc-hint">"Não informar" só vale para MEI.</small>
          )}
        </div>

        {type === "simples" && (
          <div className="arc-field">
            <label htmlFor={`${prefix}-simplesRate`}>Percentual aproximado dos tributos do SN</label>
            <RateInput
              id={`${prefix}-simplesRate`}
              value={value.simplesRate}
              onChange={rate => onChange({ simplesRate: rate ?? 0 })}
            />
            <small className="arc-hint">
              {allowed.includes("simples")
                ? "Confirme com o contador."
                : "O portal só aceita para empresa do Simples Nacional (ME/EPP). Confira o enquadramento no cadastro da empresa: do jeito que está, a nota não pode ser emitida com esta opção."}
            </small>
          </div>
        )}

        {type === "percentual" && PERCENTS.map(([key, label]) => (
          <div key={key} className="arc-field">
            <label htmlFor={`${prefix}-${key}`}>{label}</label>
            <RateInput id={`${prefix}-${key}`} value={value[key]} onChange={rate => onChange({ [key]: rate ?? 0 })} />
          </div>
        ))}

        {type === "valor" && AMOUNTS.map(([key, label]) => (
          <div key={key} className="arc-field">
            <label htmlFor={`${prefix}-${key}`}>{label}</label>
            <CurrencyInput id={`${prefix}-${key}`} value={value[key]} onChange={amount => onChange({ [key]: amount })} />
          </div>
        ))}
      </div>
      {type === "percentual" && <small className="arc-hint">Use os percentuais da tabela do IBPT para este serviço.</small>}
      {type === "valor" && perUnit && <small className="arc-hint">Valor de uma unidade do serviço. Na nota dá para alterar.</small>}
    </>
  );
}

export default ApproxTaxFields;
