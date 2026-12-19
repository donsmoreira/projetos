-- Nº do documento (boleto, nota fiscal, recibo...)
-- Campo novo nas Contas a Pagar, Contas a Receber e nas movimentações.
-- Ao dar baixa numa conta, a movimentação copia o número dela sozinha,
-- e a transferência manual grava o número informado.
-- Assim a tela Movimento Financeiro consegue buscar pelo número.
--
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.

alter table public.payables add column if not exists document_number text;
alter table public.receivables add column if not exists document_number text;
alter table public.bank_transactions add column if not exists document_number text;

create index if not exists bank_transactions_document_number_idx
  on public.bank_transactions (document_number)
  where document_number is not null;

---------------------------------------------------------------------------
-- 1) Baixa de conta: a movimentação herda o Nº do documento da conta
---------------------------------------------------------------------------
create or replace function public.bank_transactions_copy_document()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if nullif(btrim(coalesce(new.document_number, '')), '') is not null then
    new.document_number := btrim(new.document_number);
    return new;
  end if;

  if new.reference_type = 'payable' and new.reference_id is not null then
    select nullif(btrim(document_number), '') into new.document_number
      from public.payables where id = new.reference_id;
  elsif new.reference_type = 'receivable' and new.reference_id is not null then
    select nullif(btrim(document_number), '') into new.document_number
      from public.receivables where id = new.reference_id;
  end if;

  return new;
end;
$$;

drop trigger if exists bank_transactions_copy_document on public.bank_transactions;
create trigger bank_transactions_copy_document
  before insert on public.bank_transactions
  for each row execute function public.bank_transactions_copy_document();

---------------------------------------------------------------------------
-- 2) Baixa parcial: o restante (conta nova) leva o mesmo Nº do documento
---------------------------------------------------------------------------
create or replace function public.payables_copy_document_from_parent()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.document_number is null and new.partial_of is not null then
    select document_number into new.document_number
      from public.payables where id = new.partial_of;
  end if;
  return new;
end;
$$;

drop trigger if exists payables_copy_document on public.payables;
create trigger payables_copy_document
  before insert on public.payables
  for each row execute function public.payables_copy_document_from_parent();

create or replace function public.receivables_copy_document_from_parent()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.document_number is null and new.partial_of is not null then
    select document_number into new.document_number
      from public.receivables where id = new.partial_of;
  end if;
  return new;
end;
$$;

drop trigger if exists receivables_copy_document on public.receivables;
create trigger receivables_copy_document
  before insert on public.receivables
  for each row execute function public.receivables_copy_document_from_parent();

---------------------------------------------------------------------------
-- 3) Transferência entre contas com Nº do documento (opcional)
--    O site antigo (sem o número) continua funcionando: o campo é opcional.
---------------------------------------------------------------------------
drop function if exists public.transfer_between_accounts(uuid, uuid, date, numeric, text);

create or replace function public.transfer_between_accounts(
  p_from_account uuid,
  p_to_account uuid,
  p_date date,
  p_value numeric,
  p_description text,
  p_document text default null
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  transfer_id uuid := gen_random_uuid();
  from_name text;
  to_name text;
  v_document text := nullif(btrim(coalesce(p_document, '')), '');
begin
  if p_value is null or p_value <= 0 then
    raise exception 'Informe um valor maior que zero.';
  end if;

  if p_from_account = p_to_account then
    raise exception 'Escolha contas diferentes para a transferência.';
  end if;

  select name into from_name from public.bank_accounts where id = p_from_account;
  select name into to_name from public.bank_accounts where id = p_to_account;

  if from_name is null or to_name is null then
    raise exception 'Conta da transferência não encontrada.';
  end if;

  insert into public.bank_transactions (
    user_id, bank_account_id, transaction_date, description, value,
    transaction_type, reference_type, reference_id, document_number
  ) values (
    auth.uid(), p_from_account, p_date,
    coalesce(nullif(btrim(p_description), ''), 'Transferência para ' || to_name),
    -p_value, 'transfer', 'transfer', transfer_id, v_document
  );

  insert into public.bank_transactions (
    user_id, bank_account_id, transaction_date, description, value,
    transaction_type, reference_type, reference_id, document_number
  ) values (
    auth.uid(), p_to_account, p_date,
    coalesce(nullif(btrim(p_description), ''), 'Transferência de ' || from_name),
    p_value, 'transfer', 'transfer', transfer_id, v_document
  );

  return transfer_id;
end;
$$;

revoke all on function public.transfer_between_accounts(uuid, uuid, date, numeric, text, text) from public;
revoke all on function public.transfer_between_accounts(uuid, uuid, date, numeric, text, text) from anon;
grant execute on function public.transfer_between_accounts(uuid, uuid, date, numeric, text, text) to authenticated;

notify pgrst, 'reload schema';
