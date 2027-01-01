import { useRef, useState } from "react";
import type { FormEvent } from "react";

import { FileUp, Plus, Trash2 } from "lucide-react";

import CurrencyInput from "../../../components/CurrencyInput/CurrencyInput";
import ManagementAccountSelect from "../../../components/ManagementAccountSelect/ManagementAccountSelect";
import QuantityInput from "../../../components/QuantityInput/QuantityInput";
import SearchSelect from "../../../components/SearchSelect/SearchSelect";
import { useCompany, usePermissions } from "../../../hooks/useCompany";
import { importPurchaseInvoice, isInvoiceImported, listSupplierProductCodes } from "../../../services/stockService";
import { PRODUCT_UNITS } from "../../../types/product";
import type { Product } from "../../../types/product";
import type { Supplier } from "../../../types/supplier";
import { formatCurrency } from "../../../utils/currency";
import { formatDateBR, toCents, todayISO } from "../../../utils/entryBatch";
import { parseNfeXml } from "../../../utils/nfeXml";
import type { NfeXml, NfeXmlItem } from "../../../utils/nfeXml";
import { formatQuantity } from "../../../utils/quantity";
import { nextProductCode } from "../../Products/productFormData";

type NfeImportFormProps = {
  products: Product[];
  suppliers: Supplier[];
  onCancel: () => void;
  onSaved: () => Promise<void> | void;
};

const NEW = "novo";
const SKIP = "nao";

type ItemDraft = {
  source: NfeXmlItem;
  /** "novo", "nao" (fica fora do estoque), id do produto ou "" (falta escolher) */
  choice: string;
  /** Quantas unidades do produto vêm em cada unidade da nota (1 CX = 12 UN) */
  factor: number;
  description: string;
  unit: string;
  salePrice: number;
};

type Parcel = { dueDate: string; amount: number };

const plain = (value: string | null | undefined) => (value ?? "").replace(/[^0-9A-Za-z]/g, "").toUpperCase();

/** Lê o XML, mostra a nota para conferir e grava tudo de uma vez. */
function NfeImportForm({ products, suppliers, onCancel, onSaved }: NfeImportFormProps) {
  const { active } = useCompany();
  const { canCreate: canCreateProduct } = usePermissions("produtos");
  const { canCreate: canCreatePayable } = usePermissions("contas_pagar");

  const [invoice, setInvoice] = useState<NfeXml | null>(null);
  const [supplier, setSupplier] = useState<Supplier | null>(null);
  const [items, setItems] = useState<ItemDraft[]>([]);
  const [entryDate, setEntryDate] = useState(todayISO);
  const [updateCost, setUpdateCost] = useState(true);
  const [withPayables, setWithPayables] = useState(false);
  const [parcels, setParcels] = useState<Parcel[]>([]);
  const [isBoleto, setIsBoleto] = useState(false);
  const [account, setAccount] = useState({ id: "", path: "" });

  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const sending = useRef(false);

  const productOptions = [
    ...(canCreateProduct ? [{ value: NEW, label: "Cadastrar como produto novo" }] : []),
    { value: SKIP, label: "Não lançar no estoque" },
    ...products.filter(product => product.active).map(product => ({
      value: product.id,
      label: `${product.code} - ${product.description}`
    }))
  ];

  const parcelsCents = parcels.reduce((sum, parcel) => sum + toCents(parcel.amount), 0);

  async function handleFile(file: File | undefined) {
    if (!file) return;

    try {
      setBusy(true);
      setErrorMessage("");

      const nfe = parseNfeXml(await file.text());
      const ownDocument = plain(active?.company.document);

      if (ownDocument && plain(nfe.supplier.document) === ownDocument) {
        throw new Error("Esta nota foi emitida pela própria empresa. Aqui entram só as notas de compra.");
      }

      if (await isInvoiceImported(nfe.accessKey)) {
        throw new Error(`A NF-e nº ${nfe.number} já foi importada.`);
      }

      if (ownDocument && plain(nfe.recipientDocument) !== ownDocument) {
        nfe.warnings.push("O comprador da nota tem outro CNPJ/CPF, diferente do cadastro desta empresa.");
      }

      const sameDocument = suppliers.filter(option => plain(option.document) === plain(nfe.supplier.document));
      const known = sameDocument.find(option => option.active !== false) ?? sameDocument[0] ?? null;
      const codes = known ? await listSupplierProductCodes(known.id) : [];

      setSupplier(known);
      setItems(nfe.items.map(source => {
        // Primeiro o que foi escolhido na última nota deste fornecedor; depois, o código de barras
        const remembered = codes.find(code => code.supplier_code === source.supplierCode);
        const product = products.find(option => option.id === remembered?.product_id && option.active)
          ?? products.find(option => option.active && source.barcode && option.barcode === source.barcode);

        return {
          source,
          choice: product?.id ?? (canCreateProduct ? NEW : ""),
          factor: remembered && product?.id === remembered.product_id ? remembered.factor : 1,
          description: source.description,
          unit: source.unit,
          salePrice: 0
        };
      }));
      setParcels(nfe.installments.length > 0
        ? nfe.installments.map(parcel => ({ ...parcel, dueDate: parcel.dueDate || nfe.issueDate }))
        : [{ dueDate: nfe.issueDate, amount: nfe.total }]);
      setWithPayables(canCreatePayable && nfe.installments.length > 0);
      setInvoice(nfe);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível ler o arquivo.");
    } finally {
      setBusy(false);
    }
  }

  function updateItem(index: number, changes: Partial<ItemDraft>) {
    setErrorMessage("");
    setItems(current => current.map((item, position) => position === index ? { ...item, ...changes } : item));
  }

  function updateParcel(index: number, changes: Partial<Parcel>) {
    setErrorMessage("");
    setParcels(current => current.map((parcel, position) => position === index ? { ...parcel, ...changes } : parcel));
  }

  function findProblem(nfe: NfeXml) {
    if (!entryDate || entryDate < nfe.issueDate || entryDate > todayISO()) {
      return "A data de entrada precisa ser entre a emissão da nota e hoje.";
    }

    for (const item of items) {
      const sameBarcode = item.choice === NEW && item.source.barcode
        ? products.find(product => product.barcode === item.source.barcode)
        : undefined;

      if (sameBarcode) {
        return `O código de barras de "${item.source.description}" já é do produto "${sameBarcode.description}". ${
          sameBarcode.active ? "Escolha esse produto na lista." : "Ele está inativo: reative em Cadastro de produtos e importe de novo."
        }`;
      }

      if (!item.choice) return `Escolha o que fazer com "${item.source.description}".`;
      if (item.choice !== SKIP && item.factor <= 0) return `Informe a conversão de "${item.source.description}".`;
      if (item.choice === NEW && !item.description.trim()) return "Há um produto novo sem descrição.";
    }

    if (withPayables) {
      if (parcels.length === 0) return "Coloque pelo menos uma parcela ou desmarque o Contas a Pagar.";
      if (parcels.some(parcel => !parcel.dueDate || parcel.amount <= 0)) return "Confira o vencimento e o valor das parcelas.";
    }

    return "";
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!invoice || sending.current) return;

    const problem = findProblem(invoice);

    if (problem) {
      setErrorMessage(problem);
      return;
    }

    const firstCode = Number(nextProductCode(products));
    let created = 0;

    // Dois itens novos com o mesmo código de barras na nota: só o primeiro fica com ele
    const usedBarcodes = new Set<string>();
    const freeBarcode = (barcode: string) => {
      const free = !usedBarcodes.has(barcode);
      usedBarcodes.add(barcode);
      return free ? barcode : "";
    };

    try {
      sending.current = true;
      setBusy(true);
      setErrorMessage("");

      await importPurchaseInvoice({
        invoice: {
          access_key: invoice.accessKey,
          number: invoice.number,
          series: invoice.series,
          issue_date: invoice.issueDate,
          entry_date: entryDate,
          total: invoice.total,
          update_cost: updateCost
        },
        supplier: supplier ? { id: supplier.id } : invoice.supplier,
        items: items.map(({ source, choice, factor, description, unit, salePrice }) => ({
          supplier_code: source.supplierCode,
          description: source.description,
          ncm: source.ncm,
          cfop: source.cfop,
          unit: source.unit,
          quantity: source.quantity,
          total_cost: source.totalCost,
          factor: choice === SKIP ? 1 : factor,
          product_id: choice === NEW || choice === SKIP ? null : choice,
          new_product: choice === NEW ? {
            code: String(firstCode + created++).padStart(3, "0"),
            barcode: freeBarcode(source.barcode),
            description: description.trim(),
            unit,
            ncm: source.ncm.length === 8 ? source.ncm : "",
            cest: source.cest.length === 7 ? source.cest : "",
            origin: source.origin,
            sale_price: salePrice
          } : null
        })),
        payables: withPayables ? {
          management_account_id: account.id || null,
          category: account.path,
          is_boleto: isBoleto,
          parcels: parcels.map(parcel => ({ due_date: parcel.dueDate, amount: parcel.amount }))
        } : null
      });

      await onSaved();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível importar a nota.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  if (!invoice) {
    return (
      <div className="arc-form">
        <label className="nfe-drop">
          <FileUp size={30} />
          <strong>{busy ? "Lendo a nota..." : "Escolha o arquivo XML da NF-e"}</strong>
          É o arquivo .xml que o fornecedor manda junto com a nota (o PDF não serve).
          <input
            type="file"
            accept=".xml,text/xml,application/xml"
            disabled={busy}
            aria-label="Arquivo XML da NF-e"
            onChange={event => {
              const file = event.target.files?.[0];
              void handleFile(file);
              // Permite escolher o mesmo arquivo de novo
              event.target.value = "";
            }}
          />
        </label>
        {errorMessage && <div className="arc-form-error" role="alert">{errorMessage}</div>}
      </div>
    );
  }

  return (
    <form className="arc-form" onSubmit={handleSubmit}>
      <div className="prod-facts">
        <div><span>Nota</span><strong>nº {invoice.number}</strong></div>
        <div><span>Emissão</span><strong>{formatDateBR(invoice.issueDate)}</strong></div>
        <div><span>Total</span><strong>{formatCurrency(invoice.total)}</strong></div>
      </div>

      <div className="nfe-item-info">
        <strong>{invoice.supplier.name}</strong>
        <small>
          {invoice.supplier.document} · {supplier ? "fornecedor já cadastrado" : "fornecedor novo: será cadastrado com os dados da nota"}
        </small>
      </div>

      {invoice.warnings.length > 0 && (
        <ul className="nfse-warnings">
          {invoice.warnings.map(warning => <li key={warning}>{warning}</li>)}
        </ul>
      )}

      <div className="arc-form-grid">
        <div className="arc-field">
          <label htmlFor="nfe-entry">Data de entrada no estoque</label>
          <input
            id="nfe-entry"
            type="date"
            min={invoice.issueDate}
            max={todayISO()}
            value={entryDate}
            onChange={event => setEntryDate(event.target.value)}
          />
        </div>
      </div>

      <label className="svc-check">
        <input type="checkbox" checked={updateCost} onChange={event => setUpdateCost(event.target.checked)} />
        Atualizar o preço de custo dos produtos com o valor desta nota
      </label>

      <div className="svc-section-title">Itens ({items.length})</div>

      {items.map((item, index) => {
        const { source, choice, factor } = item;
        const product = products.find(option => option.id === choice);
        const unit = product?.unit ?? item.unit;
        const quantity = Math.round(source.quantity * factor * 1000) / 1000;
        const unitCost = quantity > 0 ? source.totalCost / quantity : 0;

        return (
          <div key={index} className={`nfe-item${choice === SKIP ? " is-skipped" : ""}`}>
            <div className="nfe-item-info">
              <strong>{source.description}</strong>
              <small>
                Código {source.supplierCode || "—"}{source.barcode && ` · barras ${source.barcode}`}{source.ncm && ` · NCM ${source.ncm}`}
              </small>
              <small>
                {formatQuantity(source.quantity)} {source.unit} · custo total {formatCurrency(source.totalCost)}
              </small>
              {choice && choice !== SKIP && (
                <small>
                  Entra {formatQuantity(quantity)} {unit} a {formatCurrency(unitCost)} cada
                  {product && product.sale_price > 0 && ` · vendido a ${formatCurrency(product.sale_price)}`}
                </small>
              )}
              {choice && choice !== SKIP && factor === 1 && unit !== source.unit && (
                <small className="svc-warning">
                  A nota vem em {source.unit} e o produto é em {unit}: confira a conversão.
                </small>
              )}
              {product && !product.track_stock &&<small className="svc-warning">Este produto não controla estoque.</small>}
            </div>

            <div className="nfe-item-fields">
              <SearchSelect
                label={`Produto de ${source.description}`}
                value={choice}
                options={productOptions}
                // A conversão é de cada produto: trocou, volta para 1
                onChange={next => updateItem(index, next === choice ? {} : { choice: next, factor: 1 })}
                placeholder="Escolha o produto"
                searchPlaceholder="Digite o código ou o nome..."
              />

              {choice === NEW && (
                <div className="arc-field">
                  <label htmlFor={`nfe-name-${index}`}>Descrição no cadastro</label>
                  <input
                    id={`nfe-name-${index}`}
                    autoComplete="off"
                    maxLength={200}
                    value={item.description}
                    onChange={event => updateItem(index, { description: event.target.value })}
                  />
                </div>
              )}

              {choice && choice !== SKIP && (
                <div className="nfe-item-row">
                  {choice === NEW && (
                    <div className="arc-field">
                      <label htmlFor={`nfe-unit-${index}`}>Unidade</label>
                      <select id={`nfe-unit-${index}`} value={item.unit} onChange={event => updateItem(index, { unit: event.target.value })}>
                        {!PRODUCT_UNITS.some(([code]) => code === item.unit) && <option value={item.unit}>{item.unit}</option>}
                        {PRODUCT_UNITS.map(([code, label]) => <option key={code} value={code}>{code} - {label}</option>)}
                      </select>
                    </div>
                  )}

                  <div className="arc-field">
                    <label htmlFor={`nfe-factor-${index}`}>1 {source.unit} = quantos {unit}?</label>
                    <QuantityInput key={choice} id={`nfe-factor-${index}`} value={factor} onChange={value => updateItem(index, { factor: value })} />
                  </div>

                  {choice === NEW && (
                    <div className="arc-field">
                      <label htmlFor={`nfe-price-${index}`}>Preço de venda (R$)</label>
                      <CurrencyInput
                        id={`nfe-price-${index}`}
                        value={item.salePrice}
                        onChange={salePrice => updateItem(index, { salePrice })}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}

      {canCreatePayable && (
        <>
          <div className="svc-section-title">Contas a Pagar</div>
          <label className="svc-check">
            <input type="checkbox" checked={withPayables} onChange={event => setWithPayables(event.target.checked)} />
            Lançar esta nota no Contas a Pagar
          </label>

          {withPayables && (
            <>
              <div className="nfe-parcels">
                {parcels.map((parcel, index) => (
                  <div key={index} className="nfe-parcel arc-field">
                    <span>{index + 1}ª</span>
                    <input
                      type="date"
                      aria-label={`Vencimento da ${index + 1}ª parcela`}
                      value={parcel.dueDate}
                      onChange={event => updateParcel(index, { dueDate: event.target.value })}
                    />
                    <CurrencyInput
                      id={`nfe-parcel-${index}`}
                      value={parcel.amount}
                      onChange={amount => updateParcel(index, { amount })}
                    />
                    <button
                      type="button"
                      className="svc-icon-button svc-icon-danger"
                      aria-label={`Tirar a ${index + 1}ª parcela`}
                      title="Tirar parcela"
                      onClick={() => setParcels(current => current.filter((_, position) => position !== index))}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
                <div>
                  <button
                    type="button"
                    className="svc-text-button"
                    onClick={() => setParcels(current => [
                      ...current,
                      { dueDate: "", amount: Math.max(toCents(invoice.total) - parcelsCents, 0) / 100 }
                    ])}
                  >
                    <Plus size={14} /> Parcela
                  </button>
                </div>
              </div>

              {parcelsCents !== toCents(invoice.total) && (
                <small className="svc-warning">
                  As parcelas somam {formatCurrency(parcelsCents / 100)} e a nota, {formatCurrency(invoice.total)}.
                </small>
              )}

              <div className="arc-field">
                <label htmlFor="nfe-account">Conta gerencial da compra</label>
                <ManagementAccountSelect
                  id="nfe-account"
                  type="despesa"
                  value={account.id}
                  onChange={(id, path) => setAccount({ id, path })}
                />
              </div>

              <label className="svc-check">
                <input type="checkbox" checked={isBoleto} onChange={event => setIsBoleto(event.target.checked)} />
                Pagamento por boleto
              </label>
            </>
          )}
        </>
      )}

      {errorMessage && <div className="arc-form-error" role="alert">{errorMessage}</div>}

      <div className="arc-form-actions">
        <button type="button" className="arc-button arc-button-secondary" onClick={onCancel} disabled={busy}>Cancelar</button>
        <button type="submit" className="arc-button arc-button-primary" disabled={busy}>
          {busy ? "Importando..." : "Importar nota"}
        </button>
      </div>
    </form>
  );
}

export default NfeImportForm;
