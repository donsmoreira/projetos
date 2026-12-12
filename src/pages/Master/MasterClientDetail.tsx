import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";

import { ArrowLeft, Building2, Pencil, X } from "lucide-react";

import CompanyForm from "../Settings/CompanyForm";
import { formFromCompany } from "../Settings/companyFormData";
import { updateCompany } from "../../services/companyService";
import { getCompanyForMaster, listMasterClients, listPlans, saveMasterClient } from "../../services/masterService";
import type { Company } from "../../types/company";
import type { MasterClient, Plan } from "../../types/plan";
import { PLAN_ITEMS } from "../../types/plan";
import { formatDocument } from "../../utils/document";

import "../Settings/Settings.css";
import "./Master.css";

type OverrideChoice = "plano" | "ligar" | "desligar";

/** Painel Master → um cliente: plano, situação, telas e cadastro das empresas */
function MasterClientDetail() {
  const { groupId } = useParams();
  const id = Number(groupId);

  const [client, setClient] = useState<MasterClient | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [savedMessage, setSavedMessage] = useState("");
  const [saving, setSaving] = useState(false);

  const [planId, setPlanId] = useState<string>("");
  const [status, setStatus] = useState<"ativo" | "suspenso">("ativo");
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const [notes, setNotes] = useState("");

  const [editing, setEditing] = useState<Company | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setErrorMessage("");
      const [all, planList] = await Promise.all([listMasterClients(), listPlans()]);
      const found = all.find(item => item.group_id === id) ?? null;
      setClient(found);
      setPlans(planList);
      if (found) {
        setPlanId(found.plan_id ?? "");
        setStatus(found.status);
        setOverrides(found.module_overrides ?? {});
        setNotes(found.master_notes ?? "");
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível carregar o cliente.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const plan = plans.find(item => item.id === planId) ?? null;
  const inPlan = (key: string) => (plan ? plan.modules.includes(key) : true);
  const isOn = (key: string) => (key in overrides ? overrides[key] : inPlan(key));

  function choose(key: string, choice: OverrideChoice) {
    setSavedMessage("");
    setOverrides(current => {
      const next = { ...current };
      if (choice === "plano") delete next[key];
      else next[key] = choice === "ligar";
      return next;
    });
  }

  async function handleSave() {
    if (!client) return;
    try {
      setSaving(true);
      setErrorMessage("");
      await saveMasterClient(client.group_id, { planId: planId || null, status, overrides, notes });
      setSavedMessage("Cliente salvo. As mudanças valem na próxima vez que os usuários dele abrirem o sistema.");
      await load();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível salvar.");
    } finally {
      setSaving(false);
    }
  }

  async function openCompany(companyId: string) {
    try {
      setErrorMessage("");
      const data = await getCompanyForMaster(companyId);
      if (!data) throw new Error("Empresa não encontrada.");
      setEditing(data as Company);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível abrir a empresa.");
    }
  }

  if (loading) {
    return <div className="settings-page master-page"><small className="cert-muted">Carregando...</small></div>;
  }

  if (!client) {
    return (
      <div className="settings-page master-page">
        <header className="settings-header">
          <div>
            <h2>Cliente não encontrado</h2>
            <p>{errorMessage || `Não existe cliente com o ID ${groupId}.`}</p>
          </div>
          <Link to="/master/clientes" className="settings-button settings-button-secondary settings-button-small">
            <ArrowLeft size={14} /> Clientes
          </Link>
        </header>
      </div>
    );
  }

  return (
    <div className="settings-page master-page">
      <header className="settings-header">
        <div>
          <h2>ID {client.group_id} · {client.group_name}</h2>
          <p>
            {client.companies.length} empresa(s) · {client.users_count} usuário(s) · cliente desde{" "}
            {new Date(client.created_at).toLocaleDateString("pt-BR")}
          </p>
        </div>
        <Link to="/master/clientes" className="settings-button settings-button-secondary settings-button-small">
          <ArrowLeft size={14} /> Clientes
        </Link>
      </header>

      <section className="settings-card">
        <h3>Plano e situação</h3>

        <div className="settings-grid">
          <div className="settings-field">
            <label htmlFor="master-plan">Plano</label>
            <select id="master-plan" value={planId} onChange={event => { setPlanId(event.target.value); setSavedMessage(""); }}>
              <option value="">Sem plano (tudo liberado)</option>
              {plans.map(item => (
                <option key={item.id} value={item.id}>
                  {item.name}{item.active ? "" : " (inativo)"} · R$ {item.price.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                </option>
              ))}
            </select>
          </div>

          <div className="settings-field">
            <label>Situação</label>
            <div className="master-status">
              {(["ativo", "suspenso"] as const).map(value => (
                <label key={value} className={status === value ? "is-active" : ""}>
                  <input
                    type="radio"
                    name="master-status"
                    checked={status === value}
                    disabled={client.group_id === 1 && value === "suspenso"}
                    onChange={() => { setStatus(value); setSavedMessage(""); }}
                  />
                  {value === "ativo" ? "Ativo" : "Suspenso (bloqueia todas as telas)"}
                </label>
              ))}
            </div>
          </div>
        </div>

        <h3>Telas e recursos</h3>
        <p>Cada item vem do plano. Use "Ligar" ou "Desligar" só para abrir uma exceção para este cliente.</p>

        <div className="master-modules">
          {PLAN_ITEMS.map(item => {
            const override = item.key in overrides;
            const choice: OverrideChoice = !override ? "plano" : overrides[item.key] ? "ligar" : "desligar";
            return (
              <div key={item.key} className={`master-module ${isOn(item.key) ? "" : "is-off"} ${override ? "is-override" : ""}`}>
                <span>{isOn(item.key) ? "✓" : "✕"} {item.label}</span>
                <select value={choice} onChange={event => choose(item.key, event.target.value as OverrideChoice)}>
                  <option value="plano">Do plano ({inPlan(item.key) ? "sim" : "não"})</option>
                  <option value="ligar">Ligar</option>
                  <option value="desligar">Desligar</option>
                </select>
              </div>
            );
          })}
        </div>

        <div className="settings-field">
          <label htmlFor="master-notes">Anotações internas (só a conta master vê)</label>
          <input id="master-notes" value={notes} onChange={event => { setNotes(event.target.value); setSavedMessage(""); }} placeholder="Ex.: cortesia de NFS-e até março" />
        </div>

        {errorMessage && <div className="settings-message settings-message-error">{errorMessage}</div>}
        {savedMessage && <div className="settings-message settings-message-ok">{savedMessage}</div>}

        <div className="settings-actions">
          <button type="button" className="settings-button" onClick={() => void handleSave()} disabled={saving}>
            {saving ? "Salvando..." : "Salvar plano e telas"}
          </button>
        </div>
      </section>

      <section className="settings-card">
        <h3>Empresas do cliente</h3>
        <div className="master-companies">
          {client.companies.map(company => (
            <div key={company.id} className="master-company">
              <div>
                <strong>{company.code ?? "—"}. {company.trade_name || company.name}</strong>
                <small>
                  {company.document ? formatDocument(company.document) : "Sem CPF/CNPJ"}
                  {company.city ? ` · ${company.city}${company.state ? `/${company.state}` : ""}` : ""}
                  {company.email ? ` · ${company.email}` : ""}
                </small>
              </div>
              {editing?.id === company.id ? (
                <button type="button" className="settings-button settings-button-secondary settings-button-small" onClick={() => setEditing(null)}>
                  <X size={14} /> Fechar
                </button>
              ) : (
                <button type="button" className="settings-button settings-button-secondary settings-button-small" onClick={() => void openCompany(company.id)}>
                  <Pencil size={14} /> Editar cadastro
                </button>
              )}
            </div>
          ))}
        </div>
      </section>

      {editing && (
        <>
          <section className="settings-header">
            <div>
              <h2><Building2 size={18} /> {editing.trade_name || editing.name}</h2>
              <p>
                Editando como conta master. Dá para importar ou trocar o certificado digital A1 do cliente aqui (seção da NFS-e);
                ele só precisa atualizar a página. Tudo fica no registro de atividades do cliente.
              </p>
            </div>
          </section>
          <CompanyForm
            key={editing.id}
            companyId={editing.id}
            initial={formFromCompany(editing)}
            canEdit
            submitLabel="Salvar cadastro da empresa"
            savingLabel="Salvando..."
            onSubmit={async form => {
              await updateCompany(editing.id, form);
              await load();
              return "Cadastro da empresa salvo.";
            }}
          />
        </>
      )}
    </div>
  );
}

export default MasterClientDetail;
