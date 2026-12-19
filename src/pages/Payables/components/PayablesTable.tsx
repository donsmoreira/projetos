import {
  CircleDollarSign,
  Pencil,
  RotateCcw,
  Trash2,
  Undo2
} from "lucide-react";

import EntryDimensions from "../../../components/EntryDimensions/EntryDimensions";
import type { BusinessDimension } from "../../../types/businessDimension";
import { isOverdue } from "../../../utils/entryFilters";
import "../../../components/EntryFilters/EntryFiltersBar.css";

import type {
  Payable
} from "../../../types/payable";

type PayableTableProps = {
  payables: Payable[];
  /** Para mostrar os nomes do centro e da unidade */
  dimensions: BusinessDimension[];
  onEdit?: (payable: Payable) => void;
  onDelete?: (payable: Payable) => void;
  onPay?: (payable: Payable) => void;
  onReverse?: (payable: Payable) => void;
  onUndoRenegotiation?: (payable: Payable) => void;
  /** Marcação para baixa em lote / renegociação (só contas pendentes) */
  selectedIds?: Set<string>;
  onToggleSelect?: (payable: Payable) => void;
  onToggleAll?: (checked: boolean) => void;
};

const STATUS_LABEL: Record<Payable["status"], string> = {
  pendente: "Pendente",
  pago: "Pago",
  renegociada: "Renegociada"
};

function formatCurrency(value: number) {
  return Number(value || 0).toLocaleString(
    "pt-BR",
    {
      style: "currency",
      currency: "BRL"
    }
  );
}

function formatDate(value: string | null) {
  if (!value) {
    return "—";
  }

  const [year, month, day] =
    value.split("-");

  if (!year || !month || !day) {
    return value;
  }

  return `${day}/${month}/${year}`;
}

function getPayableTotal(
  payable: Payable
) {
  return (
    Number(payable.original_value || 0) +
    Number(payable.interest || 0) +
    Number(payable.penalty || 0)
  );
}

function PayableTable({
  payables,
  dimensions,
  onEdit,
  onDelete,
  onPay,
  onReverse,
  onUndoRenegotiation,
  selectedIds,
  onToggleSelect,
  onToggleAll
}: PayableTableProps) {
  const pendingCount = payables.filter(payable => payable.status === "pendente").length;
  const selectedCount = payables.filter(payable => selectedIds?.has(payable.id)).length;
  const allSelected = pendingCount > 0 && selectedCount === pendingCount;

  if (payables.length === 0) {
    return (
      <div className="payables-empty">
        <h3>Nenhuma conta encontrada</h3>

        <p>
          Cadastre uma conta ou altere os filtros da pesquisa.
        </p>
      </div>
    );
  }

  return (
    <div className="payables-table-wrapper">
      <table className="payables-table">
        <thead>
          <tr>
            {onToggleSelect && (
              <th className="entry-select-cell">
                <input
                  type="checkbox"
                  checked={allSelected}
                  disabled={pendingCount === 0}
                  onChange={event => onToggleAll?.(event.target.checked)}
                  title="Marcar todas as pendentes da lista"
                  aria-label="Marcar todas as contas pendentes da lista"
                />
              </th>
            )}
            {/* Ordem combinada: datas, Nº doc., fornecedor, valor, parcela, conta gerencial, status */}
            <th>Emissão</th>
            <th>Vencimento</th>
            <th>Nº doc.</th>
            <th>Fornecedor e descrição</th>

            <th className="payables-value-column">
              Total
            </th>

            <th>Parcela</th>
            <th>Conta gerencial</th>
            <th>Status</th>

            <th className="payables-actions-column">
              Ações
            </th>
          </tr>
        </thead>

        <tbody>
          {payables.map(payable => {
            const isPending =
              payable.status === "pendente";

            return (
              <tr key={payable.id}>
                {onToggleSelect && (
                  <td className="entry-select-cell">
                    {isPending && (
                      <input
                        type="checkbox"
                        checked={selectedIds?.has(payable.id) ?? false}
                        onChange={() => onToggleSelect(payable)}
                        aria-label={`Marcar ${payable.description}`}
                      />
                    )}
                  </td>
                )}
                <td>{formatDate(payable.issue_date)}</td>

                <td>{formatDate(payable.due_date)}</td>

                <td className="entry-document">
                  {payable.document_number || "—"}
                  {payable.is_boleto && <span className="entry-boleto-tag">boleto</span>}
                </td>

                <td className="entry-party">
                  <strong>
                    {payable.suppliers?.name ||
                      "Fornecedor não informado"}
                  </strong>
                  <small>{payable.description}</small>
                </td>

                <td className="payables-value">
                  {formatCurrency(
                    getPayableTotal(payable)
                  )}
                </td>

                <td>
                  {payable.installment_count > 1
                    ? payable.contract
                      ? `Contrato ${payable.installment_index}/${payable.installment_count}`
                      : `${payable.installment_index}/${payable.installment_count}`
                    : "Única"}
                </td>

                <td>
                  {payable.category || "—"}
                  <EntryDimensions
                    dimensions={dimensions}
                    ids={[payable.cost_center_id, payable.business_unit_id]}
                  />
                </td>

                <td>
                  <span
                    className={`payables-status payables-status-${isOverdue(payable) ? "vencida" : payable.status}`}
                  >
                    {isOverdue(payable) ? "Vencida" : STATUS_LABEL[payable.status] ?? payable.status}
                  </span>
                </td>

                <td className="payables-actions">
                  {isPending ? (
                    <>
                      <>{onPay && (
<button
                        type="button"
                        className="payables-action-button payables-action-pay"
                        onClick={() =>
                          onPay(payable)
                        }
                        title="Registrar pagamento"
                        aria-label={`Pagar ${payable.description}`}
                      >
                        <CircleDollarSign
                          size={16}
                        />
                      </button>
)}</>

                      <>{onEdit && (
<button
                        type="button"
                        className="payables-action-button"
                        onClick={() =>
                          onEdit(payable)
                        }
                        title="Editar conta"
                        aria-label={`Editar ${payable.description}`}
                      >
                        <Pencil size={16} />
                      </button>
)}</>

                      <>{onDelete && (
<button
                        type="button"
                        className="payables-action-button payables-action-danger"
                        onClick={() =>
                          onDelete(payable)
                        }
                        title="Excluir conta"
                        aria-label={`Excluir ${payable.description}`}
                      >
                        <Trash2 size={16} />
                      </button>
)}</>
                    </>
                  ) : payable.status === "renegociada" ? (
                    <>{onUndoRenegotiation && payable.renegotiation_id && (
<button
                      type="button"
                      className="payables-action-button payables-action-reverse"
                      onClick={() =>
                        onUndoRenegotiation(payable)
                      }
                      title="Desfazer renegociação"
                      aria-label={`Desfazer renegociação de ${payable.description}`}
                    >
                      <Undo2 size={16} />
                    </button>
)}</>
                  ) : (
                    <>{onReverse && (
<button
                      type="button"
                      className="payables-action-button payables-action-reverse"
                      onClick={() =>
                        onReverse(payable)
                      }
                      title="Estornar pagamento"
                      aria-label={`Estornar ${payable.description}`}
                    >
                      <RotateCcw size={16} />
                    </button>
)}</>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default PayableTable;