import { useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link } from "react-router-dom";

import {
  Banknote,
  CalendarClock,
  CircleCheck,
  CreditCard,
  Minus,
  Plus,
  Search,
  Trash2
} from "lucide-react";

import CurrencyInput from "../../../components/CurrencyInput/CurrencyInput";
import SearchSelect from "../../../components/SearchSelect/SearchSelect";
import { CARD_BRANDS } from "../../../constants/cardBrands";
import { CARD_BRAND_LOGOS } from "../../../constants/cardBrandLogos";
import { createCashSale } from "../../../services/cashSalesService";
import type { AccountWithBalance } from "../../../types/bankAccount";
import type { CashSale, CashSaleData, SalePaymentMethod } from "../../../types/cashSale";
import type { Client } from "../../../types/client";
import type { Service } from "../../../types/service";
import { formatAccountLabel } from "../../../utils/bank";
import { formatCurrency } from "../../../utils/currency";
import { addMonthsToDate } from "../../../utils/date";
import { todayISO } from "../../../utils/entryFilters";

import PixIcon from "./PixIcon";

type PaymentTab = "dinheiro" | "pix" | "cartao" | "crediario";

type CartItem = {
  service: Service;
  quantity: number;
};

type SalePanelProps = {
  cash: AccountWithBalance;
  services: Service[];
  clients: Client[];
  bankAccounts: AccountWithBalance[];
  /** Depois de vender (ou de dar erro): atualiza saldo, preços e lista de vendas */
  onChanged: () => Promise<void> | void;
};

const TABS: { value: PaymentTab; label: string; icon: ReactNode }[] = [
  { value: "dinheiro", label: "Dinheiro", icon: <Banknote size={20} /> },
  { value: "pix", label: "Pix", icon: <PixIcon size={20} /> },
  { value: "cartao", label: "Cartão", icon: <CreditCard size={20} /> },
  { value: "crediario", label: "Crediário", icon: <CalendarClock size={20} /> }
];

const MAX_CREDIT = 24;
const MAX_CREDIARIO = 60;

const BRAND_OPTIONS = CARD_BRANDS.map(brand => ({
  value: brand,
  label: brand,
  icon: CARD_BRAND_LOGOS[brand]
    ? <img className="pos-brand" src={CARD_BRAND_LOGOS[brand]} alt="" />
    : <span className="pos-brand"><CreditCard size={18} /></span>
}));

const toCents = (value: number) => Math.round(value * 100);

/** Valor de cada parcela, em centavos: o que sobra fica na 1ª (igual ao banco de dados). */
function splitCents(total: number, count: number) {
  const each = Math.floor(total / count);
  return Array.from({ length: count }, (_, index) => (index === 0 ? total - each * (count - 1) : each));
}

function installmentLabel(total: number, count: number) {
  const [first, second] = splitCents(total, count);

  if (count === 1) {
    return `1x de ${formatCurrency(first / 100)}`;
  }

  return first === second
    ? `${count}x de ${formatCurrency(first / 100)}`
    : `1x de ${formatCurrency(first / 100)} + ${count - 1}x de ${formatCurrency(second / 100)}`;
}

function normalize(text: string) {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

function formatDate(date: string) {
  const [year, month, day] = date.split("-");
  return `${day}/${month}/${year}`;
}

function SalePanel({ cash, services, clients, bankAccounts, onChanged }: SalePanelProps) {
  const onlyBank = bankAccounts.length === 1 ? bankAccounts[0].id : "";

  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<CartItem[]>([]);
  const [clientId, setClientId] = useState("");
  const [discount, setDiscount] = useState(0);

  const [tab, setTab] = useState<PaymentTab>("dinheiro");
  const [received, setReceived] = useState(0);
  const [bankAccountId, setBankAccountId] = useState(onlyBank);
  const [cardKind, setCardKind] = useState<"debito" | "credito">("credito");
  const [brand, setBrand] = useState("");
  const [creditCount, setCreditCount] = useState(1);
  const [crediarioCount, setCrediarioCount] = useState(1);
  const [firstDue, setFirstDue] = useState(() => addMonthsToDate(todayISO(), 1));

  // Muda a cada venda: os campos de valor recomeçam vazios, mesmo finalizando com Enter
  const [round, setRound] = useState(0);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [finished, setFinished] = useState<CashSale | null>(null);

  // Código da tentativa: a mesma venda enviada de novo não duplica
  const attempt = useRef<{ payload: string; id: string } | null>(null);

  const visibleServices = useMemo(() => {
    const term = normalize(search);
    return services.filter(service =>
      service.active && (!term || normalize(`${service.code} ${service.description}`).includes(term))
    );
  }, [services, search]);

  const clientOptions = useMemo(
    () => [
      { value: "", label: "Consumidor final" },
      ...clients
        .filter(client => client.active !== false)
        .map(client => ({ value: client.id, label: client.name }))
    ],
    [clients]
  );

  // O preço vale o do cadastro mais recente
  const items = cart.map(item => ({
    ...item,
    service: services.find(service => service.id === item.service.id) ?? item.service
  }));

  const subtotal = items.reduce((sum, item) => sum + toCents(item.service.unit_price) * item.quantity, 0);
  const total = subtotal - toCents(discount);
  const change = toCents(received) - total;
  const canSplit = Math.max(total, 1);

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
        : [...current, { service, quantity: 1 }]
    );
  }

  function changeQuantity(id: string, step: number) {
    touch();
    setCart(current => current
      .map(item => item.service.id === id ? { ...item, quantity: Math.min(item.quantity + step, 9999) } : item)
      .filter(item => item.quantity > 0));
  }

  function resetSale() {
    setRound(current => current + 1);
    setCart([]);
    setClientId("");
    setDiscount(0);
    setTab("dinheiro");
    setReceived(0);
    setBankAccountId(onlyBank);
    setCardKind("credito");
    setBrand("");
    setCreditCount(1);
    setCrediarioCount(1);
    setFirstDue(addMonthsToDate(todayISO(), 1));
    setSearch("");
    setErrorMessage("");
  }

  function validate(): string {
    if (items.length === 0) {
      return "Coloque pelo menos um serviço na venda.";
    }

    if (total <= 0) {
      return "O desconto precisa ser menor que o total da venda.";
    }

    if (tab === "dinheiro" && change < 0) {
      return `Falta dinheiro: o valor recebido é menor que o total de ${formatCurrency(total / 100)}.`;
    }

    if (tab === "pix" && !bankAccountId) {
      return "Escolha a conta que recebe o Pix.";
    }

    if (tab === "cartao" && cardKind === "credito" && !brand) {
      return "Escolha a bandeira do cartão.";
    }

    if (tab === "crediario") {
      if (!clientId) {
        return "No crediário, escolha o cliente em Venda atual.";
      }

      if (!firstDue) {
        return "Informe a data do primeiro vencimento.";
      }

      if (firstDue < todayISO()) {
        return "O primeiro vencimento não pode ser antes de hoje.";
      }
    }

    return "";
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (submitting) {
      return;
    }

    const problem = validate();

    if (problem) {
      setErrorMessage(problem);
      return;
    }

    const method: SalePaymentMethod = tab === "cartao" ? cardKind : tab;

    const data: CashSaleData = {
      cashAccountId: cash.id,
      items: items.map(item => ({ serviceId: item.service.id, quantity: item.quantity })),
      expectedTotal: total / 100,
      discount,
      clientId: clientId || null,
      paymentMethod: method,
      received: method === "dinheiro" ? received : null,
      bankAccountId: method === "pix" ? bankAccountId : null,
      cardBrand: method === "credito" ? brand : null,
      installments: method === "credito" ? creditCount : method === "crediario" ? crediarioCount : 1,
      firstDueDate: method === "crediario" ? firstDue : null
    };

    const payload = JSON.stringify(data);

    if (attempt.current?.payload !== payload) {
      attempt.current = { payload, id: crypto.randomUUID() };
    }

    try {
      setSubmitting(true);
      setErrorMessage("");
      const sale = await createCashSale(attempt.current.id, data);
      attempt.current = null;
      resetSale();
      setFinished(sale);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível finalizar a venda.");
    } finally {
      setSubmitting(false);
    }

    await onChanged();
  }

  return (
    <div className="pos-grid">
      <section className="pos-box">
        <h3>Serviços</h3>

        <label className="cash-register-search pos-search">
          <Search size={16} />
          <input
            type="search"
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="Buscar serviço pelo nome ou código..."
            aria-label="Buscar serviço pelo nome ou código"
          />
        </label>

        <div className="pos-services">
          {visibleServices.map(service => (
            <button key={service.id} type="button" className="pos-service" onClick={() => addService(service)}>
              <span>
                {service.description}
                <small>{service.code}</small>
              </span>
              <strong>{service.unit_price > 0 ? formatCurrency(service.unit_price) : "Sem preço"}</strong>
              <Plus size={16} />
            </button>
          ))}

          {visibleServices.length === 0 && (
            <p className="pos-empty">
              {search.trim()
                ? "Nenhum serviço encontrado com essa busca."
                : <>Nenhum serviço ativo. Cadastre em <Link to="/servicos/cadastro">Cadastro de serviços</Link>.</>}
            </p>
          )}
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
          </div>
        )}

        <div className="pos-field">
          <span>Cliente</span>
          <SearchSelect
            label="Cliente"
            value={clientId}
            options={clientOptions}
            onChange={value => {
              touch();
              setClientId(value);
            }}
            placeholder="Consumidor final"
            searchPlaceholder="Digite o nome do cliente..."
            emptyText="Nenhum cliente encontrado."
          />
        </div>

        <div className="pos-cart">
          {items.length === 0 && <p className="pos-empty">Clique em um serviço para colocar na venda.</p>}

          {items.map(({ service, quantity }) => (
            <div key={service.id} className="pos-cart-item">
              <span className="pos-cart-name" title={service.description}>{service.description}</span>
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
              <strong>{formatCurrency((toCents(service.unit_price) * quantity) / 100)}</strong>
            </div>
          ))}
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

        <div className="pos-tabs" role="group" aria-label="Forma de pagamento">
          {TABS.map(option => (
            <button
              key={option.value}
              type="button"
              className={`pos-tab pos-tab-${option.value} ${tab === option.value ? "is-selected" : ""}`}
              aria-pressed={tab === option.value}
              onClick={() => {
                touch();
                setTab(option.value);
              }}
            >
              {option.icon}
              {option.label}
            </button>
          ))}
        </div>

        {tab === "dinheiro" && (
          <>
            <div className="pos-field">
              <label htmlFor="pos-received">Valor recebido (R$)</label>
              <CurrencyInput
                key={`recebido-${round}`}
                id="pos-received"
                value={received}
                onChange={value => {
                  touch();
                  setReceived(value);
                }}
              />
            </div>
            <div className="pos-change">
              <span>Troco</span>
              <strong>{formatCurrency(items.length > 0 ? Math.max(change, 0) / 100 : 0)}</strong>
            </div>
          </>
        )}

        {tab === "pix" && (
          <div className="pos-field">
            <label htmlFor="pos-pix-account">Conta que recebe o Pix</label>
            <select
              id="pos-pix-account"
              value={bankAccountId}
              onChange={event => {
                touch();
                setBankAccountId(event.target.value);
              }}
            >
              <option value="">
                {bankAccounts.length === 0 ? "Nenhuma conta bancária cadastrada" : "Selecione a conta"}
              </option>
              {bankAccounts.map(account => (
                <option key={account.id} value={account.id}>{formatAccountLabel(account)}</option>
              ))}
            </select>
            <small>Confira no app do banco se o Pix caiu antes de finalizar.</small>
          </div>
        )}

        {tab === "cartao" && (
          <>
            <div className="pos-card-kind" role="group" aria-label="Tipo do cartão">
              {(["debito", "credito"] as const).map(kind => (
                <button
                  key={kind}
                  type="button"
                  className={cardKind === kind ? "is-selected" : ""}
                  aria-pressed={cardKind === kind}
                  onClick={() => {
                    touch();
                    setCardKind(kind);
                  }}
                >
                  {kind === "debito" ? "Débito" : "Crédito"}
                </button>
              ))}
            </div>

            {cardKind === "credito" && (
              <>
                <div className="pos-field">
                  <span>Bandeira</span>
                  <SearchSelect
                    label="Bandeira"
                    value={brand}
                    options={BRAND_OPTIONS}
                    onChange={value => {
                      touch();
                      setBrand(value);
                    }}
                    placeholder="Selecione a bandeira"
                    emptyText="Nenhuma bandeira encontrada."
                  />
                </div>
                <div className="pos-field">
                  <label htmlFor="pos-credit-count">Parcelas</label>
                  <select
                    id="pos-credit-count"
                    value={creditCount}
                    onChange={event => {
                      touch();
                      setCreditCount(Number(event.target.value));
                    }}
                  >
                    {Array.from({ length: MAX_CREDIT }, (_, index) => index + 1).map(count => (
                      <option key={count} value={count}>
                        {total > 0 ? installmentLabel(canSplit, count) : `${count}x`}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}
          </>
        )}

        {tab === "crediario" && (
          <>
            <div className="pos-two">
              <div className="pos-field">
                <label htmlFor="pos-first-due">Primeiro vencimento</label>
                <input
                  id="pos-first-due"
                  type="date"
                  min={todayISO()}
                  value={firstDue}
                  onChange={event => {
                    touch();
                    setFirstDue(event.target.value);
                  }}
                />
              </div>
              <div className="pos-field">
                <label htmlFor="pos-crediario-count">Parcelas</label>
                <select
                  id="pos-crediario-count"
                  value={crediarioCount}
                  onChange={event => {
                    touch();
                    setCrediarioCount(Number(event.target.value));
                  }}
                >
                  {Array.from({ length: MAX_CREDIARIO }, (_, index) => index + 1).map(count => (
                    <option key={count} value={count}>{count}x</option>
                  ))}
                </select>
              </div>
            </div>

            {firstDue && total > 0 && (
              <ul className="pos-installments">
                {splitCents(total, crediarioCount).map((value, index) => (
                  <li key={index}>
                    <span>{index + 1}ª · {formatDate(addMonthsToDate(firstDue, index))}</span>
                    <span>{formatCurrency(value / 100)}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {errorMessage && <div className="arc-form-error" role="alert">{errorMessage}</div>}

        <button type="submit" className="pos-finish" disabled={submitting}>
          {submitting ? "FINALIZANDO..." : "FINALIZAR VENDA"}
        </button>
      </form>
    </div>
  );
}

export default SalePanel;
