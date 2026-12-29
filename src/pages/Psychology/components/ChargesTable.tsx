import { useState } from "react";
import { Link } from "react-router-dom";

import { HandCoins, Printer, Undo2 } from "lucide-react";

import { appAlert, appConfirm } from "../../../components/Dialog/dialog";
import { useCompany, usePermissions } from "../../../hooks/useCompany";
import { cancelCharge, issueReceipt } from "../../../services/psychologyService";
import type { Charge } from "../../../types/psychology";
import { PAYMENT_METHOD_LABELS } from "../../../types/serviceInvoice";
import { formatCurrency } from "../../../utils/currency";
import { formatDateBR, todayISO } from "../../../utils/entryBatch";
import { printPsychReceipt } from "../../../utils/psychReceipt";

import SettleCharge from "./SettleCharge";

type ChargesTableProps = {
  charges: Charge[];
  showPatient?: boolean;
  onChanged: () => Promise<void> | void;
};

function chargeNote(charge: Charge) {
  const method = charge.payment_method ? PAYMENT_METHOD_LABELS[charge.payment_method] : "";

  if (charge.sale_number) return [`Caixa, venda nº ${charge.sale_number}`, method].filter(Boolean).join(" · ");
  if (charge.card_fee) return `${method} · já sem a taxa da maquininha`;
  return method || (charge.status === "pendente" ? "Ainda não pago" : "");
}

function ChargeBadge({ charge }: { charge: Charge }) {
  if (charge.status === "recebido") return <span className="psych-badge psych-badge-ok">Recebida</span>;
  if (charge.status !== "pendente") return <span className="psych-badge">Renegociada</span>;
  if (charge.due_date < todayISO()) return <span className="psych-badge psych-badge-late">Vencida</span>;
  return <span className="psych-badge psych-badge-open">Em aberto</span>;
}

/** Cobranças da Psicologia: receber, imprimir o recibo e cancelar. */
function ChargesTable({ charges, showPatient = false, onChanged }: ChargesTableProps) {
  const company = useCompany().active?.company;
  const permissions = usePermissions("psicologia");
  const receivablePermissions = usePermissions("contas_receber");

  const [settling, setSettling] = useState<Charge | null>(null);
  const [busy, setBusy] = useState(false);

  async function handlePrint(charge: Charge) {
    if (!company) return;

    try {
      setBusy(true);
      printPsychReceipt(await issueReceipt(charge.receivable_id), company);
      if (charge.receipt_number === null) await onChanged();
    } catch (error) {
      await appAlert(error instanceof Error ? error.message : "Não foi possível emitir o recibo.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCancel(charge: Charge) {
    const count = charge.installments ?? 1;
    const what = count > 1
      ? `"${charge.description}"? As ${count} parcelas são excluídas`
      : `"${charge.description}" de ${formatCurrency(charge.total)}? A conta a receber é excluída`;
    const confirmed = await appConfirm(
      `Cancelar a cobrança ${what} e as sessões voltam para "A cobrar".`,
      { title: "Cancelar cobrança", confirmLabel: "Sim", cancelLabel: "Não", tone: "danger" }
    );

    if (!confirmed) return;

    try {
      await cancelCharge(charge.receivable_id);
      await onChanged();
    } catch (error) {
      await appAlert(error instanceof Error ? error.message : "Não foi possível cancelar a cobrança.");
    }
  }

  return (
    <>
      <div className="suppliers-table-wrapper">
        <table className="suppliers-table">
          <thead>
            <tr>
              <th>Vencimento</th>
              {showPatient && <th>Paciente</th>}
              <th>Descrição</th>
              <th>Valor</th>
              <th>Situação</th>
              <th>Recibo</th>
              <th className="suppliers-actions-column">Ações</th>
            </tr>
          </thead>
          <tbody>
            {charges.map(charge => (
              <tr key={charge.receivable_id}>
                <td>{formatDateBR(charge.due_date)}</td>
                {showPatient && (
                  <td>
                    <Link className="psych-link" to={`/psicologia/pacientes/${charge.patient_id}`}>{charge.client_name}</Link>
                  </td>
                )}
                <td>
                  {charge.description}
                  {chargeNote(charge) && <small className="psych-pay-method">{chargeNote(charge)}</small>}
                </td>
                <td>{formatCurrency(charge.status === "recebido" ? charge.received_value ?? charge.total : charge.total)}</td>
                <td><ChargeBadge charge={charge} /></td>
                <td>{charge.receipt_number ? `Nº ${charge.receipt_number}` : "—"}</td>
                <td className="suppliers-actions">
                  {charge.status === "pendente" && !charge.sale_number && receivablePermissions.canSettle && (
                    <button
                      type="button"
                      className="suppliers-action-button"
                      title="Receber"
                      aria-label={`Receber ${charge.description}`}
                      onClick={() => setSettling(charge)}
                    >
                      <HandCoins size={16} />
                    </button>
                  )}
                  {charge.receipt_amount !== null && (
                    <button
                      type="button"
                      className="suppliers-action-button"
                      title="Imprimir recibo"
                      aria-label={`Imprimir recibo de ${charge.description}`}
                      disabled={busy}
                      onClick={() => void handlePrint(charge)}
                    >
                      <Printer size={16} />
                    </button>
                  )}
                  {charge.status === "pendente" && !charge.sale_number && !charge.is_package && charge.root_id === charge.receivable_id
                    && permissions.canUpdate && (
                    <button
                      type="button"
                      className="suppliers-action-button suppliers-action-danger"
                      title="Cancelar cobrança"
                      aria-label={`Cancelar ${charge.description}`}
                      onClick={() => void handleCancel(charge)}
                    >
                      <Undo2 size={16} />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {settling && (
        <SettleCharge
          receivableId={settling.receivable_id}
          withReceipt={settling.payment_method !== "credito" && settling.card_fee === null}
          onClose={() => setSettling(null)}
          onReceived={onChanged}
        />
      )}
    </>
  );
}

export default ChargesTable;
