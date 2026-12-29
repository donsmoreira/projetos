-- =========================================================================
-- CONSULTAS NO CAIXA
--
--   * Psicologia: opção "Ainda não pago". A sessão fica concluída e a conta
--     fica em aberto no Contas a Receber, para receber depois.
--   * Caixa: aba "Consultas", com o que foi finalizado e ainda não recebido
--     (sessões, cobranças do mês e pacotes). Entra na venda junto com os
--     serviços, com as mesmas formas de pagamento, maquininha e recibo.
--   * Ao vender, a conta em aberto dá lugar às contas da venda (não duplica).
--     Cancelar a venda devolve a consulta para "em aberto".
--   * O Caixa vê o nome do paciente, a data e o valor. Nada do prontuário.
--
-- Não apaga nem altera contas já cadastradas.
-- Rode DEPOIS de 20270108_psicologia_forma_pagamento.sql.
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.
-- Pode rodar mais de uma vez.
-- =========================================================================
begin;

---------------------------------------------------------------------------
-- 1) LIGAÇÃO entre a consulta e o item da venda
---------------------------------------------------------------------------
alter table public.cash_sale_items
  add column if not exists charge_kind text check (charge_kind in ('sessao', 'cobranca')),
  add column if not exists charge_due date;

alter table public.psych_sessions
  add column if not exists sale_item_id uuid references public.cash_sale_items (id) on delete set null;
alter table public.psych_packages
  add column if not exists sale_item_id uuid references public.cash_sale_items (id) on delete set null;
alter table public.psych_receipts
  add column if not exists sale_id uuid references public.cash_sales (id) on delete set null;

create index if not exists psych_sessions_sale_item_idx on public.psych_sessions (sale_item_id) where sale_item_id is not null;
create index if not exists psych_packages_sale_item_idx on public.psych_packages (sale_item_id) where sale_item_id is not null;
create unique index if not exists psych_receipts_sale_uidx on public.psych_receipts (sale_id) where sale_id is not null;

---------------------------------------------------------------------------
-- 2) "AINDA NÃO PAGO": uma conta em aberto, sem forma de pagamento
---------------------------------------------------------------------------
create or replace function public.psych_open_receivable(
  p_patient public.psych_patients, p_description text, p_amount numeric, p_due date
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if coalesce(round(p_amount, 2), 0) <= 0 then
    raise exception 'Informe o valor da cobrança.';
  end if;

  insert into public.receivables (
    user_id, company_id, client_id, description, category, management_account_id,
    original_value, interest, penalty, issue_date, due_date, notes, status,
    installment_group_id, installment_index, installment_count
  ) values (
    auth.uid(), p_patient.company_id, p_patient.client_id, p_description,
    p_patient.management_account_path, p_patient.management_account_id,
    round(p_amount, 2), 0, 0, public.today_br(), coalesce(p_due, public.today_br()),
    'Ficou em aberto na finalização da consulta', 'pendente', gen_random_uuid(), 1, 1
  )
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.psych_open_receivable(public.psych_patients, text, numeric, date) from public, anon, authenticated;

create or replace function public.psych_post_charge(
  p_patient public.psych_patients,
  p_description text,
  p_amount numeric,
  p_payment jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_term text := p_payment->>'term';
  v_method text := p_payment->>'method';
  v_count integer := case when p_payment->>'term' = 'a_vista' then 1 else coalesce((p_payment->>'installments')::integer, 1) end;
  v_today date := public.today_br();
  v_first_due date;
  v_total numeric := round(p_amount, 2);
  v_each numeric;
  v_value numeric;
  v_group uuid := gen_random_uuid();
  v_label text;
  acc public.bank_accounts%rowtype;
  v_id uuid;
  v_root uuid;
  i integer;
begin
  -- Ainda não pago: fica em aberto, para receber no Caixa
  if v_term = 'em_aberto' then
    return public.psych_open_receivable(p_patient, p_description, p_amount, v_today);
  end if;

  if not coalesce(
    (v_term = 'a_vista' and v_method in ('dinheiro', 'pix', 'debito'))
    or (v_term = 'a_prazo' and v_method in ('crediario', 'credito')), false) then
    raise exception 'Escolha a forma de pagamento.';
  end if;

  if v_term = 'a_prazo' and v_count not between 1 and (case when v_method = 'credito' then 24 else 60 end) then
    raise exception 'Informe o número de parcelas, de 1 a %.', case when v_method = 'credito' then 24 else 60 end;
  end if;

  if coalesce(v_total, 0) <= 0 then
    raise exception 'Informe o valor da cobrança.';
  end if;

  if v_total * 100 < v_count then
    raise exception 'Parcelas demais para o valor: cada parcela precisa ter pelo menos R$ 0,01.';
  end if;

  select * into acc from public.bank_accounts
   where id = (p_payment->>'account_id')::uuid and company_id = p_patient.company_id;

  if not found then
    raise exception 'Escolha a conta ou o caixa que recebe o pagamento.';
  end if;

  if v_method = 'dinheiro' and acc.account_type <> 'caixa' then
    raise exception 'Pagamento em dinheiro entra num caixa: escolha um caixa.';
  end if;

  if v_method <> 'dinheiro' and acc.account_type = 'caixa' then
    raise exception 'Pix, cartão e crediário entram numa conta bancária: escolha um banco.';
  end if;

  if v_term = 'a_vista' and not public.has_module_permission('contas_receber', 'settle') then
    raise exception 'Você não tem permissão para receber (Contas a Receber, Baixar). Escolha uma forma a prazo.';
  end if;

  v_first_due := coalesce((p_payment->>'first_due')::date, (v_today + interval '1 month')::date);

  if v_term = 'a_vista' then
    v_first_due := v_today;
  elsif v_first_due < v_today then
    raise exception 'O 1º vencimento não pode ser antes de hoje.';
  end if;

  v_label := case v_method
    when 'dinheiro' then 'Dinheiro'
    when 'pix' then 'Pix / depósito'
    when 'debito' then 'Cartão de débito'
    when 'crediario' then 'Crediário'
    else 'Cartão de crédito'
  end;

  insert into public.psych_charges (
    group_id, company_id, patient_id, payment_term, payment_method, payment_account_id, installments, amount, charged_on
  ) values (
    v_group, p_patient.company_id, p_patient.id, v_term, v_method, acc.id, v_count, v_total, v_today
  );

  -- Os centavos que sobram da divisão ficam na 1ª parcela (igual à NFS-e)
  v_each := trunc(v_total / v_count, 2);

  for i in 1..v_count loop
    v_value := case when i = 1 then v_total - v_each * (v_count - 1) else v_each end;

    insert into public.receivables (
      user_id, company_id, client_id, description, category, management_account_id,
      original_value, interest, penalty, issue_date, due_date, notes, status,
      installment_group_id, installment_index, installment_count
    ) values (
      auth.uid(), p_patient.company_id, p_patient.client_id,
      p_description || case when v_count > 1 then ' (' || i || '/' || v_count || ')' else '' end,
      p_patient.management_account_path, p_patient.management_account_id,
      v_value, 0, 0, v_today, (v_first_due + make_interval(months => i - 1))::date,
      'Forma de pagamento: ' || v_label || case when v_term = 'a_prazo' then ' · recebe em: ' || acc.name else '' end,
      'pendente', v_group, i, v_count
    )
    returning id into v_id;

    if i = 1 then
      v_root := v_id;
    end if;

    if v_term = 'a_vista' then
      perform public.settle_receivable_row(v_id, acc, v_today, v_value, v_label, false, null);
    end if;
  end loop;

  return v_root;
end;
$$;

---------------------------------------------------------------------------
-- 3) O QUE ESTÁ FINALIZADO E AINDA NÃO RECEBIDO
--    Fica de fora o que já tem forma combinada (crediário e cartão).
---------------------------------------------------------------------------
create or replace function public.psych_open_charges_of(p_company_id uuid)
returns table (
  charge_id uuid, kind text, client_id uuid, client_name text, description text,
  charge_date date, due_date date, amount numeric, management_account_id uuid, category text
)
language sql
stable
security definer
set search_path = public
as $$
  -- Sessões ainda sem conta (as que esperam a cobrança do mês)
  select s.id, 'sessao', c.id, c.name, 'Atendimento de ' || to_char(s.session_date, 'DD/MM/YYYY'),
         s.session_date, null::date, s.amount, p.management_account_id, p.management_account_path
    from public.psych_sessions s
    join public.psych_patients p on p.id = s.patient_id
    join public.clients c on c.id = p.client_id
   where s.company_id = p_company_id and s.billing in ('sessao', 'mes') and s.amount > 0
     and s.receivable_id is null and s.sale_item_id is null
  union all
  -- Contas em aberto de sessões e pacotes
  select r.id, 'cobranca', c.id, c.name, r.description, o.charge_date, r.due_date,
         r.original_value + coalesce(r.interest, 0) + coalesce(r.penalty, 0),
         r.management_account_id, r.category
    from (
      select receivable_id, max(session_date) as charge_date from public.psych_sessions
       where company_id = p_company_id and receivable_id is not null group by receivable_id
      union all
      select receivable_id, sold_on from public.psych_packages
       where company_id = p_company_id and receivable_id is not null
    ) o
    join public.receivables r on r.id = o.receivable_id
    join public.clients c on c.id = r.client_id
   where r.status = 'pendente'
     and r.original_value + coalesce(r.interest, 0) + coalesce(r.penalty, 0) > 0
     and not exists (select 1 from public.psych_charges g where g.group_id = r.installment_group_id)
$$;

revoke all on function public.psych_open_charges_of(uuid) from public, anon, authenticated;

create or replace function public.cash_open_consultations()
returns table (charge_id uuid, client_id uuid, client_name text, description text, charge_date date, amount numeric)
language sql
stable
security definer
set search_path = public
as $$
  select o.charge_id, o.client_id, o.client_name, o.description, o.charge_date, o.amount
    from public.psych_open_charges_of(public.current_company_id()) o
   where public.has_module_permission('caixa', 'view')
   order by o.charge_date, o.client_name, o.charge_id
$$;

---------------------------------------------------------------------------
-- 4) VENDER E CANCELAR com consulta (o resto das funções não mudou)
---------------------------------------------------------------------------
create or replace function public.finish_cash_sale(
  p_request_id uuid,
  p_cash_account_id uuid,
  p_items jsonb,
  p_expected_total numeric,
  p_payments jsonb,
  p_discount numeric default 0,
  p_client_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  company uuid := public.current_company_id();
  cash public.bank_accounts%rowtype;
  bank public.bank_accounts%rowtype;
  turn public.cash_sessions%rowtype;
  client public.clients%rowtype;
  svc public.services%rowtype;
  cfg public.card_machine_settings%rowtype;
  machine public.card_machines%rowtype;
  pay public.cash_sale_payments%rowtype;
  item jsonb;
  parcel jsonb;
  v_sale uuid;
  v_number integer;
  v_position integer := 0;
  v_quantity integer;
  v_subtotal numeric(14, 2) := 0;
  v_discount numeric(14, 2) := round(coalesce(p_discount, 0), 2);
  v_total numeric(14, 2);
  v_paid numeric(14, 2) := 0;
  v_fees numeric(14, 2) := 0;
  v_sum numeric(14, 2);
  v_today date := public.today_br();
  v_last date;
  v_account uuid;
  v_category text;
  v_each numeric(14, 2);
  v_value numeric(14, 2);
  v_due date;
  v_group uuid;
  v_label text;
  v_methods text := '';
  v_receivable uuid;
  v_center uuid;
  v_payments integer;
  v_price numeric(14, 2);
  v_changed text := '';
  chg record;
  v_item uuid;
  v_consultation boolean := false;
begin
  if company is null then
    raise exception 'Abra uma empresa primeiro.';
  end if;

  if not public.has_module_permission('caixa', 'create') then
    raise exception 'Você não tem permissão para vender no caixa.';
  end if;

  if p_request_id is null then
    raise exception 'Venda sem código. Atualize a página e tente de novo.';
  end if;

  -- Uma venda por vez na empresa: numeração em ordem e sem venda repetida
  perform pg_advisory_xact_lock(hashtextextended('cash_sales:' || company::text, 0));

  select id into v_sale from public.cash_sales where company_id = company and request_id = p_request_id;
  if found then
    return v_sale;
  end if;

  -- Caixa aberto
  select * into cash from public.bank_accounts where id = p_cash_account_id and company_id = company;

  if not found or cash.account_type <> 'caixa' then
    raise exception 'Caixa não encontrado.';
  end if;

  if cash.cash_role <> 'operacao' then
    raise exception 'O caixa "%" é de retaguarda e não faz vendas.', cash.name;
  end if;

  select * into turn
    from public.cash_sessions
   where cash_account_id = cash.id and company_id = company and status = 'aberto'
   for update;

  if not found then
    raise exception 'O caixa "%" está fechado. Abra o caixa antes de vender.', cash.name;
  end if;

  if p_client_id is not null then
    select * into client from public.clients where id = p_client_id and company_id = company;

    if not found then
      raise exception 'Cliente não encontrado nesta empresa.';
    end if;
  end if;

  -- Itens: o preço é o do cadastro, ou o digitado na venda (só esta venda muda)
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Coloque pelo menos um serviço ou consulta na venda.';
  end if;

  if jsonb_array_length(p_items) > 200 then
    raise exception 'Itens demais numa venda só (máximo 200).';
  end if;

  if (select count(x->>'charge_id') <> count(distinct x->>'charge_id') from jsonb_array_elements(p_items) x) then
    raise exception 'A mesma consulta está duas vezes na venda.';
  end if;

  for item in select value from jsonb_array_elements(p_items) loop
    -- Consulta da Psicologia finalizada e ainda não recebida
    if item->>'charge_id' is not null then
      -- Trava: a mesma consulta não é recebida em dois lugares ao mesmo tempo
      perform 1 from public.psych_sessions
        where company_id = company and (id = (item->>'charge_id')::uuid or receivable_id = (item->>'charge_id')::uuid)
        order by id for update;
      perform 1 from public.receivables where id = (item->>'charge_id')::uuid and company_id = company for update;

      select * into chg from public.psych_open_charges_of(company) c where c.charge_id = (item->>'charge_id')::uuid;

      if not found then
        raise exception 'Esta consulta já foi recebida ou cobrada. Atualize a página.';
      end if;

      if p_client_id is distinct from chg.client_id then
        raise exception 'A venda com consulta precisa ser no nome do paciente.';
      end if;

      v_consultation := true;
      v_subtotal := v_subtotal + chg.amount;
      continue;
    end if;

    select * into svc from public.services
     where id = (item->>'service_id')::uuid and company_id = company;

    if not found then
      raise exception 'Serviço não encontrado. Atualize a página.';
    end if;

    if not svc.active then
      raise exception 'O serviço "%" está inativo.', svc.description;
    end if;

    if svc.unit_price <= 0 then
      raise exception 'O serviço "%" está sem preço no cadastro.', svc.description;
    end if;

    v_quantity := (item->>'quantity')::integer;

    if v_quantity is null or v_quantity not between 1 and 9999 then
      raise exception 'Quantidade inválida em "%".', svc.description;
    end if;

    if (item->>'unit_price') is not null then
      if (item->>'unit_price')::numeric not between 0.01 and 99999999.99 then
        raise exception 'Informe um preço maior que zero em "%".', svc.description;
      end if;

      if round((item->>'unit_price')::numeric, 2) <> svc.unit_price
         and not public.has_module_permission('caixa', 'update') then
        raise exception 'Você não tem permissão para alterar o preço no caixa.';
      end if;
    end if;

    v_price := coalesce((item->>'unit_price')::numeric, svc.unit_price);
    v_subtotal := v_subtotal + round(v_price * v_quantity, 2);
  end loop;

  if v_discount < 0 then
    raise exception 'O desconto não pode ser negativo.';
  end if;

  if v_discount >= v_subtotal then
    raise exception 'O desconto precisa ser menor que o total da venda.';
  end if;

  v_total := v_subtotal - v_discount;

  if p_expected_total is null or round(p_expected_total, 2) <> v_total then
    raise exception 'O preço de algum serviço mudou (total agora: R$ %). Confira a venda de novo.', public.brl(v_total);
  end if;

  -- Formas de pagamento: a soma precisa fechar com o total
  if p_payments is null or jsonb_typeof(p_payments) <> 'array' or jsonb_array_length(p_payments) = 0 then
    raise exception 'Escolha a forma de pagamento.';
  end if;

  v_payments := jsonb_array_length(p_payments);

  if v_payments > 10 then
    raise exception 'Pagamentos demais numa venda só (máximo 10).';
  end if;

  if (select count(*) from jsonb_array_elements(p_payments) x where x->>'method' = 'dinheiro') > 1
     or (select count(*) from jsonb_array_elements(p_payments) x where x->>'method' = 'crediario') > 1 then
    raise exception 'Dinheiro e crediário só podem aparecer uma vez na mesma venda.';
  end if;

  for item in select value from jsonb_array_elements(p_payments) loop
    v_value := round((item->>'amount')::numeric, 2);

    if v_value is null or v_value <= 0 then
      raise exception 'Informe o valor pago em cada forma de pagamento.';
    end if;

    v_paid := v_paid + v_value;
  end loop;

  if v_paid <> v_total then
    raise exception 'A soma dos pagamentos (R$ %) é diferente do total da venda (R$ %).', public.brl(v_paid), public.brl(v_total);
  end if;

  -- Grava a venda (taxa, troco e resumo do pagamento entram no fim)
  select coalesce(max(number), 0) + 1 into v_number from public.cash_sales where company_id = company;

  insert into public.cash_sales (
    company_id, user_id, number, request_id, cash_session_id, cash_account_id,
    client_id, client_name, payment_method, subtotal, discount, total, net_amount
  ) values (
    company, auth.uid(), v_number, p_request_id, turn.id, cash.id,
    p_client_id, client.name, 'varias', v_subtotal, v_discount, v_total, v_total
  )
  returning id into v_sale;

  for item in select value from jsonb_array_elements(p_items) loop
    v_position := v_position + 1;

    if item->>'charge_id' is not null then
      select * into chg from public.psych_open_charges_of(company) c where c.charge_id = (item->>'charge_id')::uuid;

      insert into public.cash_sale_items (
        sale_id, company_id, position, service_code, description, quantity, unit_price, total,
        management_account_id, category, charge_kind, charge_due
      ) values (
        v_sale, company, v_position, 'CONSULTA', chg.description, 1, chg.amount, chg.amount,
        chg.management_account_id, chg.category, chg.kind, chg.due_date
      )
      returning id into v_item;

      -- A consulta passa a ser desta venda; a conta que estava em aberto sai
      update public.psych_sessions set sale_item_id = v_item, receivable_id = null
       where (chg.kind = 'sessao' and id = chg.charge_id) or (chg.kind = 'cobranca' and receivable_id = chg.charge_id);

      if chg.kind = 'cobranca' then
        update public.psych_packages set sale_item_id = v_item, receivable_id = null where receivable_id = chg.charge_id;
        perform public.psych_drop_receivable(chg.charge_id);
      end if;

      continue;
    end if;

    v_quantity := (item->>'quantity')::integer;
    select * into svc from public.services where id = (item->>'service_id')::uuid and company_id = company;

    v_price := coalesce((item->>'unit_price')::numeric, svc.unit_price);

    if v_price <> svc.unit_price then
      v_changed := v_changed || case when v_changed <> '' then '; ' else '' end
        || '"' || svc.description || '" de R$ ' || public.brl(svc.unit_price) || ' por R$ ' || public.brl(v_price);
    end if;

    insert into public.cash_sale_items (
      sale_id, company_id, position, service_id, service_code, description,
      quantity, unit_price, total, management_account_id, category, list_price
    ) values (
      v_sale, company, v_position, svc.id, svc.code, svc.description,
      v_quantity, v_price, round(v_price * v_quantity, 2), svc.management_account_id, svc.category,
      case when v_price <> svc.unit_price then svc.unit_price end
    );
  end loop;

  -- Preço alterado por outra pessoa entre as duas leituras: desfaz tudo
  if (select sum(total) from public.cash_sale_items where sale_id = v_sale) <> v_subtotal then
    raise exception 'O preço de algum serviço mudou agora. Confira a venda de novo.';
  end if;

  -- Conta gerencial das contas a receber: a de maior valor na venda
  -- (os relatórios abrem a venda pelos itens quando há mais de uma)
  select i.management_account_id, max(i.category)
    into v_account, v_category
    from public.cash_sale_items i
   where i.sale_id = v_sale
   group by i.management_account_id
   order by sum(i.total) desc, (i.management_account_id is null), min(i.position)
   limit 1;

  v_position := 0;

  for item in select value from jsonb_array_elements(p_payments) loop
    v_position := v_position + 1;

    -- Começa limpo: nada de um pagamento passa para o seguinte
    pay := null;
    machine := null;
    cfg := null;
    bank := null;
    v_center := null;
    v_group := gen_random_uuid();

    pay.id := gen_random_uuid();
    pay.sale_id := v_sale;
    pay.company_id := company;
    pay.position := v_position;
    pay.method := item->>'method';
    pay.amount := round((item->>'amount')::numeric, 2);
    pay.change_amount := 0;
    pay.installments := 1;
    pay.fee_rate := 0;
    pay.fee_amount := 0;

    if pay.method is null or pay.method not in ('dinheiro', 'pix', 'debito', 'credito', 'crediario') then
      raise exception 'Escolha a forma de pagamento.';
    end if;

    if pay.method = 'dinheiro' then
      pay.received_amount := round(coalesce((item->>'received')::numeric, 0), 2);

      if pay.received_amount < pay.amount then
        raise exception 'O valor recebido (R$ %) é menor que o total em dinheiro (R$ %).',
          public.brl(pay.received_amount), public.brl(pay.amount);
      end if;

      pay.change_amount := pay.received_amount - pay.amount;

    elsif pay.method = 'pix' then
      select * into bank from public.bank_accounts
       where id = (item->>'bank_account_id')::uuid and company_id = company;

      if not found or bank.account_type <> 'banco' then
        raise exception 'Escolha a conta bancária que recebe o Pix.';
      end if;

      pay.bank_account_id := bank.id;

    elsif pay.method in ('debito', 'credito') then
      pay.card_brand := nullif(btrim(coalesce(item->>'card_brand', '')), '');

      if pay.method = 'credito' then
        pay.installments := coalesce((item->>'installments')::integer, 1);

        if pay.installments not between 1 and 24 then
          raise exception 'No cartão de crédito, escolha de 1 a 24 parcelas.';
        end if;

        if pay.card_brand is null then
          raise exception 'Escolha a bandeira do cartão.';
        end if;
      end if;

      -- Banco, prazo e taxa da máquina (a taxa é opcional)
      if item->>'card_machine_id' is not null then
        select * into machine from public.card_machines
         where id = (item->>'card_machine_id')::uuid and company_id = company;

        if not found then
          raise exception 'Maquininha não encontrada. Atualize a página.';
        end if;
      elsif (select count(*) from public.card_machines where company_id = company) > 1 then
        raise exception 'Escolha a maquininha.';
      else
        select * into machine from public.card_machines where company_id = company;
      end if;

      if machine.id is not null then
        -- Centro inativado depois do cadastro: a venda sai sem centro, em vez de travar
        select id into v_center from public.business_dimensions where id = machine.profit_center_id and active;

        cfg.debit_days := machine.debit_days;
        cfg.credit_days := machine.credit_days;
        pay.card_machine_id := machine.id;
        pay.card_machine_name := machine.name;
        pay.bank_account_id := machine.bank_account_id;

        -- Taxa da bandeira; sem ela, a de "todas as bandeiras"; sem nenhuma, 0
        select (r->>'rate')::numeric into pay.fee_rate
          from jsonb_array_elements(machine.rates) r
         where r->>'kind' = pay.method
           and pay.installments between (r->>'from')::integer and (r->>'to')::integer
           and (r->>'brand' is null or r->>'brand' = pay.card_brand)
         order by (r->>'brand' is null)
         limit 1;
      else
        -- Empresa sem nenhuma máquina no cadastro novo: vale a taxa única de antes, se houver
        select * into cfg from public.card_machine_settings where company_id = company;
        pay.fee_rate := case
          when pay.method = 'debito' then cfg.debit_rate
          when pay.installments > 1 then cfg.credit_installment_rate
          else cfg.credit_rate
        end;
      end if;

      pay.fee_rate := coalesce(pay.fee_rate, 0);
      pay.fee_amount := round(pay.amount * pay.fee_rate / 100, 2);

    else
      -- Crediário: sempre no nome de um cliente
      if p_client_id is null or lower(btrim(client.name)) like 'consumidor final%' then
        raise exception 'No crediário, escolha o cliente da venda (não pode ser Consumidor final).';
      end if;

      pay.parcels := item->'parcels';

      if pay.parcels is null or jsonb_typeof(pay.parcels) <> 'array'
         or jsonb_array_length(pay.parcels) not between 1 and 60 then
        raise exception 'No crediário, escolha de 1 a 60 parcelas.';
      end if;

      pay.installments := jsonb_array_length(pay.parcels);
      v_sum := 0;
      v_last := null;

      for i in 1..pay.installments loop
        parcel := pay.parcels->(i - 1);
        v_due := (parcel->>'due_date')::date;
        v_value := round((parcel->>'amount')::numeric, 2);

        if v_due is null then
          raise exception 'Informe a data do % vencimento.', case when i = 1 then 'primeiro' else i || 'º' end;
        end if;

        if v_due < v_today then
          raise exception 'O % vencimento não pode ser antes de hoje.', case when i = 1 then 'primeiro' else i || 'º' end;
        end if;

        if v_due < v_last then
          raise exception 'A %ª parcela não pode vencer antes da %ª.', i, i - 1;
        end if;

        if v_due > v_today + 3650 then
          raise exception 'Confira a data da %ª parcela: está longe demais.', i;
        end if;

        if v_value is null or v_value <= 0 then
          raise exception 'A %ª parcela precisa ter um valor maior que zero.', i;
        end if;

        v_sum := v_sum + v_value;
        v_last := v_due;
        pay.parcels := jsonb_set(pay.parcels, array[(i - 1)::text], jsonb_build_object('due_date', v_due, 'amount', v_value));
      end loop;

      if v_sum <> pay.amount then
        raise exception 'A soma das parcelas (R$ %) é diferente do valor no crediário (R$ %).', public.brl(v_sum), public.brl(pay.amount);
      end if;
    end if;

    pay.net_amount := pay.amount - pay.fee_amount;

    if round(pay.net_amount * 100) < pay.installments then
      raise exception 'Parcelas demais para o valor da venda: cada parcela precisa ter pelo menos R$ 0,01.';
    end if;

    insert into public.cash_sale_payments select pay.*;

    v_fees := v_fees + pay.fee_amount;
    v_label := case pay.method
      when 'dinheiro' then 'Dinheiro'
      when 'pix' then 'Pix'
      when 'debito' then 'Cartão de débito' || coalesce(' ' || pay.card_brand, '')
      when 'credito' then 'Cartão de crédito ' || pay.card_brand
      when 'crediario' then 'Crediário'
    end;
    v_methods := v_methods || case when v_position > 1 then ' + ' else '' end || v_label
      || case when pay.installments > 1 then ' em ' || pay.installments || 'x' else '' end
      || case when v_payments > 1 then ' R$ ' || public.brl(pay.amount) else '' end;

    -- Contas a receber: no cartão, os centavos que sobram ficam na 1ª parcela
    v_each := trunc(pay.net_amount / pay.installments, 2);

    for i in 1..pay.installments loop
      if pay.method = 'crediario' then
        v_value := (pay.parcels->(i - 1)->>'amount')::numeric;
        v_due := (pay.parcels->(i - 1)->>'due_date')::date;
      else
        v_value := case when i = 1 then pay.net_amount - v_each * (pay.installments - 1) else v_each end;
        v_due := case pay.method
          when 'debito' then v_today + coalesce(cfg.debit_days, 1)
          when 'credito' then v_today + coalesce(cfg.credit_days, 30) + 30 * (i - 1)
          else v_today
        end;
      end if;

      insert into public.receivables (
        user_id, company_id, client_id, sale_id, sale_payment_id, description, document_number, category,
        management_account_id, profit_center_id, original_value, interest, penalty, issue_date, due_date, notes, status,
        installment_group_id, installment_index, installment_count
      ) values (
        auth.uid(), company, p_client_id, v_sale, pay.id,
        'Venda nº ' || v_number || ' - ' || v_label
          || case when pay.installments > 1 then ' (' || i || '/' || pay.installments || ')' else '' end,
        'VENDA-' || v_number, v_category, v_account,
        v_center, v_value, 0, 0, v_today, v_due,
        nullif(concat_ws('. ',
          case when pay.fee_amount > 0
            then case when v_payments > 1 then 'Parte de R$ ' else 'Venda de R$ ' end || public.brl(pay.amount)
                 || ' menos a taxa da maquininha de R$ ' || public.brl(pay.fee_amount)
                 || ' (' || replace(pay.fee_rate::text, '.', ',') || '%)'
          end,
          'Maquininha: ' || pay.card_machine_name
        ), ''),
        'pendente', v_group, i, pay.installments
      )
      returning id into v_receivable;

      if pay.method = 'dinheiro' then
        perform public.settle_receivable_row(v_receivable, cash, v_today, v_value, 'Dinheiro', false, null);
      elsif pay.method = 'pix' then
        perform public.settle_receivable_row(v_receivable, bank, v_today, v_value, 'Pix', false, null);
      end if;
    end loop;
  end loop;

  -- Resumo na venda. Com uma forma só, os dados dela ficam também na venda
  update public.cash_sales s
     set payment_method = case when v_payments = 1 then p.method else 'varias' end,
         card_brand = case when v_payments = 1 then p.card_brand end,
         installments = case when v_payments = 1 then p.installments else 1 end,
         first_due_date = case when v_payments = 1 then (p.parcels->0->>'due_date')::date end,
         bank_account_id = case when v_payments = 1 then p.bank_account_id end,
         card_machine_id = case when v_payments = 1 then p.card_machine_id end,
         card_machine_name = case when v_payments = 1 then p.card_machine_name end,
         fee_rate = case when v_payments = 1 then p.fee_rate else 0 end,
         received_amount = (select max(received_amount) from public.cash_sale_payments where sale_id = v_sale),
         change_amount = (select sum(change_amount) from public.cash_sale_payments where sale_id = v_sale),
         fee_amount = v_fees,
         net_amount = v_total - v_fees
    from public.cash_sale_payments p
   where s.id = v_sale and p.sale_id = v_sale and p.position = 1;

  perform public.audit_write(
    company, 'Caixa', 'vendeu',
    'Fez a venda nº ' || v_number || ' de R$ ' || public.brl(v_total) || ' no caixa "' || cash.name || '" (' || v_methods || ')'
      || case when v_consultation then ' com consulta'
              when p_client_id is not null then ' para ' || client.name else '' end
      || case when v_discount > 0 then ', com desconto de R$ ' || public.brl(v_discount) else '' end
      || case when v_changed <> '' then ', com preço alterado: ' || v_changed else '' end,
    v_sale
  );

  return v_sale;
end;
$$;

create or replace function public.cancel_cash_sale(p_sale_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  company uuid := public.current_company_id();
  sale public.cash_sales%rowtype;
  turn public.cash_sessions%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  r record;
  v_patient public.psych_patients%rowtype;
  v_open uuid;
begin
  if company is null then
    raise exception 'Abra uma empresa primeiro.';
  end if;

  if not public.has_module_permission('caixa', 'delete') then
    raise exception 'Você não tem permissão para cancelar vendas.';
  end if;

  if v_reason is null then
    raise exception 'Informe o motivo do cancelamento.';
  end if;

  select * into sale from public.cash_sales where id = p_sale_id and company_id = company;

  if not found then
    raise exception 'Venda não encontrada.';
  end if;

  -- Mesma ordem de trava da venda e do fechamento: primeiro o turno
  select * into turn from public.cash_sessions where id = sale.cash_session_id for update;
  select * into sale from public.cash_sales where id = p_sale_id for update;

  if sale.status <> 'finalizada' then
    raise exception 'A venda nº % já está cancelada.', sale.number;
  end if;

  if turn.status = 'fechado' then
    if exists (select 1 from public.cash_sale_payments where sale_id = sale.id and method = 'dinheiro') then
      raise exception 'A venda nº % entrou num caixa já fechado. Peça ao administrador para reabrir o fechamento antes de cancelar.', sale.number;
    end if;

    if not public.is_company_admin(company) then
      raise exception 'O caixa da venda nº % já foi fechado. Só o administrador pode cancelar.', sale.number;
    end if;
  end if;

  perform 1 from public.receivables where sale_id = sale.id order by id for update;

  if exists (
    select 1
      from public.receivables c
      left join public.cash_sale_payments p on p.id = c.sale_payment_id
     where c.sale_id = sale.id and c.status <> 'pendente'
       and coalesce(p.method, sale.payment_method) not in ('dinheiro', 'pix')
  ) then
    raise exception 'A venda nº % tem parcela já recebida ou renegociada. Estorne ou desfaça em Contas a Receber antes de cancelar.', sale.number;
  end if;

  -- Primeiro marca como cancelada: libera o estorno das contas dela
  update public.cash_sales
     set status = 'cancelada', canceled_at = now(), canceled_by = auth.uid(), cancel_reason = left(v_reason, 300)
   where id = sale.id;

  for r in select id, status from public.receivables where sale_id = sale.id order by id loop
    if r.status = 'recebido' then
      perform public.unsettle_receivable_row(r.id);
    end if;

    delete from public.receivables where id = r.id;
  end loop;

  -- As consultas da venda voltam a ficar em aberto
  for r in select * from public.cash_sale_items where sale_id = sale.id and charge_kind is not null order by position loop
    v_open := null;

    if r.charge_kind = 'cobranca' then
      select x.* into v_patient from public.psych_patients x
       where x.id = coalesce((select patient_id from public.psych_sessions where sale_item_id = r.id limit 1),
                             (select patient_id from public.psych_packages where sale_item_id = r.id limit 1));
      v_open := public.psych_open_receivable(v_patient, r.description, r.total, r.charge_due);
    end if;

    update public.psych_sessions set sale_item_id = null, receivable_id = v_open where sale_item_id = r.id;
    update public.psych_packages set sale_item_id = null, receivable_id = v_open where sale_item_id = r.id;
  end loop;

  perform public.audit_write(
    company, 'Caixa', 'cancelou venda',
    'Cancelou a venda nº ' || sale.number || ' de R$ ' || public.brl(sale.total)
      || ' do caixa "' || public.audit_account_name(sale.cash_account_id::text) || '" — motivo: ' || left(v_reason, 300),
    sale.id
  );
end;
$$;

---------------------------------------------------------------------------
-- 5) PSICOLOGIA: consulta recebida no Caixa
---------------------------------------------------------------------------
create or replace function public.psych_charge_sessions(p_patient_id uuid, p_session_ids uuid[], p_payment jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.psych_patients%rowtype;
  v_ids uuid[];
  v_total numeric;
  v_first date;
  v_last date;
  v_receivable uuid;
begin
  p := public.psych_get_patient(p_patient_id, 'update');

  -- Trava as sessões: dois cliques não cobram em dobro
  perform 1 from public.psych_sessions
    where id = any (p_session_ids) and patient_id = p.id order by id for update;

  select array_agg(id), sum(amount), min(session_date), max(session_date)
    into v_ids, v_total, v_first, v_last
    from public.psych_sessions
   where id = any (p_session_ids) and patient_id = p.id
     and billing in ('sessao', 'mes') and receivable_id is null and sale_item_id is null and amount > 0;

  if v_ids is null then
    raise exception 'Escolha pelo menos uma sessão a cobrar.';
  end if;

  if cardinality(v_ids) <> (select count(distinct x) from unnest(p_session_ids) x) then
    raise exception 'Alguma sessão escolhida já foi cobrada. Atualize a tela e tente de novo.';
  end if;

  v_receivable := public.psych_post_charge(
    p,
    case
      when cardinality(v_ids) = 1 then 'Atendimento de ' || to_char(v_first, 'DD/MM/YYYY')
      when date_trunc('month', v_first) = date_trunc('month', v_last)
        then cardinality(v_ids) || ' atendimentos de ' || to_char(v_first, 'MM/YYYY')
      else cardinality(v_ids) || ' atendimentos de ' || to_char(v_first, 'DD/MM/YYYY') || ' a ' || to_char(v_last, 'DD/MM/YYYY')
    end,
    v_total, p_payment);

  update public.psych_sessions set receivable_id = v_receivable where id = any (v_ids);

  return v_receivable;
end;
$$;

create or replace function public.psych_delete_session(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.psych_sessions%rowtype;
  p public.psych_patients%rowtype;
begin
  select * into s from public.psych_sessions
   where id = p_session_id and company_id = public.current_company_id() for update;

  if not found then
    raise exception 'Sessão não encontrada.';
  end if;

  p := public.psych_get_patient(s.patient_id, 'delete');

  if p.psychologist_id is distinct from auth.uid()
     and exists (select 1 from public.psych_session_notes where session_id = s.id) then
    raise exception 'Esta sessão tem anotação. Só o psicólogo responsável pode excluir.';
  end if;

  if s.sale_item_id is not null then
    raise exception 'Esta sessão foi recebida no Caixa, na venda nº %. Cancele a venda antes.',
      (select v.number from public.cash_sales v join public.cash_sale_items i on i.sale_id = v.id where i.id = s.sale_item_id);
  end if;

  if s.receivable_id is not null then
    if exists (select 1 from public.psych_sessions where receivable_id = s.receivable_id and id <> s.id) then
      raise exception 'Esta sessão está numa cobrança com outras sessões. Cancele a cobrança antes.';
    end if;

    perform public.psych_drop_receivable(s.receivable_id);
  end if;

  delete from public.psych_sessions where id = s.id;
end;
$$;

create or replace function public.psych_delete_package(p_package_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  k public.psych_packages%rowtype;
begin
  select * into k from public.psych_packages
   where id = p_package_id and company_id = public.current_company_id() for update;

  if not found then
    raise exception 'Pacote não encontrado.';
  end if;

  perform public.psych_get_patient(k.patient_id, 'delete');

  if k.sale_item_id is not null then
    raise exception 'Este pacote foi recebido no Caixa, na venda nº %. Cancele a venda antes.',
      (select v.number from public.cash_sales v join public.cash_sale_items i on i.sale_id = v.id where i.id = k.sale_item_id);
  end if;

  if exists (select 1 from public.psych_sessions where package_id = k.id) then
    raise exception 'Este pacote já tem sessão usada e não pode ser excluído.';
  end if;

  -- Sai o pacote primeiro: a trava do Contas a Receber protege cobrança em uso
  delete from public.psych_packages where id = k.id;
  perform public.psych_drop_receivable(k.receivable_id);
end;
$$;

drop function if exists public.psych_list_charges(uuid);

create function public.psych_list_charges(p_patient_id uuid default null)
returns table (
  receivable_id uuid, root_id uuid, patient_id uuid, client_name text, description text,
  issue_date date, due_date date, total numeric, status text, received_value numeric,
  receipt_date date, is_package boolean, payment_method text, installment integer, installments integer,
  receipt_amount numeric, receipt_on date, receipt_number integer,
  -- preenchido = recebida pelo Caixa (receivable_id é o código da venda)
  sale_number integer
)
language sql
stable
security definer
set search_path = public
as $$
  with recursive roots as (
    select s.receivable_id as id, s.patient_id, false as is_package
      from public.psych_sessions s
     where s.company_id = public.current_company_id() and s.receivable_id is not null
    union
    select k.receivable_id, k.patient_id, true
      from public.psych_packages k
     where k.company_id = public.current_company_id() and k.receivable_id is not null
  ), tree as (
    select r.id, r.id as root_id, r.patient_id, r.is_package from roots r
    union
    -- as outras parcelas da mesma cobrança
    select m.id, r.id, r.patient_id, r.is_package
      from roots r
      join public.receivables f on f.id = r.id
      join public.psych_charges g on g.group_id = f.installment_group_id
      join public.receivables m on m.installment_group_id = g.group_id and m.partial_of is null
    union
    select c.id, t.root_id, t.patient_id, t.is_package
      from public.receivables c join tree t on c.partial_of = t.id
  ), rows as (
    select x.*, t.root_id, t.patient_id, t.is_package, g.payment_method as charge_method,
           -- Cartão de crédito: um recibo só, do total, no dia da cobrança
           case when g.payment_method = 'credito' then case when x.id = t.root_id then g.amount end
                when x.status = 'recebido' then x.received_value end as receipt_amount,
           case when g.payment_method = 'credito' then case when x.id = t.root_id then g.charged_on end
                when x.status = 'recebido' then x.receipt_date end as receipt_on
      from tree t
      join public.receivables x on x.id = t.id
      left join public.psych_charges g on g.group_id = x.installment_group_id
  ), sale_items as (
    select s.sale_item_id as id, s.patient_id, false as is_package
      from public.psych_sessions s
     where s.company_id = public.current_company_id() and s.sale_item_id is not null
    union
    select k.sale_item_id, k.patient_id, true
      from public.psych_packages k
     where k.company_id = public.current_company_id() and k.sale_item_id is not null
  ), sale_parts as (
    select i.sale_id, t.patient_id, bool_or(t.is_package) as is_package,
           string_agg(i.description, ' + ' order by i.position) as description, sum(i.total) as part
      from sale_items t join public.cash_sale_items i on i.id = t.id
     group by i.sale_id, t.patient_id
  ), sales as (
    select v.id, v.number, y.patient_id, y.is_package, y.description, v.installments,
           (v.created_at at time zone 'America/Sao_Paulo')::date as sold_on,
           nullif(v.payment_method, 'varias') as method,
           -- Com desconto, a parte da consulta no que foi pago
           case when y.part = v.subtotal then v.total else round(y.part * v.total / v.subtotal, 2) end as amount,
           c.open_count, c.last_receipt
      from sale_parts y
      join public.cash_sales v on v.id = y.sale_id
      cross join lateral (
        -- Só o crediário fica devendo; no cartão o paciente já pagou
        select count(*) filter (where r.status <> 'recebido') as open_count, max(r.receipt_date) as last_receipt
          from public.receivables r
          join public.cash_sale_payments m on m.id = r.sale_payment_id
         where r.sale_id = v.id and m.method = 'crediario'
      ) c
  )
  select x.id, x.root_id, x.patient_id, c.name, x.description, x.issue_date, x.due_date,
         x.original_value + coalesce(x.interest, 0) + coalesce(x.penalty, 0),
         x.status, x.received_value, x.receipt_date, x.is_package, x.charge_method,
         x.installment_index, x.installment_count, x.receipt_amount, x.receipt_on, n.number, null::integer
    from rows x
    join public.psych_patients p on p.id = x.patient_id
    join public.clients c on c.id = p.client_id
    left join public.psych_receipts n
      on n.receivable_id = x.id and n.amount = x.receipt_amount and n.received_on = x.receipt_on
   where public.has_module_permission('psicologia', 'view')
     and (p_patient_id is null or x.patient_id = p_patient_id)
  union all
  select v.id, v.id, v.patient_id, c.name, v.description, v.sold_on, v.sold_on, v.amount,
         case when v.open_count > 0 then 'pendente' else 'recebido' end,
         case when v.open_count = 0 then v.amount end,
         case when v.open_count = 0 then greatest(v.sold_on, v.last_receipt) end,
         v.is_package, v.method, null::integer, v.installments,
         case when v.open_count = 0 then v.amount end,
         case when v.open_count = 0 then greatest(v.sold_on, v.last_receipt) end,
         n.number, v.number
    from sales v
    join public.psych_patients p on p.id = v.patient_id
    join public.clients c on c.id = p.client_id
    left join public.psych_receipts n
      on n.sale_id = v.id and n.amount = v.amount and n.received_on = greatest(v.sold_on, v.last_receipt)
   where public.has_module_permission('psicologia', 'view')
     and (p_patient_id is null or v.patient_id = p_patient_id)
   order by 7 desc, 5
$$;

create or replace function public.psych_issue_receipt(p_receivable_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  company uuid := public.current_company_id();
  ch record;
  p public.psych_patients%rowtype;
  v_number integer;
  v_issued timestamptz;
begin
  -- Um recibo por vez na empresa, para não repetir número
  perform 1 from public.companies where id = company for update;

  select * into ch from public.psych_list_charges() l where l.receivable_id = p_receivable_id;

  if not found then
    raise exception 'Cobrança não encontrada.';
  end if;

  if ch.receipt_amount is null and ch.sale_number is not null then
    raise exception 'O crediário desta venda ainda tem parcela em aberto. O recibo sai depois do último pagamento.';
  end if;

  if ch.receipt_amount is null then
    raise exception '%', case when ch.payment_method = 'credito'
      then 'No cartão de crédito o recibo é um só, na 1ª parcela.'
      else 'O recibo só sai depois do recebimento.' end;
  end if;

  select * into p from public.psych_patients where id = ch.patient_id;

  if ch.receipt_number is not null then
    v_number := ch.receipt_number;
    select created_at into v_issued from public.psych_receipts where company_id = company and number = v_number;
  else
    -- Recebimento estornado e refeito: o recibo antigo fica sem efeito e sai um número novo
    update public.psych_receipts set receivable_id = null, sale_id = null
     where receivable_id = p_receivable_id or sale_id = p_receivable_id;

    select coalesce(max(number), 0) + 1 into v_number from public.psych_receipts where company_id = company;
    insert into public.psych_receipts (company_id, number, receivable_id, sale_id, created_by, amount, received_on)
    values (company, v_number, case when ch.sale_number is null then p_receivable_id end,
            case when ch.sale_number is not null then p_receivable_id end, auth.uid(), ch.receipt_amount, ch.receipt_on)
    returning created_at into v_issued;
  end if;

  return jsonb_build_object(
    'number', v_number,
    'issued_at', v_issued,
    'amount', ch.receipt_amount,
    'received_on', ch.receipt_on,
    -- Estornada e recebida em outra conta: a forma combinada não vale mais
    'payment_method', case
      when ch.sale_number is not null or ch.payment_method in ('crediario', 'credito') or exists (
        select 1 from public.receivables r join public.psych_charges g on g.group_id = r.installment_group_id
         where r.id = p_receivable_id and r.bank_account_id = g.payment_account_id) then ch.payment_method end,
    'installment', ch.installment,
    'installments', ch.installments,
    'client_name', ch.client_name,
    'client_document', (select document from public.clients where id = p.client_id),
    'guardian_name', p.guardian_name,
    'package_sessions', (select sum(sessions_total) from public.psych_packages
      where receivable_id = ch.root_id or sale_item_id in (select id from public.cash_sale_items where sale_id = ch.root_id)),
    'session_dates', coalesce((select jsonb_agg(session_date order by session_date) from public.psych_sessions
      where receivable_id = ch.root_id or sale_item_id in (select id from public.cash_sale_items where sale_id = ch.root_id)), '[]'::jsonb),
    'partial', ch.payment_method is distinct from 'credito' and (
      exists (select 1 from public.receivables where id = p_receivable_id and partial_of is not null)
      or exists (select 1 from public.receivables where partial_of = p_receivable_id)),
    'professional', (
      select jsonb_build_object('name', x.name, 'crp', x.crp, 'document', x.document)
        from public.psych_list_professionals() x where x.user_id = p.psychologist_id)
  );
end;
$$;

---------------------------------------------------------------------------
-- 6) QUEM PODE CHAMAR AS FUNÇÕES
---------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'cash_open_consultations()',
    'finish_cash_sale(uuid, uuid, jsonb, numeric, jsonb, numeric, uuid)',
    'cancel_cash_sale(uuid, text)',
    'psych_charge_sessions(uuid, uuid[], jsonb)',
    'psych_delete_session(uuid)',
    'psych_delete_package(uuid)',
    'psych_list_charges(uuid)',
    'psych_issue_receipt(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;
