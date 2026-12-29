-- =========================================================================
-- PSICOLOGIA: número do recibo depois de um estorno
--
--   * O recibo passa a guardar o valor e a data do recebimento. Se o
--     recebimento for estornado e refeito com outro valor ou outra data, sai um
--     número novo e o antigo fica sem efeito. Reimprimir mantém o número.
--   * Conta estornada não mostra mais número de recibo na lista.
--   * Textos no singular ("Pacote de 1 atendimento").
--
-- Não apaga nada. Rode DEPOIS de 20270106_psicologia.sql.
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.
-- Pode rodar mais de uma vez.
-- =========================================================================
begin;

alter table public.psych_receipts
  add column if not exists amount numeric(14, 2),
  add column if not exists received_on date;

-- Recibos já emitidos: valem para o recebimento atual da conta
update public.psych_receipts n
   set amount = r.received_value, received_on = r.receipt_date
  from public.receivables r
 where r.id = n.receivable_id and n.amount is null and r.status = 'recebido';

create or replace function public.psych_list_charges(p_patient_id uuid default null)
returns table (
  receivable_id uuid, root_id uuid, patient_id uuid, client_name text, description text,
  issue_date date, due_date date, total numeric, status text, received_value numeric,
  receipt_date date, is_package boolean, receipt_number integer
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
    union all
    select c.id, t.root_id, t.patient_id, t.is_package
      from public.receivables c join tree t on c.partial_of = t.id
  )
  select x.id, t.root_id, t.patient_id, c.name, x.description, x.issue_date, x.due_date,
         x.original_value + coalesce(x.interest, 0) + coalesce(x.penalty, 0),
         x.status, x.received_value, x.receipt_date, t.is_package, n.number
    from tree t
    join public.receivables x on x.id = t.id
    join public.psych_patients p on p.id = t.patient_id
    join public.clients c on c.id = p.client_id
    left join public.psych_receipts n
      on n.receivable_id = x.id and x.status = 'recebido'
     and n.amount = x.received_value and n.received_on = x.receipt_date
   where public.has_module_permission('psicologia', 'view')
     and (p_patient_id is null or t.patient_id = p_patient_id)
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
  select * into ch from public.psych_list_charges() l where l.receivable_id = p_receivable_id;

  if not found then
    raise exception 'Cobrança não encontrada.';
  end if;

  if ch.status <> 'recebido' then
    raise exception 'O recibo só sai depois do recebimento.';
  end if;

  select * into p from public.psych_patients where id = ch.patient_id;

  -- Um recibo por vez na empresa, para não repetir número
  perform 1 from public.companies where id = company for update;

  select number, created_at into v_number, v_issued
    from public.psych_receipts
   where receivable_id = p_receivable_id and amount = ch.received_value and received_on = ch.receipt_date;

  if v_number is null then
    -- Recebimento estornado e refeito: o recibo antigo fica sem efeito e sai um número novo
    update public.psych_receipts set receivable_id = null where receivable_id = p_receivable_id;

    select coalesce(max(number), 0) + 1 into v_number from public.psych_receipts where company_id = company;
    insert into public.psych_receipts (company_id, number, receivable_id, created_by, amount, received_on)
    values (company, v_number, p_receivable_id, auth.uid(), ch.received_value, ch.receipt_date)
    returning created_at into v_issued;
  end if;

  return jsonb_build_object(
    'number', v_number,
    'issued_at', v_issued,
    'amount', ch.received_value,
    'received_on', ch.receipt_date,
    'client_name', ch.client_name,
    'client_document', (select document from public.clients where id = p.client_id),
    'guardian_name', p.guardian_name,
    'package_sessions', (select sessions_total from public.psych_packages where receivable_id = ch.root_id),
    'session_dates', coalesce((select jsonb_agg(session_date order by session_date) from public.psych_sessions where receivable_id = ch.root_id), '[]'::jsonb),
    'partial', ch.root_id <> p_receivable_id
      or exists (select 1 from public.receivables where partial_of = p_receivable_id),
    'professional', (
      select jsonb_build_object('name', x.name, 'crp', x.crp, 'document', x.document)
        from public.psych_list_professionals() x where x.user_id = p.psychologist_id)
  );
end;
$$;

create or replace function public.psych_sell_package(p_patient_id uuid, p_sessions integer, p_amount numeric, p_due date)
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
          public.psych_create_receivable(p, 'Pacote de ' || p_sessions || case when p_sessions = 1 then ' atendimento' else ' atendimentos' end, p_amount, p_due), auth.uid())
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.audit_psych()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  r jsonb := coalesce(n, o);
  v_company uuid := (r->>'company_id')::uuid;
  v_action text := case tg_op when 'INSERT' then 'criou' when 'DELETE' then 'excluiu' else 'alterou' end;
  v_msg text;
begin
  if v_company is null then
    select company_id into v_company from public.psych_patients where id::text = r->>'patient_id';
  end if;

  case tg_table_name
    when 'psych_patients' then
      if tg_op = 'UPDATE' and n->>'psychologist_id' <> o->>'psychologist_id' then
        v_action := 'transferiu';
        v_msg := 'Transferiu um paciente para outro psicólogo';
      else
        v_msg := case tg_op when 'INSERT' then 'Cadastrou um paciente' when 'DELETE' then 'Excluiu o cadastro de um paciente' else 'Alterou o cadastro de um paciente' end;
      end if;
    when 'psych_sessions' then
      -- A cobrança já aparece em Contas a receber
      if tg_op = 'UPDATE' then return null; end if;
      v_msg := case tg_op when 'INSERT' then 'Registrou' else 'Excluiu' end
        || ' uma sessão de ' || public.audit_date(r->>'session_date')
        || case when r->>'attendance' = 'falta' then ' (falta)' else '' end;
    when 'psych_packages' then
      if tg_op = 'UPDATE' then return null; end if;
      v_msg := case tg_op when 'INSERT' then 'Vendeu' else 'Excluiu' end
        || ' um pacote de ' || (r->>'sessions_total') || case when r->>'sessions_total' = '1' then ' sessão de ' else ' sessões de ' end || public.audit_money(r->>'amount');
    when 'psych_records' then
      v_msg := case tg_op when 'INSERT' then 'Preencheu' when 'DELETE' then 'Excluiu' else 'Alterou' end || ' o prontuário de um paciente';
    when 'psych_session_notes' then
      v_msg := case tg_op when 'INSERT' then 'Escreveu' when 'DELETE' then 'Excluiu' else 'Alterou' end || ' a anotação de uma sessão';
    else
      v_msg := 'Emitiu o recibo nº ' || (r->>'number');
  end case;

  perform public.audit_write(v_company, 'Psicologia', v_action, v_msg, coalesce(r->>'id', r->>'session_id', r->>'patient_id')::uuid);
  return null;
end;
$$;

notify pgrst, 'reload schema';

commit;
