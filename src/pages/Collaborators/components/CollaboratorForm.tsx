import { useState } from "react";
import type { FormEvent } from "react";

import AddressSection from "../../../components/AddressSection/AddressSection";
import { CnpjLookupHint, CnpjLookupMessage } from "../../../components/CnpjLookup/CnpjLookupInfo";
import { useCnpjLookup } from "../../../hooks/useCnpjLookup";
import { saveCollaborator } from "../../../services/collaboratorsService";

import type { AddressFormData } from "../../../types/address";
import type { ClientType } from "../../../types/client";
import type { Collaborator, CollaboratorFormData } from "../../../types/collaborator";
import type { Company, NfseEnvironment } from "../../../types/company";

import { addressFromDb, validateAddress } from "../../../utils/address";
import { documentKind, formatDocument, validateDocument } from "../../../utils/document";

import ProviderCompanyData from "../../ServiceInvoices/components/ProviderCompanyData";
import { MAX_API_SERIES } from "../../../utils/nfseCalc";

import "../../Services/Services.css";
import "../../Settings/Settings.css";

type CollaboratorFormProps = {
  collaborator: Collaborator | null;
  company: Company;
  onCancel: () => void;
  onSaved: () => Promise<void> | void;
};

function formFromCollaborator(collaborator: Collaborator | null): CollaboratorFormData {
  return {
    name: collaborator?.name ?? "",
    type: collaborator?.type ?? null,
    document: collaborator?.document ?? "",
    jobTitle: collaborator?.job_title ?? "",
    phone: collaborator?.phone ?? "",
    email: collaborator?.email ?? "",
    notes: collaborator?.notes ?? "",
    address: addressFromDb(collaborator),
    isServiceProvider: collaborator?.is_service_provider ?? false,
    nfseSeries: collaborator?.nfse_series ?? "",
    nfseNextNumber: collaborator?.nfse_next_number ?? 1,
    nfseEnvironment: collaborator?.nfse_environment ?? "homologacao"
  };
}

/** Problema de preenchimento, ou "" se está tudo certo. */
function formProblem(form: CollaboratorFormData): string {
  if (!form.name.trim()) return "Informe o nome do colaborador.";

  const documentError = validateDocument(form.document, true);
  if (documentError) return documentError;

  if (form.isServiceProvider) {
    if (!form.nfseSeries) return "Informe a série da nota do prestador de serviço.";
    if (Number(form.nfseSeries) > MAX_API_SERIES) return `A série da nota vai de 1 a ${MAX_API_SERIES}. As maiores são só dos emissores do governo.`;
    if (!Number.isInteger(form.nfseNextNumber) || form.nfseNextNumber < 1 || form.nfseNextNumber > 999999999) {
      return "O próximo número da nota precisa ser 1 ou maior.";
    }
  }

  return validateAddress(form.address);
}

/** Cadastro do colaborador; marcado como prestador, ganha a numeração da NFS-e. */
function CollaboratorForm({ collaborator, company, onCancel, onSaved }: CollaboratorFormProps) {
  const [form, setForm] = useState<CollaboratorFormData>(() => formFromCollaborator(collaborator));
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const receita = useCnpjLookup(result => {
    setForm(current => ({
      ...current,
      name: result.name || current.name,
      type: "Pessoa Jurídica",
      phone: current.phone.trim() ? current.phone : result.phone,
      email: current.email.trim() ? current.email : result.email,
      address: result.address.zipCode || result.address.street ? result.address : current.address
    }));
  });

  function update<K extends keyof CollaboratorFormData>(field: K, value: CollaboratorFormData[K]) {
    setErrorMessage("");
    setForm(current => ({ ...current, [field]: value }));
  }

  function updateAddress(change: (current: AddressFormData) => AddressFormData) {
    setForm(current => ({ ...current, address: change(current.address) }));
  }

  function handleDocumentChange(value: string) {
    const formatted = formatDocument(value);
    const kind = documentKind(formatted);

    setErrorMessage("");
    setForm(current => ({
      ...current,
      document: formatted,
      type: kind === "cnpj" ? "Pessoa Jurídica" : kind === "cpf" ? "Pessoa Física" : current.type
    }));
    receita.handleDocumentChange(formatted);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const problem = formProblem(form);

    if (problem) {
      setErrorMessage(problem);
      return;
    }

    try {
      setSaving(true);
      setErrorMessage("");
      await saveCollaborator(collaborator?.id ?? null, form);
      await onSaved();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível salvar o colaborador.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="arc-form" onSubmit={handleSubmit}>
      <div className="arc-form-grid">
        <div className="arc-field">
          <label htmlFor="collaborator-document">CPF/CNPJ</label>
          <input
            id="collaborator-document"
            type="text"
            inputMode="numeric"
            placeholder="000.000.000-00 ou 00.000.000/0000-00"
            maxLength={18}
            value={form.document}
            onChange={event => handleDocumentChange(event.target.value)}
            autoFocus
          />
          <CnpjLookupHint document={form.document} lookup={receita} />
        </div>

        <div className="arc-field">
          <label htmlFor="collaborator-type">Tipo</label>
          <select
            id="collaborator-type"
            value={form.type ?? ""}
            onChange={event => update("type", (event.target.value || null) as ClientType | null)}
          >
            <option value="">Não informado</option>
            <option value="Pessoa Física">Pessoa Física</option>
            <option value="Pessoa Jurídica">Pessoa Jurídica</option>
          </select>
        </div>

        <CnpjLookupMessage lookup={receita} />

        <div className="arc-field">
          <label htmlFor="collaborator-name">{form.type === "Pessoa Jurídica" ? "Razão social" : "Nome"}</label>
          <input id="collaborator-name" type="text" value={form.name} onChange={event => update("name", event.target.value)} required />
        </div>

        <div className="arc-field">
          <label htmlFor="collaborator-job">Cargo ou função</label>
          <input id="collaborator-job" type="text" value={form.jobTitle} onChange={event => update("jobTitle", event.target.value)} />
        </div>

        <div className="arc-field">
          <label htmlFor="collaborator-phone">Telefone</label>
          <input id="collaborator-phone" type="text" value={form.phone} onChange={event => update("phone", event.target.value)} />
        </div>

        <div className="arc-field">
          <label htmlFor="collaborator-email">E-mail</label>
          <input id="collaborator-email" type="email" value={form.email} onChange={event => update("email", event.target.value)} />
        </div>
      </div>

      <label className={`settings-nfse-toggle${form.isServiceProvider ? " is-on" : ""}`}>
        <input
          type="checkbox"
          checked={form.isServiceProvider}
          onChange={event => update("isServiceProvider", event.target.checked)}
        />
        <span>
          <strong>Prestador de serviço</strong>
          <small>Marque para este colaborador poder emitir nota de serviço (NFS-e) pela empresa.</small>
        </span>
      </label>

      {form.isServiceProvider && (
        <>
          <div className="svc-section-title">Numeração da nota</div>
          <div className="arc-form-grid">
            <div className="arc-field">
              <label htmlFor="collaborator-series">
                Série da nota <span className="svc-required">obrigatório</span>
              </label>
              <input
                id="collaborator-series"
                type="text"
                inputMode="numeric"
                placeholder="Ex.: 1"
                maxLength={5}
                value={form.nfseSeries}
                onChange={event => update("nfseSeries", event.target.value.replace(/\D/g, "").replace(/^0+/, ""))}
              />
              <small className="arc-hint">Só números. Cada prestador tem a sua série.</small>
            </div>

            <div className="arc-field">
              <label htmlFor="collaborator-number">
                Próximo número da nota <span className="svc-required">obrigatório</span>
              </label>
              <input
                id="collaborator-number"
                type="number"
                min={1}
                step={1}
                value={form.nfseNextNumber || ""}
                onChange={event => update("nfseNextNumber", Math.floor(Number(event.target.value) || 0))}
              />
              <small className="arc-hint">Se já emitia nesta série em outro sistema, continue a numeração de lá.</small>
            </div>
          </div>

          <div className="settings-env-choice" role="radiogroup" aria-label="Ambiente de emissão">
            {([
              ["homologacao", "Homologação", "Testes: notas sem valor fiscal."],
              ["producao", "Produção", "Notas reais, com valor fiscal."]
            ] as [NfseEnvironment, string, string][]).map(([value, label, hint]) => (
              <label
                key={value}
                className={`settings-env-option${form.nfseEnvironment === value ? " is-selected" : ""}${value === "producao" ? " is-production" : ""}`}
              >
                <input
                  type="radio"
                  name="collaborator-environment"
                  checked={form.nfseEnvironment === value}
                  onChange={() => update("nfseEnvironment", value)}
                />
                <span>
                  <strong>{label}</strong>
                  <small>{hint}</small>
                </span>
              </label>
            ))}
          </div>

          <div className="svc-section-title">Dados da empresa que vão na nota</div>
          <ProviderCompanyData company={company} onLeave={onCancel} />
        </>
      )}

      <div className="arc-form-grid">
        <AddressSection value={form.address} onChange={updateAddress} classPrefix="arc" idPrefix="collaborator" />

        <div className="arc-field arc-field-full">
          <label htmlFor="collaborator-notes">Observações</label>
          <textarea id="collaborator-notes" rows={3} value={form.notes} onChange={event => update("notes", event.target.value)} />
        </div>
      </div>

      {errorMessage && <div className="arc-form-error" role="alert">{errorMessage}</div>}

      <div className="arc-form-actions">
        <button type="button" className="arc-button arc-button-secondary" onClick={onCancel} disabled={saving}>Cancelar</button>
        <button type="submit" className="arc-button arc-button-primary" disabled={saving}>
          {saving ? "Salvando..." : collaborator ? "Salvar alterações" : "Cadastrar colaborador"}
        </button>
      </div>
    </form>
  );
}

export default CollaboratorForm;
