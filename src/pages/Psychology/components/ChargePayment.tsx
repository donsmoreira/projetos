import { usePermissions } from "../../../hooks/useCompany";
import { listBankAccounts } from "../../../services/bankAccountsService";
import { listCardMachines } from "../../../services/cardMachinesService";
import type { ChargeChoice } from "../../../types/psychology";
import { todayISO } from "../../../utils/entryBatch";
import PaymentMethodFields from "../../ServiceInvoices/components/PaymentMethodFields";
import { useLoad } from "../useLoad";

type ChargePaymentProps = {
  value: ChargeChoice;
  amount: number;
  onChange: (value: ChargeChoice) => void;
  onLeave: () => void;
};

const loadOptions = async () => {
  const [accounts, machines] = await Promise.all([listBankAccounts(), listCardMachines()]);
  return { accounts, machines };
};

const TEXTS = {
  accountRequired: "obrigatório",
  baseDate: "de hoje",
  planTitle: "O que vai para o Contas a Receber",
  emptyPlan: "Informe o valor para ver as parcelas.",
  amount: "Valor da cobrança",
  received: "Entra como recebida na conta escolhida, com a data de hoje.",
  missing: "Falta escolher:"
};

/** Forma de pagamento da cobrança: a mesma da NFS-e, mais "Ainda não pago". */
function ChargePayment({ value, amount, onChange, onLeave }: ChargePaymentProps) {
  const options = useLoad(loadOptions);
  const canReceive = usePermissions("contas_receber").canSettle;

  return (
    <>
      <div className="svc-section-title">Forma de pagamento</div>
      <PaymentMethodFields
        value={value}
        baseDate={todayISO()}
        amount={amount}
        accounts={options.data?.accounts ?? []}
        machines={options.data?.machines ?? []}
        loading={options.loading}
        canReceive={canReceive}
        unpaid={{
          active: value.unpaid,
          label: "Ainda não pago",
          hint: "Fica em aberto no Contas a Receber e aparece no Caixa, na aba Consultas, para receber depois.",
          onSelect: () => onChange({ ...value, unpaid: true })
        }}
        texts={TEXTS}
        onChange={changes => onChange({ ...value, ...changes, unpaid: false })}
        onLeave={onLeave}
      />
      {options.error && <div className="arc-form-error">{options.error}</div>}
    </>
  );
}

export default ChargePayment;
