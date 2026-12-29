import { useEffect, useState } from "react";

import { appAlert, appConfirm } from "../../../components/Dialog/dialog";
import { useCompany } from "../../../hooks/useCompany";
import { issueReceipt } from "../../../services/psychologyService";
import { getReceivable } from "../../../services/receivablesService";
import type { Receivable } from "../../../types/receivable";
import { printPsychReceipt } from "../../../utils/psychReceipt";
import ReceiptModal from "../../Receivables/components/ReceiptModal";

import "../../Receivables/Receivables.css";

type SettleChargeProps = {
  receivableId: string;
  onClose: () => void;
  /** Recebimento gravado: recarregar a tela */
  onReceived: () => Promise<void> | void;
};

/** Recebe a cobrança (mesma janela do Contas a Receber) e oferece imprimir o recibo. */
function SettleCharge({ receivableId, onClose, onReceived }: SettleChargeProps) {
  const company = useCompany().active?.company;
  const [receivable, setReceivable] = useState<Receivable | null>(null);

  useEffect(() => {
    let current = true;

    getReceivable(receivableId)
      .then(row => {
        if (current) setReceivable(row);
      })
      .catch(async error => {
        if (!current) return;
        await appAlert(error instanceof Error ? error.message : "Não foi possível abrir a cobrança.");
        onClose();
      });

    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receivableId]);

  async function handleSaved() {
    onClose();
    await onReceived();

    const print = await appConfirm("Recebimento registrado. Imprimir o recibo?", {
      title: "Recibo",
      confirmLabel: "Imprimir recibo",
      cancelLabel: "Agora não",
      tone: "info"
    });

    if (!print || !company) return;

    try {
      printPsychReceipt(await issueReceipt(receivableId), company);
      await onReceived();
    } catch (error) {
      await appAlert(error instanceof Error ? error.message : "Não foi possível emitir o recibo.");
    }
  }

  return <ReceiptModal open={receivable !== null} receivable={receivable} onClose={onClose} onSaved={handleSaved} />;
}

export default SettleCharge;
