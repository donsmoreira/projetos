import { useId } from "react";
import { Link } from "react-router-dom";

import BrandSelect from "../../../components/BrandSelect/BrandSelect";
import type { BankAccount } from "../../../types/bankAccount";
import type { CardMachine } from "../../../types/cardMachine";
import type { InvoicePaymentMethod, PaymentChoice, PaymentTerm } from "../../../types/serviceInvoice";
import { PAYMENT_METHODS } from "../../../types/serviceInvoice";
import { formatRate } from "../../../utils/cardMachine";
import { formatCurrency } from "../../../utils/currency";
import { formatDateBR } from "../../../utils/entryBatch";
import {
  accountKindFor,
  cardFeeFor,
  firstDueDateFor,
  isCardMethod,
  needsAccount,
  paymentMissing,
  previewPaymentPlan
} from "../../../utils/invoicePayment";

import "../../Services/Services.css";

type PaymentMethodFieldsProps = {
  value: PaymentChoice;
  /** Data em que o à vista entra e de onde contam os vencimentos */
  baseDate: string;
  amount: number;
  accounts: BankAccount[];
  machines: CardMachine[];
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
  value, baseDate, amount, accounts, machines, loading, canReceive = true, unpaid, texts, onChange, onLeave
}: PaymentMethodFieldsProps) {
  const id = useId();
  const form = { ...value, issueDate: baseDate };
  const isCash = value.paymentMethod === "dinheiro";
  const isCredit = value.paymentMethod === "credito";
  const isCard = isCardMethod(value.paymentMethod);
  const machine = machines.find(item => item.id === value.cardMachineId);
  const machineBank = accounts.find(item => item.id === machine?.bankAccountId);
  const cardFee = cardFeeFor(value, amount, machine);
  const plan = previewPaymentPlan(form, amount, machines);
  const accountOptions = accounts.filter(item => item.account_type === accountKindFor(value.paymentMethod));
  const problems = loading ? [] : paymentMissing(form, accounts, texts.baseDate);

  /** Trocou a forma: limpa a conta que não serve mais; com uma maquininha só, ela já vem escolhida */
  function methodDefaults(method: InvoicePaymentMethod): Partial<PaymentChoice> {
    if (isCardMethod(method)) {
      return {
        paymentAccountId: "",
        firstDueDate: "",
        cardMachineId: value.cardMachineId || (machines.length === 1 ? machines[0].id : "")
      };
    }

    const account = accounts.find(item => item.id === value.paymentAccountId);
    const keeps = needsAccount(method) && account?.account_type === accountKindFor(method);
    return { cardMachineId: "", cardBrand: "", ...(keeps ? {} : { paymentAccountId: "" }) };
  }

  function chooseTerm(term: PaymentTerm) {
    if (term === value.paymentTerm) {
      if (unpaid?.active) onChange({ paymentTerm: term });
      return;
    }

    const method = PAYMENT_METHODS[term][0][0];
    onChange({ paymentTerm: term, paymentMethod: method, installments: 1, firstDueDate: "", ...methodDefaults(method) });
  }

  function chooseMethod(method: InvoicePaymentMethod) {
    onChange({
      paymentMethod: method,
      installments: method === "credito" ? Math.min(value.installments, 24) : value.installments,
      ...methodDefaults(method)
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

      <div className="arc-form-grid nfse-pay-fields">
        {needsAccount(value.paymentMethod) && (
          <div className="arc-field">
            <label htmlFor={`${id}-account`}>
              {isCash ? "Caixa que recebe" : "Conta que recebe"}{" "}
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
        )}

        {isCard && (
          <>
            <div className="arc-field">
              <label htmlFor={`${id}-machine`}>
                Maquininha <span className="svc-required">{texts.accountRequired}</span>
              </label>
              <select
                id={`${id}-machine`}
                value={value.cardMachineId}
                onChange={event => onChange({ cardMachineId: event.target.value })}
              >
                <option value="">{loading ? "Carregando..." : "Selecione"}</option>
                {machines.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
              {!loading && machines.length === 0 && (
                <small className="arc-hint">
                  Nenhuma maquininha cadastrada. <Link to="/maquinas-de-cartao" onClick={onLeave}>Cadastrar</Link>
                </small>
              )}
            </div>

            <div className="arc-field">
              <span className="arc-field-label">
                Bandeira <span className="svc-required">{texts.accountRequired}</span>
              </span>
              <BrandSelect value={value.cardBrand} onChange={cardBrand => onChange({ cardBrand })} />
            </div>
          </>
        )}

        {value.paymentTerm === "a_prazo" && (
          <div className="arc-field">
            <label htmlFor={`${id}-installments`}>
              Parcelas <span className="svc-required">obrigatório</span>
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
        )}

        {value.paymentMethod === "crediario" && (
          <div className="arc-field">
            <label htmlFor={`${id}-first-due`}>
              1º vencimento <span className="svc-optional">opcional</span>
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
        )}
      </div>

      {machine && (
        <small className="arc-hint">
          {machine.name} recebe em {machineBank?.name ?? "conta do cadastro"}
          {value.cardBrand && (cardFee?.rate
            ? ` · taxa de ${formatRate(cardFee.rate)}`
            : " · sem taxa cadastrada para esta venda: entra pelo valor cheio")}.
        </small>
      )}

      <div className="nfse-pay-plan">
        <div className="nfse-pay-plan-title">{texts.planTitle}</div>
        {amount > 0 && plan.length === 0 && (
          <small className="arc-hint">Escolha a maquininha para ver as datas e o valor que ela repassa.</small>
        )}
        {amount > 0 ? plan.length > 0 && (
          <table>
            <thead>
              <tr>
                <th>Parcela</th>
                <th>{needsAccount(value.paymentMethod) ? "Data" : "Vencimento"}</th>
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
          {texts.amount} {formatCurrency(amount)}{texts.amountNote ?? ""}
          {cardFee && cardFee.fee > 0 && `, menos a taxa da maquininha de ${formatCurrency(cardFee.fee)}: entra ${formatCurrency(cardFee.net)}`}.{" "}
          {needsAccount(value.paymentMethod)
            ? texts.received
            : plan.length > 1 && "Os centavos que sobram da divisão ficam na 1ª parcela."}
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
