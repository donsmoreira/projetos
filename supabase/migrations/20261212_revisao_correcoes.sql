-- =========================================================================
-- Correções da revisão geral do código (12/12/2026)
--
-- 1) Baixa com valor MAIOR que o total da conta passa a ser recusada
--    (pagar, receber, em lote, entrada de renegociação, conciliação e NFS-e
--    usam a mesma peça interna). Antes, um zero digitado a mais era aceito.
-- 2) Caixa: além do saldo inicial, não deixa trocar o tipo de "caixa" para
--    "banco" (era um jeito de contornar a trava do saldo).
-- 3) Google Agenda: trava por empresa para duas sincronizações não rodarem ao
--    mesmo tempo (automática + tela) e criarem eventos repetidos.
-- 4) Forma de pagamento da NFS-e: não deixa parcelas de R$ 0,00 nem lançar
--    nota com valor líquido zero.
--
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.
-- Pode rodar mais de uma vez sem problema.
-- =========================================================================

---------------------------------------------------------------------------
-- 1) PAGAR: baixa de uma conta (com a trava do valor maior que o total)
---------------------------------------------------------------------------
create or replace function public.settle_payable_row(
  p_id uuid,
  p_account public.bank_accounts,
  p_date date,
  p_value numeric,
  p_notes text,
  p_keep_rest_open boolean,
  p_batch uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.payables%rowtype;
  transaction_id uuid;
  v_value numeric := round(p_value, 2);
  v_total numeric;
  v_left numeric;
  v_take numeric;
  v_original numeric;
  v_penalty numeric;
  v_interest numeric;
begin
  select * into r from public.payables where id = p_id;

  v_original := round(coalesce(r.original_value, 0), 2);
  v_penalty  := round(coalesce(r.penalty, 0), 2);
  v_interest := round(coalesce(r.interest, 0), 2);
  v_total    := v_original + v_penalty + v_interest;

  if v_value <= 0 then
    raise exception 'Informe um valor pago maior que zero.';
  end if;

  if v_value > v_total then
    raise exception 'O valor pago (R$ %) é maior que o total da conta "%" (R$ %). Se houve juros ou multa, lance na conta antes de baixar.',
      public.brl(v_value), r.description, public.brl(v_total);
  end if;

  if coalesce(p_keep_rest_open, true) and v_value < v_total then
    if r.card_id is not null then
      raise exception 'Esta conta não aceita pagamento parcial.';
    end if;

    v_left := v_total - v_value;

    insert into public.payables (
      user_id, company_id, supplier_id, description, category, management_account_id,
      original_value, interest, penalty, issue_date, due_date, notes, status,
      installment_group_id, installment_index, installment_count, partial_of
    ) values (
      r.user_id, r.company_id, r.supplier_id,
      case when r.description like '% (restante)' then r.description else r.description || ' (restante)' end,
      r.category, r.management_account_id,
      v_left, 0, 0, r.issue_date, r.due_date, r.notes, 'pendente',
      r.installment_group_id, r.installment_index, r.installment_count, r.id
    );

    v_take := least(v_original, v_left); v_original := v_original - v_take; v_left := v_left - v_take;
    v_take := least(v_penalty,  v_left); v_penalty  := v_penalty  - v_take; v_left := v_left - v_take;
    v_take := least(v_interest, v_left); v_interest := v_interest - v_take; v_left := v_left - v_take;
  end if;

  insert into public.bank_transactions (
    user_id, company_id, bank_account_id, payable_id, transaction_date, description, value,
    transaction_type, reference_type, reference_id
  ) values (
    auth.uid(), r.company_id, p_account.id, r.id, p_date,
    case when p_batch is null then 'Pagamento: ' else 'Pagamento em lote: ' end || r.description,
    -v_value, 'payable_payment', 'payable', r.id
  )
  returning id into transaction_id;

  update public.payables
     set status = 'pago',
         original_value = v_original,
         penalty = v_penalty,
         interest = v_interest,
         payment_method = case when p_account.account_type = 'caixa' then 'caixa' else 'banco' end,
         payment_date = p_date,
         paid_value = v_value,
         payment_notes = nullif(btrim(p_notes), ''),
         bank_account_id = p_account.id,
         bank_transaction_id = transaction_id,
         batch_id = p_batch,
         updated_at = now()
   where id = r.id;
end;
$$;

---------------------------------------------------------------------------
-- 1) RECEBER: baixa de uma conta (com a trava do valor maior que o total)
---------------------------------------------------------------------------
create or replace function public.settle_receivable_row(
  p_id uuid,
  p_account public.bank_accounts,
  p_date date,
  p_value numeric,
  p_notes text,
  p_keep_rest_open boolean,
  p_batch uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.receivables%rowtype;
  transaction_id uuid;
  v_value numeric := round(p_value, 2);
  v_total numeric;
  v_left numeric;
  v_take numeric;
  v_original numeric;
  v_penalty numeric;
  v_interest numeric;
begin
  select * into r from public.receivables where id = p_id;

  v_original := round(coalesce(r.original_value, 0), 2);
  v_penalty  := round(coalesce(r.penalty, 0), 2);
  v_interest := round(coalesce(r.interest, 0), 2);
  v_total    := v_original + v_penalty + v_interest;

  if v_value <= 0 then
    raise exception 'Informe um valor recebido maior que zero.';
  end if;

  if v_value > v_total then
    raise exception 'O valor recebido (R$ %) é maior que o total da conta "%" (R$ %). Se houve juros ou multa, lance na conta antes de baixar.',
      public.brl(v_value), r.description, public.brl(v_total);
  end if;

  if coalesce(p_keep_rest_open, true) and v_value < v_total then
    v_left := v_total - v_value;

    insert into public.receivables (
      user_id, company_id, client_id, description, category, management_account_id,
      original_value, interest, penalty, issue_date, due_date, notes, status,
      installment_group_id, installment_index, installment_count, partial_of
    ) values (
      r.user_id, r.company_id, r.client_id,
      case when r.description like '% (restante)' then r.description else r.description || ' (restante)' end,
      r.category, r.management_account_id,
      v_left, 0, 0, r.issue_date, r.due_date, r.notes, 'pendente',
      r.installment_group_id, r.installment_index, r.installment_count, r.id
    );

    v_take := least(v_original, v_left); v_original := v_original - v_take; v_left := v_left - v_take;
    v_take := least(v_penalty,  v_left); v_penalty  := v_penalty  - v_take; v_left := v_left - v_take;
    v_take := least(v_interest, v_left); v_interest := v_interest - v_take; v_left := v_left - v_take;
  end if;

  insert into public.bank_transactions (
    user_id, company_id, bank_account_id, receivable_id, transaction_date, description, value,
    transaction_type, reference_type, reference_id
  ) values (
    auth.uid(), r.company_id, p_account.id, r.id, p_date,
    case when p_batch is null then 'Recebimento: ' else 'Recebimento em lote: ' end || r.description,
    v_value, 'receivable_receipt', 'receivable', r.id
  )
  returning id into transaction_id;

  update public.receivables
     set status = 'recebido',
         original_value = v_original,
         penalty = v_penalty,
         interest = v_interest,
         payment_method = case when p_account.account_type = 'caixa' then 'caixa' else 'banco' end,
         payment_date = p_date,
         receipt_date = p_date,
         received_value = v_value,
         payment_notes = nullif(btrim(p_notes), ''),
         bank_account_id = p_account.id,
         bank_transaction_id = transaction_id,
         batch_id = p_batch,
         updated_at = now()
   where id = r.id;
end;
$$;

revoke all on function public.settle_payable_row(uuid, public.bank_accounts, date, numeric, text, boolean, uuid) from public, anon, authenticated;
revoke all on function public.settle_receivable_row(uuid, public.bank_accounts, date, numeric, text, boolean, uuid) from public, anon, authenticated;

---------------------------------------------------------------------------
-- 2) Caixa: saldo inicial travado e não vira "banco"
---------------------------------------------------------------------------
create or replace function public.block_cash_initial_balance_change()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.account_type = 'caixa' and new.initial_balance is distinct from old.initial_balance then
    raise exception 'O saldo do caixa não pode ser editado. Para colocar ou tirar dinheiro, use Suprimento ou Sangria.';
  end if;

  if old.account_type is distinct from new.account_type then
    raise exception 'O tipo da conta (banco ou caixa) não pode ser trocado depois de cadastrada.';
  end if;

  return new;
end;
$$;

drop trigger if exists bank_accounts_cash_balance_locked on public.bank_accounts;
create trigger bank_accounts_cash_balance_locked
  before update of initial_balance, account_type on public.bank_accounts
  for each row execute function public.block_cash_initial_balance_change();

revoke all on function public.block_cash_initial_balance_change() from public, anon, authenticated;

---------------------------------------------------------------------------
-- 3) Google Agenda: uma sincronização por empresa de cada vez
---------------------------------------------------------------------------
create table if not exists public.google_calendar_locks (
  company_id uuid primary key references public.companies (id) on delete cascade,
  locked_until timestamptz not null,
  token uuid not null
);

alter table public.google_calendar_locks enable row level security;
revoke all on public.google_calendar_locks from public, anon, authenticated;

-- Pega a vez (por até p_seconds). Devolve o código da vez, ou null se outra
-- sincronização já estiver rodando para a empresa.
create or replace function public.google_calendar_claim(p_company_id uuid, p_seconds integer default 120)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token uuid := gen_random_uuid();
  v_got uuid;
begin
  insert into public.google_calendar_locks (company_id, locked_until, token)
  values (p_company_id, now() + make_interval(secs => p_seconds), v_token)
  on conflict (company_id) do update
     set locked_until = excluded.locked_until,
         token = excluded.token
   where public.google_calendar_locks.locked_until < now()
  returning token into v_got;

  return v_got;
end;
$$;

create or replace function public.google_calendar_release(p_company_id uuid, p_token uuid)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.google_calendar_locks where company_id = p_company_id and token = p_token;
$$;

revoke all on function public.google_calendar_claim(uuid, integer) from public, anon, authenticated;
revoke all on function public.google_calendar_release(uuid, uuid) from public, anon, authenticated;
grant execute on function public.google_calendar_claim(uuid, integer) to service_role;
grant execute on function public.google_calendar_release(uuid, uuid) to service_role;

---------------------------------------------------------------------------
-- 4) NFS-e: sem parcela de R$ 0,00 e sem lançar nota de valor zero
---------------------------------------------------------------------------
create or replace function public.service_invoice_check_payment()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_type text;
begin
  if new.payment_account_id is not null then
    select account_type into v_type
      from public.bank_accounts
     where id = new.payment_account_id and company_id = new.company_id;

    if not found then
      raise exception 'A conta de recebimento não é desta empresa.';
    end if;

    if new.payment_method = 'dinheiro' and v_type <> 'caixa' then
      raise exception 'Pagamento em dinheiro entra num caixa: escolha um caixa.';
    end if;

    if new.payment_method <> 'dinheiro' and v_type = 'caixa' then
      raise exception 'Pix, cartão e crediário entram numa conta bancária: escolha um banco.';
    end if;
  end if;

  -- cada parcela precisa ter pelo menos R$ 0,01
  if new.payment_term = 'a_prazo' and new.net_amount > 0
     and round(new.net_amount * 100) < new.installments then
    raise exception 'Parcelas demais para o valor da nota: cada parcela precisa ter pelo menos R$ 0,01.';
  end if;

  if new.payment_term = 'a_vista' then
    new.first_due_date := null;
  end if;

  return new;
end;
$$;

-- O líquido é calculado por outro gatilho que roda depois deste (ordem
-- alfabética); por isso a conferência das parcelas vale de verdade no
-- lançamento abaixo, com o líquido já gravado.
create or replace function public.service_invoice_post_receivables(p_invoice_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  company uuid := public.current_company_id();
  inv public.service_invoices%rowtype;
  acc public.bank_accounts%rowtype;
  svc public.services%rowtype;
  p record;
  v_group uuid := gen_random_uuid();
  v_label text;
  v_method text;
  v_description text;
  v_id uuid;
  v_count integer := 0;
begin
  if company is null then
    raise exception 'Abra uma empresa primeiro.';
  end if;

  if not public.has_module_permission('notas_servico', 'settle') then
    raise exception 'Você não tem permissão para emitir notas nesta empresa.';
  end if;

  select * into inv
    from public.service_invoices
   where id = p_invoice_id and company_id = company
   for update;

  if not found then
    raise exception 'Nota não encontrada.';
  end if;

  if inv.status <> 'autorizada' then
    raise exception 'Só nota autorizada vai para o Contas a Receber.';
  end if;

  if exists (select 1 from public.receivables where service_invoice_id = inv.id) then
    raise exception 'Esta nota já foi lançada no Contas a Receber.';
  end if;

  if round(inv.net_amount, 2) <= 0 then
    raise exception 'A nota não tem valor a receber (o líquido é zero).';
  end if;

  if inv.payment_term = 'a_prazo' and round(inv.net_amount * 100) < inv.installments then
    raise exception 'Parcelas demais para o valor da nota: cada parcela precisa ter pelo menos R$ 0,01.';
  end if;

  if inv.card_interest_mode <> 'sem_juros' then
    raise exception 'Juros do parcelamento no cartão ainda não estão disponíveis.';
  end if;

  select * into acc
    from public.bank_accounts
   where id = inv.payment_account_id and company_id = company;

  if not found then
    raise exception 'Escolha na nota a conta ou o caixa que recebe o pagamento.';
  end if;

  select * into svc from public.services where id = inv.service_id;

  v_method := case inv.payment_method
    when 'dinheiro' then 'Dinheiro'
    when 'pix' then 'Pix / depósito'
    when 'debito' then 'Cartão de débito'
    when 'crediario' then 'Crediário'
    when 'credito' then 'Cartão de crédito'
  end;

  v_label := 'NFS-e' || coalesce(' nº ' || inv.nfse_number, '') || ' - ' || left(inv.description, 120);

  for p in select * from public.service_invoice_payment_plan(inv.id) loop
    v_description := v_label || case when inv.installments > 1 then ' (' || p.installment || '/' || inv.installments || ')' else '' end;

    insert into public.receivables (
      user_id, company_id, client_id, description, category, management_account_id,
      original_value, interest, penalty, issue_date, due_date, notes, status,
      installment_group_id, installment_index, installment_count, service_invoice_id
    ) values (
      auth.uid(), company, inv.client_id, v_description, svc.category, svc.management_account_id,
      p.value, 0, 0, inv.issue_date, p.due_date,
      'Forma de pagamento: ' || v_method || case when inv.payment_term = 'a_prazo' then ' · recebe em: ' || acc.name else '' end,
      'pendente', v_group, p.installment, inv.installments, inv.id
    )
    returning id into v_id;

    if p.received then
      perform public.settle_receivable_row(v_id, acc, inv.issue_date, p.value, v_method, false, null);
    end if;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.service_invoice_post_receivables(uuid) from public, anon;
grant execute on function public.service_invoice_post_receivables(uuid) to authenticated;

notify pgrst, 'reload schema';
