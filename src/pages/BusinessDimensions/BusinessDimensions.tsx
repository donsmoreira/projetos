import {
  useEffect,
  useMemo,
  useState
} from "react";

import type { FormEvent } from "react";

import {
  ChevronDown,
  ChevronRight,
  Pencil,
  Plus,
  Power,
  Search,
  Trash2,
  X
} from "lucide-react";

import {
  createBusinessDimension,
  deleteBusinessDimension,
  listBusinessDimensions,
  setBusinessDimensionActive,
  updateBusinessDimension
} from "../../services/businessDimensionsService";

import type {
  BusinessDimension,
  BusinessDimensionFormData,
  BusinessDimensionKind
} from "../../types/businessDimension";

import { DIMENSION_LABELS } from "../../types/businessDimension";

import type { AccountNode } from "../../utils/accountTree";

import {
  buildAccountTree,
  countDescendants,
  filterAccountTree,
  flattenAccountTree,
  getAccountPath,
  getDescendantIds,
  hasSiblingWithName
} from "../../utils/accountTree";

import { usePermissions } from "../../hooks/useCompany";
import { useAppliedFilters } from "../../hooks/useAppliedFilters";
import FilterSearchButton from "../../components/FilterSearchButton/FilterSearchButton";
import { appAlert, appConfirm } from "../../components/Dialog/dialog";

import "../ManagementAccounts/ManagementAccounts.css";
import "./BusinessDimensions.css";

type StatusFilter = "ativos" | "inativos" | "todos";

const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "ativos", label: "Ativos" },
  { value: "inativos", label: "Inativos" },
  { value: "todos", label: "Todos" }
];

type ModalState = {
  item: BusinessDimension | null;
  parentId: string | null;
} | null;

type DimensionNode = AccountNode<BusinessDimension>;

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

/** Tela de um cadastro gerencial (centro de custos, centro de lucros ou unidade de negócios). */
function BusinessDimensions({ kind }: { kind: BusinessDimensionKind }) {
  const labels = DIMENSION_LABELS[kind];
  const permissions = usePermissions("contas_gerenciais");

  const [items, setItems] = useState<BusinessDimension[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ativos");
  const [searchTerm, setSearchTerm] = useState("");
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const [modal, setModal] = useState<ModalState>(null);

  const searchFilters = useAppliedFilters(searchTerm);

  useEffect(() => {
    let active = true;

    listBusinessDimensions(kind)
      .then(data => {
        if (active) {
          setItems(data);
        }
      })
      .catch(error => {
        if (active) {
          setErrorMessage(getErrorMessage(error, "Não foi possível carregar o cadastro."));
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [kind]);

  async function reload() {
    try {
      setErrorMessage("");
      setItems(await listBusinessDimensions(kind));
    } catch (error) {
      setErrorMessage(getErrorMessage(error, "Não foi possível carregar o cadastro."));
    }
  }

  const tree = useMemo(() => {
    // Um subitem ativo dentro de um item inativo continua aparecendo no caminho
    const visible = statusFilter === "todos"
      ? items
      : items.filter(item => statusFilter === "ativos" ? item.active : !item.active);

    return filterAccountTree(
      buildAccountTree(visible),
      searchFilters.applied,
      item => `${item.code ?? ""} ${item.description ?? ""}`
    );
  }, [items, statusFilter, searchFilters.applied]);

  const totals = useMemo(() => ({
    total: items.length,
    ativos: items.filter(item => item.active).length,
    inativos: items.filter(item => !item.active).length,
    principais: items.filter(item => !item.parent_id).length
  }), [items]);

  function handleToggle(id: string) {
    setCollapsedIds(current => {
      const next = new Set(current);

      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }

      return next;
    });
  }

  function handleCollapseAll() {
    setCollapsedIds(new Set(
      items
        .filter(item => items.some(child => child.parent_id === item.id))
        .map(item => item.id)
    ));
  }

  function handleAddChild(parent: BusinessDimension) {
    setCollapsedIds(current => {
      const next = new Set(current);
      next.delete(parent.id);
      return next;
    });

    setModal({ item: null, parentId: parent.id });
  }

  async function handleToggleActive(item: BusinessDimension) {
    const deactivate = item.active;

    const confirmed = await appConfirm(
      deactivate
        ? `Inativar "${item.name}"? Ele deixa de aparecer para ser escolhido, mas continua no cadastro.`
        : `Reativar "${item.name}"?`
    );

    if (!confirmed) {
      return;
    }

    try {
      await setBusinessDimensionActive(item.id, !item.active);
      await reload();
    } catch (error) {
      await appAlert(getErrorMessage(error, "Não foi possível alterar."));
    }
  }

  async function handleDelete(item: BusinessDimension) {
    const descendants = getDescendantIds(items, item.id);

    if (descendants.size > 0) {
      await appAlert(
        `"${item.name}" tem ${descendants.size} ${descendants.size === 1 ? "subitem" : "subitens"}. Exclua ou mova os subitens antes.`
      );
      return;
    }

    const confirmed = await appConfirm(`Tem certeza que deseja excluir "${item.name}"?`);

    if (!confirmed) {
      return;
    }

    try {
      await deleteBusinessDimension(item.id);
      await reload();
    } catch (error) {
      await appAlert(getErrorMessage(error, "Não foi possível excluir."));
    }
  }

  async function handleSaved() {
    await reload();
    setModal(null);
  }

  const searching = searchFilters.applied.trim().length > 0;

  return (
    <div className="accounts-page">
      <section className="accounts-header">
        <div>
          <h2>{labels.title}</h2>
          <p>{labels.description}</p>
        </div>

        {permissions.canCreate && (
          <button
            type="button"
            className="accounts-new-button"
            onClick={() => setModal({ item: null, parentId: null })}
          >
            {labels.newLabel}
          </button>
        )}
      </section>

      <section className="accounts-summary">
        <div className="accounts-summary-card">
          <span>Cadastrados</span>
          <strong>{totals.total}</strong>
        </div>

        <div className="accounts-summary-card">
          <span>Principais</span>
          <strong>{totals.principais}</strong>
        </div>

        <div className="accounts-summary-card">
          <span>Ativos</span>
          <strong className="accounts-summary-receita">{totals.ativos}</strong>
        </div>

        <div className="accounts-summary-card">
          <span>Inativos</span>
          <strong>{totals.inativos}</strong>
        </div>
      </section>

      <section className="accounts-content">
        <div className="accounts-toolbar">
          <div className="accounts-filter" role="tablist" aria-label="Filtrar por situação">
            {STATUS_FILTERS.map(filter => (
              <button
                key={filter.value}
                type="button"
                role="tab"
                aria-selected={statusFilter === filter.value}
                className={statusFilter === filter.value ? "is-active" : ""}
                onClick={() => setStatusFilter(filter.value)}
              >
                {filter.label}
              </button>
            ))}
          </div>

          <form
            className="filter-search-row accounts-search-form"
            onSubmit={event => {
              event.preventDefault();
              searchFilters.apply();
            }}
          >
            <div className="accounts-search">
              <Search size={18} className="accounts-search-icon" />

              <input
                type="search"
                value={searchTerm}
                onChange={event => setSearchTerm(event.target.value)}
                placeholder="Pesquisar por nome, código ou descrição..."
                aria-label={`Pesquisar ${labels.plural}`}
              />

              {searchTerm && (
                <button
                  type="button"
                  className="accounts-search-clear"
                  onClick={() => setSearchTerm("")}
                  title="Limpar pesquisa"
                  aria-label="Limpar pesquisa"
                >
                  <X size={16} />
                </button>
              )}
            </div>

            <FilterSearchButton pending={searchFilters.pending} />
          </form>

          <div className="accounts-tree-controls">
            <button type="button" onClick={() => setCollapsedIds(new Set())}>
              Expandir tudo
            </button>

            <button type="button" onClick={handleCollapseAll}>
              Recolher tudo
            </button>
          </div>
        </div>

        {loading && <div className="accounts-state">Carregando...</div>}

        {!loading && errorMessage && (
          <div className="accounts-state accounts-state-error">{errorMessage}</div>
        )}

        {!loading && !errorMessage && items.length === 0 && (
          <div className="accounts-state">
            <h3>
              {labels.article === "a"
                ? `Nenhuma ${labels.singular} cadastrada`
                : `Nenhum ${labels.singular} cadastrado`}
            </h3>
            <p>
              Comece por um item principal e depois crie os subitens dentro dele. {labels.example}
            </p>
          </div>
        )}

        {!loading && !errorMessage && items.length > 0 && tree.length === 0 && (
          <div className="accounts-state">Nada encontrado com esse filtro.</div>
        )}

        {!loading && !errorMessage && tree.length > 0 && (
          <ul className="account-tree" role="tree">
            {tree.map(node => (
              <DimensionRow
                key={node.account.id}
                node={node}
                collapsedIds={collapsedIds}
                forceExpanded={searching}
                onToggle={handleToggle}
                onAddChild={permissions.canCreate ? handleAddChild : undefined}
                onEdit={permissions.canUpdate ? item => setModal({ item, parentId: item.parent_id }) : undefined}
                onToggleActive={permissions.canUpdate ? handleToggleActive : undefined}
                onDelete={permissions.canDelete ? handleDelete : undefined}
              />
            ))}
          </ul>
        )}
      </section>

      {modal && (
        <DimensionModal
          kind={kind}
          item={modal.item}
          defaultParentId={modal.parentId}
          items={items}
          onClose={() => setModal(null)}
          onSaved={handleSaved}
        />
      )}
    </div>
  );
}

type DimensionRowProps = {
  node: DimensionNode;
  collapsedIds: Set<string>;
  forceExpanded: boolean;
  onToggle: (id: string) => void;
  onAddChild?: (item: BusinessDimension) => void;
  onEdit?: (item: BusinessDimension) => void;
  onToggleActive?: (item: BusinessDimension) => void;
  onDelete?: (item: BusinessDimension) => void;
};

function DimensionRow(props: DimensionRowProps) {
  const { node, collapsedIds, forceExpanded, onToggle, onAddChild, onEdit, onToggleActive, onDelete } = props;
  const { account: item, children, depth } = node;
  const hasChildren = children.length > 0;
  const expanded = forceExpanded || !collapsedIds.has(item.id);
  const total = countDescendants(node);

  return (
    <li role="treeitem" aria-expanded={hasChildren ? expanded : undefined}>
      <div
        className={`account-row dimension-row ${depth === 0 ? "account-row-root" : ""} ${item.active ? "" : "is-inactive"}`}
        style={{ paddingLeft: `${12 + depth * 26}px` }}
      >
        <button
          type="button"
          className="account-toggle"
          onClick={() => onToggle(item.id)}
          disabled={!hasChildren}
          aria-label={expanded ? "Recolher" : "Expandir"}
          title={hasChildren ? (expanded ? "Recolher" : "Expandir") : undefined}
        >
          {hasChildren && (expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />)}
        </button>

        <span className="account-dot" />

        <div className="account-name">
          <strong>
            {item.code && <span className="dimension-code">{item.code}</span>}
            {item.name}
          </strong>

          {(item.description || hasChildren) && (
            <small>
              {[item.description, hasChildren ? `${total} ${total === 1 ? "subitem" : "subitens"}` : ""]
                .filter(Boolean)
                .join(" · ")}
            </small>
          )}
        </div>

        <div className="account-badges">
          <span className={`account-badge ${item.active ? "dimension-badge-active" : "dimension-badge-inactive"}`}>
            {item.active ? "Ativo" : "Inativo"}
          </span>
        </div>

        <div className="account-actions">
          {onAddChild && (
            <button
              type="button"
              className="account-action-button"
              onClick={() => onAddChild(item)}
              title="Novo subitem dentro deste"
              aria-label={`Novo subitem dentro de ${item.name}`}
            >
              <Plus size={16} />
            </button>
          )}

          {onEdit && (
            <button
              type="button"
              className="account-action-button"
              onClick={() => onEdit(item)}
              title="Editar"
              aria-label={`Editar ${item.name}`}
            >
              <Pencil size={15} />
            </button>
          )}

          {onToggleActive && (
            <button
              type="button"
              className="account-action-button"
              onClick={() => onToggleActive(item)}
              title={item.active ? "Inativar" : "Reativar"}
              aria-label={`${item.active ? "Inativar" : "Reativar"} ${item.name}`}
            >
              <Power size={15} />
            </button>
          )}

          {onDelete && (
            <button
              type="button"
              className="account-action-button account-action-danger"
              onClick={() => onDelete(item)}
              title="Excluir"
              aria-label={`Excluir ${item.name}`}
            >
              <Trash2 size={15} />
            </button>
          )}
        </div>
      </div>

      {hasChildren && expanded && (
        <ul role="group">
          {children.map(child => (
            <DimensionRow key={child.account.id} {...props} node={child} />
          ))}
        </ul>
      )}
    </li>
  );
}

type DimensionModalProps = {
  kind: BusinessDimensionKind;
  item: BusinessDimension | null;
  defaultParentId: string | null;
  items: BusinessDimension[];
  onClose: () => void;
  onSaved: () => Promise<void> | void;
};

function DimensionModal({ kind, item, defaultParentId, items, onClose, onSaved }: DimensionModalProps) {
  const labels = DIMENSION_LABELS[kind];

  const [form, setForm] = useState<BusinessDimensionFormData>(() => ({
    parentId: item ? item.parent_id ?? "" : defaultParentId ?? "",
    code: item?.code ?? "",
    name: item?.name ?? "",
    description: item?.description ?? "",
    active: item?.active ?? true
  }));

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = "";
    };
  }, [onClose]);

  // Item pai: não pode ser ele mesmo nem um subitem dele
  const parentOptions = useMemo(() => {
    const blocked = item ? getDescendantIds(items, item.id) : new Set<string>();

    if (item) {
      blocked.add(item.id);
    }

    return flattenAccountTree(buildAccountTree(items))
      .filter(option => !blocked.has(option.account.id));
  }, [item, items]);

  function update<K extends keyof BusinessDimensionFormData>(field: K, value: BusinessDimensionFormData[K]) {
    setErrorMessage("");
    setForm(current => ({ ...current, [field]: value }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const name = form.name.trim();
    const code = form.code.trim().toLowerCase();

    if (!name) {
      setErrorMessage("Informe o nome.");
      return;
    }

    if (hasSiblingWithName(items, name, form.parentId || null, item?.id)) {
      setErrorMessage("Já existe um item com esse nome nesse mesmo nível.");
      return;
    }

    if (code && items.some(other => other.id !== item?.id && (other.code ?? "").trim().toLowerCase() === code)) {
      setErrorMessage("Já existe um item com esse código neste cadastro.");
      return;
    }

    try {
      setSubmitting(true);

      if (item) {
        await updateBusinessDimension(item.id, { ...form, name });
      } else {
        await createBusinessDimension(kind, { ...form, name });
      }

      await onSaved();
    } catch (error) {
      setErrorMessage(getErrorMessage(error, "Não foi possível salvar."));
    } finally {
      setSubmitting(false);
    }
  }

  const title = item
    ? `Editar ${labels.singular}`
    : defaultParentId
      ? "Novo subitem"
      : labels.newLabel;

  const subtitle = !item && defaultParentId
    ? `Dentro de: ${getAccountPath(items, defaultParentId)}`
    : labels.title;

  return (
    <div
      className="account-modal-backdrop"
      onMouseDown={event => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <section className="account-modal" role="dialog" aria-modal="true" aria-labelledby="dimension-modal-title">
        <header className="account-modal-header">
          <div>
            <h2 id="dimension-modal-title">{title}</h2>
            <p>{subtitle}</p>
          </div>

          <button type="button" className="account-modal-close" onClick={onClose} title="Fechar" aria-label="Fechar">
            <X size={20} />
          </button>
        </header>

        <div className="account-modal-body">
          <form className="account-form" onSubmit={handleSubmit}>
            <div className="account-field">
              <label htmlFor="dimension-parent">Item pai</label>

              <select
                id="dimension-parent"
                value={form.parentId}
                onChange={event => update("parentId", event.target.value)}
              >
                <option value="">Nenhum (item principal)</option>

                {parentOptions.map(option => (
                  <option key={option.account.id} value={option.account.id}>
                    {`${"   ".repeat(option.depth)}${option.account.name}${option.account.active ? "" : " (inativo)"}`}
                  </option>
                ))}
              </select>

              <small className="account-hint">
                Deixe "Nenhum" para criar um item principal, ou escolha onde este vai ficar dentro.
              </small>
            </div>

            <div className="dimension-form-row">
              <div className="account-field dimension-field-code">
                <label htmlFor="dimension-code">Código (opcional)</label>
                <input
                  id="dimension-code"
                  type="text"
                  value={form.code}
                  onChange={event => update("code", event.target.value)}
                  placeholder="Ex.: 1.01"
                  maxLength={30}
                />
              </div>

              <div className="account-field">
                <label htmlFor="dimension-name">Nome</label>
                <input
                  id="dimension-name"
                  type="text"
                  value={form.name}
                  onChange={event => update("name", event.target.value)}
                  placeholder={labels.example}
                  maxLength={120}
                  autoFocus
                  required
                />
              </div>
            </div>

            <div className="account-field">
              <label htmlFor="dimension-description">Descrição (opcional)</label>
              <textarea
                id="dimension-description"
                value={form.description}
                onChange={event => update("description", event.target.value)}
                rows={3}
                maxLength={500}
              />
            </div>

            <label className="dimension-check">
              <input
                type="checkbox"
                checked={form.active}
                onChange={event => update("active", event.target.checked)}
              />
              Ativo
            </label>

            {errorMessage && <div className="account-form-error">{errorMessage}</div>}

            <div className="account-form-actions">
              <button
                type="button"
                className="account-button account-button-secondary"
                onClick={onClose}
                disabled={submitting}
              >
                Cancelar
              </button>

              <button type="submit" className="account-button account-button-primary" disabled={submitting}>
                {submitting ? "Salvando..." : item ? "Salvar alterações" : "Cadastrar"}
              </button>
            </div>
          </form>
        </div>
      </section>
    </div>
  );
}

export default BusinessDimensions;
