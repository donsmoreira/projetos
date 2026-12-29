-- =========================================================================
-- MAQUININHA NO CARTÃO, CREDIÁRIO SEM CONTA E CONSULTA NA AGENDA
--
--   * NFS-e e Psicologia, cartão de débito e de crédito: escolhe a maquininha
--     e a bandeira. Banco, prazo e taxa vêm do cadastro da máquina, com a
--     mesma regra do Caixa: entra no Contas a Receber já sem a taxa.
--   * Crediário: não pede mais conta bancária. Só gera as contas a receber;
--     a conta é escolhida na hora de receber cada parcela.
--   * Recibo da Psicologia no cartão: sai na hora, pelo valor total.
--   * Agenda: o agendamento pode ser marcado como consulta da Psicologia,
--     mesmo se o cliente ainda não foi cadastrado como paciente.
--
-- Não apaga nem altera contas já cadastradas.
-- Rode DEPOIS de 20270109_consultas_no_caixa.sql.
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.
-- Pode rodar mais de uma vez.
-- =========================================================================
begin;

---------------------------------------------------------------------------
-- 1) CAMPOS NOVOS
---------------------------------------------------------------------------
alter table public.appointments
  add column if not exists is_consultation boolean not null default false;

-- Sem ligação direta com a máquina: nota emitida não pode mudar, nem quando a máquina é excluída
alter table public.service_invoices
  add column if not exists card_machine_id uuid,
  add column if not exists card_brand text check (length(card_brand) <= 40);

alter table public.psych_charges
  add column if not exists card_machine_id uuid references public.card_machines (id) on delete set null,
  add column if not exists card_machine_name text,
  add column if not exists card_brand text,
  add column if not exists fee_rate numeric(5, 2) not null default 0,
  add column if not exists fee_amount numeric(14, 2) not null default 0;

---------------------------------------------------------------------------
-- 2) CONTA DO CARTÃO: a mesma do Caixa (banco, prazo e taxa da maquininha)
---------------------------------------------------------------------------
create or replace function public.card_payment_terms(
  p_machine_id uuid, p_method text, p_brand text, p_installments integer, p_amount numeric
)
returns table (
  machine_id uuid, machine_name text, bank_account_id uuid, profit_center_id uuid,
  first_days integer, fee_rate numeric, fee_amount numeric, net_amount numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  m public.card_machines%rowtype;
begin
  if p_machine_id is null then
    raise exception 'Escolha a maquininha.';
  end if;

  select * into m from public.card_machines c
   where c.id = p_machine_id and c.company_id = public.current_company_id();

  if not found then
    raise exception 'Maquininha não encontrada. Atualize a página.';
  end if;

  if nullif(btrim(coalesce(p_brand, '')), '') is null then
    raise exception 'Escolha a bandeira do cartão.';
  end if;

  machine_id := m.id;
  machine_name := m.name;
  bank_account_id := m.bank_account_id;
  -- Centro inativado depois do cadastro: segue sem centro, em vez de travar
  select d.id into profit_center_id from public.business_dimensions d where d.id = m.profit_center_id and d.active;
  first_days := case when p_method = 'debito' then m.debit_days else m.credit_days end;

  -- Taxa da bandeira; sem ela, a de "todas as bandeiras"; sem nenhuma, 0
  select (r->>'rate')::numeric into fee_rate
    from jsonb_array_elements(m.rates) r
   where r->>'kind' = p_method
     and p_installments between (r->>'from')::integer and (r->>'to')::integer
     and (r->>'brand' is null or r->>'brand' = p_brand)
   order by (r->>'brand' is null)
   limit 1;

  fee_rate := coalesce(fee_rate, 0);
  fee_amount := round(p_amount * fee_rate / 100, 2);
  net_amount := p_amount - fee_amount;
  return next;
end;
$$;

-- Texto da observação da conta a receber
create or replace function public.card_payment_note(p_brand text, p_machine text, p_amount numeric, p_rate numeric, p_fee numeric)
returns text
language sql
stable
set search_path = public
as $$
  select ' ' || p_brand || ' · Maquininha: ' || p_machine
    || case when p_fee > 0 then ' · R$ ' || public.brl(p_amount) || ' menos a taxa de R$ ' || public.brl(p_fee)
         || ' (' || replace(p_rate::text, '.', ',') || '%)' else '' end
$$;

---------------------------------------------------------------------------
-- 3) PSICOLOGIA
---------------------------------------------------------------------------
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
  card record;
  v_card boolean := p_payment->>'method' in ('debito', 'credito');
  v_brand text := nullif(btrim(coalesce(p_payment->>'card_brand', '')), '');
  v_net numeric;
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

  v_net := v_total;

  -- Fora do cartão, tudo vazio
  select null::uuid as machine_id, null::text as machine_name, null::uuid as bank_account_id, null::uuid as profit_center_id,
         0 as first_days, 0::numeric as fee_rate, 0::numeric as fee_amount, 0::numeric as net_amount
    into card;

  if v_card then
    -- Banco, prazo e taxa vêm da maquininha, igual ao Caixa
    select * into card from public.card_payment_terms(
      (p_payment->>'card_machine_id')::uuid, v_method, v_brand, v_count, v_total);
    v_net := card.net_amount;
  elsif v_method in ('dinheiro', 'pix') then
    select * into acc from public.bank_accounts
     where id = (p_payment->>'account_id')::uuid and company_id = p_patient.company_id;

    if not found then
      raise exception 'Escolha a conta ou o caixa que recebe o pagamento.';
    end if;

    if v_method = 'dinheiro' and acc.account_type <> 'caixa' then
      raise exception 'Pagamento em dinheiro entra num caixa: escolha um caixa.';
    end if;

    if v_method = 'pix' and acc.account_type = 'caixa' then
      raise exception 'O Pix entra numa conta bancária: escolha um banco.';
    end if;
  end if;

  if v_net * 100 < v_count then
    raise exception 'Parcelas demais para o valor: cada parcela precisa ter pelo menos R$ 0,01.';
  end if;

  if v_term = 'a_vista' and not public.has_module_permission('contas_receber', 'settle') then
    raise exception 'Você não tem permissão para receber (Contas a Receber, Baixar). Escolha uma forma a prazo.';
  end if;

  v_first_due := coalesce((p_payment->>'first_due')::date, (v_today + interval '1 month')::date);

  if v_term = 'a_vista' then
    v_first_due := v_today;
  elsif v_method = 'crediario' and v_first_due < v_today then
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
    group_id, company_id, patient_id, payment_term, payment_method, payment_account_id, installments, amount, charged_on,
    card_machine_id, card_machine_name, card_brand, fee_rate, fee_amount
  ) values (
    v_group, p_patient.company_id, p_patient.id, v_term, v_method,
    case when v_card then card.bank_account_id else acc.id end, v_count, v_total, v_today,
    card.machine_id, card.machine_name,
    case when v_card then v_brand end,
    card.fee_rate, card.fee_amount
  );

  -- Os centavos que sobram da divisão ficam na 1ª parcela (igual à NFS-e)
  v_each := trunc(v_net / v_count, 2);

  for i in 1..v_count loop
    v_value := case when i = 1 then v_net - v_each * (v_count - 1) else v_each end;

    insert into public.receivables (
      user_id, company_id, client_id, description, category, management_account_id,
      original_value, interest, penalty, issue_date, due_date, notes, status,
      installment_group_id, installment_index, installment_count, profit_center_id
    ) values (
      auth.uid(), p_patient.company_id, p_patient.client_id,
      p_description || case when v_count > 1 then ' (' || i || '/' || v_count || ')' else '' end,
      p_patient.management_account_path, p_patient.management_account_id,
      v_value, 0, 0, v_today,
      case when v_card then v_today + card.first_days + 30 * (i - 1)
           else (v_first_due + make_interval(months => i - 1))::date end,
      'Forma de pagamento: ' || v_label || case when v_card then public.card_payment_note(v_brand, card.machine_name, v_total, card.fee_rate, card.fee_amount) else '' end,
      'pendente', v_group, i, v_count, card.profit_center_id
    )
    returning id into v_id;

    if i = 1 then
      v_root := v_id;
    end if;

    -- Cartão fica a receber da maquininha; dinheiro e Pix já entraram
    if v_method in ('dinheiro', 'pix') then
      perform public.settle_receivable_row(v_id, acc, v_today, v_value, v_label, false, null);
    end if;
  end loop;

  return v_root;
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
  sale_number integer,
  -- taxa da maquininha; preenchido = o cartão passou numa maquininha
  card_fee numeric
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
           case when g.card_machine_name is not null then g.fee_amount end as card_fee,
           -- Cartão: um recibo só, do total, no dia da cobrança (o paciente já pagou)
           case when g.payment_method = 'credito' or g.card_machine_name is not null then case when x.id = t.root_id then g.amount end
                when x.status = 'recebido' then x.received_value end as receipt_amount,
           case when g.payment_method = 'credito' or g.card_machine_name is not null then case when x.id = t.root_id then g.charged_on end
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
         x.installment_index, x.installment_count, x.receipt_amount, x.receipt_on, n.number, null::integer, x.card_fee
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
         n.number, v.number, null::numeric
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
    raise exception '%', case when ch.payment_method = 'credito' or ch.card_fee is not null
      then 'No cartão o recibo é um só, na 1ª parcela.'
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
      when ch.sale_number is not null or ch.card_fee is not null or ch.payment_method in ('crediario', 'credito') or exists (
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
    'partial', ch.payment_method is distinct from 'credito' and ch.card_fee is null and (
      exists (select 1 from public.receivables where id = p_receivable_id and partial_of is not null)
      or exists (select 1 from public.receivables where partial_of = p_receivable_id)),
    'professional', (
      select jsonb_build_object('name', x.name, 'crp', x.crp, 'document', x.document)
        from public.psych_list_professionals() x where x.user_id = p.psychologist_id)
  );
end;
$$;

---------------------------------------------------------------------------
-- 4) NFS-e
---------------------------------------------------------------------------
create or replace function public.service_invoice_check_payment()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_type text;
begin
  -- Nota já emitida (ou em envio) não muda; a de venda usa o pagamento da venda
  if new.sale_id is not null then
    new.card_machine_id := null;
    new.card_brand := null;
  elsif new.status in ('rascunho', 'rejeitada') then
    if new.payment_method in ('debito', 'credito') then
      -- O banco é o da maquininha
      new.payment_account_id := null;
      new.first_due_date := null;

      if new.card_machine_id is not null then
        select bank_account_id into new.payment_account_id
          from public.card_machines
         where id = new.card_machine_id and company_id = new.company_id;

        if not found then
          raise exception 'Maquininha não encontrada. Atualize a página.';
        end if;
      end if;
    else
      new.card_machine_id := null;
      new.card_brand := null;

      -- Crediário só gera as contas a receber: a conta é escolhida na baixa
      if new.payment_method = 'crediario' then
        new.payment_account_id := null;
      end if;
    end if;
  end if;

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
      raise exception 'Pix e cartão entram numa conta bancária: escolha um banco.';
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

-- Máquina excluída: sai dos rascunhos; com nota em envio, espera
create or replace function public.card_machine_release_invoices()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- A empresa inteira está sendo excluída
  if not exists (select 1 from public.companies where id = old.company_id) then
    return old;
  end if;

  if exists (select 1 from public.service_invoices where card_machine_id = old.id and status = 'processando') then
    raise exception 'Há uma nota de serviço em envio com esta maquininha. Espere a resposta do portal e tente de novo.';
  end if;

  update public.service_invoices set card_machine_id = null
   where card_machine_id = old.id and status in ('rascunho', 'rejeitada');

  return old;
end;
$$;

revoke all on function public.card_machine_release_invoices() from public, anon, authenticated;

drop trigger if exists card_machines_release_invoices on public.card_machines;
create trigger card_machines_release_invoices
  before delete on public.card_machines
  for each row execute function public.card_machine_release_invoices();

create or replace function public.service_invoice_payment_plan(p_invoice_id uuid)
returns table (installment integer, due_date date, value numeric, received boolean)
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  inv public.service_invoices%rowtype;
  v_total numeric;
  v_count integer;
  v_each numeric;
  v_first numeric;
  v_first_due date;
  i integer;
  card record;
begin
  select * into inv from public.service_invoices where id = p_invoice_id;

  if not found then
    raise exception 'Nota não encontrada.';
  end if;

  v_total := round(inv.net_amount, 2);

  -- Cartão: a maquininha repassa já sem a taxa, nos prazos do cadastro dela
  if inv.payment_method in ('debito', 'credito') then
    select * into card from public.card_payment_terms(
      inv.card_machine_id, inv.payment_method, inv.card_brand, inv.installments, v_total);
    v_each := trunc(card.net_amount / inv.installments, 2);

    for i in 1..inv.installments loop
      installment := i;
      due_date := inv.issue_date + card.first_days + 30 * (i - 1);
      value := case when i = 1 then card.net_amount - v_each * (inv.installments - 1) else v_each end;
      received := false;
      return next;
    end loop;

    return;
  end if;

  if inv.payment_term = 'a_vista' then
    installment := 1; due_date := inv.issue_date; value := v_total; received := true;
    return next;
    return;
  end if;

  v_count := greatest(inv.installments, 1);
  v_each := trunc(v_total / v_count, 2);
  v_first := v_total - v_each * (v_count - 1);
  v_first_due := coalesce(inv.first_due_date, (inv.issue_date + interval '1 month')::date);

  for i in 1..v_count loop
    installment := i;
    due_date := (v_first_due + make_interval(months => i - 1))::date;
    value := case when i = 1 then v_first else v_each end;
    received := false;
    return next;
  end loop;
end;
$$;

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
  card record;
  v_card boolean := false;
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

  -- Nota de venda do Caixa: o dinheiro já foi lançado pela venda
  if inv.sale_id is not null then
    return 0;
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

  -- Fora do cartão, tudo vazio
  select null::uuid as machine_id, null::text as machine_name, null::uuid as bank_account_id, null::uuid as profit_center_id,
         0 as first_days, 0::numeric as fee_rate, 0::numeric as fee_amount, 0::numeric as net_amount
    into card;

  if inv.payment_method in ('debito', 'credito') then
    v_card := true;
    select * into card from public.card_payment_terms(
      inv.card_machine_id, inv.payment_method, inv.card_brand, inv.installments, round(inv.net_amount, 2));

    if card.net_amount * 100 < inv.installments then
      raise exception 'Parcelas demais para o valor da nota: cada parcela precisa ter pelo menos R$ 0,01.';
    end if;
  elsif inv.payment_method in ('dinheiro', 'pix') then
    select * into acc
      from public.bank_accounts
     where id = inv.payment_account_id and company_id = company;

    if not found then
      raise exception 'Escolha na nota a conta ou o caixa que recebe o pagamento.';
    end if;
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
      installment_group_id, installment_index, installment_count, service_invoice_id, profit_center_id
    ) values (
      auth.uid(), company, inv.client_id, v_description, svc.category, svc.management_account_id,
      p.value, 0, 0, inv.issue_date, p.due_date,
      'Forma de pagamento: ' || v_method || case when v_card then public.card_payment_note(inv.card_brand, card.machine_name, round(inv.net_amount, 2), card.fee_rate, card.fee_amount) else '' end,
      'pendente', v_group, p.installment, inv.installments, inv.id, card.profit_center_id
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

---------------------------------------------------------------------------
-- 5) QUEM PODE CHAMAR AS FUNÇÕES
---------------------------------------------------------------------------
revoke all on function public.psych_post_charge(public.psych_patients, text, numeric, jsonb) from public, anon, authenticated;

do $$
declare
  f text;
begin
  foreach f in array array[
    'card_payment_terms(uuid, text, text, integer, numeric)',
    'card_payment_note(text, text, numeric, numeric, numeric)',
    'psych_list_charges(uuid)',
    'psych_issue_receipt(uuid)',
    'service_invoice_payment_plan(uuid)',
    'service_invoice_post_receivables(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;
