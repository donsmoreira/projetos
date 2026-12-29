import { useEffect, useState } from "react";

import { appAlert } from "../../../components/Dialog/dialog";
import { getReceivable } from "../../../services/receivablesService";
import type { Receivable } from "../../../types/receivable";
import ReceiptModal from "../../Receivables/components/ReceiptModal";
import { useOfferReceipt } from "../useChargeFollowUp";

import "../../Receivables/Receivables.css";

type SettleChargeProps = {
  receivableId: string;
  /** Repasse do cartão de crédito não tem recibo próprio */
  withReceipt?: boolean;
  onClose: () => void;
  /** Recebimento gravado: recarregar a tela */
  onReceived: () => Promise<void> | void;
};

/** Recebe a cobrança (mesma janela do Contas a Receber) e oferece imprimir o recibo. */
function SettleCharge({ receivableId, withReceipt = true, onClose, onReceived }: SettleChargeProps) {
  const offerReceipt = useOfferReceipt(onReceived);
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
    if (withReceipt) await offerReceipt(receivableId, "Recebimento registrado. Imprimir o recibo?");
  }

  return <ReceiptModal open={receivable !== null} receivable={receivable} onClose={onClose} onSaved={handleSaved} />;
}

export default SettleCharge;
