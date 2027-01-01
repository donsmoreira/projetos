import { Ban, FileText, Printer } from "lucide-react";

import type { CashSale } from "../../../types/cashSale";
import { formatCurrency } from "../../../utils/currency";
import { METHOD_LABELS } from "../../../utils/salePayment";
import { formatQuantity } from "../../../utils/quantity";

type SalesTableProps = {
  sales: CashSale[];
  onPrint: (sale: CashSale) => void;
  /** Emitir a NFS-e ou a DAV da venda */
  onDocument?: (sale: CashSale) => void;
  /** Sem esta função não dá para cancelar */
  onCancel?: (sale: CashSale) => void;
};

function formatDateTime(value: string) {
  return new Date(value).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  });
}

/** Vendas do Caixa. Usada na tela Caixa (com cancelar) e no Controle de caixa (sem cancelar). */
function SalesTable({ sales, onPrint, onDocument, onCancel }: SalesTableProps) {
  return (
    <div className="cash-table-wrapper">
      <table className="cash-table">
        <thead>
          <tr>
            <th>Data</th>
            <th>Nº</th>
            <th>Cliente e serviços</th>
            <th className="is-number">Total</th>
            <th>Parcelas</th>
            <th>Pagamento</th>
            <th>Status</th>
            <th aria-label="Ações" />
          </tr>
        </thead>

        <tbody>
          {sales.map(sale => {
            const services = sale.items.map(item => `${formatQuantity(item.quantity)}x ${item.description}`).join(", ");
            const canceled = sale.status === "cancelada";

            return (
              <tr key={sale.id}>
                <td>{formatDateTime(sale.created_at)}</td>
                <td>{sale.number}</td>
                <td className="cash-table-description" title={services}>
                  <strong>{sale.client_name ?? "Consumidor final"}</strong>
                  <small className="cash-table-sub">{services}</small>
                </td>
                <td className="is-number">
                  <strong>{formatCurrency(sale.total)}</strong>
                  {sale.discount > 0 && (
                    <small className="cash-table-sub">desconto {formatCurrency(sale.discount)}</small>
                  )}
                </td>
                <td>
                  {[...new Set(sale.payments.map(payment =>
                    payment.installments > 1 ? `${payment.installments}x` : "Única"
                  ))].join(" / ")}
                </td>
                <td>
                  {sale.payments.map(payment => (
                    <div key={payment.id}>
                      {METHOD_LABELS[payment.method]}
                      {payment.card_brand ? ` ${payment.card_brand}` : ""}
                      {sale.payments.length > 1 && <strong> {formatCurrency(payment.amount)}</strong>}
                      {payment.card_machine_name && (
                        <small className="cash-table-sub">{payment.card_machine_name}</small>
                      )}
                      {payment.fee_amount > 0 && (
                        <small className="cash-table-sub">
                          taxa {formatCurrency(payment.fee_amount)} · líquido {formatCurrency(payment.net_amount)}
                        </small>
                      )}
                    </div>
                  ))}
                </td>
                <td title={sale.cancel_reason ? `Motivo: ${sale.cancel_reason}` : undefined}>
                  <span className={`cash-status ${canceled ? "is-canceled" : "is-open"}`}>
                    {canceled ? "Cancelada" : "Finalizada"}
                  </span>
                </td>
                <td className="cash-table-actions">
                  {!canceled && (
                    <div className="cash-register-actions">
                      <button
                        type="button"
                        className="cash-icon-button"
                        onClick={() => onPrint(sale)}
                        title="Imprimir recibo"
                        aria-label={`Imprimir o recibo da venda ${sale.number}`}
                      >
                        <Printer size={14} />
                      </button>
                      {onDocument && (
                        <button
                          type="button"
                          className="cash-icon-button"
                          onClick={() => onDocument(sale)}
                          title="Emitir NFS-e"
                          aria-label={`Emitir a NFS-e da venda ${sale.number}`}
                        >
                          <FileText size={14} />
                        </button>
                      )}
                      {onCancel && (
                        <button
                          type="button"
                          className="cash-icon-button cash-icon-danger"
                          onClick={() => onCancel(sale)}
                          title="Cancelar venda"
                          aria-label={`Cancelar a venda ${sale.number}`}
                        >
                          <Ban size={14} />
                        </button>
                      )}
                    </div>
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

export default SalesTable;
