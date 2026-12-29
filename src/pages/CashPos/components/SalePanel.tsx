import { useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";

import { CircleCheck, Minus, Plus, Printer, Trash2 } from "lucide-react";

import CurrencyInput from "../../../components/CurrencyInput/CurrencyInput";
import SearchSelect from "../../../components/SearchSelect/SearchSelect";
import { createCashSale } from "../../../services/cashSalesService";
import type { AccountWithBalance } from "../../../types/bankAccount";
import type { CardMachine } from "../../../types/cardMachine";
import type { CashSale, CashSaleData, OpenConsultation, SalePaymentData } from "../../../types/cashSale";
import type { Client } from "../../../types/client";
import type { Service } from "../../../types/service";
import { formatCurrency } from "../../../utils/currency";
import { documentDigits, formatDocument, validateDocument } from "../../../utils/document";
import { isFinalConsumer, paymentLabel, toCents } from "../../../utils/salePayment";
import ClientModal from "../../Clients/components/ClientModal";

import { draftToPayment, emptyDraft, validateDraft } from "./paymentDraft";
import type { PaymentDraft, PaymentTab } from "./paymentDraft";
import CartPrice from "./CartPrice";
import ConsultationList from "./ConsultationList";
import PaymentFields from "./PaymentFields";
import ServiceSearch from "./ServiceSearch";

type CartItem = {
  service: Service;
  quantity: number;
  /** Preço digitado nesta venda; null = o do cadastro */
  price: number | null;
};

type SalePanelProps = {
  cash: AccountWithBalance;
  services: Service[];
  clients: Client[];
  bankAccounts: AccountWithBalance[];
  machines: CardMachine[];
  /** Consultas a receber; undefined = empresa sem o módulo Psicologia */
  consultations: OpenConsultation[] | null | undefined;
  /** Permissão "Alterar" no Caixa: pode mudar o preço do item na venda */
  canEditPrice: boolean;
  /** Permissão "Criar" em Clientes: pode cadastrar o cliente daqui */
  canCreateClient: boolean;
  /** Depois de vender (ou de dar erro): atualiza saldo, preços e lista de vendas */
  onChanged: () => Promise<void> | void;
  onPrint: (sale: CashSale) => void;
  /** Venda gravada: pergunta qual documento emitir */
  onFinished: (sale: CashSale) => void;
};

function SalePanel({ cash, services, clients, bankAccounts, machines, consultations, canEditPrice, canCreateClient, onChanged, onPrint, onFinished }: SalePanelProps) {
  const onlyBank = bankAccounts.length === 1 ? bankAccounts[0].id : "";

  const [tab, setTab] = useState<"servicos" | "consultas">("servicos");
  const [cart, setCart] = useState<CartItem[]>([]);
  // Consultas nesta venda: todas do mesmo paciente
  const [visits, setVisits] = useState<OpenConsultation[]>([]);
  const [clientId, setClientId] = useState("");
  // CPF/CNPJ da venda, só os números: acha o cliente ou vai sozinho ("CPF na nota")
  const [document, setDocument] = useState("");
  const [isNewClientOpen, setIsNewClientOpen] = useState(false);
  const [discount, setDiscount] = useState(0);

  // Venda paga em mais de uma forma: as já adicionadas e a que está sendo preenchida
  const [payments, setPayments] = useState<SalePaymentData[]>([]);
  const [draft, setDraft] = useState<PaymentDraft>(() => emptyDraft(onlyBank));

  // Muda a cada venda: os campos de valor recomeçam vazios, mesmo finalizando com Enter
  const [round, setRound] = useState(0);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [finished, setFinished] = useState<CashSale | null>(null);

  // Clique duplo: a segunda chamada para aqui, sem finalizar de novo
  const sending = useRef(false);

  // Código da tentativa: a mesma venda enviada de novo não duplica
  const attempt = useRef<{ payload: string; id: string } | null>(null);

  const usesCrediario = draft.tab === "crediario" || payments.some(payment => payment.method === "crediario");
  const client = clients.find(option => option.id === clientId);
  const hasClient = Boolean(client) && !isFinalConsumer(client?.name ?? "");

  // No crediário a venda é sempre de um cliente: "Consumidor final" sai da lista
  const allowedClients = useMemo(
    () => clients.filter(option => option.active !== false && !(usesCrediario && isFinalConsumer(option.name))),
    [clients, usesCrediario]
  );

  // Com CPF/CNPJ digitado, a lista mostra só os clientes que batem (se houver algum)
  const sameDocument = useMemo(
    () => document.length < 3 ? [] : allowedClients.filter(option => documentDigits(option.document).startsWith(document)),
    [allowedClients, document]
  );

  const clientOptions = useMemo(
    () => [
      ...(usesCrediario ? [] : [{ value: "", label: "Consumidor final" }]),
      ...(!clientId && sameDocument.length > 0 ? sameDocument : allowedClients)
        .map(option => ({ value: option.id, label: option.name }))
    ],
    [allowedClients, sameDocument, clientId, usesCrediario]
  );

  const documentProblem = validateDocument(document, true);
  const isFullDocument = document.length === 11 || document.length === 14;
  // Cadastro inativo com este número: reativar, em vez de cadastrar de novo
  const inactive = isFullDocument
    ? clients.find(option => option.active === false && documentDigits(option.document) === document)
    : undefined;
  const isUnknown = !clientId && isFullDocument && !documentProblem && sameDocument.length === 0 && !inactive;
  const documentHint = clientId || document.length < 3
    ? ""
    : sameDocument.length === 1
      ? `Cliente encontrado: ${sameDocument[0].name}. Complete o número ou escolha abaixo.`
      : sameDocument.length > 1
        ? `${sameDocument.length} clientes com esse número: escolha abaixo.`
        : documentProblem
          ? isFullDocument ? documentProblem : ""
          : inactive
            ? `${inactive.name} está inativo: reative em Cadastro de clientes para usar na venda.`
            : "Sem cadastro: a venda fica só com este número.";

  // Sem preço digitado, vale o do cadastro mais recente
  const items = cart.map(item => {
    const service = services.find(option => option.id === item.service.id) ?? item.service;
    return { ...item, service, unitPrice: item.price ?? service.unit_price };
  });

  const subtotal = items.reduce((sum, item) => sum + toCents(item.unitPrice) * item.quantity, 0)
    + visits.reduce((sum, visit) => sum + toCents(visit.amount), 0);
  const total = subtotal - toCents(discount);
  const remaining = total - payments.reduce((sum, payment) => sum + toCents(payment.amount), 0);
  const cents = draft.amount === null ? Math.max(remaining, 0) : toCents(draft.amount);
  const usedTabs = payments.flatMap<PaymentTab>(({ method }) =>
    method === "dinheiro" || method === "crediario" ? [method] : []);

  function touch() {
    setErrorMessage("");
    setFinished(null);
  }

  function addService(service: Service) {
    touch();

    if (service.unit_price <= 0) {
      setErrorMessage(`O serviço "${service.description}" está sem preço. Coloque o preço no Cadastro de serviços.`);
      return;
    }

    setCart(current =>
      current.some(item => item.service.id === service.id)
        ? current.map(item => item.service.id === service.id
          ? { ...item, quantity: Math.min(item.quantity + 1, 9999) }
          : item)
        : [...current, { service, quantity: 1, price: null }]
    );
  }

  /** Escolheu o cliente: o CPF/CNPJ dele aparece. Um número avulso só fica se o cliente não tem documento. */
  function chooseClient(id: string) {
    const next = documentDigits(clients.find(option => option.id === id)?.document);
    const loose = document && !clients.some(option => documentDigits(option.document) === document);

    setClientId(id);

    if (next || !loose) {
      setDocument(next);
    }
  }

  function changeDocument(text: string) {
    const digits = documentDigits(text);
    const found = digits.length === 11 || digits.length === 14
      ? allowedClients.filter(option => documentDigits(option.document) === digits)
      : [];

    touch();
    setDocument(digits);

    // A consulta já define o cliente da venda
    if (visits.length > 0) {
      return;
    }

    if (found.length === 1) {
      setClientId(found[0].id);
    } else if (documentDigits(client?.document) || found.length > 1) {
      // O número deixou de ser o do cliente escolhido
      setClientId("");
    }
  }

  /** Cliente cadastrado daqui: a lista se atualiza e ele já fica na venda */
  async function handleClientSaved(saved: Client) {
    await onChanged();
    touch();
    setClientId(saved.id);
    setDocument(documentDigits(saved.document) || document);
    setIsNewClientOpen(false);
  }

  function addVisit(visit: OpenConsultation) {
    touch();

    if (clientId && clientId !== visit.client_id) {
      setErrorMessage(`Esta venda está no nome de ${client?.name ?? "outro cliente"}. Finalize esta venda ou troque o cliente antes de cobrar ${visit.client_name}.`);
      return;
    }

    chooseClient(visit.client_id);
    setVisits(current => current.some(item => item.charge_id === visit.charge_id) ? current : [...current, visit]);
  }

  function changeQuantity(id: string, step: number) {
    touch();
    setCart(current => current
      .map(item => item.service.id === id ? { ...item, quantity: Math.min(item.quantity + step, 9999) } : item)
      .filter(item => item.quantity > 0));
  }

  function changePrice(id: string, price: number | null) {
    touch();
    setCart(current => current.map(item => item.service.id === id ? { ...item, price } : item));
  }

  function resetSale() {
    setRound(current => current + 1);
    setCart([]);
    setVisits([]);
    setClientId("");
    setDocument("");
    setDiscount(0);
    setPayments([]);
    setDraft(emptyDraft(onlyBank));
    setErrorMessage("");
  }

  function changeDraft(changes: Partial<PaymentDraft>) {
    touch();
    setDraft(current => ({ ...current, ...changes }));
  }

  function validateCart(): string {
    if (items.length === 0 && visits.length === 0) {
      return consultations === undefined
        ? "Coloque pelo menos um serviço na venda."
        : "Coloque pelo menos um serviço ou uma consulta na venda.";
    }

    return total <= 0 ? "O desconto precisa ser menor que o total da venda." : "";
  }

  function validate(): string {
    const problem = validateCart();

    if (problem) {
      return problem;
    }

    if (documentProblem) {
      return documentProblem;
    }

    if (usesCrediario && !hasClient) {
      return "No crediário, escolha o cliente em Venda atual (não pode ser Consumidor final).";
    }

    if (remaining < 0) {
      return "Os pagamentos adicionados passam do total. Tire um deles.";
    }

    if (remaining === 0) {
      return "";
    }

    if (cents > remaining) {
      return `O valor nesta forma passa do que falta pagar (${formatCurrency(remaining / 100)}).`;
    }

    if (cents < remaining) {
      return `Ainda faltam ${formatCurrency((remaining - cents) / 100)}. Toque em "Adicionar outra forma" para completar.`;
    }

    return validateDraft(draft, cents, machines, hasClient);
  }

  // Guarda esta forma e começa a próxima, com o que falta pagar
  function addPayment() {
    const problem = validateCart()
      || (cents <= 0 ? "Informe quanto vai ser pago nesta forma." : validateDraft(draft, cents, machines, hasClient));

    if (problem) {
      setErrorMessage(problem);
      return;
    }

    touch();
    setPayments([...payments, draftToPayment(draft, cents, machines)]);
    setRound(current => current + 1);
    setDraft(emptyDraft(onlyBank, draft.tab === "dinheiro" || usedTabs.includes("dinheiro") ? "pix" : "dinheiro"));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (sending.current) {
      return;
    }

    const problem = validate();

    if (problem) {
      setErrorMessage(problem);
      return;
    }

    const data: CashSaleData = {
      cashAccountId: cash.id,
      items: items.map(item => ({ serviceId: item.service.id, quantity: item.quantity, unitPrice: item.price })),
      consultationIds: visits.map(visit => visit.charge_id),
      expectedTotal: total / 100,
      discount,
      clientId: clientId || null,
      clientDocument: document,
      payments: remaining === 0 ? payments : [...payments, draftToPayment(draft, cents, machines)]
    };

    const payload = JSON.stringify(data);

    if (attempt.current?.payload !== payload) {
      attempt.current = { payload, id: crypto.randomUUID() };
    }

    try {
      sending.current = true;
      setSubmitting(true);
      setErrorMessage("");
      const sale = await createCashSale(attempt.current.id, data);
      attempt.current = null;
      resetSale();
      setFinished(sale);
      onFinished(sale);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível finalizar a venda.");
    } finally {
      sending.current = false;
      setSubmitting(false);
    }

    await onChanged();
  }

  return (
    <div className="pos-grid">
      <section className="pos-box">
        {consultations === undefined ? <h3>Serviços</h3> : (
          <div className="pos-source" role="tablist" aria-label="O que cobrar">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "servicos"}
              className={tab === "servicos" ? "is-active" : ""}
              onClick={() => setTab("servicos")}
            >
              Serviços
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "consultas"}
              className={tab === "consultas" ? "is-active" : ""}
              onClick={() => setTab("consultas")}
            >
              Consultas{consultations ? ` (${consultations.length})` : ""}
            </button>
          </div>
        )}

        {tab === "consultas" && consultations !== undefined ? (
          <ConsultationList
            consultations={consultations}
            selected={visits.map(visit => visit.charge_id)}
            onPick={addVisit}
          />
        ) : <ServiceSearch services={services} onPick={addService} />}

        {tab === "consultas" && items.length + visits.length > 0 && <h3>Nesta venda</h3>}

        <div className="pos-cart">
          {tab === "servicos" && items.length + visits.length === 0 && (
            <p className="pos-empty">Busque um serviço acima para colocar na venda.</p>
          )}

          {visits.map(visit => (
            <div key={visit.charge_id} className="pos-cart-item">
              <span className="pos-cart-name">
                {visit.description}
                <small>Consulta de {visit.client_name}</small>
              </span>
              <span className="pos-quantity">
                <button
                  type="button"
                  onClick={() => {
                    touch();
                    setVisits(current => current.filter(item => item.charge_id !== visit.charge_id));
                  }}
                  aria-label={`Tirar ${visit.description}`}
                >
                  <Trash2 size={13} />
                </button>
              </span>
              <strong>{formatCurrency(visit.amount)}</strong>
            </div>
          ))}

          {items.map(({ service, quantity, price, unitPrice }) => (
            <div key={service.id} className="pos-cart-item">
              <span className="pos-cart-name">
                {service.description}
                <small>
                  {service.code} ·{" "}
                  <CartPrice
                    serviceId={service.id}
                    serviceName={service.description}
                    listPrice={service.unit_price}
                    price={price}
                    canEdit={canEditPrice}
                    onChange={value => changePrice(service.id, value)}
                  />
                </small>
              </span>
              <span className="pos-quantity">
                <button
                  type="button"
                  onClick={() => changeQuantity(service.id, -1)}
                  aria-label={quantity === 1 ? `Tirar ${service.description}` : `Diminuir ${service.description}`}
                >
                  {quantity === 1 ? <Trash2 size={13} /> : <Minus size={13} />}
                </button>
                <span>{quantity}</span>
                <button
                  type="button"
                  onClick={() => changeQuantity(service.id, 1)}
                  aria-label={`Aumentar ${service.description}`}
                >
                  <Plus size={13} />
                </button>
              </span>
              <strong>{formatCurrency((toCents(unitPrice) * quantity) / 100)}</strong>
            </div>
          ))}
        </div>
      </section>

      <form className="pos-box" onSubmit={handleSubmit}>
        <h3>Venda atual</h3>

        {finished && (
          <div className="pos-finished" role="status">
            <CircleCheck size={18} />
            <span>
              Venda nº {finished.number} finalizada: {formatCurrency(finished.total)}
              {finished.change_amount > 0 && <strong>Troco: {formatCurrency(finished.change_amount)}</strong>}
            </span>
            <button type="button" className="cash-action" onClick={() => onPrint(finished)}>
              <Printer size={14} /> Recibo
            </button>
          </div>
        )}

        <div className="pos-field">
          <label htmlFor="pos-document">CPF/CNPJ (opcional)</label>
          <input
            id="pos-document"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={formatDocument(document)}
            onChange={event => changeDocument(event.target.value)}
            onKeyDown={event => {
              // Enter (ou leitor de código) não finaliza a venda
              if (event.key === "Enter") {
                event.preventDefault();
              }
            }}
            readOnly={visits.length > 0 && Boolean(documentDigits(client?.document))}
            placeholder="Digite para achar o cliente"
          />
          {documentHint && (
            <small role="status">
              {documentHint}{" "}
              {isUnknown && canCreateClient && (
                <button type="button" className="pos-new-client" onClick={() => setIsNewClientOpen(true)}>
                  Deseja cadastrar?
                </button>
              )}
            </small>
          )}
        </div>

        <div className="pos-field">
          <span className={usesCrediario && !hasClient ? "is-required" : ""}>
            {usesCrediario ? "Cliente (obrigatório no crediário)" : "Cliente"}
          </span>
          <SearchSelect
            label="Cliente"
            value={clientId}
            options={clientOptions}
            onChange={value => {
              touch();

              if (visits.length > 0 && value !== visits[0].client_id) {
                setErrorMessage(`A venda tem consulta de ${visits[0].client_name}. Tire a consulta para trocar o cliente.`);
                return;
              }

              chooseClient(value);
            }}
            placeholder={usesCrediario ? "Escolha o cliente" : "Consumidor final"}
            searchPlaceholder="Digite o nome do cliente..."
            emptyText="Nenhum cliente encontrado."
          />
        </div>

        <div className="pos-discount">
          <label htmlFor="pos-discount">Desconto (R$)</label>
          <CurrencyInput
            key={`desconto-${round}`}
            id="pos-discount"
            value={discount}
            onChange={value => {
              touch();
              setDiscount(value);
            }}
          />
        </div>

        <div className="pos-total">
          <span>Total</span>
          <strong>{formatCurrency(Math.max(total, 0) / 100)}</strong>
        </div>

        {payments.length > 0 && (
          <div className="pos-payments">
            {payments.map((payment, index) => (
              <div key={index}>
                <span>{paymentLabel({ method: payment.method, brand: payment.cardBrand, installments: payment.installments })}</span>
                <strong>{formatCurrency(payment.amount)}</strong>
                <button
                  type="button"
                  onClick={() => {
                    touch();
                    setPayments(payments.filter((_, position) => position !== index));
                    setDraft(current => ({ ...current, amount: null }));
                  }}
                  aria-label={`Tirar pagamento ${index + 1}`}
                  title="Tirar pagamento"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
            <div className="pos-remaining">
              <span>Falta pagar</span>
              <strong>{formatCurrency(Math.max(remaining, 0) / 100)}</strong>
            </div>
          </div>
        )}

        {(payments.length === 0 || remaining > 0) && (
          <PaymentFields
            key={`pagamento-${round}`}
            draft={draft}
            cents={cents}
            bankAccounts={bankAccounts}
            machines={machines}
            usedTabs={usedTabs}
            onChange={changeDraft}
          />
        )}

        {cents > 0 && cents < remaining && (
          <button type="button" className="pos-add-payment" onClick={addPayment}>
            <Plus size={15} /> Adicionar outra forma (faltam {formatCurrency((remaining - cents) / 100)})
          </button>
        )}

        {errorMessage && <div className="arc-form-error" role="alert">{errorMessage}</div>}

        <button type="submit" className="pos-finish" disabled={submitting}>
          {submitting ? "FINALIZANDO..." : "FINALIZAR VENDA"}
        </button>
      </form>

      {/* Fora do formulário da venda: salvar o cliente não finaliza a venda */}
      <ClientModal
        open={isNewClientOpen}
        client={null}
        initialDocument={document}
        onClose={() => setIsNewClientOpen(false)}
        onSaved={handleClientSaved}
      />
    </div>
  );
}

export default SalePanel;
