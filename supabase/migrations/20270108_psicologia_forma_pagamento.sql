-- =========================================================================
-- PSICOLOGIA: forma de pagamento igual à da NFS-e
--
--   À vista:  dinheiro (caixa), Pix / depósito ou cartão de débito (banco)
--             -> conta a receber já RECEBIDA na conta ou no caixa escolhido.
--   A prazo:  crediário (1 a 60) ou cartão de crédito (1 a 24)
--             -> uma conta a receber PENDENTE por parcela.
--
--   * Vale para a sessão, a cobrança do mês e o pacote.
--   * Recibo: no à vista e no crediário, um por recebimento. No cartão de
--     crédito, um só, do valor total: o paciente já pagou, e as parcelas são
--     os repasses da maquininha.
--   * Cancelar a cobrança desfaz todas as parcelas juntas. O Contas a Receber
--     não deixa excluir só uma parcela, nem a conta de um pacote.
--
-- Não apaga nem altera contas já cadastradas.
-- Rode DEPOIS de 20270107_recibo_apos_estorno.sql.
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.
-- Pode rodar mais de uma vez.
-- =========================================================================
begin;

---------------------------------------------------------------------------
-- 1) COBRANÇA: a forma de pagamento escolhida (uma linha por cobrança; as
--    parcelas são as contas a receber do mesmo grupo)
---------------------------------------------------------------------------
create table if not exists public.psych_charges (
  group_id uuid primary key,
  company_id uuid not null references public.companies (id) on delete cascade,
  patient_id uuid not null references public.psych_patients (id) on delete cascade,
  payment_term text not null,
  payment_method text not null,
  payment_account_id uuid references public.bank_accounts (id) on delete set null,
  installments integer not null,
  amount numeric(14, 2) not null check (amount > 0),
  charged_on date not null,
  created_at timestamptz not null default now(),
  constraint psych_charges_payment_check check (
    (payment_term = 'a_vista' and payment_method in ('dinheiro', 'pix', 'debito') and installments = 1)
    or (payment_term = 'a_prazo' and payment_method = 'crediario' and installments between 1 and 60)
    or (payment_term = 'a_prazo' and payment_method = 'credito' and installments between 1 and 24)
  )
);

create index if not exists psych_charges_patient_idx on public.psych_charges (patient_id);

alter table public.psych_charges enable row level security;
revoke all on public.psych_charges from public, anon, authenticated;
grant select on public.psych_charges to authenticated;

drop policy if exists psych_charges_select on public.psych_charges;
create policy psych_charges_select on public.psych_charges
  for select to authenticated
  using (company_id = (select public.current_company_id()) and (select public.has_module_permission('psicologia', 'view')));

---------------------------------------------------------------------------
-- 2) LANÇAR A COBRANÇA no Contas a Receber (devolve a 1ª parcela)
--    p_payment: {"term","method","account_id","installments","first_due"}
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
  v_id uuid;
  v_root uuid;
  i integer;
begin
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

revoke all on function public.psych_post_charge(public.psych_patients, text, numeric, jsonb) from public, anon, authenticated;

---------------------------------------------------------------------------
-- 3) SESSÃO, MÊS E PACOTE passam a receber a forma de pagamento
---------------------------------------------------------------------------
drop function if exists public.psych_save_session(uuid, uuid, date, time, integer, text, text, text, numeric, uuid, date, text);
drop function if exists public.psych_charge_sessions(uuid, uuid[], date);
drop function if exists public.psych_sell_package(uuid, integer, numeric, date);
drop function if exists public.psych_create_receivable(public.psych_patients, text, numeric, date);

create or replace function public.psych_save_session(
  p_patient_id uuid,
  p_appointment_id uuid,
  p_date date,
  p_start time,
  p_minutes integer,
  p_attendance text,
  p_modality text,
  p_billing text,
  p_amount numeric,
  p_package_id uuid,
  p_payment jsonb,
  p_note text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.psych_patients%rowtype;
  a public.appointments%rowtype;
  k public.psych_packages%rowtype;
  v_session uuid;
  v_receivable uuid;
  v_new_receivable boolean := false;
  v_amount numeric := case when p_billing in ('sessao', 'mes') then round(coalesce(p_amount, 0), 2) else 0 end;
begin
  p := public.psych_get_patient(p_patient_id, 'create');

  if p_date is null or p_date > public.today_br() then
    raise exception 'Informe a data da sessão, até hoje.';
  end if;

  if p_billing in ('sessao', 'mes') and v_amount <= 0 then
    raise exception 'Informe o valor da sessão, ou escolha "Não cobrar".';
  end if;

  if nullif(btrim(p_note), '') is not null and p.psychologist_id is distinct from auth.uid() then
    raise exception 'Só o psicólogo responsável escreve a anotação da sessão.';
  end if;

  if p_appointment_id is not null then
    select * into a from public.appointments
     where id = p_appointment_id and company_id = p.company_id
     for update;

    if not found or a.client_id is distinct from p.client_id then
      raise exception 'O agendamento não é deste paciente.';
    end if;

    if a.status = 'cancelado' then
      raise exception 'Este agendamento está cancelado.';
    end if;

    if exists (select 1 from public.psych_sessions where appointment_id = a.id) then
      raise exception 'A sessão deste agendamento já foi registrada.';
    end if;

    -- Concluído pela Agenda, já com a conta criada: aproveita, para não cobrar duas vezes
    if a.receivable_id is not null then
      if p_billing <> 'sessao' then
        raise exception 'Este agendamento já tem uma conta a receber. Escolha "Cobrar esta sessão" ou exclua a conta antes.';
      end if;

      v_receivable := a.receivable_id;
      select original_value into v_amount from public.receivables where id = v_receivable;
    end if;
  end if;

  if p_billing = 'pacote' then
    select * into k from public.psych_packages
     where id = p_package_id and patient_id = p.id
     for update;

    if not found then
      raise exception 'Escolha o pacote deste paciente.';
    end if;

    if (select count(*) from public.psych_sessions where package_id = k.id) >= k.sessions_total then
      raise exception 'Este pacote já foi todo usado.';
    end if;
  end if;

  if p_billing = 'sessao' and v_receivable is null then
    v_receivable := public.psych_post_charge(
      p, 'Atendimento de ' || to_char(p_date, 'DD/MM/YYYY'), v_amount, p_payment);
    v_new_receivable := true;
  end if;

  insert into public.psych_sessions (
    company_id, patient_id, appointment_id, session_date, start_time, minutes,
    attendance, modality, billing, amount, receivable_id, package_id, created_by
  ) values (
    p.company_id, p.id, p_appointment_id, p_date, p_start, p_minutes,
    p_attendance, p_modality, p_billing, v_amount, v_receivable,
    case when p_billing = 'pacote' then k.id end, auth.uid()
  )
  returning id into v_session;

  if nullif(btrim(p_note), '') is not null then
    insert into public.psych_session_notes (session_id, patient_id, content)
    values (v_session, p.id, btrim(p_note));
  end if;

  if a.id is not null and a.status <> 'concluido' then
    update public.appointments
       set status = case when p_attendance = 'falta' then 'faltou' else 'concluido' end,
           completed_at = case when p_attendance = 'falta' then completed_at else now() end,
           receivable_id = case when v_new_receivable then v_receivable else receivable_id end,
           updated_at = now()
     where id = a.id;
  end if;

  return v_session;
end;
$$;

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
     and billing in ('sessao', 'mes') and receivable_id is null and amount > 0;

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

create or replace function public.psych_sell_package(p_patient_id uuid, p_sessions integer, p_amount numeric, p_payment jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.psych_patients%rowtype;
  v_id uuid;
begin
  p := public.psych_get_patient(p_patient_id, 'create');

  if coalesce(p_sessions, 0) not between 1 and 200 then
    raise exception 'Informe a quantidade de sessões, de 1 a 200.';
  end if;

  if coalesce(round(p_amount, 2), 0) <= 0 then
    raise exception 'Informe o valor do pacote.';
  end if;

  insert into public.psych_packages (company_id, patient_id, sessions_total, amount, sold_on, receivable_id, created_by)
  values (p.company_id, p.id, p_sessions, round(p_amount, 2), public.today_br(),
          public.psych_post_charge(p, 'Pacote de ' || p_sessions || case when p_sessions = 1 then ' atendimento' else ' atendimentos' end, p_amount, p_payment), auth.uid())
  returning id into v_id;

  return v_id;
end;
$$;

---------------------------------------------------------------------------
-- 4) DESFAZER: todas as parcelas da cobrança, ou nenhuma
---------------------------------------------------------------------------
create or replace function public.psych_drop_receivable(p_receivable_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_group uuid;
  v_ids uuid[];
begin
  select installment_group_id into v_group from public.receivables where id = p_receivable_id;

  if not found then
    return;
  end if;

  -- Trava todas as parcelas (e o restante de baixa parcial) antes de conferir
  perform 1 from public.receivables
    where id = p_receivable_id or installment_group_id = v_group order by id for update;

  if exists (select 1 from public.receivables
              where (id = p_receivable_id or installment_group_id = v_group) and status = 'recebido') then
    raise exception 'Esta cobrança já foi recebida. Estorne o recebimento em Contas a Receber antes.';
  end if;

  if exists (select 1 from public.receivables
              where (id = p_receivable_id or installment_group_id = v_group) and status <> 'pendente') then
    raise exception 'Esta cobrança foi renegociada. Desfaça a renegociação em Contas a Receber antes.';
  end if;

  select array_agg(id) into v_ids from public.receivables
   where id = p_receivable_id or installment_group_id = v_group;

  update public.psych_sessions set receivable_id = null where receivable_id = any (v_ids);
  delete from public.receivables where id = any (v_ids);
  delete from public.psych_charges where group_id = v_group;
end;
$$;

revoke all on function public.psych_drop_receivable(uuid) from public, anon, authenticated;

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

  if exists (select 1 from public.psych_sessions where package_id = k.id) then
    raise exception 'Este pacote já tem sessão usada e não pode ser excluído.';
  end if;

  -- Sai o pacote primeiro: a trava do Contas a Receber protege cobrança em uso
  delete from public.psych_packages where id = k.id;
  perform public.psych_drop_receivable(k.receivable_id);
end;
$$;

-- No Contas a Receber não se exclui só uma parcela, nem a conta de um pacote
create or replace function public.receivables_block_psych()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Restante de baixa parcial (some no estorno) e empresa sendo apagada: segue
  if old.partial_of is not null or not exists (select 1 from public.companies where id = old.company_id) then
    return old;
  end if;

  if exists (
    select 1 from public.psych_packages k join public.receivables r on r.id = k.receivable_id
     where r.id = old.id or r.installment_group_id = old.installment_group_id
  ) then
    raise exception 'Esta conta é de um pacote de sessões. Exclua o pacote na página do paciente, em Psicologia.';
  end if;

  if old.installment_count > 1 and exists (
    select 1 from public.psych_sessions s join public.receivables r on r.id = s.receivable_id
     where r.installment_group_id = old.installment_group_id
  ) then
    raise exception 'Esta parcela é de uma cobrança da Psicologia. Cancele a cobrança em Psicologia > Cobrança e recibos.';
  end if;

  return old;
end;
$$;

revoke all on function public.receivables_block_psych() from public, anon, authenticated;

drop trigger if exists receivables_block_psych on public.receivables;
create trigger receivables_block_psych
  before delete on public.receivables
  for each row execute function public.receivables_block_psych();

-- Saiu a última conta da cobrança: sai também o registro da forma de pagamento
create or replace function public.receivables_clean_psych()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.psych_charges g
   where g.group_id = old.installment_group_id
     and not exists (select 1 from public.receivables where installment_group_id = g.group_id);
  return null;
end;
$$;

revoke all on function public.receivables_clean_psych() from public, anon, authenticated;

drop trigger if exists receivables_clean_psych on public.receivables;
create trigger receivables_clean_psych
  after delete on public.receivables
  for each row when (old.installment_group_id is not null)
  execute function public.receivables_clean_psych();

---------------------------------------------------------------------------
-- 5) COBRANÇAS (todas as parcelas) E RECIBO
---------------------------------------------------------------------------
drop function if exists public.psych_list_charges(uuid);

create function public.psych_list_charges(p_patient_id uuid default null)
returns table (
  receivable_id uuid, root_id uuid, patient_id uuid, client_name text, description text,
  issue_date date, due_date date, total numeric, status text, received_value numeric,
  receipt_date date, is_package boolean, payment_method text, installment integer, installments integer,
  receipt_amount numeric, receipt_on date, receipt_number integer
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
  )
  select x.id, x.root_id, x.patient_id, c.name, x.description, x.issue_date, x.due_date,
         x.original_value + coalesce(x.interest, 0) + coalesce(x.penalty, 0),
         x.status, x.received_value, x.receipt_date, x.is_package, x.charge_method,
         x.installment_index, x.installment_count, x.receipt_amount, x.receipt_on, n.number
    from rows x
    join public.psych_patients p on p.id = x.patient_id
    join public.clients c on c.id = p.client_id
    left join public.psych_receipts n
      on n.receivable_id = x.id and n.amount = x.receipt_amount and n.received_on = x.receipt_on
   where public.has_module_permission('psicologia', 'view')
     and (p_patient_id is null or x.patient_id = p_patient_id)
   order by x.due_date desc, x.description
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
    update public.psych_receipts set receivable_id = null where receivable_id = p_receivable_id;

    select coalesce(max(number), 0) + 1 into v_number from public.psych_receipts where company_id = company;
    insert into public.psych_receipts (company_id, number, receivable_id, created_by, amount, received_on)
    values (company, v_number, p_receivable_id, auth.uid(), ch.receipt_amount, ch.receipt_on)
    returning created_at into v_issued;
  end if;

  return jsonb_build_object(
    'number', v_number,
    'issued_at', v_issued,
    'amount', ch.receipt_amount,
    'received_on', ch.receipt_on,
    -- Estornada e recebida em outra conta: a forma combinada não vale mais
    'payment_method', case
      when ch.payment_method in ('crediario', 'credito') or exists (
        select 1 from public.receivables r join public.psych_charges g on g.group_id = r.installment_group_id
         where r.id = p_receivable_id and r.bank_account_id = g.payment_account_id) then ch.payment_method end,
    'installment', ch.installment,
    'installments', ch.installments,
    'client_name', ch.client_name,
    'client_document', (select document from public.clients where id = p.client_id),
    'guardian_name', p.guardian_name,
    'package_sessions', (select sessions_total from public.psych_packages where receivable_id = ch.root_id),
    'session_dates', coalesce((select jsonb_agg(session_date order by session_date) from public.psych_sessions where receivable_id = ch.root_id), '[]'::jsonb),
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
    'psych_save_session(uuid, uuid, date, time, integer, text, text, text, numeric, uuid, jsonb, text)',
    'psych_charge_sessions(uuid, uuid[], jsonb)',
    'psych_sell_package(uuid, integer, numeric, jsonb)',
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
