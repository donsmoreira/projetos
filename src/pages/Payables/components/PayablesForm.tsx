import {
  useEffect,
  useState
} from "react";

import type {
  FormEvent
} from "react";

import {
  createPayables,
  updatePayable
} from "../../../services/payablesService";

import {
  listSuppliers
} from "../../../services/suppliersService";

import type {
  Payable,
  PayableFormData
} from "../../../types/payable";

import type {
  Supplier
} from "../../../types/supplier";

import CurrencyInput from "../../../components/CurrencyInput/CurrencyInput";
import ManagementAccountSelect from "../../../components/ManagementAccountSelect/ManagementAccountSelect";
import BusinessDimensionSelect from "../../../components/BusinessDimensionSelect/BusinessDimensionSelect";
import InstallmentOrContract, { InstallmentSummary } from "../../../components/InstallmentOrContract/InstallmentOrContract";

type PayableFormProps = {
  payable: Payable | null;
  onCancel: () => void;
  onSaved: () => Promise<void> | void;
};

/** Hoje no horário do aparelho (não em UTC: depois das 21h viraria amanhã) */
function getToday() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString()
    .split("T")[0];
}

const emptyForm: PayableFormData = {
  supplierId: "",
  description: "",
  documentNumber: "",
  isBoleto: false,
  category: "",
  managementAccountId: "",
  costCenterId: "",
  businessUnitId: "",
  value: 0,
  interest: 0,
  penalty: 0,
  issueDate: getToday(),
  dueDate: getToday(),
  notes: "",
  installmentCount: 1,
  isContract: false,
  contractMonths: 0
};

/** Dados do formulário para editar uma conta (ou vazio para uma nova). */
function formFromPayable(payable: Payable | null): PayableFormData {
  if (!payable) {
    return { ...emptyForm, issueDate: getToday(), dueDate: getToday() };
  }

  return {
    supplierId: payable.supplier_id,
    description: payable.description,
    documentNumber: payable.document_number ?? "",
    isBoleto: Boolean(payable.is_boleto),
    category: payable.category ?? "",
    managementAccountId: payable.management_account_id ?? "",
    costCenterId: payable.cost_center_id ?? "",
    businessUnitId: payable.business_unit_id ?? "",
    value: Number(payable.original_value || 0),
    interest: Number(payable.interest || 0),
    penalty: Number(payable.penalty || 0),
    issueDate: payable.issue_date,
    dueDate: payable.due_date,
    notes: payable.notes ?? "",
    installmentCount: 1,
    isContract: false,
    contractMonths: 0
  };
}

function PayableForm({
  payable,
  onCancel,
  onSaved
}: PayableFormProps) {
  const [formData, setFormData] =
    useState<PayableFormData>(() => formFromPayable(payable));

  const [suppliers, setSuppliers] =
    useState<Supplier[]>([]);

  const [loadingSuppliers, setLoadingSuppliers] =
    useState(true);

  const [submitting, setSubmitting] =
    useState(false);

  const [errorMessage, setErrorMessage] =
    useState("");

  useEffect(() => {
    async function loadSupplierOptions() {
      try {
        setLoadingSuppliers(true);

        const data =
          await listSuppliers();

        setSuppliers(data);
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Não foi possível carregar os fornecedores.";

        setErrorMessage(message);
      } finally {
        setLoadingSuppliers(false);
      }
    }

    loadSupplierOptions();
  }, []);

  // Outra conta (ou nova) no formulário: começa de novo
  const [formFor, setFormFor] = useState(payable?.id ?? null);

  if (formFor !== (payable?.id ?? null)) {
    setFormFor(payable?.id ?? null);
    setFormData(formFromPayable(payable));
    setErrorMessage("");
  }

  function updateField<
    K extends keyof PayableFormData
  >(
    field: K,
    value: PayableFormData[K]
  ) {
    setFormData(current => ({
      ...current,
      [field]: value
    }));
  }
  async function handleSubmit(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    if (!formData.supplierId) {
      setErrorMessage(
        "Selecione o fornecedor."
      );
      return;
    }

    if (!formData.description.trim()) {
      setErrorMessage(
        "Informe a descrição da conta."
      );
      return;
    }

    if (
      Number(formData.value) <= 0
    ) {
      setErrorMessage(
        "Informe um valor maior que zero."
      );
      return;
    }

    if (!formData.issueDate) {
      setErrorMessage(
        "Informe a data de emissão."
      );
      return;
    }

    if (!formData.dueDate) {
      setErrorMessage(
        "Informe a data de vencimento."
      );
      return;
    }

    if (
      !payable &&
      formData.isContract &&
      (formData.contractMonths < 2 || formData.contractMonths > 120)
    ) {
      setErrorMessage(
        "Contrato: informe de 2 a 120 meses."
      );
      return;
    }

    try {
      setSubmitting(true);
      setErrorMessage("");

      const normalizedData: PayableFormData = {
        supplierId:
          formData.supplierId,

        description:
          formData.description.trim(),

        documentNumber:
          formData.documentNumber.trim(),

        isBoleto:
          formData.isBoleto,

        category:
          formData.category.trim(),

        managementAccountId:
          formData.managementAccountId,

        costCenterId:
          formData.costCenterId,

        businessUnitId:
          formData.businessUnitId,

        value:
          Number(formData.value || 0),

        interest:
          Number(formData.interest || 0),

        penalty:
          Number(formData.penalty || 0),

        issueDate:
          formData.issueDate,

        dueDate:
          formData.dueDate,

        notes:
          formData.notes.trim(),

        installmentCount:
          formData.isContract
            ? 1
            : Math.max(
                Number(
                  formData.installmentCount || 1
                ),
                1
              ),

        isContract:
          formData.isContract,

        contractMonths:
          formData.isContract
            ? formData.contractMonths
            : 0
      };

      if (payable) {
        await updatePayable(
          payable.id,
          normalizedData
        );
      } else {
        await createPayables(
          normalizedData
        );
      }

      await onSaved();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Não foi possível salvar a conta.";

      setErrorMessage(message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      className="payable-form"
      onSubmit={handleSubmit}
    >
      <div className="payable-form-grid">
        <div className="payable-field payable-field-full">
          <label htmlFor="payable-supplier">
            Fornecedor
          </label>

          <select
            id="payable-supplier"
            value={formData.supplierId}
            onChange={event =>
              updateField(
                "supplierId",
                event.target.value
              )
            }
            disabled={loadingSuppliers}
            required
          >
            <option value="">
              {loadingSuppliers
                ? "Carregando fornecedores..."
                : "Selecione o fornecedor"}
            </option>

            {suppliers
              // Inativos não aparecem (a não ser o que já está neste lançamento)
              .filter(supplier => supplier.active !== false || supplier.id === formData.supplierId)
              .map(supplier => (
              <option
                key={supplier.id}
                value={supplier.id}
              >
                {supplier.name}
              </option>
            ))}
          </select>
        </div>

        <div className="payable-field">
          <label htmlFor="payable-description">
            Descrição
          </label>

          <input
            id="payable-description"
            type="text"
            value={formData.description}
            onChange={event =>
              updateField(
                "description",
                event.target.value
              )
            }
            autoFocus
            required
          />
        </div>

        <div className="payable-field">
          <label htmlFor="payable-document">
            Nº do documento <small>· opcional</small>
          </label>

          <input
            id="payable-document"
            type="text"
            value={formData.documentNumber}
            onChange={event =>
              updateField(
                "documentNumber",
                event.target.value
              )
            }
            placeholder="Boleto, nota fiscal, recibo"
            maxLength={60}
          />
          <label className="contract-check entry-boleto-check">
            <input
              type="checkbox"
              checked={formData.isBoleto}
              onChange={event =>
                updateField(
                  "isBoleto",
                  event.target.checked
                )
              }
            />
            É boleto?
          </label>
        </div>

        <div className="payable-field payable-field-full">
          <label htmlFor="payable-management-account">
            Conta gerencial (despesa) <small>· opcional</small>
          </label>

          <ManagementAccountSelect
            id="payable-management-account"
            type="despesa"
            value={formData.managementAccountId}
            onChange={(accountId, path) =>
              setFormData(current => ({
                ...current,
                managementAccountId: accountId,
                category: path
              }))
            }
          />

          {payable &&
            !payable.management_account_id &&
            payable.category && (
              <small className="management-account-hint">
                Categoria antiga: "{payable.category}". Se quiser, escolha a conta gerencial correspondente.
              </small>
            )}
        </div>

        <div className="payable-field">
          <label htmlFor="payable-center">
            Centro de custos <small>· opcional</small>
          </label>

          <BusinessDimensionSelect
            id="payable-center"
            kind="centro_custo"
            value={formData.costCenterId}
            onChange={id => updateField("costCenterId", id)}
          />
        </div>

        <div className="payable-field">
          <label htmlFor="payable-unit">
            Unidade de negócios <small>· opcional</small>
          </label>

          <BusinessDimensionSelect
            id="payable-unit"
            kind="unidade_negocio"
            value={formData.businessUnitId}
            onChange={id => updateField("businessUnitId", id)}
          />
        </div>

        <InstallmentOrContract
          prefix="payable"
          installmentCount={formData.installmentCount}
          isContract={formData.isContract}
          contractMonths={formData.contractMonths}
          valuePerEntry={
            Number(formData.value || 0) +
            Number(formData.interest || 0) +
            Number(formData.penalty || 0)
          }
          disabled={Boolean(payable)}
          onInstallmentCountChange={value =>
            updateField("installmentCount", value)
          }
          onContractChange={checked =>
            setFormData(current => ({
              ...current,
              isContract: checked,
              installmentCount: 1,
              contractMonths: checked ? current.contractMonths || 12 : 0
            }))
          }
          onContractMonthsChange={months =>
            updateField("contractMonths", months)
          }
        />

        <div className="payable-field">
          <label htmlFor="payable-value">
            {formData.isContract
              ? "Valor mensal (R$)"
              : formData.installmentCount > 1
                ? "Valor de cada parcela (R$)"
                : "Valor (R$)"}
          </label>

          <CurrencyInput
            id="payable-value"
            value={formData.value}
            onChange={value =>
              updateField(
                "value",
                value
              )
            }
            required
          />
        </div>

        <div className="payable-field">
          <label htmlFor="payable-interest">
            Juros (R$)
          </label>

          <CurrencyInput
            id="payable-interest"
            value={formData.interest}
            onChange={value =>
              updateField(
                "interest",
                value
              )
            }
          />
        </div>

        <div className="payable-field">
          <label htmlFor="payable-penalty">
            Multa (R$)
          </label>

          <CurrencyInput
            id="payable-penalty"
            value={formData.penalty}
            onChange={value =>
              updateField(
                "penalty",
                value
              )
            }
          />
        </div>

        <div className="payable-field">
          <label htmlFor="payable-issue-date">
            Data de emissão
          </label>

          <input
            id="payable-issue-date"
            type="date"
            value={formData.issueDate}
            onChange={event =>
              updateField(
                "issueDate",
                event.target.value
              )
            }
            required
          />
        </div>

        <div className="payable-field">
          <label htmlFor="payable-due-date">
            Primeiro vencimento
          </label>

          <input
            id="payable-due-date"
            type="date"
            value={formData.dueDate}
            onChange={event =>
              updateField(
                "dueDate",
                event.target.value
              )
            }
            required
          />
        </div>

        <InstallmentSummary
          prefix="payable"
          installmentCount={formData.installmentCount}
          isContract={formData.isContract}
          contractMonths={formData.contractMonths}
          valuePerEntry={
            Number(formData.value || 0) +
            Number(formData.interest || 0) +
            Number(formData.penalty || 0)
          }
          disabled={Boolean(payable)}
        />

        <div className="payable-field payable-field-full">
          <label htmlFor="payable-notes">
            Observações
          </label>

          <textarea
            id="payable-notes"
            value={formData.notes}
            onChange={event =>
              updateField(
                "notes",
                event.target.value
              )
            }
            rows={4}
          />
        </div>
      </div>

      {errorMessage && (
        <div className="payable-form-error">
          {errorMessage}
        </div>
      )}

      <div className="payable-form-actions">
        <button
          type="button"
          className="payable-button payable-button-secondary"
          onClick={onCancel}
          disabled={submitting}
        >
          Cancelar
        </button>

        <button
          type="submit"
          className="payable-button payable-button-primary"
          disabled={submitting}
        >
          {submitting
            ? "Salvando..."
            : payable
              ? "Salvar alterações"
              : "Cadastrar conta"}
        </button>
      </div>
    </form>
  );
}

export default PayableForm;