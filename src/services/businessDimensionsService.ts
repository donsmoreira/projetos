import { supabase } from "./supabase";

import type {
  BusinessDimension,
  BusinessDimensionFormData,
  BusinessDimensionKind
} from "../types/businessDimension";

const TABLE = "business_dimensions";

function translateError(message: string): string {
  if (/row-level security|permission denied/i.test(message)) {
    return "Você não tem permissão para fazer isso nesta empresa.";
  }

  if (/business_dimensions_unique_code/i.test(message)) {
    return "Já existe um item com esse código neste cadastro.";
  }

  if (/business_dimensions_unique_name|duplicate key/i.test(message)) {
    return "Já existe um item com esse nome nesse mesmo nível.";
  }

  if (/foreign key/i.test(message) && /payables|receivables|card_transactions|card_machines|bank_transactions/i.test(message)) {
    return 'Este item já é usado em contas a pagar, a receber, compras do cartão, máquinas de cartão ou movimentações e não pode ser excluído. Use "Inativar" para tirá-lo das listas.';
  }

  if (/foreign key/i.test(message)) {
    return "Este item tem subitens. Exclua ou mova os subitens antes.";
  }

  if (/relation .*business_dimensions.* does not exist|Could not find the table/i.test(message)) {
    return "A tabela dos cadastros gerenciais ainda não existe no Supabase. Rode o SQL supabase/migrations/20261219_cadastros_gerenciais.sql.";
  }

  return message;
}

function toRow(data: BusinessDimensionFormData) {
  return {
    parent_id: data.parentId || null,
    code: data.code.trim() || null,
    name: data.name.trim(),
    description: data.description.trim() || null,
    active: data.active
  };
}

export async function listBusinessDimensions(
  kind: BusinessDimensionKind
): Promise<BusinessDimension[]> {
  const { data, error } = await supabase
    .from(TABLE)
    .select("*")
    .eq("kind", kind)
    .order("name", { ascending: true });

  if (error) {
    throw new Error(translateError(error.message));
  }

  return (data ?? []) as BusinessDimension[];
}

/** Os três cadastros juntos (filtros das contas e relatórios). */
export async function listAllBusinessDimensions(): Promise<BusinessDimension[]> {
  const { data, error } = await supabase
    .from(TABLE)
    .select("*")
    .order("name", { ascending: true });

  if (error) {
    throw new Error(translateError(error.message));
  }

  return (data ?? []) as BusinessDimension[];
}

export async function createBusinessDimension(
  kind: BusinessDimensionKind,
  data: BusinessDimensionFormData
): Promise<BusinessDimension> {
  const { data: row, error } = await supabase
    .from(TABLE)
    .insert({ kind, ...toRow(data) })
    .select()
    .single();

  if (error) {
    throw new Error(translateError(error.message));
  }

  return row as BusinessDimension;
}

export async function updateBusinessDimension(
  id: string,
  data: BusinessDimensionFormData
): Promise<BusinessDimension> {
  const { data: row, error } = await supabase
    .from(TABLE)
    .update(toRow(data))
    .eq("id", id)
    .select()
    .single();

  if (error) {
    throw new Error(translateError(error.message));
  }

  return row as BusinessDimension;
}

export async function setBusinessDimensionActive(
  id: string,
  active: boolean
): Promise<void> {
  const { error } = await supabase
    .from(TABLE)
    .update({ active })
    .eq("id", id);

  if (error) {
    throw new Error(translateError(error.message));
  }
}

export async function deleteBusinessDimension(id: string): Promise<void> {
  const { error } = await supabase
    .from(TABLE)
    .delete()
    .eq("id", id);

  if (error) {
    throw new Error(translateError(error.message));
  }
}
