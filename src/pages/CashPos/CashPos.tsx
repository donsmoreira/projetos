import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Banknote,
  HandCoins,
  Landmark,
  Lock,
  LockOpen,
  ReceiptText
} from "lucide-react";

import Modal from "../../components/Modal/Modal";
import { useCompany, usePermissions } from "../../hooks/useCompany";
import { listAccountsWithBalance } from "../../services/bankAccountsService";
import { listCardMachines } from "../../services/cardMachinesService";
import { printSessionClosing } from "../../services/cashClosingService";
import { listCashReceipts } from "../../services/cashReceiptsService";
import { listCashSales, listOpenConsultations } from "../../services/cashSalesService";
import { listOpenSessions } from "../../services/cashSessionService";
import { listClients } from "../../services/clientsService";
import { listProducts } from "../../services/productsService";
import { listServices } from "../../services/servicesService";
import type { AccountWithBalance } from "../../types/bankAccount";
import type { CardMachine } from "../../types/cardMachine";
import type { CashReceipt } from "../../types/cashReceipt";
import type { CashSale, CashSaleItem, OpenConsultation } from "../../types/cashSale";
import type { CashSession } from "../../types/cashSession";
import type { Client } from "../../types/client";
import { formatCurrency } from "../../utils/currency";
import { printSaleReceipt } from "../../utils/saleReceipt";

import CashMovementForm from "../Cash/components/CashMovementForm";
import type { MovementKind } from "../Cash/components/CashMovementForm";
import CloseCashForm from "../Cash/components/CloseCashForm";
import OpenCashForm from "../Cash/components/OpenCashForm";
import InvoiceFormModal from "../ServiceInvoices/components/InvoiceFormModal";
import CancelSaleForm from "./components/CancelSaleForm";
import Receivables from "../Receivables/Receivables";
import ReceiptsTable from "./components/ReceiptsTable";
import ReceiveCreditForm from "./components/ReceiveCreditForm";
import SaleDocumentForm from "./components/SaleDocumentForm";
import SalePanel from "./components/SalePanel";
import { buildSaleOptions } from "./components/saleOption";
import type { SaleOption } from "./components/saleOption";
import SalesTable from "./components/SalesTable";

import "../Cash/Cash.css";
import "./CashPos.css";

type PosData = {
  cashAccounts: AccountWithBalance[];
  bankAccounts: AccountWithBalance[];
  openSessions: Map<string, CashSession>;
  options: SaleOption[];
  clients: Client[];
  machines: CardMachine[];
  /** null = não deu para carregar (as vendas de serviço continuam) */
  consultations: OpenConsultation[] | null;
};

type ModalState =
  | { kind: "movement"; movement: MovementKind }
  | { kind: "open" }
  | { kind: "close" }
  | { kind: "sales" }
  | { kind: "receive" }
  | { kind: "document"; sale: CashSale }
  | { kind: "invoice"; sale: CashSale; item: CashSaleItem }
  | { kind: "cancel"; sale: CashSale }
  | null;

const MOVEMENT_TITLES: Record<MovementKind, string> = {
  entrada: "Suprimento",
  saida: "Sangria",
  transferencia: "Transferência"
};

const EMPTY: PosData = {
  cashAccounts: [],
  bankAccounts: [],
  openSessions: new Map(),
  options: [],
  clients: [],
  machines: [],
  consultations: []
};

async function fetchData(withProducts: boolean): Promise<PosData> {
  const [accounts, openSessions, services, products, clients, machines, consultations] = await Promise.all([
    listAccountsWithBalance(),
    listOpenSessions(),
    listServices(),
    withProducts ? listProducts() : [],
    listClients(),
    listCardMachines(),
    listOpenConsultations().catch(() => null)
  ]);

  return {
    cashAccounts: accounts.filter(account => account.account_type === "caixa"),
    bankAccounts: accounts.filter(account => account.account_type === "banco"),
    openSessions,
    options: buildSaleOptions(products, services),
    clients,
    machines,
    consultations
  };
}

/** Começa pelo caixa que está aberto; senão, pelo primeiro de operação. */
function pickCash(data: PosData, current: string) {
  const { cashAccounts, openSessions } = data;

  return (
    cashAccounts.find(cash => cash.id === current) ??
    cashAccounts.find(cash => openSessions.has(cash.id)) ??
    cashAccounts.find(cash => cash.cash_role === "operacao") ??
    cashAccounts[0]
  )?.id ?? "";
}

function formatOpenedAt(value: string) {
  const date = new Date(value);
  const time = date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

  return date.toDateString() === new Date().toDateString()
    ? time
    : `${date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} às ${time}`;
}

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

/** Caixa (PDV): vender produtos e serviços, abrir, fechar, suprimento e sangria. */
function CashPos() {
  const permissions = usePermissions("caixa");
  const invoicePermissions = usePermissions("notas_servico");
  const receivablePermissions = usePermissions("contas_receber");
  const clientPermissions = usePermissions("clientes");
  const { active, hasFeature } = useCompany();
  const company = active?.company;
  const hasProducts = hasFeature("produtos");

  const [data, setData] = useState<PosData>(EMPTY);
  const [selectedId, setSelectedId] = useState("");
  const [sales, setSales] = useState<CashSale[]>([]);
  const [receipts, setReceipts] = useState<CashReceipt[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [modal, setModal] = useState<ModalState>(null);

  const load = useCallback(async () => {
    try {
      const next = await fetchData(hasProducts);
      setData(next);
      setSelectedId(current => pickCash(next, current));
      setErrorMessage("");
    } catch (error) {
      setErrorMessage(getErrorMessage(error, "Não foi possível carregar o caixa."));
    } finally {
      setLoading(false);
    }
  }, [hasProducts]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const cash = data.cashAccounts.find(account => account.id === selectedId);
  const session = data.openSessions.get(selectedId);
  const sessionId = session?.id ?? "";
  const isBackoffice = cash?.cash_role === "retaguarda";
  const canMove = isBackoffice || Boolean(session);

  // Vendas e recebimentos do turno aberto ("data" muda a cada atualização da tela)
  useEffect(() => {
    let current = true;

    if (!sessionId) {
      return;
    }

    Promise.all([
      listCashSales({ cashAccountId: selectedId, sessionId }),
      listCashReceipts({ cashAccountId: selectedId, sessionId })
    ])
      .then(([saleRows, receiptRows]) => {
        if (current) {
          setSales(saleRows);
          setReceipts(receiptRows);
        }
      })
      .catch(error => {
        if (current) {
          setErrorMessage(getErrorMessage(error, "Não foi possível carregar as vendas e os recebimentos."));
        }
      });

    return () => {
      current = false;
    };
  }, [selectedId, sessionId, data]);

  const sessionSales = sales.filter(sale => sale.cash_session_id === sessionId);
  const finishedSales = sessionSales.filter(sale => sale.status === "finalizada");
  const soldTotal = finishedSales.reduce((sum, sale) => sum + Math.round(sale.total * 100), 0) / 100;

  const sessionReceipts = receipts.filter(receipt => receipt.cash_session_id === sessionId);
  const receivedTotal = sessionReceipts
    .filter(receipt => receipt.status === "ativo")
    .reduce((sum, receipt) => sum + Math.round(receipt.amount * 100), 0) / 100;

  function handlePrint(sale: CashSale) {
    if (company) {
      printSaleReceipt(sale, company);
    }
  }

  async function handleSaved() {
    setModal(null);
    await load();
  }

  // Depois de cancelar, volta para a lista de vendas do turno
  async function handleCanceled() {
    await load();
    setModal({ kind: "sales" });
  }

  if (loading) {
    return <div className="cash-page"><div className="cash-state">Carregando o caixa...</div></div>;
  }

  if (!cash) {
    return (
      <div className="cash-page">
        <div className={errorMessage ? "cash-state cash-state-error" : "cash-state"}>
          {errorMessage || (
            <>
              <Banknote size={32} />
              <h3>Nenhum caixa cadastrado</h3>
              <p>Cadastre um caixa para começar a vender.</p>
              <Link to="/caixa/cadastro" className="cash-new-button cash-header-link">Ir para o Cadastro de caixas</Link>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="cash-page">
      <section className="cash-header pos-header">
        <div className="pos-cash">
          <select
            value={selectedId}
            onChange={event => setSelectedId(event.target.value)}
            aria-label="Caixa"
          >
            {data.cashAccounts.map(account => (
              <option key={account.id} value={account.id}>{account.name}</option>
            ))}
          </select>

          <span className={`cash-status ${isBackoffice ? "is-backoffice" : session ? "is-open" : "is-closed"}`}>
            {isBackoffice ? (
              <><Landmark size={12} /> Retaguarda</>
            ) : session ? (
              <><LockOpen size={12} /> Aberto desde {formatOpenedAt(session.opened_at)}</>
            ) : (
              <><Lock size={12} /> Fechado</>
            )}
          </span>
        </div>

        <div className="pos-balance">
          <span>{isBackoffice ? "Dinheiro no cofre" : "Dinheiro na gaveta"}</span>
          <strong>{formatCurrency(cash.balance)}</strong>
        </div>

        <div className="pos-actions">
          {session && (
            <button type="button" className="cash-action" onClick={() => setModal({ kind: "sales" })}>
              <ReceiptText size={15} /> Vendas do turno
            </button>
          )}

          {session && receivablePermissions.canSettle && (
            <button type="button" className="cash-action" onClick={() => setModal({ kind: "receive" })}>
              <HandCoins size={15} /> Receber crediário
            </button>
          )}

          {permissions.canCreate && canMove && (
            <>
              <button
                type="button"
                className="cash-action cash-action-in"
                onClick={() => setModal({ kind: "movement", movement: "entrada" })}
              >
                <ArrowDownLeft size={15} /> Suprimento
              </button>
              <button
                type="button"
                className="cash-action cash-action-out"
                onClick={() => setModal({ kind: "movement", movement: "saida" })}
              >
                <ArrowUpRight size={15} /> Sangria
              </button>
              <button
                type="button"
                className="cash-action"
                onClick={() => setModal({ kind: "movement", movement: "transferencia" })}
              >
                <ArrowLeftRight size={15} /> Transferir
              </button>
            </>
          )}

          {permissions.canCreate && session && (
            <button type="button" className="cash-action cash-action-close" onClick={() => setModal({ kind: "close" })}>
              <Lock size={15} /> Fechar caixa
            </button>
          )}
        </div>
      </section>

      {errorMessage && <div className="cash-state cash-state-error">{errorMessage}</div>}

      {isBackoffice && (
        <div className="cash-state">
          <Landmark size={32} />
          <h3>Caixa de retaguarda (cofre)</h3>
          <p>Este caixa só guarda dinheiro. Para vender, escolha um caixa de operação.</p>
        </div>
      )}

      {!isBackoffice && !session && (
        <div className="cash-state">
          <Lock size={32} />
          <h3>{cash.name} está fechado</h3>
          <p>Abra o caixa, conferindo o troco, para começar a vender.</p>
          {permissions.canCreate && (
            <button type="button" className="cash-action cash-action-open" onClick={() => setModal({ kind: "open" })}>
              <LockOpen size={15} /> Abrir caixa
            </button>
          )}
        </div>
      )}

      {session && permissions.canCreate && (
        <SalePanel
          key={cash.id}
          cash={cash}
          options={data.options}
          hasProducts={hasProducts}
          allowNegativeStock={Boolean(company?.allow_negative_stock)}
          clients={data.clients}
          bankAccounts={data.bankAccounts}
          machines={data.machines}
          consultations={hasFeature("psicologia") ? data.consultations : undefined}
          canEditPrice={permissions.canUpdate}
          canCreateClient={clientPermissions.canCreate}
          onChanged={load}
          onPrint={handlePrint}
          onFinished={sale => setModal({ kind: "document", sale })}
        />
      )}

      {modal?.kind === "document" && (
        <Modal
          title={`Venda nº ${modal.sale.number} finalizada`}
          subtitle={modal.sale.client_name ?? "Consumidor final"}
          width={480}
          onClose={() => setModal(null)}
        >
          <SaleDocumentForm
            sale={modal.sale}
            company={company}
            canCreateInvoice={invoicePermissions.canCreate}
            onInvoice={item => setModal({ kind: "invoice", sale: modal.sale, item })}
            onPrint={() => {
              handlePrint(modal.sale);
              setModal(null);
            }}
          />
        </Modal>
      )}

      {modal?.kind === "invoice" && company && (
        <InvoiceFormModal
          company={company}
          invoice={null}
          sale={modal.sale}
          saleItem={modal.item}
          onClose={() => setModal({ kind: "document", sale: modal.sale })}
          onSaved={() => setModal({ kind: "document", sale: modal.sale })}
        />
      )}

      {modal?.kind === "sales" && session && (
        <Modal
          title="Vendas deste turno"
          subtitle={`${cash.name} · ${finishedSales.length} ${finishedSales.length === 1 ? "venda finalizada" : "vendas finalizadas"} · ${formatCurrency(soldTotal)}${
            receivedTotal > 0 ? ` · rec. crediário ${formatCurrency(receivedTotal)}` : ""}`}
          width={1120}
          onClose={() => setModal(null)}
        >
          {sessionSales.length === 0 ? (
            <div className="cash-state">Nenhuma venda desde a abertura.</div>
          ) : (
            <SalesTable
              sales={sessionSales}
              onPrint={handlePrint}
              onDocument={sale => setModal({ kind: "document", sale })}
              onCancel={permissions.canDelete ? sale => setModal({ kind: "cancel", sale }) : undefined}
            />
          )}

          {sessionReceipts.length > 0 && (
            <>
              <h3 className="pos-turn-title">Recebimentos de crediário</h3>
              <ReceiptsTable receipts={sessionReceipts} />
            </>
          )}
        </Modal>
      )}

      {modal?.kind === "receive" && (
        <Modal
          title="Receber crediário"
          subtitle={`${cash.name} · contas a receber`}
          width={1400}
          onClose={() => setModal(null)}
        >
          <Receivables
            onChanged={load}
            renderCashReceipt={(entries, onClose, onSaved) => (
              <Modal title="Registrar recebimento" subtitle={entries[0].party} width={480} onClose={onClose}>
                <ReceiveCreditForm
                  key={entries.map(entry => entry.id).join()}
                  cash={cash}
                  entries={entries}
                  bankAccounts={data.bankAccounts}
                  machines={data.machines}
                  onSaved={onSaved}
                />
              </Modal>
            )}
          />
        </Modal>
      )}

      {modal?.kind === "movement" && (
        <Modal title={MOVEMENT_TITLES[modal.movement]} subtitle={cash.name} onClose={() => setModal(null)}>
          <CashMovementForm
            cash={cash}
            kind={modal.movement}
            otherAccounts={data.bankAccounts}
            onCancel={() => setModal(null)}
            onSaved={handleSaved}
          />
        </Modal>
      )}

      {modal?.kind === "open" && (
        <Modal title="Abrir caixa" subtitle={`${cash.name} · confira o troco`} onClose={() => setModal(null)}>
          <OpenCashForm cash={cash} onCancel={() => setModal(null)} onSaved={handleSaved} />
        </Modal>
      )}

      {modal?.kind === "close" && session && (
        <Modal title="Fechar caixa" subtitle={`${cash.name} · conte o dinheiro`} onClose={() => setModal(null)}>
          <CloseCashForm
            cash={cash}
            session={session}
            backofficeAccounts={data.cashAccounts.filter(account => account.cash_role === "retaguarda")}
            bankAccounts={data.bankAccounts}
            onCancel={() => setModal(null)}
            onSaved={handleSaved}
            onPrint={async (format, draft) => {
              if (company) {
                await printSessionClosing(company, cash, session.id, format, draft);
              }
            }}
          />
        </Modal>
      )}

      {modal?.kind === "cancel" && (
        <Modal
          title={`Cancelar a venda nº ${modal.sale.number}`}
          subtitle={modal.sale.client_name ?? "Consumidor final"}
          onClose={() => setModal({ kind: "sales" })}
        >
          <CancelSaleForm
            sale={modal.sale}
            onCancel={() => setModal({ kind: "sales" })}
            onSaved={handleCanceled}
          />
        </Modal>
      )}
    </div>
  );
}

export default CashPos;
