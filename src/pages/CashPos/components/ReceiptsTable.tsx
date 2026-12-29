import type { CashReceipt } from "../../../types/cashReceipt";
import { formatCurrency } from "../../../utils/currency";
import { paymentLabel } from "../../../utils/salePayment";

function formatDateTime(value: string) {
  return new Date(value).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  });
}

/** Recebimentos de crediário do Caixa. Para estornar, usa-se a própria conta a receber. */
function ReceiptsTable({ receipts }: { receipts: CashReceipt[] }) {
  return (
    <div className="cash-table-wrapper">
      <table className="cash-table">
        <thead>
          <tr>
            <th>Data</th>
            <th>Cliente e contas</th>
            <th className="is-number">Valor</th>
            <th>Pagamento</th>
            <th>Status</th>
          </tr>
        </thead>

        <tbody>
          {receipts.map(receipt => {
            const entries = receipt.entries.map(entry => entry.description).join(", ");
            const reversed = receipt.status === "estornado";

            return (
              <tr key={receipt.id}>
                <td>{formatDateTime(receipt.created_at)}</td>
                <td className="cash-table-description" title={entries}>
                  <strong>{receipt.client_name}</strong>
                  <small className="cash-table-sub">{entries}</small>
                </td>
                <td className="is-number"><strong>{formatCurrency(receipt.amount)}</strong></td>
                <td>
                  {paymentLabel({
                    method: receipt.method,
                    brand: receipt.card_brand,
                    installments: receipt.installments
                  })}
                  {receipt.card_machine_name && (
                    <small className="cash-table-sub">{receipt.card_machine_name}</small>
                  )}
                  {receipt.fee_amount > 0 && (
                    <small className="cash-table-sub">
                      taxa {formatCurrency(receipt.fee_amount)} · líquido {formatCurrency(receipt.net_amount)}
                    </small>
                  )}
                </td>
                <td>
                  <span className={`cash-status ${reversed ? "is-canceled" : "is-open"}`}>
                    {reversed ? "Estornado" : "Recebido"}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default ReceiptsTable;
