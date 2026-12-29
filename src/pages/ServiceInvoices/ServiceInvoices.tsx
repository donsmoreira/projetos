import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";

import {
  Ban,
  Download,
  Eye,
  FileCode2,
  Mail,
  MessageSquareWarning,
  MoreHorizontal,
  Pencil,
  Plus,
  Printer,
  Search,
  Send,
  Trash2
} from "lucide-react";

import FilterSearchButton from "../../components/FilterSearchButton/FilterSearchButton";
import { useAppliedFilters } from "../../hooks/useAppliedFilters";
import { getCertificateInfo } from "../../services/certificateService";
import { listClients } from "../../services/clientsService";
import { listServiceProviders } from "../../services/collaboratorsService";
import {
  deleteServiceInvoice,
  emitServiceInvoice,
  getAuthorizedXml,
  listServiceInvoices
} from "../../services/serviceInvoicesService";
import { useCompany, usePermissions } from "../../hooks/useCompany";
import { appAlert, appConfirm } from "../../components/Dialog/dialog";

import type { Client } from "../../types/client";
import type { ServiceProvider } from "../../types/collaborator";
import type { ServiceInvoice, ServiceInvoiceStatus } from "../../types/serviceInvoice";
import { INVOICE_STATUS_LABELS } from "../../types/serviceInvoice";

import { formatCurrency } from "../../utils/currency";
import { isCardMethod, needsAccount } from "../../utils/invoicePayment";
import { addMonthsClamped, formatDateBR, todayISO } from "../../utils/entryBatch";
import { emissionProblems } from "../../utils/nfseCalc";
import { downloadDpsXml, downloadXml } from "../../utils/nfseXml";

import InvoiceFormModal from "./components/InvoiceFormModal";
import InvoicePreviewModal from "./components/InvoicePreviewModal";

import "../Services/Services.css";

type StatusFilter = ServiceInvoiceStatus | "todos";

/** Por que a empresa não pode emitir agora ("" = certificado digital em dia) */
async function certificateProblem(companyId: string): Promise<string> {
  try {
    const info = await getCertificateInfo(companyId);

    if (!info) return "Falta importar o certificado digital A1 da empresa.";

    const until = new Date(info.valid_until);
    return until.getTime() < Date.now()
      ? `O certificado digital da empresa venceu em ${until.toLocaleDateString("pt-BR")}. Importe o novo.`
      : "";
  } catch {
    return "Não foi possível conferir o certificado digital da empresa. Atualize a tela.";
  }
}

/** SERVIÇOS → Nota de serviço */
function ServiceInvoices() {
  const { active } = useCompany();
  const company = active?.company ?? null;
  const companyId = company?.id;
  const permissions = usePermissions("notas_servico");

  const [invoices, setInvoices] = useState<ServiceInvoice[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [providers, setProviders] = useState<ServiceProvider[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [from, setFrom] = useState(() => addMonthsClamped(todayISO(), -3));
  const [to, setTo] = useState(todayISO);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("todos");
  const [search, setSearch] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ServiceInvoice | null>(null);
  const [previewing, setPreviewing] = useState<ServiceInvoice | null>(null);
  const [emitting, setEmitting] = useState("");
  // Sem certificado digital válido, o botão Emitir fica bloqueado (enquanto confere, também)
  const [certificate, setCertificate] = useState<{ checked: boolean; problem: string }>({ checked: false, problem: "" });
  const canEmit = certificate.checked && !certificate.problem;
  const [menuFor, setMenuFor] = useState("");
  // Posição da janelinha "mais opções" na tela (fica por cima, sem ser cortada pela tabela)
  const [menuPos, setMenuPos] = useState({ top: 0, right: 0 });
  const menuRef = useRef<HTMLDivElement | null>(null);

  // Os filtros só valem depois de clicar em Buscar
  const searchFilters = useAppliedFilters({ search, from, to, statusFilter });
  const appliedFrom = searchFilters.applied.from;
  const appliedTo = searchFilters.applied.to;

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setErrorMessage("");
      setCertificate({ checked: false, problem: "" });
      const [invoiceData, clientData, providerData, problem] = await Promise.all([
        listServiceInvoices(appliedFrom, appliedTo),
        listClients(),
        listServiceProviders(),
        companyId ? certificateProblem(companyId) : ""
      ]);
      setCertificate({ checked: Boolean(companyId), problem });
      setInvoices(invoiceData);
      setClients(clientData);
      setProviders(providerData);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível carregar as notas.");
    } finally {
      setLoading(false);
    }
  }, [appliedFrom, appliedTo, companyId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 250);
    return () => window.clearTimeout(timer);
  }, [load]);

  // Fecha o "mais opções" ao clicar fora
  useEffect(() => {
    if (!menuFor) return;

    function handleClick(event: MouseEvent) {
      const target = event.target as HTMLElement;

      if (menuRef.current?.contains(target) || target.closest?.("[data-more-button]")) {
        return;
      }

      setMenuFor("");
    }

    function close() {
      setMenuFor("");
    }

    document.addEventListener("mousedown", handleClick);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);

    return () => {
      document.removeEventListener("mousedown", handleClick);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [menuFor]);

  const menuInvoice = invoices.find(invoice => invoice.id === menuFor) ?? null;

  const visible = useMemo(() => {
    const { search, statusFilter } = searchFilters.applied;
    const term = search.trim().toLowerCase();

    return invoices.filter(invoice => {
      if (statusFilter !== "todos" && invoice.status !== statusFilter) return false;

      return (
        !term ||
        `${invoice.clients?.name ?? ""} ${invoice.description} ${invoice.nfse_number ?? ""} ${invoice.dps_number ?? ""}`
          .toLowerCase()
          .includes(term)
      );
    });
  }, [invoices, searchFilters.applied]);

  const totals = useMemo(() => {
    const valid = visible.filter(invoice => invoice.status !== "cancelada");
    const sum = (key: "amount" | "net_amount") =>
      valid.reduce((acc, invoice) => acc + Math.round(invoice[key] * 100), 0) / 100;

    return { count: valid.length, amount: sum("amount"), net: sum("net_amount") };
  }, [visible]);

  const clientOf = (invoice: ServiceInvoice) => clients.find(item => item.id === invoice.client_id) ?? null;

  async function handleDraftXml(invoice: ServiceInvoice) {
    setMenuFor("");

    const client = clientOf(invoice);
    const provider = providers.find(item => item.id === invoice.provider_id);
    const problems = emissionProblems(invoice, company, client);

    if (problems.length > 0 || !company || !client || !provider) {
      await appAlert(`Antes de gerar o XML, complete:\n• ${problems.join("\n• ")}`, { title: "Faltam dados para o XML" });
      return;
    }

    downloadDpsXml({ invoice, company, client, provider });
    await appAlert(
      "O arquivo foi baixado. Ele é só para conferência: não vale como nota fiscal, ainda não tem a assinatura digital e não gasta o número da série.",
      { title: "XML do rascunho", tone: "info" }
    );
  }

  /** O rascunho pode ser salvo sem isto, mas a emissão não */
  function paymentToEmit(invoice: ServiceInvoice) {
    if (isCardMethod(invoice.payment_method)) {
      return [
        ...(invoice.card_machine_id ? [] : ["Forma de pagamento: a maquininha"]),
        ...(invoice.card_brand ? [] : ["Forma de pagamento: a bandeira do cartão"])
      ];
    }

    return needsAccount(invoice.payment_method) && !invoice.payment_account_id
      ? ["Forma de pagamento: a conta ou o caixa que recebe"]
      : [];
  }

  async function handleEmit(invoice: ServiceInvoice) {
    // Envio que ficou sem resposta: os dados já foram, é só saber no que deu
    const resuming = invoice.status === "processando";
    const provider = providers.find(item => item.id === invoice.provider_id);

    const problems = resuming ? [] : [
      ...emissionProblems(invoice, company, clientOf(invoice)),
      ...(invoice.sale_id ? [] : paymentToEmit(invoice))
    ];

    if (problems.length > 0) {
      await appAlert(`Antes de emitir, complete:\n• ${problems.join("\n• ")}`, { title: "Faltam dados para emitir" });
      return;
    }

    if (!resuming && provider?.nfse_environment === "producao") {
      await appAlert(
        "A emissão de notas reais ainda não está ligada. Para testar, coloque o ambiente do prestador em Homologação (Cadastros > Colaboradores).",
        { title: "Produção ainda não ligada", tone: "info" }
      );
      return;
    }

    if (!resuming && !(await appConfirm(
      `Enviar a nota de ${invoice.clients?.name ?? "cliente"} (${formatCurrency(invoice.amount)}) para o ambiente de teste do governo?\n\nEla não tem valor fiscal e não lança nada no financeiro.`,
      { title: "Emitir nota de teste", confirmLabel: "Emitir", tone: "info" }
    ))) {
      return;
    }

    try {
      setEmitting(invoice.id);
      const result = await emitServiceInvoice(invoice.id);

      await load();

      if (result.status === "autorizada") {
        await appAlert(
          `Nota de teste autorizada${result.nfseNumber ? `: NFS-e nº ${result.nfseNumber}` : ""}.\n\nChave de acesso:\n${result.accessKey ?? ""}`,
          { title: "Nota autorizada", tone: "info" }
        );
      } else if (result.status === "rejeitada") {
        await showRejection(result.reason);
      } else {
        await appAlert(
          `O portal ainda não confirmou esta nota. Espere um pouco e clique em Continuar: o sistema consulta antes de reenviar, para não sair duas vezes.\n\n${result.reason ?? ""}`,
          { title: "Nota em processamento" }
        );
      }
    } catch (error) {
      await load();
      await appAlert(error instanceof Error ? error.message : "Não foi possível emitir.", { title: "Nota não emitida" });
    } finally {
      setEmitting("");
    }
  }

  async function showRejection(reason: string | null) {
    setMenuFor("");
    await appAlert(
      `O portal recusou a nota:\n\n${reason ?? "Motivo não informado."}\n\nCorrija e clique em Emitir de novo.`,
      { title: "Nota rejeitada" }
    );
  }

  async function handleAuthorizedXml(invoice: ServiceInvoice) {
    setMenuFor("");

    try {
      const xml = await getAuthorizedXml(invoice.id);

      if (!xml) {
        await appAlert("O portal autorizou a nota, mas o XML não veio na resposta.", { title: "XML não encontrado" });
        return;
      }

      downloadXml(xml, `NFSe-${invoice.nfse_number ?? invoice.access_key}.xml`);
    } catch (error) {
      await appAlert(error instanceof Error ? error.message : "Não foi possível baixar o XML.");
    }
  }

  async function handleCancel(invoice: ServiceInvoice) {
    await appAlert(
      invoice.environment === "homologacao"
        ? "O cancelamento no portal ainda não está ligado. Como esta nota é de teste e não tem valor fiscal, você pode excluir ela em Mais opções (...)."
        : "O cancelamento no portal ainda não está ligado.",
      { title: "Cancelamento ainda não ligado", tone: "info" }
    );
  }

  async function handleDelete(invoice: ServiceInvoice) {
    setMenuFor("");

    const draft = invoice.status === "rascunho" || invoice.status === "rejeitada";

    if (!(await appConfirm(`Tem certeza que deseja excluir ${draft ? "o rascunho da nota" : "a nota de teste"} de ${invoice.clients?.name ?? "cliente"}?`))) {
      return;
    }

    try {
      await deleteServiceInvoice(invoice.id);
      await load();
    } catch (error) {
      await appAlert(error instanceof Error ? error.message : "Não foi possível excluir.");
    }
  }

  function openFile(url: string | null) {
    setMenuFor("");

    if (url) {
      window.open(url, "_blank", "noopener");
    }
  }

  return (
    <div className="svc-page">
      <section className="svc-header">
        <div>
          <h2>Nota de serviço</h2>
          <p>NFS-e padrão nacional. A série e o ambiente são os do prestador de serviço.</p>
        </div>

        {permissions.canCreate && company && (
          <div className="svc-header-actions">
            <button
              type="button"
              className="svc-primary-button"
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              <Plus size={17} /> Montar NFS-e
            </button>
          </div>
        )}
      </section>

      <section className="svc-content">
        <form
          className="svc-filters"
          onSubmit={event => {
            event.preventDefault();
            searchFilters.apply();
          }}
        >
          <label className="svc-search">
            <Search size={16} />
            <input
              type="search"
              placeholder="Pesquisar por cliente, descrição ou número..."
              value={search}
              onChange={event => setSearch(event.target.value)}
            />
          </label>

          <input className="svc-select" type="date" value={from} onChange={event => setFrom(event.target.value)} aria-label="De" />
          <input className="svc-select" type="date" value={to} onChange={event => setTo(event.target.value)} aria-label="Até" />

          <select
            className="svc-select"
            value={statusFilter}
            onChange={event => setStatusFilter(event.target.value as StatusFilter)}
            aria-label="Status"
          >
            <option value="todos">Todos os status</option>
            {(Object.keys(INVOICE_STATUS_LABELS) as ServiceInvoiceStatus[]).map(status => (
              <option key={status} value={status}>{INVOICE_STATUS_LABELS[status]}</option>
            ))}
          </select>

          <FilterSearchButton pending={searchFilters.pending} />
        </form>

        {certificate.problem && company && permissions.canSettle && (
          <ul className="nfse-warnings">
            <li>
              Emissão bloqueada: <strong>{certificate.problem}</strong>{" "}
              <Link to={`/configuracoes/empresas/${company.id}`}>Abrir o cadastro da empresa</Link>
            </li>
          </ul>
        )}

        {loading && <div className="svc-state">Carregando notas...</div>}
        {!loading && errorMessage && <div className="svc-state svc-state-error">{errorMessage}</div>}

        {!loading && !errorMessage && (
          visible.length === 0 ? (
            <div className="svc-state">
              {invoices.length === 0
                ? "Nenhuma nota neste período. Clique em \"Montar NFS-e\"."
                : "Nenhuma nota com esses filtros."}
            </div>
          ) : (
            <>
              <div className="svc-table-wrapper">
                <table className="svc-table">
                  <thead>
                    <tr>
                      <th>Data de emissão</th>
                      <th>Cliente</th>
                      <th className="svc-number">Valor</th>
                      <th>Status da nota</th>
                      <th className="svc-actions-col">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map(invoice => {
                      const isDraft = invoice.status === "rascunho" || invoice.status === "rejeitada";
                      const isAuthorized = invoice.status === "autorizada";

                      return (
                        <tr key={invoice.id}>
                          <td>
                            {formatDateBR(invoice.issue_date)}
                            <small>{invoice.nfse_number ? `NFS-e nº ${invoice.nfse_number}` : invoice.description}</small>
                          </td>
                          <td>
                            {invoice.clients?.name ?? "—"}
                            {invoice.provider_id && (
                              <small>Prestador: {providers.find(item => item.id === invoice.provider_id)?.name ?? "—"} · série {invoice.series}</small>
                            )}
                            {invoice.sale && <small>Venda nº {invoice.sale.number} do Caixa</small>}
                          </td>
                          <td className="svc-number">
                            {formatCurrency(invoice.amount)}
                            {invoice.net_amount !== invoice.amount && <small>líquido {formatCurrency(invoice.net_amount)}</small>}
                          </td>
                          <td>
                            <span className={`svc-status svc-status-${invoice.status}`}>{INVOICE_STATUS_LABELS[invoice.status]}</span>
                            <small>{invoice.environment === "producao" ? "Produção" : "Homologação (teste)"}</small>
                            {invoice.dps_number !== null && invoice.status !== "rascunho" && <small>Série {invoice.series} nº {invoice.dps_number}</small>}
                          </td>
                          <td className="svc-actions-col">
                            <div className="svc-actions">
                              {permissions.canUpdate && (
                                <button
                                  type="button"
                                  className="svc-icon-button"
                                  title={isDraft ? "Editar nota" : "Só rascunho pode ser editado"}
                                  aria-label="Editar nota"
                                  disabled={!isDraft || Boolean(emitting)}
                                  onClick={() => {
                                    setEditing(invoice);
                                    setFormOpen(true);
                                  }}
                                >
                                  <Pencil size={16} />
                                </button>
                              )}

                              {isDraft && (
                                <button
                                  type="button"
                                  className="svc-icon-button"
                                  title="Ver prévia da nota"
                                  aria-label="Ver prévia da nota"
                                  onClick={() => setPreviewing(invoice)}
                                >
                                  <Eye size={16} />
                                </button>
                              )}

                              {permissions.canSettle && (isAuthorized ? (
                                <button type="button" className="svc-text-button is-danger" onClick={() => void handleCancel(invoice)}>
                                  <Ban size={14} /> Cancelar
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="svc-text-button is-primary"
                                  title={certificate.problem || undefined}
                                  disabled={!canEmit || (!isDraft && invoice.status !== "processando") || Boolean(emitting)}
                                  onClick={() => void handleEmit(invoice)}
                                >
                                  <Send size={14} /> {emitting === invoice.id ? "Enviando..." : invoice.status === "processando" ? "Continuar" : "Emitir"}
                                </button>
                              ))}

                              <button
                                type="button"
                                className="svc-icon-button"
                                title="Mais opções"
                                aria-label="Mais opções"
                                aria-haspopup="menu"
                                aria-expanded={menuFor === invoice.id}
                                data-more-button
                                onClick={event => {
                                  const rect = event.currentTarget.getBoundingClientRect();
                                  // Sempre dentro da tela (com 8px de margem), mesmo com a tabela rolada para o lado
                                  const right = Math.min(
                                    Math.max(window.innerWidth - rect.right, 8),
                                    Math.max(window.innerWidth - 268, 8)
                                  );
                                  setMenuPos({ top: Math.min(rect.bottom + 4, window.innerHeight - 340), right });
                                  setMenuFor(current => (current === invoice.id ? "" : invoice.id));
                                }}
                              >
                                <MoreHorizontal size={16} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <small className="svc-totals-line">
                {totals.count} nota(s) (sem as canceladas) · valor {formatCurrency(totals.amount)} · líquido {formatCurrency(totals.net)}
              </small>
            </>
          )
        )}
      </section>

      {menuInvoice && (
        <div
          className="svc-more-menu"
          role="menu"
          ref={menuRef}
          style={{ position: "fixed", top: menuPos.top, right: menuPos.right }}
        >
          {menuInvoice.status === "rejeitada" && (
            <button type="button" role="menuitem" onClick={() => void showRejection(menuInvoice.rejection_reason)}>
              <MessageSquareWarning size={15} /> Ver motivo da recusa
            </button>
          )}
          {(menuInvoice.status === "rascunho" || menuInvoice.status === "rejeitada") && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuFor("");
                  setPreviewing(menuInvoice);
                }}
              >
                <Eye size={15} /> Prévia da nota (PDF)
              </button>
              <button type="button" role="menuitem" onClick={() => void handleDraftXml(menuInvoice)}>
                <FileCode2 size={15} /> Baixar XML do rascunho
              </button>
            </>
          )}
          <button type="button" role="menuitem" disabled={!menuInvoice.pdf_url} onClick={() => openFile(menuInvoice.pdf_url)}>
            <Printer size={15} /> Imprimir NFS-e
          </button>
          <button type="button" role="menuitem" disabled={!menuInvoice.pdf_url} onClick={() => openFile(menuInvoice.pdf_url)}>
            <Download size={15} /> Baixar PDF
          </button>
          <button type="button" role="menuitem" disabled={menuInvoice.status !== "autorizada"} onClick={() => void handleAuthorizedXml(menuInvoice)}>
            <FileCode2 size={15} /> Baixar XML
          </button>
          <button type="button" role="menuitem" disabled>
            <Mail size={15} /> Enviar e-mail
          </button>

          <small>
            {menuInvoice.status === "autorizada"
              ? "O PDF e o e-mail da nota emitida ainda serão ligados."
              : "Os botões apagados são para depois que a nota for emitida."}
          </small>

          {permissions.canDelete && menuInvoice.id !== emitting
            && (menuInvoice.status === "rascunho" || menuInvoice.status === "rejeitada" || menuInvoice.environment === "homologacao") && (
            <button type="button" role="menuitem" onClick={() => void handleDelete(menuInvoice)}>
              <Trash2 size={15} /> {menuInvoice.status === "rascunho" || menuInvoice.status === "rejeitada" ? "Excluir rascunho" : "Excluir nota de teste"}
            </button>
          )}
        </div>
      )}

      {previewing && company && (
        <InvoicePreviewModal
          invoice={previewing}
          company={company}
          client={clientOf(previewing)}
          onClose={() => setPreviewing(null)}
        />
      )}

      {formOpen && company && (
        <InvoiceFormModal
          company={company}
          invoice={editing}
          onClose={() => setFormOpen(false)}
          onSaved={async () => {
            setFormOpen(false);
            await load();
          }}
        />
      )}
    </div>
  );
}

export default ServiceInvoices;
