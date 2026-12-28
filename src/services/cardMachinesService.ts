import { supabase } from "./supabase";
import { translateCompanyError } from "./companyService";

import type { CardMachine, CardMachineData } from "../types/cardMachine";

function fail(error: { message: string }): never {
  throw new Error(translateCompanyError(error.message));
}

export async function listCardMachines(): Promise<CardMachine[]> {
  const { data, error } = await supabase
    .from("card_machines")
    .select("*")
    .order("name")
    .order("brand");

  if (error) {
    fail(error);
  }

  return (data ?? []).map(row => ({
    id: row.id,
    name: row.name,
    brand: row.brand,
    bankAccountId: row.bank_account_id,
    profitCenterId: row.profit_center_id ?? "",
    debitRate: Number(row.debit_rate),
    debitDays: Number(row.debit_days),
    creditRate: Number(row.credit_rate),
    creditInstallmentRate: Number(row.credit_installment_rate),
    creditDays: Number(row.credit_days)
  }));
}

/** Sem id: cadastra. Com id: altera. */
export async function saveCardMachine(id: string | null, machine: CardMachineData): Promise<void> {
  const row = {
    name: machine.name,
    brand: machine.brand,
    bank_account_id: machine.bankAccountId,
    profit_center_id: machine.profitCenterId || null,
    debit_rate: machine.debitRate,
    debit_days: machine.debitDays,
    credit_rate: machine.creditRate,
    credit_installment_rate: machine.creditInstallmentRate,
    credit_days: machine.creditDays
  };

  const { error } = id
    ? await supabase.from("card_machines").update(row).eq("id", id).select("id").single()
    : await supabase.from("card_machines").insert(row);

  if (error) {
    fail(error);
  }
}

export async function deleteCardMachine(id: string): Promise<void> {
  const { error } = await supabase.from("card_machines").delete().eq("id", id).select("id").single();

  if (error) {
    fail(error);
  }
}
