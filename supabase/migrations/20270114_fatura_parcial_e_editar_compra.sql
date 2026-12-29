-- CARTÃO DE CRÉDITO: pagamento parcial da fatura e editar compra
--
-- 1) Pagar só uma parte da fatura: o que faltou vai para a próxima fatura, numa
--    linha "Saldo da fatura MM/AAAA". Se o banco cobrou juros, eles entram na
--    próxima fatura em outra linha. Só vale depois que a fatura fecha.
--    Estornar o pagamento desfaz também essas linhas.
-- 2) Editar compra: sem parcela paga, muda tudo. Com parcela paga, muda só a
--    descrição, conta gerencial, centro, unidade, fornecedor e nº do documento.
--
-- Rode DEPOIS de 20261219_centros_no_cartao.sql.
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.
-- Pode rodar mais de uma vez sem problema.

---------------------------------------------------------------------------
-- 1) Campos novos
---------------------------------------------------------------------------
-- Linha criada por um pagamento parcial: "saldo" (o que faltou) ou "juros"
alter table public.card_transactions
  add column if not exists carried_from_settlement_id uuid references public.card_settlements (id),
  add column if not exists carried_kind text;

alter table public.card_transactions drop constraint if exists card_transactions_carried_check;
alter table public.card_transactions add constraint card_transactions_carried_check
  check ((carried_kind is null) = (carried_from_settlement_id is null)
         and (carried_kind is null or carried_kind in ('saldo', 'juros')));

create index if not exists card_transactions_carried_idx
  on public.card_transactions (carried_from_settlement_id) where carried_from_settlement_id is not null;

-- Quanto do total ficou para a próxima fatura, e para qual
alter table public.card_settlements
  add column if not exists carried_value numeric(14,2) not null default 0,
  add column if not exists carried_to_month date;

---------------------------------------------------------------------------
-- 2) Pagar fatura (inteira ou parcial)
--    (a versão antiga sai para não ficarem duas com o mesmo nome; quem chama
--    sem os campos novos continua pagando o total)
---------------------------------------------------------------------------
drop function if exists public.pay_card_invoice(uuid, date, uuid, date, text);

create or replace function public.pay_card_invoice(
  p_card_id uuid,
  p_invoice_month date,
  p_account_id uuid,
  p_date date,
  p_notes text default null,
  p_amount numeric default null,
  p_charges numeric default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  company uuid := public.current_company_id();
  card_row public.credit_cards%rowtype;
  v_month date := date_trunc('month', p_invoice_month)::date;
  v_total numeric(14,2);
  v_paid numeric(14,2);
  v_rest numeric(14,2);
  v_charges numeric(14,2) := round(coalesce(p_charges, 0), 2);
  v_next date;
  v_settlement uuid;
  v_transaction uuid;
begin
  if company is null then
    raise exception 'Abra uma empresa primeiro.';
  end if;

  if not public.has_module_permission('cartoes', 'settle') then
    raise exception 'Você não tem permissão para pagar faturas.';
  end if;

  -- Trava o cartão: dois cliques não pagam duas vezes
  select * into card_row
    from public.credit_cards
   where id = p_card_id and company_id = company
   for update;

  if not found then
    raise exception 'Cartão não encontrado.';
  end if;

  if p_date is null then
    raise exception 'Informe a data do pagamento.';
  end if;

  -- Só paga a fatura atual, as anteriores e a do mês seguinte (antecipação).
  if card_row.closing_day is null or card_row.due_day is null then
    raise exception 'Informe o dia de fechamento e o de vencimento no cadastro do cartão.';
  end if;

  if v_month > (public.card_first_invoice(card_row.closing_day, card_row.due_day, public.today_br()) + interval '1 month')::date then
    raise exception 'Só é possível antecipar a fatura do mês seguinte. Faturas mais à frente ainda não podem ser pagas.';
  end if;

  if not exists (select 1 from public.bank_accounts where id = p_account_id and company_id = company) then
    raise exception 'Conta bancária ou caixa não encontrado.';
  end if;

  select coalesce(sum(value), 0) into v_total
    from public.card_transactions
   where card_id = p_card_id and invoice_month = v_month and not settled;

  if v_total <= 0 then
    raise exception 'Não há nada em aberto nesta fatura.';
  end if;

  v_paid := round(coalesce(p_amount, v_total), 2);
  v_rest := v_total - v_paid;

  if v_paid <= 0 then
    raise exception 'Informe um valor maior que zero.';
  end if;

  if v_rest < 0 then
    raise exception 'O valor pago é maior do que está em aberto na fatura.';
  end if;

  if v_charges < 0 then
    raise exception 'Os juros não podem ser negativos.';
  end if;

  if v_rest = 0 and v_charges > 0 then
    raise exception 'Os juros só entram quando sobra valor para a próxima fatura.';
  end if;

  if v_rest > 0 then
    if p_date < public.card_closing_date(card_row.closing_day, card_row.due_day, v_month) then
      raise exception 'Esta fatura ainda não fechou. O pagamento parcial só pode ser feito a partir do fechamento.';
    end if;

    -- Fatura seguinte; se esta já está atrasada há meses, a que estava aberta no dia do pagamento
    v_next := greatest(
      (v_month + interval '1 month')::date,
      public.card_first_invoice(card_row.closing_day, card_row.due_day, p_date));
  end if;

  insert into public.card_settlements (
    user_id, company_id, card_id, bank_account_id, settlement_date, value, invoice_month, notes,
    carried_value, carried_to_month
  ) values (
    auth.uid(), company, p_card_id, p_account_id, p_date, v_paid, v_month, nullif(btrim(p_notes), ''),
    v_rest, v_next
  )
  returning id into v_settlement;

  -- Saída na conta/caixa (o caixa precisa estar aberto e com saldo: regras do caixa)
  insert into public.bank_transactions (
    user_id, company_id, bank_account_id, transaction_date, description, value,
    transaction_type, reference_type, reference_id
  ) values (
    auth.uid(), company, p_account_id, p_date,
    'Fatura ' || card_row.name || ' ' || to_char(v_month, 'MM/YYYY')
      || case when v_rest > 0 then ' (parcial)' else '' end,
    -v_paid, 'card_settlement', 'card_invoice', v_settlement
  )
  returning id into v_transaction;

  update public.card_settlements
     set bank_transaction_id = v_transaction
   where id = v_settlement;

  -- As compras saem desta fatura; o que faltou passa a ser devido na próxima
  update public.card_transactions
     set settled = true, settlement_id = v_settlement, updated_at = now()
   where card_id = p_card_id and invoice_month = v_month and not settled;

  if v_rest > 0 then
    insert into public.card_transactions (
      user_id, company_id, card_id, transaction_date, description, value, settled,
      installment_group_id, installment_index, installment_count,
      invoice_month, purchase_total, carried_from_settlement_id, carried_kind
    )
    select auth.uid(), company, p_card_id, p_date, c.label || to_char(v_month, 'MM/YYYY'), c.amount, false,
           gen_random_uuid(), 1, 1, v_next, c.amount, v_settlement, c.kind
      from (values ('Saldo da fatura ', v_rest, 'saldo'),
                   ('Juros da fatura ', v_charges, 'juros')) as c (label, amount, kind)
     where c.amount > 0;
  end if;

  return v_settlement;
end;
$$;

---------------------------------------------------------------------------
-- 3) Estornar: desfaz também o saldo e os juros jogados para a frente
---------------------------------------------------------------------------
create or replace function public.reverse_card_payment(p_settlement_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  company uuid := public.current_company_id();
  settlement_row public.card_settlements%rowtype;
begin
  if not public.has_module_permission('cartoes', 'settle') then
    raise exception 'Você não tem permissão para estornar faturas.';
  end if;

  -- Trava o cartão antes do pagamento, na mesma ordem de quem paga a fatura
  perform 1 from public.credit_cards
   where company_id = company
     and id = (select card_id from public.card_settlements where id = p_settlement_id and company_id = company)
   for update;

  select * into settlement_row
    from public.card_settlements
   where id = p_settlement_id and company_id = company
   for update;

  if not found then
    raise exception 'Pagamento de fatura não encontrado.';
  end if;

  if exists (
    select 1 from public.card_transactions
     where carried_from_settlement_id = settlement_row.id and settled
  ) then
    raise exception 'O saldo desta fatura já foi pago na fatura %. Estorne aquele pagamento antes.',
      to_char(settlement_row.carried_to_month, 'MM/YYYY');
  end if;

  delete from public.card_transactions where carried_from_settlement_id = settlement_row.id;

  -- Desfaz a saída da conta/caixa (regras do caixa valem: turno fechado não deixa)
  delete from public.bank_transactions
   where id = settlement_row.bank_transaction_id
      or (reference_type = 'card_invoice' and reference_id = settlement_row.id);

  update public.card_transactions
     set settled = false, settlement_id = null, updated_at = now()
   where settlement_id = settlement_row.id;

  delete from public.card_settlements where id = settlement_row.id;
end;
$$;

---------------------------------------------------------------------------
-- 4) Excluir compra: o saldo de um pagamento parcial não sai por aqui
---------------------------------------------------------------------------
create or replace function public.delete_card_purchase(p_group_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  company uuid := public.current_company_id();
begin
  if not public.has_module_permission('cartoes', 'delete') then
    raise exception 'Você não tem permissão para excluir compras do cartão.';
  end if;

  -- Trava o cartão: ninguém paga a fatura enquanto a compra é excluída
  perform 1 from public.credit_cards
   where company_id = company
     and id in (select card_id from public.card_transactions where installment_group_id = p_group_id and company_id = company)
   for update;

  if not exists (
    select 1 from public.card_transactions where installment_group_id = p_group_id and company_id = company
  ) then
    raise exception 'Compra não encontrada.';
  end if;

  if exists (
    select 1 from public.card_transactions
     where installment_group_id = p_group_id and company_id = company and carried_kind = 'saldo'
  ) then
    raise exception 'Este é o saldo de uma fatura paga em parte. Para desfazer, estorne aquele pagamento.';
  end if;

  if exists (
    select 1 from public.card_transactions
     where installment_group_id = p_group_id and company_id = company and settled
  ) then
    raise exception 'Esta compra tem parcela em fatura já paga. Estorne o pagamento da fatura antes.';
  end if;

  delete from public.card_transactions
   where installment_group_id = p_group_id and company_id = company;
end;
$$;

---------------------------------------------------------------------------
-- 5) Editar compra (todas as parcelas de uma vez)
---------------------------------------------------------------------------
create or replace function public.update_card_purchase(
  p_group_id uuid,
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
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  company uuid := public.current_company_id();
  first_row public.card_transactions%rowtype;
  card_row public.credit_cards%rowtype;
  v_total numeric(14,2) := round(coalesce(p_total, 0), 2);
  v_count integer := coalesce(p_installments, 1);
  v_document text := nullif(btrim(p_document_number), '');
  v_description text := nullif(btrim(p_description), '');
  v_old_total numeric(14,2);
  v_old_count integer;
  v_first_invoice date;
  v_part numeric(14,2);
  v_value numeric(14,2);
  v_changes text[] := '{}';
  i integer;
begin
  if company is null then
    raise exception 'Abra uma empresa primeiro.';
  end if;

  if not public.has_module_permission('cartoes', 'update') then
    raise exception 'Você não tem permissão para alterar compras do cartão.';
  end if;

  -- Trava o cartão: ninguém paga a fatura enquanto a compra é alterada
  select c.* into card_row
    from public.credit_cards c
   where c.company_id = company
     and c.id = (select t.card_id from public.card_transactions t
                  where t.installment_group_id = p_group_id and t.company_id = company limit 1)
   for update;

  if not found then
    raise exception 'Compra não encontrada.';
  end if;

  select * into first_row
    from public.card_transactions
   where installment_group_id = p_group_id and company_id = company
   order by installment_index
   limit 1;

  if not found then
    raise exception 'Compra não encontrada.';
  end if;

  if first_row.carried_kind = 'saldo' then
    raise exception 'Este é o saldo de uma fatura paga em parte. Para mudar, estorne aquele pagamento.';
  end if;

  if v_description is null then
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

  if first_row.carried_kind = 'juros' and v_count <> 1 then
    raise exception 'Os juros da fatura não podem ser parcelados.';
  end if;

  if length(v_document) > 60 then
    raise exception 'O número do documento vai até 60 caracteres.';
  end if;

  if p_management_account_id is not null
     and p_management_account_id is distinct from first_row.management_account_id
     and not exists (
       select 1 from public.management_accounts
        where id = p_management_account_id and company_id = company and type = 'despesa'
     ) then
    raise exception 'Escolha uma conta gerencial de despesa.';
  end if;

  select coalesce(first_row.purchase_total, sum(value)), coalesce(first_row.installment_count, count(*))
    into v_old_total, v_old_count
    from public.card_transactions
   where installment_group_id = p_group_id and company_id = company;

  if p_date <> first_row.transaction_date then
    v_changes := v_changes || ('data ' || public.audit_date(first_row.transaction_date::text) || ' → ' || public.audit_date(p_date::text));
  end if;
  if v_total <> v_old_total then
    v_changes := v_changes || ('valor ' || public.audit_money(v_old_total::text) || ' → ' || public.audit_money(v_total::text));
  end if;
  if v_count <> v_old_count then
    v_changes := v_changes || ('parcelas ' || v_old_count || ' → ' || v_count);
  end if;

  -- Data, valor ou parcelas mudam as faturas: só sem nada pago
  if cardinality(v_changes) > 0 then
    if exists (
      select 1 from public.card_transactions
       where installment_group_id = p_group_id and company_id = company and settled
    ) then
      raise exception 'Esta compra tem parcela em fatura já paga: data, valor e parcelas não podem mudar. Estorne o pagamento da fatura antes.';
    end if;

    if first_row.carried_kind = 'juros' or (p_date = first_row.transaction_date and first_row.invoice_month is not null) then
      v_first_invoice := (first_row.invoice_month - make_interval(months => coalesce(first_row.installment_index, 1) - 1))::date;
    elsif card_row.closing_day is null or card_row.due_day is null then
      raise exception 'Informe o dia de fechamento e o dia de vencimento no cadastro do cartão.';
    else
      v_first_invoice := public.card_first_invoice(card_row.closing_day, card_row.due_day, p_date);
    end if;

    -- Mesma divisão de quando a compra é lançada: os centavos que sobram vão na 1ª
    v_part := trunc(v_total / v_count, 2);

    if v_part <= 0 then
      raise exception 'Valor pequeno demais para tantas parcelas.';
    end if;

    delete from public.card_transactions
     where installment_group_id = p_group_id and company_id = company and installment_index > v_count;

    for i in 1 .. v_count loop
      v_value := case when i = 1 then v_total - v_part * (v_count - 1) else v_part end;

      update public.card_transactions
         set transaction_date = p_date, value = v_value, installment_count = v_count, purchase_total = v_total,
             invoice_month = (v_first_invoice + make_interval(months => i - 1))::date, updated_at = now()
       where installment_group_id = p_group_id and company_id = company and installment_index = i;

      if not found then
        insert into public.card_transactions (
          user_id, company_id, card_id, transaction_date, description, value, settled,
          installment_group_id, installment_index, installment_count, invoice_month, purchase_total,
          management_account_id, cost_center_id, business_unit_id, supplier_id, document_number
        ) values (
          auth.uid(), company, first_row.card_id, p_date, v_description, v_value, false,
          p_group_id, i, v_count, (v_first_invoice + make_interval(months => i - 1))::date, v_total,
          p_management_account_id, p_cost_center_id, p_business_unit_id, p_supplier_id, v_document
        );
      end if;
    end loop;
  end if;

  if v_description <> first_row.description then
    v_changes := v_changes || ('descrição "' || first_row.description || '" → "' || v_description || '"');
  end if;
  if p_management_account_id is distinct from first_row.management_account_id then
    v_changes := v_changes || 'conta gerencial'::text;
  end if;
  if p_cost_center_id is distinct from first_row.cost_center_id then
    v_changes := v_changes || 'centro de custos'::text;
  end if;
  if p_business_unit_id is distinct from first_row.business_unit_id then
    v_changes := v_changes || 'unidade de negócios'::text;
  end if;
  if p_supplier_id is distinct from first_row.supplier_id then
    v_changes := v_changes || 'fornecedor'::text;
  end if;
  if v_document is distinct from first_row.document_number then
    v_changes := v_changes || 'nº do documento'::text;
  end if;

  if cardinality(v_changes) = 0 then
    return;
  end if;

  -- Centro, unidade e fornecedor são conferidos pelo gatilho da tabela
  update public.card_transactions
     set description = v_description,
         management_account_id = p_management_account_id,
         cost_center_id = p_cost_center_id,
         business_unit_id = p_business_unit_id,
         supplier_id = p_supplier_id,
         document_number = v_document,
         updated_at = now()
   where installment_group_id = p_group_id and company_id = company;

  perform public.audit_write(
    company, 'Cartões', 'alterou compra',
    'Alterou a compra "' || first_row.description || '" no cartão "' || card_row.name || '": ' || array_to_string(v_changes, '; '),
    p_group_id
  );
end;
$$;

---------------------------------------------------------------------------
-- 6) Quem pode chamar
---------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.pay_card_invoice(uuid, date, uuid, date, text, numeric, numeric)',
    'public.reverse_card_payment(uuid)',
    'public.delete_card_purchase(uuid)',
    'public.update_card_purchase(uuid, date, text, numeric, integer, uuid, uuid, uuid, uuid, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
