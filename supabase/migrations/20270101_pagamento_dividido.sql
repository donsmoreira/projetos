-- =========================================================================
-- CAIXA: venda paga em mais de uma forma e parcelas do crediário editáveis
--
--   * A venda pode ser dividida: parte em dinheiro, parte no Pix, parte no
--     cartão (até mais de um) e parte no crediário.
--   * No crediário, cada parcela tem valor e data próprios (a soma precisa
--     fechar), e o cliente é obrigatório: nunca "Consumidor final".
--   * Vendas já feitas continuam iguais, só ganham a linha do pagamento delas.
--   * O site publicado hoje continua vendendo: a função antiga usa a nova.
--
-- Rode DEPOIS de 20261231_taxas_da_maquina.sql.
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.
-- Pode rodar mais de uma vez.
-- =========================================================================
begin;

---------------------------------------------------------------------------
-- 1) PAGAMENTOS DA VENDA (só as funções abaixo gravam)
---------------------------------------------------------------------------
create table if not exists public.cash_sale_payments (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.cash_sales (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  position integer not null,
  method text not null check (method in ('dinheiro', 'pix', 'debito', 'credito', 'crediario')),
  -- Parte da venda paga nesta forma
  amount numeric(14, 2) not null check (amount > 0),
  received_amount numeric(14, 2),
  change_amount numeric(14, 2) not null default 0,
  card_brand text,
  installments integer not null default 1 check (installments between 1 and 60),
  bank_account_id uuid references public.bank_accounts (id) on delete set null,
  card_machine_id uuid references public.card_machines (id) on delete set null,
  card_machine_name text,
  fee_rate numeric(5, 2) not null default 0,
  fee_amount numeric(14, 2) not null default 0,
  net_amount numeric(14, 2) not null check (net_amount > 0),
  -- Crediário, como foi combinado na venda: [{"due_date": "2027-01-31", "amount": 50}]
  parcels jsonb,
  constraint cash_sale_payments_net_check check (net_amount = amount - fee_amount)
);

create unique index if not exists cash_sale_payments_position_uidx on public.cash_sale_payments (sale_id, position);

alter table public.cash_sale_payments enable row level security;
revoke all on public.cash_sale_payments from public, anon, authenticated;
grant select on public.cash_sale_payments to authenticated;
grant all on public.cash_sale_payments to service_role;

drop policy if exists cash_sale_payments_select on public.cash_sale_payments;
create policy cash_sale_payments_select on public.cash_sale_payments
  for select to authenticated
  using (company_id = (select public.current_company_id()));

-- "varias": venda dividida (os detalhes ficam em cash_sale_payments)
alter table public.cash_sales drop constraint if exists cash_sales_payment_method_check;
alter table public.cash_sales add constraint cash_sales_payment_method_check
  check (payment_method in ('dinheiro', 'pix', 'debito', 'credito', 'crediario', 'varias'));

alter table public.receivables
  add column if not exists sale_payment_id uuid references public.cash_sale_payments (id) on delete cascade;
create index if not exists receivables_sale_payment_idx
  on public.receivables (sale_payment_id) where sale_payment_id is not null;

---------------------------------------------------------------------------
-- 2) VENDAS JÁ FEITAS: uma linha de pagamento para cada
---------------------------------------------------------------------------
insert into public.cash_sale_payments (
  sale_id, company_id, position, method, amount, received_amount, change_amount, card_brand, installments,
  bank_account_id, card_machine_id, card_machine_name, fee_rate, fee_amount, net_amount
)
select s.id, s.company_id, 1, s.payment_method, s.total, s.received_amount, s.change_amount, s.card_brand, s.installments,
       s.bank_account_id, s.card_machine_id, s.card_machine_name, s.fee_rate, s.fee_amount, s.net_amount
  from public.cash_sales s
 where s.payment_method <> 'varias'
   and not exists (select 1 from public.cash_sale_payments p where p.sale_id = s.id);

alter table public.receivables disable trigger user;

update public.receivables r
   set sale_payment_id = p.id
  from public.cash_sale_payments p
 where r.sale_id = p.sale_id and r.sale_payment_id is null
   and (select count(*) from public.cash_sale_payments x where x.sale_id = p.sale_id) = 1;

alter table public.receivables enable trigger user;

---------------------------------------------------------------------------
-- 3) CONTAS A RECEBER: as regras olham a forma de pagamento de cada conta
---------------------------------------------------------------------------
create or replace function public.receivables_copy_document_from_parent()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  parent public.receivables%rowtype;
begin
  if new.partial_of is not null then
    select * into parent from public.receivables where id = new.partial_of;

    if found then
      new.document_number := coalesce(new.document_number, parent.document_number);
      new.is_boleto := new.is_boleto or parent.is_boleto;
      new.profit_center_id := coalesce(new.profit_center_id, parent.profit_center_id);
      new.business_unit_id := coalesce(new.business_unit_id, parent.business_unit_id);
      new.sale_id := coalesce(new.sale_id, parent.sale_id);
      new.sale_payment_id := coalesce(new.sale_payment_id, parent.sale_payment_id);
    end if;

  elsif new.renegotiated_from is not null then
    if new.profit_center_id is null then
      select case when count(*) = count(profit_center_id) and count(distinct profit_center_id) = 1
                  then min(profit_center_id::text)::uuid end
        into new.profit_center_id
        from public.receivables
       where company_id = new.company_id and renegotiation_id = new.renegotiated_from;
    end if;

    if new.business_unit_id is null then
      select case when count(*) = count(business_unit_id) and count(distinct business_unit_id) = 1
                  then min(business_unit_id::text)::uuid end
        into new.business_unit_id
        from public.receivables
       where company_id = new.company_id and renegotiation_id = new.renegotiated_from;
    end if;
  end if;

  return new;
end;
$$;

-- (sem "security definer" de propósito: current_user diz se a mudança veio
--  direto da tela ou de uma função do banco)
create or replace function public.receivables_sale_rules()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_direct boolean := current_user in ('authenticated', 'anon');
  sale public.cash_sales%rowtype;
  v_method text;
begin
  if tg_op = 'INSERT' then
    if (new.sale_id is not null or new.sale_payment_id is not null) and v_direct then
      raise exception 'Venda só é lançada pela tela Caixa.';
    end if;

    if new.client_id is null and new.sale_id is null then
      raise exception 'Informe o cliente da conta a receber.';
    end if;

    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.sale_id is not null and v_direct then
      raise exception 'Esta conta é de uma venda do Caixa e não pode ser excluída por aqui. Cancele a venda na tela Caixa.';
    end if;

    return old;
  end if;

  if v_direct and (new.sale_id is distinct from old.sale_id
                   or new.sale_payment_id is distinct from old.sale_payment_id) then
    raise exception 'A venda ligada a esta conta não pode ser trocada.';
  end if;

  if old.sale_id is null then
    return new;
  end if;

  if v_direct and (new.original_value is distinct from old.original_value
                   or new.client_id is distinct from old.client_id) then
    raise exception 'Esta conta é de uma venda do Caixa: o valor e o cliente não podem ser alterados. Se estiver errado, cancele a venda e refaça.';
  end if;

  if new.status is distinct from old.status then
    select * into sale from public.cash_sales where id = old.sale_id;
    select method into v_method from public.cash_sale_payments where id = old.sale_payment_id;
    v_method := coalesce(v_method, sale.payment_method);

    if new.status = 'pendente' and old.status = 'recebido'
       and sale.status = 'finalizada' and v_method in ('dinheiro', 'pix') then
      raise exception 'Este recebimento é da venda nº %. Para desfazer, cancele a venda na tela Caixa.', sale.number;
    end if;

    if new.status = 'renegociada' and v_method <> 'crediario' then
      raise exception 'Recebimento de cartão não pode ser renegociado: quem paga é a maquininha (venda nº %).', sale.number;
    end if;
  end if;

  return new;
end;
$$;

---------------------------------------------------------------------------
-- 4) FINALIZAR A VENDA (tudo ou nada)
--    p_items: [{"service_id": "...", "quantity": 2}, ...]
--    p_payments: [{"method": "dinheiro", "amount": 50, "received": 100},
--                 {"method": "pix", "amount": 30, "bank_account_id": "..."},
--                 {"method": "credito", "amount": 20, "card_brand": "Visa",
--                  "installments": 2, "card_machine_id": "..."},
--                 {"method": "crediario", "amount": 100,
--                  "parcels": [{"due_date": "2027-01-31", "amount": 100}]}]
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

  -- Itens: o preço é o do cadastro
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Coloque pelo menos um serviço na venda.';
  end if;

  if jsonb_array_length(p_items) > 200 then
    raise exception 'Itens demais numa venda só (máximo 200).';
  end if;

  for item in select value from jsonb_array_elements(p_items) loop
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

    v_subtotal := v_subtotal + round(svc.unit_price * v_quantity, 2);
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
    v_quantity := (item->>'quantity')::integer;
    select * into svc from public.services where id = (item->>'service_id')::uuid and company_id = company;

    insert into public.cash_sale_items (
      sale_id, company_id, position, service_id, service_code, description,
      quantity, unit_price, total, management_account_id, category
    ) values (
      v_sale, company, v_position, svc.id, svc.code, svc.description,
      v_quantity, svc.unit_price, round(svc.unit_price * v_quantity, 2), svc.management_account_id, svc.category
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
      || case when p_client_id is not null then ' para ' || client.name else '' end
      || case when v_discount > 0 then ', com desconto de R$ ' || public.brl(v_discount) else '' end,
    v_sale
  );

  return v_sale;
end;
$$;

---------------------------------------------------------------------------
-- 5) FUNÇÃO ANTIGA: uma forma só, feita pela função nova
---------------------------------------------------------------------------
create or replace function public.create_cash_sale(
  p_request_id uuid,
  p_cash_account_id uuid,
  p_items jsonb,
  p_expected_total numeric,
  p_payment_method text,
  p_discount numeric default 0,
  p_client_id uuid default null,
  p_received numeric default null,
  p_bank_account_id uuid default null,
  p_card_brand text default null,
  p_installments integer default 1,
  p_first_due date default null,
  p_card_machine_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_total numeric(14, 2) := round(p_expected_total, 2);
  v_count integer := coalesce(p_installments, 1);
  v_each numeric(14, 2);
  v_parcels jsonb;
begin
  if p_payment_method = 'crediario' and v_count between 1 and 60 then
    v_each := trunc(v_total / v_count, 2);

    select jsonb_agg(jsonb_build_object(
             'due_date', (p_first_due + make_interval(months => i - 1))::date,
             'amount', case when i = 1 then v_total - v_each * (v_count - 1) else v_each end
           ) order by i)
      into v_parcels
      from generate_series(1, v_count) i;
  end if;

  return public.finish_cash_sale(
    p_request_id, p_cash_account_id, p_items, p_expected_total,
    jsonb_build_array(jsonb_build_object(
      'method', p_payment_method, 'amount', v_total, 'received', p_received, 'bank_account_id', p_bank_account_id,
      'card_brand', p_card_brand, 'installments', v_count, 'card_machine_id', p_card_machine_id, 'parcels', v_parcels
    )),
    p_discount, p_client_id
  );
end;
$$;

---------------------------------------------------------------------------
-- 6) CANCELAR A VENDA (com uma ou várias formas)
---------------------------------------------------------------------------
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

  perform public.audit_write(
    company, 'Caixa', 'cancelou venda',
    'Cancelou a venda nº ' || sale.number || ' de R$ ' || public.brl(sale.total)
      || ' do caixa "' || public.audit_account_name(sale.cash_account_id::text) || '" — motivo: ' || left(v_reason, 300),
    sale.id
  );
end;
$$;

---------------------------------------------------------------------------
-- 7) QUEM PODE CHAMAR
---------------------------------------------------------------------------
revoke all on function public.receivables_sale_rules() from public, anon, authenticated;
revoke all on function public.finish_cash_sale(uuid, uuid, jsonb, numeric, jsonb, numeric, uuid) from public, anon;
grant execute on function public.finish_cash_sale(uuid, uuid, jsonb, numeric, jsonb, numeric, uuid) to authenticated;

commit;

notify pgrst, 'reload schema';
