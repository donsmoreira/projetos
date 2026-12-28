import { supabase } from "./supabase";
import { translateCompanyError } from "./companyService";

import type { CardMachine, CardMachineData, CardMachineRate } from "../types/cardMachine";

function fail(error: { message: string }): never {
  throw new Error(translateCompanyError(error.message));
}

type RateRow = Omit<CardMachineRate, "brand"> & { brand: string | null };

export async function listCardMachines(): Promise<CardMachine[]> {
  const { data, error } = await supabase
    .from("card_machines")
    .select("*")
    .order("name");

  if (error) {
    fail(error);
  }

  return (data ?? []).map(row => ({
    id: row.id,
    name: row.name,
    bankAccountId: row.bank_account_id,
    profitCenterId: row.profit_center_id ?? "",
    debitDays: Number(row.debit_days),
    creditDays: Number(row.credit_days),
    rates: ((row.rates ?? []) as RateRow[]).map(rate => ({
      brand: rate.brand ?? "",
      kind: rate.kind,
      from: Number(rate.from),
      to: Number(rate.to),
      rate: Number(rate.rate)
    }))
  }));
}

/** Sem id: cadastra. Com id: altera. */
export async function saveCardMachine(id: string | null, machine: CardMachineData): Promise<void> {
  const row = {
    name: machine.name,
    bank_account_id: machine.bankAccountId,
    profit_center_id: machine.profitCenterId || null,
    debit_days: machine.debitDays,
    credit_days: machine.creditDays,
    rates: machine.rates.map(({ brand, kind, from, to, rate }) => ({ brand: brand || null, kind, from, to, rate }))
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
