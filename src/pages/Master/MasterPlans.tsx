import { useCallback, useEffect, useState } from "react";

import { Pencil, Plus, Trash2 } from "lucide-react";

import Modal from "../../components/Modal/Modal";
import CurrencyInput from "../../components/CurrencyInput/CurrencyInput";
import { appConfirm } from "../../components/Dialog/dialog";
import { deletePlan, listMasterClients, listPlans, savePlan } from "../../services/masterService";
import type { Plan, PlanFormData } from "../../types/plan";
import { PLAN_ITEMS } from "../../types/plan";

import "../Settings/Settings.css";
import "./Master.css";

function formFromPlan(plan: Plan | null): PlanFormData {
  return {
    name: plan?.name ?? "",
    description: plan?.description ?? "",
    price: plan?.price ?? 0,
    maxCompanies: plan?.max_companies ?? 0,
    maxUsers: plan?.max_users ?? 0,
    modules: plan?.modules ?? PLAN_ITEMS.map(item => item.key),
    active: plan?.active ?? true
  };
}

function PlanModal({ plan, onClose, onSaved }: { plan: Plan | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const [form, setForm] = useState<PlanFormData>(() => formFromPlan(plan));
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  function toggle(key: string) {
    setForm(current => ({
      ...current,
      modules: current.modules.includes(key) ? current.modules.filter(item => item !== key) : [...current.modules, key]
    }));
  }

  async function handleSave() {
    if (!form.name.trim()) {
      setErrorMessage("Informe o nome do plano.");
      return;
    }
    try {
      setSaving(true);
      setErrorMessage("");
      await savePlan(plan?.id ?? null, form);
      await onSaved();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível salvar o plano.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={plan ? "Editar plano" : "Novo plano"} subtitle="O plano vale para o cliente inteiro (todas as empresas do ID)." onClose={onClose} width={720}>
      <div className="arc-form">
        <div className="arc-form-grid">
          <div className="arc-field">
            <label htmlFor="plan-name">Nome do plano</label>
            <input id="plan-name" value={form.name} maxLength={60} onChange={event => setForm({ ...form, name: event.target.value })} placeholder="Ex.: Básico" />
          </div>
          <div className="arc-field">
            <label htmlFor="plan-price">Preço por mês (R$)</label>
            <CurrencyInput id="plan-price" value={form.price} onChange={value => setForm({ ...form, price: value })} />
          </div>
          <div className="arc-field">
            <label htmlFor="plan-companies">Limite de empresas (0 = sem limite)</label>
            <input id="plan-companies" type="number" min={0} value={form.maxCompanies} onChange={event => setForm({ ...form, maxCompanies: Number(event.target.value) })} />
          </div>
          <div className="arc-field">
            <label htmlFor="plan-users">Limite de usuários (0 = sem limite)</label>
            <input id="plan-users" type="number" min={0} value={form.maxUsers} onChange={event => setForm({ ...form, maxUsers: Number(event.target.value) })} />
          </div>
        </div>
        <div className="arc-field">
          <label htmlFor="plan-description">Descrição</label>
          <input id="plan-description" value={form.description} onChange={event => setForm({ ...form, description: event.target.value })} />
        </div>

        <span className="arc-field-label">Telas e recursos incluídos</span>
        <div className="master-modules">
          {PLAN_ITEMS.map(item => (
            <label key={item.key} className="master-check master-module">
              <span>{item.label}</span>
              <input type="checkbox" checked={form.modules.includes(item.key)} onChange={() => toggle(item.key)} />
            </label>
          ))}
        </div>

        <label className="master-check">
          <input type="checkbox" checked={form.active} onChange={event => setForm({ ...form, active: event.target.checked })} />
          Plano ativo (aparece para escolher nos clientes)
        </label>
        <small className="arc-hint">Os limites de empresas e usuários ficam anotados agora e passam a ser aplicados na próxima etapa.</small>

        {errorMessage && <div className="arc-form-error">{errorMessage}</div>}

        <div className="arc-form-actions">
          <button type="button" className="arc-button arc-button-secondary" onClick={onClose} disabled={saving}>Cancelar</button>
          <button type="button" className="arc-button arc-button-primary" onClick={() => void handleSave()} disabled={saving}>
            {saving ? "Salvando..." : "Salvar plano"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Painel Master → Planos */
function MasterPlans() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [usage, setUsage] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [modal, setModal] = useState<{ plan: Plan | null } | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setErrorMessage("");
      const [planList, clients] = await Promise.all([listPlans(), listMasterClients()]);
      setPlans(planList);
      const count: Record<string, number> = {};
      for (const client of clients) if (client.plan_id) count[client.plan_id] = (count[client.plan_id] ?? 0) + 1;
      setUsage(count);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível carregar os planos.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function handleDelete(plan: Plan) {
    if (!(await appConfirm(`Excluir o plano "${plan.name}"?`, { title: "Excluir plano", confirmLabel: "Excluir", tone: "danger" }))) return;
    try {
      await deletePlan(plan.id);
      await load();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível excluir.");
    }
  }

  return (
    <div className="settings-page master-page">
      <header className="settings-header">
        <div>
          <h2>Planos</h2>
          <p>O que cada plano libera. Cada cliente (ID EMPRESA) fica em um plano.</p>
        </div>
        <button type="button" className="settings-button" onClick={() => setModal({ plan: null })}>
          <Plus size={15} /> Novo plano
        </button>
      </header>

      {errorMessage && <div className="settings-message settings-message-error">{errorMessage}</div>}

      {loading ? (
        <small className="cert-muted">Carregando...</small>
      ) : (
        <div className="master-plans">
          {plans.map(plan => {
            const used = usage[plan.id] ?? 0;
            return (
              <div key={plan.id} className={`master-plan-card ${plan.active ? "" : "is-inactive"}`}>
                <div className="master-plan-head">
                  <div>
                    <h4>{plan.name}{plan.active ? "" : " (inativo)"}</h4>
                    <span className="master-plan-meta">{plan.description}</span>
                  </div>
                  <span className="master-plan-price">R$ {plan.price.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}</span>
                </div>
                <span className="master-plan-meta">
                  {plan.max_companies ? `Até ${plan.max_companies} empresa(s)` : "Empresas sem limite"} ·{" "}
                  {plan.max_users ? `até ${plan.max_users} usuário(s)` : "usuários sem limite"} · {used} cliente(s) neste plano
                </span>
                <div className="master-chip-list">
                  {PLAN_ITEMS.filter(item => plan.modules.includes(item.key)).map(item => (
                    <span key={item.key} className="master-chip">{item.label}</span>
                  ))}
                </div>
                <div className="settings-actions">
                  <button type="button" className="settings-button settings-button-secondary settings-button-small" onClick={() => setModal({ plan })}>
                    <Pencil size={14} /> Editar
                  </button>
                  <button
                    type="button"
                    className="settings-button settings-button-danger settings-button-small"
                    onClick={() => void handleDelete(plan)}
                    disabled={used > 0}
                    title={used > 0 ? "Plano em uso: troque o plano dos clientes antes" : "Excluir"}
                  >
                    <Trash2 size={14} /> Excluir
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modal && (
        <PlanModal
          plan={modal.plan}
          onClose={() => setModal(null)}
          onSaved={async () => {
            setModal(null);
            await load();
          }}
        />
      )}
    </div>
  );
}

export default MasterPlans;
