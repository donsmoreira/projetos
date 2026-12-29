import { useState } from "react";

import { appAlert, appConfirm } from "../../components/Dialog/dialog";
import { useCompany, usePermissions } from "../../hooks/useCompany";
import { issueReceipt } from "../../services/psychologyService";
import type { ChargeResult } from "../../types/psychology";
import { printPsychReceipt } from "../../utils/psychReceipt";

/** Pergunta se quer o recibo e imprime. */
export function useOfferReceipt(onIssued: () => Promise<void> | void) {
  const company = useCompany().active?.company;

  return async (receivableId: string, message: string) => {
    const print = await appConfirm(message, {
      title: "Recibo",
      confirmLabel: "Imprimir recibo",
      cancelLabel: "Agora não",
      tone: "info"
    });

    if (!print || !company) return;

    try {
      printPsychReceipt(await issueReceipt(receivableId), company);
      await onIssued();
    } catch (error) {
      await appAlert(error instanceof Error ? error.message : "Não foi possível emitir o recibo.");
    }
  };
}

/** Depois de cobrar: oferece o recibo do que já foi pago ou abre o recebimento da conta que veio da Agenda. */
export function useChargeFollowUp(reload: () => Promise<void> | void) {
  const canSettle = usePermissions("contas_receber").canSettle;
  const offerReceipt = useOfferReceipt(reload);
  const [settling, setSettling] = useState<string | null>(null);

  async function followUp(result: ChargeResult | null) {
    if (result?.next === "receber" && canSettle) setSettling(result.receivableId);
    await reload();
    if (result?.next === "recibo") await offerReceipt(result.receivableId, "Pagamento registrado. Imprimir o recibo?");
  }

  return { followUp, settling, closeSettling: () => setSettling(null) };
}
