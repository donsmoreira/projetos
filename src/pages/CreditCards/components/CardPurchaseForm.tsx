import { useEffect, useState } from "react";
import type { FormEvent } from "react";

import CurrencyInput from "../../../components/CurrencyInput/CurrencyInput";
import ManagementAccountSelect from "../../../components/ManagementAccountSelect/ManagementAccountSelect";
import BusinessDimensionSelect from "../../../components/BusinessDimensionSelect/BusinessDimensionSelect";
import { listSuppliers } from "../../../services/suppliersService";
import { createCardPurchase, updateCardPurchase } from "../../../services/cardInvoicesService";
import { formatCurrency } from "../../../utils/currency";
import {
  addMonths,
  dueDate,
  firstInvoice,
  formatDay,
  invoiceLabel
} from "../../../utils/cardInvoices";
import type { CardPurchaseRow } from "../../../utils/cardInvoices";

import type { CreditCard } from "../../../types/creditCard";
import type { Supplier } from "../../../types/supplier";
import { appConfirm } from "../../../components/Dialog/dialog";

type CardPurchaseFormProps = {
  card: CreditCard;
  /** Compra que está sendo alterada (sem ela, é uma compra nova) */
  purchase?: CardPurchaseRow;
  /** Tem parcela em fatura paga: data, valor e parcelas não mudam */
  locked?: boolean;
  onCancel: () => void;
  onSaved: () => Promise<void> | void;
};

function today() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().split("T")[0];
}

const MAX_INSTALLMENTS = 24;

/** Lançar ou alterar compra no cartão, à vista ou parcelada. */
function CardPurchaseForm({ card, purchase, locked = false, onCancel, onSaved }: CardPurchaseFormProps) {
  const [date, setDate] = useState(() => purchase?.transaction_date ?? today());
  const [description, setDescription] = useState(purchase?.description ?? "");
  const [total, setTotal] = useState(purchase?.purchase_total ?? purchase?.value ?? 0);
  const [installments, setInstallments] = useState(purchase?.installment_count ?? 1);
  const [accountId, setAccountId] = useState(purchase?.management_account_id ?? "");
  const [costCenterId, setCostCenterId] = useState(purchase?.cost_center_id ?? "");
  const [businessUnitId, setBusinessUnitId] = useState(purchase?.business_unit_id ?? "");
  const [supplierId, setSupplierId] = useState(purchase?.supplier_id ?? "");
  const [documentNumber, setDocumentNumber] = useState(purchase?.document_number ?? "");
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loadingSuppliers, setLoadingSuppliers] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const currentSupplierId = purchase?.supplier_id ?? null;

  useEffect(() => {
    let active = true;

    listSuppliers()
      .then(data => {
        if (active) {
          setSuppliers(data.filter(supplier => supplier.active !== false || supplier.id === currentSupplierId));
        }
      })
      .catch(error => {
        if (active) {
          setErrorMessage(error instanceof Error ? error.message : "Não foi possível carregar os fornecedores.");
        }
      })
      .finally(() => {
        if (active) {
          setLoadingSuppliers(false);
        }
      });

    return () => {
      active = false;
    };
  }, [currentSupplierId]);

  const closingDay = card.closing_day ?? 0;
  const dueDay = card.due_day ?? 0;
  const hasDays = closingDay > 0 && dueDay > 0;

  // Mesma divisão do banco: parcelas iguais, centavos que sobram na 1ª
  const part = Math.floor((total / installments) * 100) / 100;
  const first = Math.round((total - part * (installments - 1)) * 100) / 100;

  // Sem mudar a data, a compra continua nas faturas em que já está. Os juros nunca mudam de fatura.
  const keepsMonth = purchase?.invoice_month && (date === purchase.transaction_date || purchase.carried_kind);
  const firstMonth = keepsMonth
    ? addMonths(purchase.invoice_month!, 1 - purchase.installment_index)
    : hasDays && date ? firstInvoice(closingDay, dueDay, date) : null;
  const lastMonth = firstMonth ? addMonths(firstMonth, installments - 1) : null;
  // Alterando, o valor antigo da compra volta para o limite antes de conferir
  const available = card.available_limit + (purchase ? purchase.purchase_total ?? purchase.value : 0);
  const overLimit = !locked && total > available;
  const installmentOptions = purchase?.carried_kind ? 1 : Math.max(MAX_INSTALLMENTS, purchase?.installment_count ?? 1);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!hasDays) {
      setErrorMessage("Informe o dia de fechamento e o de vencimento no cadastro do cartão.");
      return;
    }

    if (!description.trim()) {
      setErrorMessage("Descreva a compra (ex.: Livro, Mercado, Passagem).");
      return;
    }

    if (total <= 0) {
      setErrorMessage("Informe o valor total da compra.");
      return;
    }

    if (overLimit && !await appConfirm(
      `A compra (${formatCurrency(total)}) passa do limite disponível do cartão (${formatCurrency(available)}). ${purchase ? "Salvar" : "Lançar"} mesmo assim?`
    )) {
      return;
    }

    try {
      setSubmitting(true);
      setErrorMessage("");
      const data = {
        date,
        description,
        total,
        installments,
        managementAccountId: accountId || null,
        costCenterId: costCenterId || null,
        businessUnitId: businessUnitId || null,
        supplierId: supplierId || null,
        documentNumber
      };

      if (purchase?.installment_group_id) {
        await updateCardPurchase(purchase.installment_group_id, data);
      } else {
        await createCardPurchase(card.id, data);
      }

      await onSaved();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : `Não foi possível ${purchase ? "alterar" : "lançar"} a compra.`);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="arc-form" onSubmit={handleSubmit}>
      {locked && (
        <small className="arc-hint">
          Esta compra já tem parcela em fatura paga, por isso a data, o valor e as parcelas não mudam.
          Para mudar, estorne antes o pagamento da fatura.
        </small>
      )}

      <div className="arc-field">
        <label htmlFor="purchase-description">Descrição</label>
        <input
          id="purchase-description"
          type="text"
          value={description}
          onChange={event => {
            setDescription(event.target.value);
            setErrorMessage("");
          }}
          placeholder="Ex.: Livro, Mercado, Passagem"
          maxLength={120}
          autoFocus
        />
      </div>

      <div className="arc-form-grid">
        <div className="arc-field">
          <label htmlFor="purchase-date">Data da compra</label>
          <input
            id="purchase-date"
            type="date"
            value={date}
            onChange={event => setDate(event.target.value)}
            disabled={locked}
            required
          />
        </div>

        <div className="arc-field">
          <label htmlFor="purchase-total">Valor total (R$)</label>
          <CurrencyInput
            id="purchase-total"
            value={total}
            onChange={value => {
              setTotal(value);
              setErrorMessage("");
            }}
            disabled={locked}
            required
          />
        </div>

        <div className="arc-field">
          <label htmlFor="purchase-installments">Parcelas</label>
          <select
            id="purchase-installments"
            value={installments}
            onChange={event => setInstallments(Number(event.target.value))}
            disabled={locked}
          >
            {Array.from({ length: installmentOptions }, (_, index) => index + 1).map(count => {
              const each = total > 0 ? Math.floor((total / count) * 100) / 100 : 0;
              return (
                <option key={count} value={count}>
                  {count === 1 ? "À vista (1x)" : `${count}x`}
                  {total > 0 ? ` de ${formatCurrency(each)}` : ""}
                </option>
              );
            })}
          </select>
        </div>

        <div className="arc-field">
          <label htmlFor="purchase-account">Conta gerencial (opcional)</label>
          <ManagementAccountSelect
            id="purchase-account"
            type="despesa"
            value={accountId}
            onChange={id => setAccountId(id)}
          />
        </div>

        <div className="arc-field">
          <label htmlFor="purchase-supplier">Fornecedor (opcional)</label>
          <select
            id="purchase-supplier"
            value={supplierId}
            onChange={event => setSupplierId(event.target.value)}
            disabled={loadingSuppliers}
          >
            <option value="">{loadingSuppliers ? "Carregando..." : "Sem fornecedor"}</option>
            {suppliers.map(supplier => (
              <option key={supplier.id} value={supplier.id}>{supplier.name}</option>
            ))}
          </select>
        </div>

        <div className="arc-field">
          <label htmlFor="purchase-document">Nº do documento (opcional)</label>
          <input
            id="purchase-document"
            type="text"
            value={documentNumber}
            onChange={event => setDocumentNumber(event.target.value)}
            placeholder="Nota fiscal, recibo"
            maxLength={60}
          />
        </div>

        <div className="arc-field">
          <label htmlFor="purchase-center">Centro de custos (opcional)</label>
          <BusinessDimensionSelect
            id="purchase-center"
            kind="centro_custo"
            value={costCenterId}
            onChange={setCostCenterId}
          />
        </div>

        <div className="arc-field">
          <label htmlFor="purchase-unit">Unidade de negócios (opcional)</label>
          <BusinessDimensionSelect
            id="purchase-unit"
            kind="unidade_negocio"
            value={businessUnitId}
            onChange={setBusinessUnitId}
          />
        </div>
      </div>

      {!locked && firstMonth && lastMonth && total > 0 && (
        <div className="card-purchase-preview">
          <strong>
            {installments === 1
              ? `À vista: ${formatCurrency(total)}`
              : `${installments}x de ${formatCurrency(part)}`}
            {installments > 1 && first !== part ? ` (1ª de ${formatCurrency(first)})` : ""}
          </strong>
          <span>
            {installments === 1 ? "Entra na fatura de " : "Da fatura de "}
            <b>{invoiceLabel(firstMonth)}</b> (vence {formatDay(dueDate(dueDay, firstMonth))})
            {installments > 1 && <> até a de <b>{invoiceLabel(lastMonth)}</b></>}.
          </span>
          {overLimit && (
            <span className="card-purchase-warning">
              Passa do limite disponível ({formatCurrency(available)}).
            </span>
          )}
        </div>
      )}

      {errorMessage && <div className="arc-form-error">{errorMessage}</div>}

      <div className="arc-form-actions">
        <button type="button" className="arc-button arc-button-secondary" onClick={onCancel} disabled={submitting}>
          Cancelar
        </button>
        <button type="submit" className="arc-button arc-button-primary" disabled={submitting}>
          {purchase ? (submitting ? "Salvando..." : "Salvar") : submitting ? "Lançando..." : "Lançar compra"}
        </button>
      </div>
    </form>
  );
}

export default CardPurchaseForm;
