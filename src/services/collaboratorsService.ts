import { supabase } from "./supabase";
import { translateCompanyError } from "./companyService";
import { addressToDb } from "../utils/address";

import type { Collaborator, CollaboratorFormData, ServiceProvider } from "../types/collaborator";

function check(error: { message: string } | null) {
  if (error) {
    throw new Error(translateCompanyError(error.message));
  }
}

export async function listCollaborators(): Promise<Collaborator[]> {
  const { data, error } = await supabase.from("collaborators").select("*").order("name");

  check(error);
  return (data ?? []) as Collaborator[];
}

/** Prestadores de serviço da empresa, para escolher na nota (inclui os inativos) */
export async function listServiceProviders(): Promise<ServiceProvider[]> {
  const { data, error } = await supabase.rpc("list_service_providers");

  check(error);
  return (data ?? []) as ServiceProvider[];
}

/** Cadastra (id nulo) ou altera o colaborador. */
export async function saveCollaborator(id: string | null, form: CollaboratorFormData): Promise<void> {
  const row = {
    name: form.name.trim(),
    type: form.type,
    document: form.document.trim() || null,
    job_title: form.jobTitle.trim() || null,
    phone: form.phone.trim() || null,
    email: form.email.trim() || null,
    notes: form.notes.trim() || null,
    ...addressToDb(form.address),
    is_service_provider: form.isServiceProvider,
    // Desmarcar o prestador guarda a série: ninguém reaproveita a numeração dele
    nfse_series: form.nfseSeries || null,
    nfse_next_number: form.nfseNextNumber,
    nfse_environment: form.nfseEnvironment
  };

  const { error } = id
    ? await supabase.from("collaborators").update(row).eq("id", id)
    : await supabase.from("collaborators").insert(row);

  check(error);
}

export async function setCollaboratorActive(id: string, active: boolean): Promise<void> {
  const { error } = await supabase.from("collaborators").update({ active }).eq("id", id);
  check(error);
}

export async function deleteCollaborator(id: string): Promise<void> {
  const { error } = await supabase.from("collaborators").delete().eq("id", id);
  check(error);
}
