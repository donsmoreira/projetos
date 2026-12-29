import { usePermissions } from "../../../hooks/useCompany";
import { listBankAccounts } from "../../../services/bankAccountsService";
import type { PaymentChoice } from "../../../types/serviceInvoice";
import { todayISO } from "../../../utils/entryBatch";
import PaymentMethodFields from "../../ServiceInvoices/components/PaymentMethodFields";
import { useLoad } from "../useLoad";

type ChargePaymentProps = {
  value: PaymentChoice;
  amount: number;
  onChange: (value: PaymentChoice) => void;
  onLeave: () => void;
};

const loadAccounts = () => listBankAccounts();

const TEXTS = {
  accountRequired: "obrigatório",
  baseDate: "de hoje",
  planTitle: "O que vai para o Contas a Receber",
  emptyPlan: "Informe o valor para ver as parcelas.",
  amount: "Valor da cobrança",
  received: "Entra como recebida na conta escolhida, com a data de hoje.",
  missing: "Falta escolher:"
};

/** Forma de pagamento da cobrança: a mesma da NFS-e. */
function ChargePayment({ value, amount, onChange, onLeave }: ChargePaymentProps) {
  const accounts = useLoad(loadAccounts);
  const canReceive = usePermissions("contas_receber").canSettle;

  return (
    <>
      <div className="svc-section-title">Forma de pagamento</div>
      <PaymentMethodFields
        value={value}
        baseDate={todayISO()}
        amount={amount}
        accounts={accounts.data ?? []}
        loading={accounts.loading}
        canReceive={canReceive}
        texts={TEXTS}
        onChange={changes => onChange({ ...value, ...changes })}
        onLeave={onLeave}
      />
      {accounts.error && <div className="arc-form-error">{accounts.error}</div>}
    </>
  );
}

export default ChargePayment;
