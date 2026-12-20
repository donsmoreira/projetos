-- CARTÃO DE CRÉDITO: centro de custos, unidade de negócios, fornecedor e
-- Nº do documento nas compras
--
-- Todos opcionais. As compras que já existem ficam sem preencher.
-- Numa compra parcelada, todas as parcelas levam os mesmos dados.
--
-- - Centro/unidade usado em compra do cartão não pode ser excluído (só inativado).
-- - Fornecedor usado em compra do cartão não pode ser excluído (só inativado).
--
-- Rode DEPOIS de 20261219_centros_nas_contas.sql.
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.
-- Pode rodar mais de uma vez sem problema.

---------------------------------------------------------------------------
-- 1) Campos novos
---------------------------------------------------------------------------
alter table public.card_transactions
  add column if not exists cost_center_id uuid references public.business_dimensions (id),
  add column if not exists business_unit_id uuid references public.business_dimensions (id),
  add column if not exists supplier_id uuid references public.suppliers (id),
  add column if not exists document_number text;

create index if not exists card_transactions_cost_center_idx on public.card_transactions (cost_center_id) where cost_center_id is not null;
create index if not exists card_transactions_business_unit_idx on public.card_transactions (business_unit_id) where business_unit_id is not null;
create index if not exists card_transactions_supplier_idx on public.card_transactions (supplier_id) where supplier_id is not null;
-- O relatório busca as compras de cada fatura paga
create index if not exists card_transactions_settlement_idx on public.card_transactions (settlement_id) where settlement_id is not null;

---------------------------------------------------------------------------
-- 2) Conferência: cadastro certo, da mesma empresa e ativo
---------------------------------------------------------------------------
create or replace function public.card_transactions_validate_links()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  is_new boolean := tg_op = 'INSERT';
  s public.suppliers%rowtype;
begin
  if is_new or new.cost_center_id is distinct from old.cost_center_id then
    perform public.check_business_dimension(
      new.cost_center_id, new.company_id, 'centro_custo', 'Centro de custos', true);
  end if;

  if is_new or new.business_unit_id is distinct from old.business_unit_id then
    perform public.check_business_dimension(
      new.business_unit_id, new.company_id, 'unidade_negocio', 'Unidade de negócios', true);
  end if;

  if new.supplier_id is not null and (is_new or new.supplier_id is distinct from old.supplier_id) then
    select * into s from public.suppliers where id = new.supplier_id;

    if not found or s.company_id <> new.company_id then
      raise exception 'Fornecedor não encontrado nesta empresa.';
    end if;

    if s.active is false then
      raise exception 'O fornecedor "%" está inativo. Escolha outro ou reative no cadastro.', s.name;
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.card_transactions_validate_links() from public, anon, authenticated;

drop trigger if exists card_transactions_validate_links on public.card_transactions;
create trigger card_transactions_validate_links
  before insert or update of cost_center_id, business_unit_id, supplier_id on public.card_transactions
  for each row execute function public.card_transactions_validate_links();

---------------------------------------------------------------------------
-- 3) Lançar compra com os campos novos
--    (a versão antiga sai para não ficarem duas com o mesmo nome; quem chama
--    sem os campos novos continua funcionando)
---------------------------------------------------------------------------
drop function if exists public.create_card_purchase(uuid, date, text, numeric, integer, uuid);

create or replace function public.create_card_purchase(
  p_card_id uuid,
  p_date date,
  p_description text,
  p_total numeric,
  p_installments integer,
  p_management_account_id uuid default null,
  p_cost_center_id uuid default null,
  p_business_unit_id uuid default null,
  p_supplier_id uuid default null,
  p_document_number text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  company uuid := public.current_company_id();
  card_row public.credit_cards%rowtype;
  v_total numeric(14,2) := round(coalesce(p_total, 0), 2);
  v_count integer := coalesce(p_installments, 1);
  v_document text := nullif(btrim(p_document_number), '');
  v_part numeric(14,2);
  v_first numeric(14,2);
  v_first_invoice date;
  v_group uuid := gen_random_uuid();
  i integer;
begin
  if company is null then
    raise exception 'Abra uma empresa primeiro.';
  end if;

  if not public.has_module_permission('cartoes', 'create') then
    raise exception 'Você não tem permissão para lançar compras no cartão.';
  end if;

  select * into card_row
    from public.credit_cards
   where id = p_card_id and company_id = company;

  if not found then
    raise exception 'Cartão não encontrado.';
  end if;

  if card_row.active is false then
    raise exception 'Este cartão está desativado.';
  end if;

  if card_row.closing_day is null or card_row.due_day is null then
    raise exception 'Informe o dia de fechamento e o dia de vencimento no cadastro do cartão.';
  end if;

  if nullif(btrim(p_description), '') is null then
    raise exception 'Descreva a compra.';
  end if;

  if p_date is null then
    raise exception 'Informe a data da compra.';
  end if;

  if v_total <= 0 then
    raise exception 'Informe um valor maior que zero.';
  end if;

  if v_count < 1 or v_count > 48 then
    raise exception 'O número de parcelas vai de 1 a 48.';
  end if;

  if length(v_document) > 60 then
    raise exception 'O número do documento vai até 60 caracteres.';
  end if;

  if p_management_account_id is not null and not exists (
    select 1 from public.management_accounts
     where id = p_management_account_id and company_id = company and type = 'despesa'
  ) then
    raise exception 'Escolha uma conta gerencial de despesa.';
  end if;

  -- Parcelas iguais; os centavos que sobram vão na 1ª
  v_part := trunc(v_total / v_count, 2);
  v_first := v_total - v_part * (v_count - 1);

  if v_part <= 0 then
    raise exception 'Valor pequeno demais para tantas parcelas.';
  end if;

  v_first_invoice := public.card_first_invoice(card_row.closing_day, card_row.due_day, p_date);

  -- Centro, unidade e fornecedor são conferidos pelo gatilho da tabela
  for i in 1 .. v_count loop
    insert into public.card_transactions (
      user_id, company_id, card_id, transaction_date, description, value, settled,
      installment_group_id, installment_index, installment_count,
      invoice_month, purchase_total, management_account_id,
      cost_center_id, business_unit_id, supplier_id, document_number
    ) values (
      auth.uid(), company, p_card_id, p_date, btrim(p_description),
      case when i = 1 then v_first else v_part end, false,
      v_group, i, v_count,
      (v_first_invoice + make_interval(months => i - 1))::date, v_total, p_management_account_id,
      p_cost_center_id, p_business_unit_id, p_supplier_id, v_document
    );
  end loop;

  return v_group;
end;
$$;

revoke all on function public.create_card_purchase(uuid, date, text, numeric, integer, uuid, uuid, uuid, uuid, text) from public, anon;
grant execute on function public.create_card_purchase(uuid, date, text, numeric, integer, uuid, uuid, uuid, uuid, text) to authenticated, service_role;

---------------------------------------------------------------------------
-- 4) Fornecedor usado no cartão não pode ser excluído
--    (igual à versão anterior, com a conferência do cartão a mais)
---------------------------------------------------------------------------
create or replace function public.delete_block_reason_for_company(p_table text, p_id uuid, p_company uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  company uuid := p_company;
  v_name text;
  v_open integer;
  v_any integer;
  v_open_value numeric(14,2);
begin
  if company is null then
    return null;
  end if;

  if p_table = 'clients' then
    select name into v_name from public.clients where id = p_id and company_id = company;
    if not found then return null; end if;

    select count(*) filter (where status = 'pendente'),
           count(*),
           coalesce(sum(original_value + coalesce(interest, 0) + coalesce(penalty, 0)) filter (where status = 'pendente'), 0)
      into v_open, v_any, v_open_value
      from public.receivables where client_id = p_id;

    if v_open > 0 then
      return format(
        'O cliente "%s" tem %s conta%s a receber em aberto (R$ %s) e não pode ser excluído. Receba ou exclua essas contas, ou use "Inativar".',
        v_name, v_open, case when v_open = 1 then '' else 's' end,
        translate(to_char(v_open_value, 'FM999,999,990.00'), ',.', '.,'));
    end if;

    if v_any > 0 then
      return format('O cliente "%s" tem contas já recebidas (movimentação) e não pode ser excluído. Use "Inativar" para tirá-lo das listas.', v_name);
    end if;

    if exists (select 1 from public.appointments where client_id = p_id) then
      return format('O cliente "%s" tem agendamentos na Agenda e não pode ser excluído. Use "Inativar" para tirá-lo das listas.', v_name);
    end if;

  elsif p_table = 'suppliers' then
    select name into v_name from public.suppliers where id = p_id and company_id = company;
    if not found then return null; end if;

    select count(*) filter (where status = 'pendente'),
           count(*),
           coalesce(sum(original_value + coalesce(interest, 0) + coalesce(penalty, 0)) filter (where status = 'pendente'), 0)
      into v_open, v_any, v_open_value
      from public.payables where supplier_id = p_id;

    if v_open > 0 then
      return format(
        'O fornecedor "%s" tem %s conta%s a pagar em aberto (R$ %s) e não pode ser excluído. Pague ou exclua essas contas, ou use "Inativar".',
        v_name, v_open, case when v_open = 1 then '' else 's' end,
        translate(to_char(v_open_value, 'FM999,999,990.00'), ',.', '.,'));
    end if;

    if v_any > 0 then
      return format('O fornecedor "%s" tem contas já pagas (movimentação) e não pode ser excluído. Use "Inativar" para tirá-lo das listas.', v_name);
    end if;

    if exists (select 1 from public.card_transactions where supplier_id = p_id) then
      return format('O fornecedor "%s" tem compras no cartão de crédito e não pode ser excluído. Use "Inativar" para tirá-lo das listas.', v_name);
    end if;

  elsif p_table = 'bank_accounts' then
    select name into v_name from public.bank_accounts where id = p_id and company_id = company;
    if not found then return null; end if;

    if exists (select 1 from public.payables where bank_account_id = p_id and status = 'pendente')
       or exists (select 1 from public.receivables where bank_account_id = p_id and status = 'pendente') then
      return format('"%s" está escolhida em contas a pagar ou a receber em aberto e não pode ser excluída.', v_name);
    end if;

    if exists (select 1 from public.bank_transactions where bank_account_id = p_id)
       or exists (select 1 from public.payables where bank_account_id = p_id)
       or exists (select 1 from public.receivables where bank_account_id = p_id)
       or exists (select 1 from public.cash_sessions where cash_account_id = p_id) then
      return format('"%s" tem movimentação (entradas, saídas ou pagamentos) e não pode ser excluída.', v_name);
    end if;

    if exists (select 1 from public.credit_cards where bank_account_id = p_id) then
      return format('"%s" está ligada a um cartão de crédito e não pode ser excluída. Troque a conta do cartão antes.', v_name);
    end if;

  elsif p_table = 'credit_cards' then
    select name into v_name from public.credit_cards where id = p_id and company_id = company;
    if not found then return null; end if;

    if exists (select 1 from public.card_transactions where card_id = p_id and not settled) then
      return format('O cartão "%s" tem compras em faturas em aberto e não pode ser excluído. Use "Desativar".', v_name);
    end if;

    if exists (select 1 from public.card_transactions where card_id = p_id) then
      return format('O cartão "%s" tem compras lançadas (movimentação) e não pode ser excluído. Use "Desativar".', v_name);
    end if;
  end if;

  return null;
end;
$$;

revoke all on function public.delete_block_reason_for_company(text, uuid, uuid) from public, anon, authenticated;

notify pgrst, 'reload schema';
