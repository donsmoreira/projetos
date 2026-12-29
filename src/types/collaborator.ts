import type { AddressFields, AddressFormData } from "./address";
import type { ClientType } from "./client";
import type { NfseEnvironment } from "./company";

/** Pessoa que trabalha na empresa; pode ser prestador de serviço (NFS-e) */
export interface Collaborator extends AddressFields {
  id: string;
  company_id: string;

  name: string;
  type: ClientType | null;
  document: string | null;
  job_title: string | null;
  phone: string | null;
  email: string | null;
  notes: string | null;

  /** Prestador de serviço: a numeração da NFS-e é dele */
  is_service_provider: boolean;
  nfse_series: string | null;
  nfse_next_number: number;
  nfse_environment: NfseEnvironment;

  active: boolean;
}

export interface CollaboratorFormData {
  name: string;
  type: ClientType | null;
  document: string;
  jobTitle: string;
  phone: string;
  email: string;
  notes: string;
  address: AddressFormData;

  isServiceProvider: boolean;
  nfseSeries: string;
  nfseNextNumber: number;
  nfseEnvironment: NfseEnvironment;
}

/** O que a tela de notas vê do prestador (sem CPF nem endereço) */
export type ServiceProvider = Pick<
  Collaborator,
  "id" | "name" | "nfse_series" | "nfse_next_number" | "nfse_environment" | "active"
>;
