import type { BankAccount } from "../types/bankAccount";
import type { CardMachine } from "../types/cardMachine";
import type { InvoicePaymentMethod, PaymentChoice } from "../types/serviceInvoice";
import { findCardRate } from "./cardMachine";
import { addDaysISO, addMonthsClamped, previewInstallments } from "./entryBatch";

/** Começo da escolha: Pix à vista; quem não pode dar baixa começa no crediário */
export function newPaymentChoice(canReceive: boolean): PaymentChoice {
  return {
    paymentTerm: canReceive ? "a_vista" : "a_prazo",
    paymentMethod: canReceive ? "pix" : "crediario",
    paymentAccountId: "",
    cardMachineId: "",
    cardBrand: "",
    installments: 1,
    firstDueDate: "",
    cardInterestMode: "sem_juros",
    cardInterestRate: 0
  };
}

/** issueDate = data da emissão da nota (ou o dia da cobrança) */
type PaymentForm = PaymentChoice & { issueDate: string };

export type PaymentPlanRow = {
  installment: number;
  dueDate: string;
  value: number;
  /** já entra como recebida (à vista) */
  received: boolean;
};

/** Débito e crédito passam na maquininha */
export function isCardMethod(method: InvoicePaymentMethod): method is "debito" | "credito" {
  return method === "debito" || method === "credito";
}

/** Dinheiro e Pix entram na hora numa conta; crediário só gera as contas a receber */
export function needsAccount(method: InvoicePaymentMethod) {
  return method === "dinheiro" || method === "pix";
}

/** Taxa da maquininha para esta cobrança (mesma conta do banco e do Caixa); null = não é cartão */
export function cardFeeFor(form: PaymentChoice, amount: number, machine: CardMachine | undefined) {
  if (!machine || !isCardMethod(form.paymentMethod)) return null;

  const count = form.paymentMethod === "credito" ? form.installments : 1;
  const rate = findCardRate(machine, form.paymentMethod, form.cardBrand, count)?.rate ?? 0;
  const cents = Math.round(amount * 100);
  const feeCents = Math.round(Number((cents * rate / 100).toFixed(6)));

  return { rate, fee: feeCents / 100, net: (cents - feeCents) / 100 };
}

/** 1º vencimento do crediário: o informado ou um mês depois da emissão */
export function firstDueDateFor(form: Pick<PaymentForm, "firstDueDate" | "issueDate">) {
  return form.firstDueDate || addMonthsClamped(form.issueDate, 1);
}

/**
 * Mesma conta do banco: valor dividido nas parcelas, centavos que sobram na 1ª.
 * Crediário vence de mês em mês; no cartão, a maquininha repassa sem a taxa, no prazo dela.
 */
export function previewPaymentPlan(form: PaymentForm, netAmount: number, machines: CardMachine[]): PaymentPlanRow[] {
  const totalCents = Math.round(Math.max(0, netAmount) * 100);

  if (isCardMethod(form.paymentMethod)) {
    const machine = machines.find(item => item.id === form.cardMachineId);
    const card = cardFeeFor(form, totalCents / 100, machine);
    if (!machine || !card) return [];

    const isCredit = form.paymentMethod === "credito";
    const firstDays = isCredit ? machine.creditDays : machine.debitDays;

    return previewInstallments(Math.round(card.net * 100), isCredit ? form.installments : 1, form.issueDate).map(row => ({
      installment: row.index,
      dueDate: addDaysISO(form.issueDate, firstDays + 30 * (row.index - 1)),
      value: row.cents / 100,
      received: false
    }));
  }

  if (form.paymentTerm === "a_vista") {
    return [{ installment: 1, dueDate: form.issueDate, value: totalCents / 100, received: true }];
  }

  return previewInstallments(totalCents, form.installments, firstDueDateFor(form)).map(row => ({
    installment: row.index,
    dueDate: row.dueDate,
    value: row.cents / 100,
    received: false
  }));
}

/** Tipo de conta que recebe: dinheiro vai para caixa; o resto para banco */
export function accountKindFor(method: InvoicePaymentMethod) {
  return method === "dinheiro" ? "caixa" : "banco";
}

/** Pode ficar para depois no rascunho da nota, mas não para emitir */
export function canWaitForEmission(problem: string) {
  return ["o caixa que recebe", "a conta bancária que recebe", "a maquininha", "a bandeira do cartão"].includes(problem);
}

/** O que falta na forma de pagamento para emitir */
export function paymentMissing(form: PaymentForm, accounts: BankAccount[], baseDate = "da emissão"): string[] {
  const missing: string[] = [];
  const account = accounts.find(item => item.id === form.paymentAccountId);

  if (isCardMethod(form.paymentMethod)) {
    if (!form.cardMachineId) missing.push("a maquininha");
    if (!form.cardBrand) missing.push("a bandeira do cartão");
  } else if (!needsAccount(form.paymentMethod)) {
    // Crediário: a conta é escolhida na hora de receber cada parcela
  } else if (!form.paymentAccountId) {
    missing.push(form.paymentMethod === "dinheiro" ? "o caixa que recebe" : "a conta bancária que recebe");
  } else if (account && account.account_type !== accountKindFor(form.paymentMethod)) {
    missing.push(form.paymentMethod === "dinheiro" ? "um caixa (dinheiro)" : "uma conta bancária");
  }

  if (form.paymentTerm === "a_prazo") {
    const max = form.paymentMethod === "credito" ? 24 : 60;
    if (!(form.installments >= 1 && form.installments <= max)) missing.push(`número de parcelas (1 a ${max})`);
    if (form.paymentMethod === "crediario" && form.firstDueDate && form.firstDueDate < form.issueDate) missing.push(`1º vencimento depois ${baseDate}`);
  }

  return missing;
}
