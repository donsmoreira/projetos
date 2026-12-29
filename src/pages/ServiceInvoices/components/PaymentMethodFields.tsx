import { useId } from "react";
import { Link } from "react-router-dom";

import type { BankAccount } from "../../../types/bankAccount";
import type { InvoicePaymentMethod, PaymentChoice, PaymentTerm } from "../../../types/serviceInvoice";
import { PAYMENT_METHODS } from "../../../types/serviceInvoice";
import { formatCurrency } from "../../../utils/currency";
import { formatDateBR } from "../../../utils/entryBatch";
import { accountKindFor, firstDueDateFor, paymentMissing, previewPaymentPlan } from "../../../utils/invoicePayment";

import "../../Services/Services.css";

type PaymentMethodFieldsProps = {
  value: PaymentChoice;
  /** Data em que o à vista entra e de onde contam os vencimentos */
  baseDate: string;
  amount: number;
  accounts: BankAccount[];
  loading: boolean;
  /** false = quem usa não pode dar baixa: só a prazo */
  canReceive?: boolean;
  /** Terceira escolha, só onde faz sentido receber depois (Psicologia) */
  unpaid?: { active: boolean; label: string; hint: string; onSelect: () => void };
  /** Frases que mudam de uma tela para outra */
  texts: {
    accountRequired: string;
    /** "da emissão", "de hoje" */
    baseDate: string;
    planTitle: string;
    emptyPlan: string;
    /** Antes do valor, no rodapé das parcelas */
    amount: string;
    amountNote?: string;
    received: string;
    missing: string;
  };
  onChange: (changes: Partial<PaymentChoice>) => void;
  /** Vai sair da janela para cadastrar um banco ou caixa */
  onLeave: () => void;
};

/** Forma de pagamento (à vista ou a prazo) e a prévia do que vai para o Contas a Receber. */
function PaymentMethodFields({
  value, baseDate, amount, accounts, loading, canReceive = true, unpaid, texts, onChange, onLeave
}: PaymentMethodFieldsProps) {
  const id = useId();
  const form = { ...value, issueDate: baseDate };
  const isCash = value.paymentMethod === "dinheiro";
  const isCredit = value.paymentMethod === "credito";
  const plan = previewPaymentPlan(form, amount);
  const accountOptions = accounts.filter(item => item.account_type === accountKindFor(value.paymentMethod));
  const problems = loading ? [] : paymentMissing(form, accounts, texts.baseDate);

  /** Trocou entre dinheiro (caixa) e os outros (banco): limpa a conta se ela não serve mais */
  function accountReset(method: InvoicePaymentMethod): Partial<PaymentChoice> {
    const account = accounts.find(item => item.id === value.paymentAccountId);
    return account && account.account_type !== accountKindFor(method) ? { paymentAccountId: "" } : {};
  }

  function chooseTerm(term: PaymentTerm) {
    if (term === value.paymentTerm) {
      if (unpaid?.active) onChange({ paymentTerm: term });
      return;
    }

    const method = PAYMENT_METHODS[term][0][0];
    onChange({ paymentTerm: term, paymentMethod: method, installments: 1, firstDueDate: "", ...accountReset(method) });
  }

  function chooseMethod(method: InvoicePaymentMethod) {
    onChange({
      paymentMethod: method,
      installments: method === "credito" ? Math.min(value.installments, 24) : value.installments,
      ...accountReset(method)
    });
  }

  const choice = (
    <>
      <div className="nfse-pay-choice" role="radiogroup" aria-label="Quando o pagamento é feito">
        {([["a_vista", "À vista"], ["a_prazo", "A prazo"]] as [PaymentTerm, string][]).map(([term, label]) => (
          <button
            key={term}
            type="button"
            role="radio"
            aria-checked={!unpaid?.active && value.paymentTerm === term}
            className={!unpaid?.active && value.paymentTerm === term ? "is-active" : ""}
            disabled={term === "a_vista" && !canReceive}
            onClick={() => chooseTerm(term)}
          >
            {label}
          </button>
        ))}
        {unpaid && (
          <button
            type="button"
            role="radio"
            aria-checked={unpaid.active}
            className={unpaid.active ? "is-active" : ""}
            onClick={unpaid.onSelect}
          >
            {unpaid.label}
          </button>
        )}
      </div>

      {!canReceive && (
        <small className="arc-hint">À vista precisa da permissão de baixar no Contas a Receber.</small>
      )}
    </>
  );

  if (unpaid?.active) {
    return <>{choice}<small className="arc-hint">{unpaid.hint}</small></>;
  }

  return (
    <>
      {choice}

      <div className="nfse-pay-methods" role="radiogroup" aria-label="Forma de pagamento">
        {PAYMENT_METHODS[value.paymentTerm].map(([method, label, hint]) => (
          <label key={method} className={`nfse-pay-method ${value.paymentMethod === method ? "is-active" : ""}`}>
            <input
              type="radio"
              name={`${id}-method`}
              checked={value.paymentMethod === method}
              onChange={() => chooseMethod(method)}
            />
            <strong>{label}</strong>
            <small>{hint}</small>
          </label>
        ))}
      </div>

      <div className="arc-form-grid svc-grid-3">
        <div className="arc-field">
          <label htmlFor={`${id}-account`}>
            {isCash ? "Caixa que recebe" : "Conta bancária que recebe"}{" "}
            <span className="svc-required">{texts.accountRequired}</span>
          </label>
          <select
            id={`${id}-account`}
            value={value.paymentAccountId}
            onChange={event => onChange({ paymentAccountId: event.target.value })}
          >
            <option value="">{loading ? "Carregando..." : "Selecione"}</option>
            {accountOptions.map(item => (
              <option key={item.id} value={item.id}>
                {item.name}{item.bank ? ` · ${item.bank}` : ""}
              </option>
            ))}
          </select>
          {!loading && accountOptions.length === 0 && (
            <small className="arc-hint">
              Nenhum {isCash ? "caixa" : "banco"} cadastrado.{" "}
              <Link to={isCash ? "/caixa/cadastro" : "/bancos"} onClick={onLeave}>Cadastrar</Link>
            </small>
          )}
        </div>

        {value.paymentTerm === "a_prazo" && (
          <>
            <div className="arc-field">
              <label htmlFor={`${id}-installments`}>
                Número de parcelas <span className="svc-required">obrigatório</span>
              </label>
              <input
                id={`${id}-installments`}
                type="number"
                min={1}
                max={isCredit ? 24 : 60}
                step={1}
                inputMode="numeric"
                value={value.installments || ""}
                onChange={event => onChange({ installments: Math.floor(Number(event.target.value || 0)) })}
              />
              <small className="arc-hint">{isCredit ? "De 1 a 24 vezes." : "De 1 a 60 parcelas."}</small>
            </div>

            <div className="arc-field">
              <label htmlFor={`${id}-first-due`}>
                {isCredit ? "1º repasse da maquininha" : "1º vencimento"}{" "}
                <span className="svc-optional">opcional</span>
              </label>
              <input
                id={`${id}-first-due`}
                type="date"
                value={value.firstDueDate}
                onChange={event => onChange({ firstDueDate: event.target.value })}
              />
              <small className="arc-hint">
                Vazio = {formatDateBR(firstDueDateFor(form))} (um mês depois {texts.baseDate}). As outras, de mês em mês.
              </small>
            </div>
          </>
        )}
      </div>

      {isCredit && (
        <div className="nfse-pay-interest">
          <div className="svc-section-title">
            Juros do parcelamento (maquininha) <span className="nfse-soon">em breve</span>
          </div>
          <div className="arc-form-grid svc-grid-3">
            <div className="arc-field">
              <label htmlFor={`${id}-interest-mode`}>Quem paga os juros</label>
              <select id={`${id}-interest-mode`} value={value.cardInterestMode} disabled>
                <option value="sem_juros">Sem juros</option>
                <option value="cliente">Cliente (repassa os juros)</option>
                <option value="empresa">Empresa (absorve a taxa)</option>
              </select>
            </div>
            <div className="arc-field">
              <label htmlFor={`${id}-interest-rate`}>Taxa do parcelamento (%)</label>
              <input id={`${id}-interest-rate`} type="number" value={value.cardInterestRate} disabled readOnly />
            </div>
          </div>
          <small className="arc-hint">
            O cálculo dos juros da maquininha será ligado depois. Por enquanto o parcelamento no cartão é sem juros.
          </small>
        </div>
      )}

      <div className="nfse-pay-plan">
        <div className="nfse-pay-plan-title">{texts.planTitle}</div>
        {amount > 0 ? (
          <table>
            <thead>
              <tr>
                <th>Parcela</th>
                <th>{value.paymentTerm === "a_vista" ? "Data" : "Vencimento"}</th>
                <th className="svc-number">Valor</th>
                <th>Situação</th>
              </tr>
            </thead>
            <tbody>
              {plan.map(row => (
                <tr key={row.installment}>
                  <td>{row.installment}/{plan.length}</td>
                  <td>{formatDateBR(row.dueDate)}</td>
                  <td className="svc-number">{formatCurrency(row.value)}</td>
                  <td>{row.received ? "Já recebida" : "Pendente"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <small className="arc-hint">{texts.emptyPlan}</small>
        )}
        <small className="arc-hint">
          {texts.amount} {formatCurrency(amount)}{texts.amountNote ?? ""}.{" "}
          {value.paymentTerm === "a_vista" ? texts.received : "Os centavos que sobram da divisão ficam na 1ª parcela."}
        </small>
      </div>

      {problems.length > 0 && (
        <ul className="nfse-warnings">
          <li>{texts.missing} <strong>{problems.join(", ")}</strong>.</li>
        </ul>
      )}
    </>
  );
}

export default PaymentMethodFields;
