import type { ReactNode } from "react";

import { Banknote, CalendarClock, CreditCard } from "lucide-react";

import BrandSelect from "../../../components/BrandSelect/BrandSelect";
import CurrencyInput from "../../../components/CurrencyInput/CurrencyInput";
import type { AccountWithBalance } from "../../../types/bankAccount";
import type { CardMachine } from "../../../types/cardMachine";
import { formatAccountLabel } from "../../../utils/bank";
import { MAX_CARD_INSTALLMENTS, findCardRate } from "../../../utils/cardMachine";
import { formatCurrency } from "../../../utils/currency";
import { todayISO } from "../../../utils/entryFilters";
import { installmentLabel, toCents } from "../../../utils/salePayment";

import { draftMachine, draftParcels } from "./paymentDraft";
import type { PaymentDraft, PaymentTab } from "./paymentDraft";
import PixIcon from "./PixIcon";

type PaymentFieldsProps = {
  draft: PaymentDraft;
  /** Valor nesta forma, em centavos */
  cents: number;
  bankAccounts: AccountWithBalance[];
  machines: CardMachine[];
  /** Formas que já estão na venda e só podem aparecer uma vez */
  usedTabs: PaymentTab[];
  /** Recebimento de crediário: só dinheiro, Pix e débito, e com maquininha cadastrada */
  isReceipt?: boolean;
  onChange: (changes: Partial<PaymentDraft>) => void;
};

const TABS: { value: PaymentTab; label: string; icon: ReactNode }[] = [
  { value: "dinheiro", label: "Dinheiro", icon: <Banknote size={20} /> },
  { value: "pix", label: "Pix", icon: <PixIcon size={20} /> },
  { value: "cartao", label: "Cartão", icon: <CreditCard size={20} /> },
  { value: "crediario", label: "Crediário", icon: <CalendarClock size={20} /> }
];

const MAX_CREDIARIO = 60;

/** Forma de pagamento, valor pago nela e os campos de cada uma. */
function PaymentFields({ draft, cents, bankAccounts, machines, usedTabs, isReceipt = false, onChange }: PaymentFieldsProps) {
  // A venda fica aberta por trás da janela de recebimento: os campos não podem ter o mesmo id
  const prefix = isReceipt ? "receive" : "pos";
  const { tab } = draft;
  const change = toCents(draft.received) - cents;

  const machine = draftMachine(draft, machines);
  const machineBank = bankAccounts.find(account => account.id === machine?.bankAccountId);
  const hasRate = machine && findCardRate(
    machine, draft.cardKind, draft.brand, draft.cardKind === "credito" ? draft.creditCount : 1
  );
  const machineHint = machine && (
    <small>
      {machines.length === 1 && `Maquininha ${machine.name} · `}Recebe em {formatAccountLabel(machineBank)}
      {draft.brand && !hasRate && ` · Sem taxa cadastrada para ${isReceipt ? "este recebimento" : "esta venda"}: entra pelo valor cheio.`}
    </small>
  );

  const parcels = tab === "crediario" && cents > 0 ? draftParcels(draft, cents) : [];

  // Muda uma parcela: as de cima ficam como estão e o resto se divide nas de baixo
  function changeParcel(index: number, value: number) {
    onChange({
      fixed: { total: cents, values: [...parcels.slice(0, index).map(parcel => parcel.value), toCents(value)] }
    });
  }

  return (
    <>
      <div className="pos-tabs" role="group" aria-label="Forma de pagamento">
        {TABS.filter(option => !isReceipt || option.value !== "crediario").map(option => (
          <button
            key={option.value}
            type="button"
            className={`pos-tab pos-tab-${option.value} ${tab === option.value ? "is-selected" : ""}`}
            aria-pressed={tab === option.value}
            disabled={usedTabs.includes(option.value)}
            title={usedTabs.includes(option.value) ? "Já está nesta venda" : undefined}
            onClick={() => onChange({ tab: option.value })}
          >
            {option.icon}
            {isReceipt && option.value === "cartao" ? "Débito" : option.label}
          </button>
        ))}
      </div>

      <div className="pos-field">
        <label htmlFor={`${prefix}-amount`}>{isReceipt ? "Valor a receber (R$)" : "Quanto vai ser pago nesta forma? (R$)"}</label>
        <CurrencyInput id={`${prefix}-amount`} value={cents / 100} onChange={amount => onChange({ amount })} />
      </div>

      {tab === "dinheiro" && (
        <>
          <div className="pos-field">
            <label htmlFor={`${prefix}-received`}>{isReceipt ? "Dinheiro entregue (R$)" : "Valor recebido (R$)"}</label>
            <CurrencyInput id={`${prefix}-received`} value={draft.received} onChange={received => onChange({ received })} />
          </div>
          <div className="pos-change">
            <span>Troco</span>
            <strong>{formatCurrency(cents > 0 ? Math.max(change, 0) / 100 : 0)}</strong>
          </div>
        </>
      )}

      {tab === "pix" && (
        <div className="pos-field">
          <label htmlFor={`${prefix}-pix-account`}>Conta que recebe o Pix</label>
          <select
            id={`${prefix}-pix-account`}
            value={draft.bankAccountId}
            onChange={event => onChange({ bankAccountId: event.target.value })}
          >
            <option value="">
              {bankAccounts.length === 0 ? "Nenhuma conta bancária cadastrada" : "Selecione a conta"}
            </option>
            {bankAccounts.map(account => (
              <option key={account.id} value={account.id}>{formatAccountLabel(account)}</option>
            ))}
          </select>
          <small>Confira no app do banco se o Pix caiu antes de finalizar.</small>
        </div>
      )}

      {tab === "cartao" && (
        <>
          {!isReceipt && <div className="pos-card-kind" role="group" aria-label="Tipo do cartão">
            {(["debito", "credito"] as const).map(kind => (
              <button
                key={kind}
                type="button"
                className={draft.cardKind === kind ? "is-selected" : ""}
                aria-pressed={draft.cardKind === kind}
                onClick={() => onChange({ cardKind: kind })}
              >
                {kind === "debito" ? "Débito" : "Crédito"}
              </button>
            ))}
          </div>}

          <div className="pos-field">
            <span>Bandeira</span>
            <BrandSelect value={draft.brand} onChange={brand => onChange({ brand })} />
            {machines.length === 0 && <small>{isReceipt
              ? "Cadastre a maquininha em Gestão Bancária para receber no débito."
              : "Sem máquina cadastrada: a venda entra pelo valor cheio."}</small>}
            {machines.length === 1 && machineHint}
          </div>

          {machines.length > 1 && (
            <div className="pos-field">
              <label htmlFor={`${prefix}-machine`}>Maquininha</label>
              <select
                id={`${prefix}-machine`}
                value={machine?.id ?? ""}
                onChange={event => onChange({ machineId: event.target.value })}
              >
                <option value="">Selecione a maquininha</option>
                {machines.map(option => (
                  <option key={option.id} value={option.id}>{option.name}</option>
                ))}
              </select>
              {machineHint}
            </div>
          )}

          {draft.cardKind === "credito" && (
            <div className="pos-field">
              <label htmlFor="pos-credit-count">Parcelas</label>
              <select
                id="pos-credit-count"
                value={draft.creditCount}
                onChange={event => onChange({ creditCount: Number(event.target.value) })}
              >
                {Array.from({ length: MAX_CARD_INSTALLMENTS }, (_, index) => index + 1).map(count => (
                  <option key={count} value={count}>
                    {cents > 0 ? installmentLabel(cents, count) : `${count}x`}
                  </option>
                ))}
              </select>
            </div>
          )}
        </>
      )}

      {tab === "crediario" && (
        <>
          <div className="pos-two">
            <div className="pos-field">
              <label htmlFor="pos-first-due">Primeiro vencimento</label>
              <input
                id="pos-first-due"
                type="date"
                min={todayISO()}
                value={draft.firstDue}
                onChange={event => onChange({ firstDue: event.target.value })}
              />
            </div>
            <div className="pos-field">
              <label htmlFor="pos-crediario-count">Parcelas</label>
              <select
                id="pos-crediario-count"
                value={draft.crediarioCount}
                onChange={event => onChange({
                  crediarioCount: Number(event.target.value),
                  fixed: { total: cents, values: [] },
                  dues: {}
                })}
              >
                {Array.from({ length: MAX_CREDIARIO }, (_, index) => index + 1).map(count => (
                  <option key={count} value={count}>{count}x</option>
                ))}
              </select>
            </div>
          </div>

          {parcels.length > 0 && (
            <ul className="pos-installments" aria-label="Parcelas do crediário">
              {parcels.map(({ value, due }, index) => (
                <li key={index}>
                  <span>{index + 1}ª</span>
                  <input
                    type="date"
                    min={todayISO()}
                    value={due}
                    aria-label={`Data da ${index + 1}ª parcela`}
                    onChange={event => onChange(index === 0
                      ? { firstDue: event.target.value }
                      : { dues: { ...draft.dues, [index]: event.target.value } })}
                  />
                  {index < parcels.length - 1 ? (
                    <>
                      <label className="pos-hidden-label" htmlFor={`pos-parcel-${index}`}>
                        Valor da {index + 1}ª parcela
                      </label>
                      <CurrencyInput
                        id={`pos-parcel-${index}`}
                        value={value / 100}
                        onChange={amount => changeParcel(index, amount)}
                      />
                    </>
                  ) : (
                    <strong>{formatCurrency(value / 100)}</strong>
                  )}
                </li>
              ))}
            </ul>
          )}

          {parcels.length > 1 && (
            <small className="pos-hint">
              Ao mudar um valor, o restante se divide nas parcelas de baixo. A última fecha a conta.
            </small>
          )}
        </>
      )}
    </>
  );
}

export default PaymentFields;
