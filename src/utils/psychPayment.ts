import type { ChargeChoice } from "../types/psychology";

import { todayISO } from "./entryBatch";
import { newPaymentChoice, paymentMissing } from "./invoicePayment";

/** Começo da escolha: Pix à vista; quem não pode dar baixa começa em "Ainda não pago" */
export function newChargeChoice(canReceive: boolean): ChargeChoice {
  return { ...newPaymentChoice(canReceive), unpaid: !canReceive };
}

/** O que falta na forma de pagamento, em uma frase; vazio = tudo certo */
export function chargeProblem(choice: ChargeChoice): string {
  if (choice.unpaid) return "";

  const missing = paymentMissing({ ...choice, issueDate: todayISO() }, [], "de hoje");
  return missing.length > 0 ? `Forma de pagamento: informe ${missing.join(", ")}.` : "";
}
