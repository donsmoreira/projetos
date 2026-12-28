-- =========================================================================
-- CAIXA (PDV): vendas de serviços
--
--   Dinheiro   -> entra na gaveta do caixa (conta a receber já recebida)
--   Pix        -> entra na conta bancária escolhida (já recebida)
--   Débito     -> conta a receber da maquininha, 1 parcela
--   Crédito    -> contas a receber da maquininha, uma por parcela
--   Crediário  -> contas a receber do cliente, uma por mês
--
-- * Toda venda exige o caixa ABERTO e fica ligada ao turno.
-- * Cartão: a conta a receber entra pelo valor LÍQUIDO (já sem a taxa da
--   maquininha). O valor cheio e a taxa ficam gravados na venda.
-- * Preços vêm do cadastro de serviços (o banco confere o total da tela).
-- * Venda não se exclui: se cancela, e o financeiro dela é desfeito.
--
-- Rode DEPOIS de 20261219_centros_no_cartao.sql.
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.
-- Pode rodar mais de uma vez sem problema.
-- =========================================================================

---------------------------------------------------------------------------
-- 1) TAXA E PRAZO DA MAQUININHA (uma configuração por empresa)
---------------------------------------------------------------------------
create table if not exists public.card_machine_settings (
  company_id uuid primary key default public.current_company_id()
    references public.companies (id) on delete cascade,
  debit_rate numeric(5, 2) not null default 0 check (debit_rate >= 0 and debit_rate < 100),
  debit_days integer not null default 1 check (debit_days between 0 and 90),
  credit_rate numeric(5, 2) not null default 0 check (credit_rate >= 0 and credit_rate < 100),
  credit_installment_rate numeric(5, 2) not null default 0
    check (credit_installment_rate >= 0 and credit_installment_rate < 100),
  credit_days integer not null default 30 check (credit_days between 0 and 90),
  updated_at timestamptz not null default now()
);

alter table public.card_machine_settings enable row level security;
revoke all on public.card_machine_settings from public, anon;
grant select, insert, update, delete on public.card_machine_settings to authenticated;
grant all on public.card_machine_settings to service_role;

drop policy if exists card_machine_settings_select on public.card_machine_settings;
create policy card_machine_settings_select on public.card_machine_settings
  for select to authenticated
  using (company_id = (select public.current_company_id()));

drop policy if exists card_machine_settings_insert on public.card_machine_settings;
create policy card_machine_settings_insert on public.card_machine_settings
  for insert to authenticated
  with check (company_id = (select public.current_company_id()) and public.has_module_permission('caixa', 'update'));

drop policy if exists card_machine_settings_update on public.card_machine_settings;
create policy card_machine_settings_update on public.card_machine_settings
  for update to authenticated
  using (company_id = (select public.current_company_id()) and public.has_module_permission('caixa', 'update'))
  with check (company_id = (select public.current_company_id()) and public.has_module_permission('caixa', 'update'));

---------------------------------------------------------------------------
-- 2) VENDAS E ITENS (só as funções abaixo gravam)
---------------------------------------------------------------------------
create table if not exists public.cash_sales (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  user_id uuid,
  number integer not null,
  -- código da tentativa: clicar duas vezes não cria duas vendas
  request_id uuid not null,

  cash_session_id uuid not null references public.cash_sessions (id),
  cash_account_id uuid not null references public.bank_accounts (id),

  client_id uuid references public.clients (id) on delete set null,
  client_name text,

  status text not null default 'finalizada' check (status in ('finalizada', 'cancelada')),
  payment_method text not null
    check (payment_method in ('dinheiro', 'pix', 'debito', 'credito', 'crediario')),
  card_brand text,
  installments integer not null default 1 check (installments between 1 and 60),
  first_due_date date,
  bank_account_id uuid references public.bank_accounts (id) on delete set null,

  subtotal numeric(14, 2) not null check (subtotal > 0),
  discount numeric(14, 2) not null default 0 check (discount >= 0),
  total numeric(14, 2) not null check (total > 0),
  received_amount numeric(14, 2),
  change_amount numeric(14, 2) not null default 0,
  fee_rate numeric(5, 2) not null default 0,
  fee_amount numeric(14, 2) not null default 0,
  net_amount numeric(14, 2) not null,

  created_at timestamptz not null default now(),
  canceled_at timestamptz,
  canceled_by uuid,
  cancel_reason text,

  constraint cash_sales_total_sum_check check (total = subtotal - discount),
  constraint cash_sales_net_sum_check check (net_amount = total - fee_amount and net_amount > 0),
  constraint cash_sales_brand_check check (payment_method <> 'credito' or card_brand is not null)
);

create unique index if not exists cash_sales_number_uidx on public.cash_sales (company_id, number);
create unique index if not exists cash_sales_request_uidx on public.cash_sales (company_id, request_id);
create index if not exists cash_sales_session_idx on public.cash_sales (cash_session_id);
create index if not exists cash_sales_account_date_idx on public.cash_sales (cash_account_id, created_at desc);

create table if not exists public.cash_sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.cash_sales (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  position integer not null,
  service_id uuid references public.services (id),
  service_code text not null,
  description text not null,
  quantity integer not null check (quantity between 1 and 9999),
  unit_price numeric(14, 2) not null check (unit_price > 0),
  total numeric(14, 2) not null check (total > 0),
  management_account_id uuid references public.management_accounts (id) on delete set null,
  category text
);

create index if not exists cash_sale_items_sale_idx on public.cash_sale_items (sale_id);
create index if not exists cash_sale_items_service_idx on public.cash_sale_items (service_id);

alter table public.cash_sales enable row level security;
alter table public.cash_sale_items enable row level security;
revoke all on public.cash_sales from public, anon, authenticated;
revoke all on public.cash_sale_items from public, anon, authenticated;
grant select on public.cash_sales to authenticated;
grant select on public.cash_sale_items to authenticated;
grant all on public.cash_sales to service_role;
grant all on public.cash_sale_items to service_role;

drop policy if exists cash_sales_select on public.cash_sales;
create policy cash_sales_select on public.cash_sales
  for select to authenticated
  using (company_id = (select public.current_company_id()));

drop policy if exists cash_sale_items_select on public.cash_sale_items;
create policy cash_sale_items_select on public.cash_sale_items
  for select to authenticated
  using (company_id = (select public.current_company_id()));

---------------------------------------------------------------------------
-- 3) CONTAS A RECEBER LIGADAS À VENDA
--    Só conta de venda pode ficar sem cliente ("Consumidor final").
---------------------------------------------------------------------------
alter table public.receivables
  add column if not exists sale_id uuid references public.cash_sales (id) on delete cascade;

create index if not exists receivables_sale_idx on public.receivables (sale_id) where sale_id is not null;

alter table public.receivables alter column client_id drop not null;

alter table public.receivables drop constraint if exists receivables_client_or_sale_check;
alter table public.receivables add constraint receivables_client_or_sale_check
  check (client_id is not null or sale_id is not null);

-- Baixa parcial: o restante também leva a venda (o resto da função não mudou)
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

-- Conta de venda não se mexe por fora: valor, cliente, exclusão e estorno do
-- que entrou na hora são pelo cancelamento da venda.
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
begin
  if tg_op = 'INSERT' then
    if new.sale_id is not null and v_direct then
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

  if v_direct and new.sale_id is distinct from old.sale_id then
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

    if new.status = 'pendente' and old.status = 'recebido'
       and sale.status = 'finalizada' and sale.payment_method in ('dinheiro', 'pix') then
      raise exception 'Este recebimento é da venda nº %. Para desfazer, cancele a venda na tela Caixa.', sale.number;
    end if;

    if new.status = 'renegociada' and sale.payment_method <> 'crediario' then
      raise exception 'Recebimento de cartão não pode ser renegociado: quem paga é a maquininha (venda nº %).', sale.number;
    end if;
  end if;

  return new;
end;
$$;

-- O nome vem depois de "receivables_copy_document", para já achar a venda herdada
drop trigger if exists receivables_sale_rules on public.receivables;
create trigger receivables_sale_rules
  before insert or update or delete on public.receivables
  for each row execute function public.receivables_sale_rules();

---------------------------------------------------------------------------
-- 4) FINALIZAR A VENDA (tudo ou nada)
--    p_items: [{"service_id": "...", "quantity": 2}, ...]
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
  p_first_due date default null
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
  item jsonb;
  v_sale uuid;
  v_number integer;
  v_position integer := 0;
  v_quantity integer;
  v_subtotal numeric(14, 2) := 0;
  v_discount numeric(14, 2) := round(coalesce(p_discount, 0), 2);
  v_total numeric(14, 2);
  v_received numeric(14, 2);
  v_change numeric(14, 2) := 0;
  v_rate numeric(5, 2) := 0;
  v_fee numeric(14, 2) := 0;
  v_net numeric(14, 2);
  v_count integer := coalesce(p_installments, 1);
  v_brand text := nullif(btrim(coalesce(p_card_brand, '')), '');
  v_today date := public.today_br();
  v_account uuid;
  v_category text;
  v_each numeric(14, 2);
  v_value numeric(14, 2);
  v_due date;
  v_group uuid := gen_random_uuid();
  v_label text;
  v_method text;
  v_receivable uuid;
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

  -- Cliente (obrigatório só no crediário)
  if p_client_id is not null then
    select * into client from public.clients where id = p_client_id and company_id = company;

    if not found then
      raise exception 'Cliente não encontrado nesta empresa.';
    end if;
  end if;

  -- Forma de pagamento
  if p_payment_method is null or p_payment_method not in ('dinheiro', 'pix', 'debito', 'credito', 'crediario') then
    raise exception 'Escolha a forma de pagamento.';
  end if;

  if p_payment_method not in ('credito', 'crediario') then
    v_count := 1;
  elsif p_payment_method = 'credito' and v_count not between 1 and 24 then
    raise exception 'No cartão de crédito, escolha de 1 a 24 parcelas.';
  elsif p_payment_method = 'crediario' and v_count not between 1 and 60 then
    raise exception 'No crediário, escolha de 1 a 60 parcelas.';
  end if;

  if p_payment_method = 'credito' and v_brand is null then
    raise exception 'Escolha a bandeira do cartão.';
  end if;

  if p_payment_method = 'crediario' then
    if p_client_id is null then
      raise exception 'No crediário, escolha o cliente da venda.';
    end if;

    if p_first_due is null then
      raise exception 'Informe a data do primeiro vencimento.';
    end if;

    if p_first_due < v_today then
      raise exception 'O primeiro vencimento não pode ser antes de hoje.';
    end if;
  end if;

  if p_payment_method = 'pix' then
    select * into bank from public.bank_accounts where id = p_bank_account_id and company_id = company;

    if not found or bank.account_type <> 'banco' then
      raise exception 'Escolha a conta bancária que recebe o Pix.';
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

  -- Dinheiro: valor recebido e troco
  if p_payment_method = 'dinheiro' then
    v_received := round(coalesce(p_received, 0), 2);

    if v_received < v_total then
      raise exception 'O valor recebido (R$ %) é menor que o total (R$ %).', public.brl(v_received), public.brl(v_total);
    end if;

    v_change := v_received - v_total;
  end if;

  -- Cartão: taxa e prazo da maquininha
  select * into cfg from public.card_machine_settings where company_id = company;

  if p_payment_method = 'debito' then
    v_rate := coalesce(cfg.debit_rate, 0);
  elsif p_payment_method = 'credito' then
    v_rate := case when v_count > 1 then coalesce(cfg.credit_installment_rate, 0) else coalesce(cfg.credit_rate, 0) end;
  end if;

  v_fee := round(v_total * v_rate / 100, 2);
  v_net := v_total - v_fee;

  if round(v_net * 100) < v_count then
    raise exception 'Parcelas demais para o valor da venda: cada parcela precisa ter pelo menos R$ 0,01.';
  end if;

  -- Grava a venda
  select coalesce(max(number), 0) + 1 into v_number from public.cash_sales where company_id = company;

  insert into public.cash_sales (
    company_id, user_id, number, request_id, cash_session_id, cash_account_id,
    client_id, client_name, payment_method, card_brand, installments, first_due_date, bank_account_id,
    subtotal, discount, total, received_amount, change_amount, fee_rate, fee_amount, net_amount
  ) values (
    company, auth.uid(), v_number, p_request_id, turn.id, cash.id,
    p_client_id, client.name, p_payment_method,
    case when p_payment_method = 'credito' then v_brand end,
    v_count,
    case when p_payment_method = 'crediario' then p_first_due end,
    case when p_payment_method = 'pix' then bank.id end,
    v_subtotal, v_discount, v_total, v_received, v_change, v_rate, v_fee, v_net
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

  -- Conta gerencial da conta a receber: a de maior valor na venda
  -- (os relatórios abrem a venda pelos itens quando há mais de uma)
  select i.management_account_id, max(i.category)
    into v_account, v_category
    from public.cash_sale_items i
   where i.sale_id = v_sale
   group by i.management_account_id
   order by sum(i.total) desc, (i.management_account_id is null), min(i.position)
   limit 1;

  v_method := case p_payment_method
    when 'dinheiro' then 'Dinheiro'
    when 'pix' then 'Pix'
    when 'debito' then 'Cartão de débito'
    when 'credito' then 'Cartão de crédito ' || v_brand
    when 'crediario' then 'Crediário'
  end;

  v_label := 'Venda nº ' || v_number || ' - ' || v_method;

  -- Contas a receber: os centavos que sobram ficam na 1ª parcela
  v_each := trunc(v_net / v_count, 2);

  for i in 1..v_count loop
    v_value := case when i = 1 then v_net - v_each * (v_count - 1) else v_each end;
    v_due := case p_payment_method
      when 'debito' then v_today + coalesce(cfg.debit_days, 1)
      when 'credito' then v_today + coalesce(cfg.credit_days, 30) + 30 * (i - 1)
      when 'crediario' then (p_first_due + make_interval(months => i - 1))::date
      else v_today
    end;

    insert into public.receivables (
      user_id, company_id, client_id, sale_id, description, document_number, category, management_account_id,
      original_value, interest, penalty, issue_date, due_date, notes, status,
      installment_group_id, installment_index, installment_count
    ) values (
      auth.uid(), company, p_client_id, v_sale,
      v_label || case when v_count > 1 then ' (' || i || '/' || v_count || ')' else '' end,
      'VENDA-' || v_number, v_category, v_account,
      v_value, 0, 0, v_today, v_due,
      case when v_fee > 0
        then 'Venda de R$ ' || public.brl(v_total) || ' menos a taxa da maquininha de R$ ' || public.brl(v_fee)
             || ' (' || replace(v_rate::text, '.', ',') || '%)'
      end,
      'pendente', v_group, i, v_count
    )
    returning id into v_receivable;

    if p_payment_method = 'dinheiro' then
      perform public.settle_receivable_row(v_receivable, cash, v_today, v_value, 'Dinheiro', false, null);
    elsif p_payment_method = 'pix' then
      perform public.settle_receivable_row(v_receivable, bank, v_today, v_value, 'Pix', false, null);
    end if;
  end loop;

  perform public.audit_write(
    company, 'Caixa', 'vendeu',
    'Fez a venda nº ' || v_number || ' de R$ ' || public.brl(v_total) || ' no caixa "' || cash.name || '" ('
      || v_method || case when v_count > 1 then ' em ' || v_count || 'x' else '' end || ')'
      || case when p_client_id is not null then ' para ' || client.name else '' end
      || case when v_discount > 0 then ', com desconto de R$ ' || public.brl(v_discount) else '' end,
    v_sale
  );

  return v_sale;
end;
$$;

---------------------------------------------------------------------------
-- 5) CANCELAR A VENDA
--    Turno aberto: quem pode excluir no Caixa. Turno já fechado: só o
--    administrador (e venda em dinheiro exige reabrir o fechamento).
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
    if sale.payment_method = 'dinheiro' then
      raise exception 'A venda nº % entrou num caixa já fechado. Peça ao administrador para reabrir o fechamento antes de cancelar.', sale.number;
    end if;

    if not public.is_company_admin(company) then
      raise exception 'O caixa da venda nº % já foi fechado. Só o administrador pode cancelar.', sale.number;
    end if;
  end if;

  perform 1 from public.receivables where sale_id = sale.id order by id for update;

  if sale.payment_method not in ('dinheiro', 'pix') and exists (
    select 1 from public.receivables where sale_id = sale.id and status <> 'pendente'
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
-- 6) SERVIÇO USADO EM VENDA NÃO SE EXCLUI (inative)
---------------------------------------------------------------------------
create or replace function public.service_block_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.companies where id = old.company_id) then
    if exists (select 1 from public.service_invoices where service_id = old.id) then
      raise exception 'O serviço "%" já foi usado em nota de serviço e não pode ser excluído. Use "Inativar".', old.description;
    end if;

    if exists (select 1 from public.cash_sale_items where service_id = old.id) then
      raise exception 'O serviço "%" já foi usado em venda do Caixa e não pode ser excluído. Use "Inativar".', old.description;
    end if;
  end if;

  return old;
end;
$$;

---------------------------------------------------------------------------
-- 7) QUEM PODE CHAMAR
---------------------------------------------------------------------------
revoke all on function public.receivables_sale_rules() from public, anon, authenticated;

revoke all on function public.create_cash_sale(uuid, uuid, jsonb, numeric, text, numeric, uuid, numeric, uuid, text, integer, date)
  from public, anon;
grant execute on function public.create_cash_sale(uuid, uuid, jsonb, numeric, text, numeric, uuid, numeric, uuid, text, integer, date)
  to authenticated;

revoke all on function public.cancel_cash_sale(uuid, text) from public, anon;
grant execute on function public.cancel_cash_sale(uuid, text) to authenticated;

notify pgrst, 'reload schema';
