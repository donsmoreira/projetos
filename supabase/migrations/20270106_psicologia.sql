-- =========================================================================
-- MÓDULO PSICOLOGIA (1ª etapa): pacientes, sessões, prontuário, cobrança e recibo
--
--   * O paciente é o cliente do cadastro de Clientes, com um psicólogo responsável.
--   * Prontuário e anotações de sessão: SÓ o psicólogo responsável lê e escreve.
--     Administrador, secretária e conta master não leem. A trava é no banco.
--   * Cobrança por sessão, por mês (junta as sessões) ou pacote de sessões.
--     Tudo vira conta a receber comum; o recebimento é o de sempre.
--   * Recibo simples numerado, sem valor fiscal.
--   * O registro de atividades diz que houve a ação, sem nome nem conteúdo.
--   * Agenda: a conta a receber de um atendimento concluído volta a poder ser
--     excluída (a trava do concluído barrava).
--
-- Não apaga nem altera nenhum cliente, agendamento ou conta já cadastrada.
-- Rode DEPOIS de 20270105_emissao_nfse.sql.
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.
-- Pode rodar mais de uma vez.
-- =========================================================================
begin;

---------------------------------------------------------------------------
-- 1) TELA NOVA: permissão e plano (entra só no plano "Completo"; nos outros,
--    ligue em Painel Master > Planos)
---------------------------------------------------------------------------
alter table public.company_member_permissions
  drop constraint if exists company_member_permissions_module_check;

alter table public.company_member_permissions
  add constraint company_member_permissions_module_check check (module in (
    'painel', 'relatorios', 'clientes', 'fornecedores', 'contas_pagar', 'contas_receber',
    'caixa', 'contas_bancarias', 'cartoes', 'contas_gerenciais', 'agenda',
    'servicos', 'notas_servico', 'colaboradores', 'psicologia'
  ));

-- Só na primeira vez: se o master desligar depois, rodar de novo não religa
do $$
begin
  if to_regclass('public.psych_patients') is null then
    update public.plans
       set modules = array_append(modules, 'psicologia')
     where lower(name) = 'completo' and not ('psicologia' = any (modules));
  end if;
end $$;

create or replace function public.apply_module_permissions(
  p_company_id uuid,
  p_user_id uuid,
  p_permissions jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.company_member_permissions
   where company_id = p_company_id and user_id = p_user_id;

  insert into public.company_member_permissions (
    company_id, user_id, module, can_view, can_create, can_update, can_delete, can_settle
  )
  select p_company_id, p_user_id, e.key,
         coalesce((e.value->>'view')::boolean, false),
         e.key not in ('painel', 'relatorios') and coalesce((e.value->>'create')::boolean, false),
         e.key not in ('painel', 'relatorios') and coalesce((e.value->>'update')::boolean, false),
         e.key not in ('painel', 'relatorios') and coalesce((e.value->>'delete')::boolean, false),
         e.key in ('contas_pagar', 'contas_receber', 'cartoes', 'notas_servico') and coalesce((e.value->>'settle')::boolean, false)
    from jsonb_each(coalesce(p_permissions, '{}'::jsonb)) e
   where e.key in (
     'painel', 'relatorios', 'clientes', 'fornecedores', 'contas_pagar', 'contas_receber',
     'caixa', 'contas_bancarias', 'cartoes', 'contas_gerenciais', 'agenda',
     'servicos', 'notas_servico', 'colaboradores', 'psicologia'
   );

  update public.company_members m
     set can_create = m.is_admin or exists (select 1 from public.company_member_permissions p where p.company_id = m.company_id and p.user_id = m.user_id and p.can_create),
         can_update = m.is_admin or exists (select 1 from public.company_member_permissions p where p.company_id = m.company_id and p.user_id = m.user_id and p.can_update),
         can_delete = m.is_admin or exists (select 1 from public.company_member_permissions p where p.company_id = m.company_id and p.user_id = m.user_id and p.can_delete),
         can_settle = m.is_admin or exists (select 1 from public.company_member_permissions p where p.company_id = m.company_id and p.user_id = m.user_id and p.can_settle)
   where m.company_id = p_company_id and m.user_id = p_user_id;
end;
$$;

revoke all on function public.apply_module_permissions(uuid, uuid, jsonb) from public, anon, authenticated;

create or replace function public.my_company_features()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'status', coalesce(g.status, 'ativo'),
    'plan', p.name,
    'is_master', public.is_platform_admin(),
    'disabled', coalesce((
      select jsonb_agg(k)
        from unnest(array['painel', 'relatorios', 'clientes', 'fornecedores', 'colaboradores', 'contas_pagar', 'contas_receber',
                          'caixa', 'contas_bancarias', 'cartoes', 'contas_gerenciais', 'agenda', 'servicos',
                          'notas_servico', 'psicologia', 'conciliacao', 'open_finance', 'google_agenda']) as k
       where not public.company_module_enabled(c.id, k)
    ), '[]'::jsonb)
  )
    from public.companies c
    left join public.company_groups g on g.id = c.group_id
    left join public.plans p on p.id = g.plan_id
   where c.id = public.current_company_id()
$$;

revoke all on function public.my_company_features() from public, anon;
grant execute on function public.my_company_features() to authenticated;

---------------------------------------------------------------------------
-- 2) AGENDA: concluído continua travado, mas a conta a receber dele pode ser
--    excluída (o banco então limpa a ligação)
---------------------------------------------------------------------------
create or replace function public.appointments_lock_completed()
returns trigger
language plpgsql
as $$
begin
  if old.status = 'concluido'
     and not (new.receivable_id is null
              and to_jsonb(new) - 'receivable_id' = to_jsonb(old) - 'receivable_id') then
    raise exception 'Atendimento concluído não pode ser movido nem alterado. Se precisar, exclua o agendamento.';
  end if;

  return new;
end;
$$;

---------------------------------------------------------------------------
-- 3) TABELAS
---------------------------------------------------------------------------
-- Dados do psicólogo para o recibo
create table if not exists public.psych_professionals (
  company_id uuid not null default public.current_company_id()
    references public.companies (id) on delete cascade,
  user_id uuid not null default auth.uid(),
  full_name text not null check (btrim(full_name) <> ''),
  crp text,
  document text,
  updated_at timestamptz not null default now(),
  primary key (company_id, user_id)
);

-- Dados administrativos do paciente (agenda e cobrança). Nada clínico aqui.
create table if not exists public.psych_patients (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.current_company_id()
    references public.companies (id) on delete cascade,
  client_id uuid not null references public.clients (id),
  psychologist_id uuid not null,
  status text not null default 'ativo' check (status in ('ativo', 'pausado', 'alta')),
  started_on date,
  billing_mode text not null default 'sessao' check (billing_mode in ('sessao', 'mes', 'pacote')),
  session_price numeric(14, 2) not null default 0 check (session_price >= 0),
  session_minutes integer not null default 50 check (session_minutes between 5 and 600),
  management_account_id uuid references public.management_accounts (id) on delete set null,
  management_account_path text,
  guardian_name text,
  guardian_phone text,
  emergency_contact text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, client_id)
);

create index if not exists psych_patients_client_idx on public.psych_patients (client_id);

create table if not exists public.psych_packages (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  patient_id uuid not null references public.psych_patients (id),
  sessions_total integer not null check (sessions_total between 1 and 200),
  amount numeric(14, 2) not null check (amount >= 0),
  sold_on date not null,
  receivable_id uuid references public.receivables (id) on delete set null,
  created_by uuid,
  created_at timestamptz not null default now()
);

create index if not exists psych_packages_patient_idx on public.psych_packages (patient_id);
create index if not exists psych_packages_receivable_idx on public.psych_packages (receivable_id);

create table if not exists public.psych_sessions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  patient_id uuid not null references public.psych_patients (id),
  appointment_id uuid references public.appointments (id) on delete set null,
  session_date date not null,
  start_time time,
  minutes integer check (minutes between 5 and 600),
  attendance text not null check (attendance in ('realizada', 'falta')),
  modality text not null check (modality in ('presencial', 'online')),
  billing text not null check (billing in ('sessao', 'mes', 'pacote', 'sem_cobranca')),
  amount numeric(14, 2) not null default 0 check (amount >= 0),
  receivable_id uuid references public.receivables (id) on delete set null,
  package_id uuid references public.psych_packages (id),
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (id, patient_id),
  constraint psych_sessions_package_check check ((billing = 'pacote') = (package_id is not null))
);

create unique index if not exists psych_sessions_appointment_uidx
  on public.psych_sessions (appointment_id) where appointment_id is not null;
create index if not exists psych_sessions_patient_idx on public.psych_sessions (patient_id, session_date);
create index if not exists psych_sessions_company_idx on public.psych_sessions (company_id, session_date);
create index if not exists psych_sessions_receivable_idx on public.psych_sessions (receivable_id);
create index if not exists psych_sessions_package_idx on public.psych_sessions (package_id);

-- SIGILOSO: prontuário (uma ficha por paciente)
create table if not exists public.psych_records (
  patient_id uuid primary key references public.psych_patients (id) on delete cascade,
  complaint text,
  history text,
  medications text,
  hypothesis text,
  goals text,
  notes text,
  updated_at timestamptz not null default now()
);

-- SIGILOSO: anotação de cada sessão
create table if not exists public.psych_session_notes (
  session_id uuid primary key,
  patient_id uuid not null,
  content text not null check (btrim(content) <> ''),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (session_id, patient_id) references public.psych_sessions (id, patient_id) on delete cascade
);

create table if not exists public.psych_receipts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  number integer not null,
  receivable_id uuid references public.receivables (id) on delete set null,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (company_id, number)
);

create unique index if not exists psych_receipts_receivable_uidx
  on public.psych_receipts (receivable_id) where receivable_id is not null;

---------------------------------------------------------------------------
-- 4) QUEM PODE LER O QUÊ
---------------------------------------------------------------------------
-- O usuário é o psicólogo responsável por este paciente? (administrador NÃO passa)
create or replace function public.is_patient_psychologist(p_patient_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.has_module_permission('psicologia', 'view') and exists (
    select 1 from public.psych_patients p
     where p.id = p_patient_id
       and p.company_id = public.current_company_id()
       and p.psychologist_id = auth.uid()
  )
$$;

revoke all on function public.is_patient_psychologist(uuid) from public, anon;
grant execute on function public.is_patient_psychologist(uuid) to authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['psych_professionals', 'psych_patients', 'psych_packages', 'psych_sessions',
                           'psych_records', 'psych_session_notes', 'psych_receipts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;

  foreach t in array array['psych_professionals', 'psych_patients', 'psych_packages', 'psych_sessions', 'psych_receipts'] loop
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (company_id = (select public.current_company_id()) and (select public.has_module_permission(''psicologia'', ''view'')))',
      t || '_select', t);
  end loop;

  -- Prontuário e anotações: só o psicólogo responsável, para qualquer operação
  foreach t in array array['psych_records', 'psych_session_notes'] loop
    execute format('drop policy if exists %I on public.%I', t || '_psychologist', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using (public.is_patient_psychologist(patient_id)) with check (public.is_patient_psychologist(patient_id))',
      t || '_psychologist', t);
    execute format('grant insert, update on public.%I to authenticated', t);
  end loop;
end $$;

-- Paciente: cadastro pela tela
grant insert, update, delete on public.psych_patients to authenticated;

drop policy if exists psych_patients_insert on public.psych_patients;
create policy psych_patients_insert on public.psych_patients
  for insert to authenticated
  with check (company_id = (select public.current_company_id()) and public.has_module_permission('psicologia', 'create'));

drop policy if exists psych_patients_update on public.psych_patients;
create policy psych_patients_update on public.psych_patients
  for update to authenticated
  using (company_id = (select public.current_company_id()) and public.has_module_permission('psicologia', 'update'))
  with check (company_id = (select public.current_company_id()) and public.has_module_permission('psicologia', 'update'));

drop policy if exists psych_patients_delete on public.psych_patients;
create policy psych_patients_delete on public.psych_patients
  for delete to authenticated
  using (company_id = (select public.current_company_id()) and public.has_module_permission('psicologia', 'delete'));

-- Dados do recibo: cada psicólogo os seus (ou o administrador)
grant insert, update on public.psych_professionals to authenticated;

drop policy if exists psych_professionals_insert on public.psych_professionals;
create policy psych_professionals_insert on public.psych_professionals
  for insert to authenticated
  with check (company_id = (select public.current_company_id())
              and public.has_module_permission('psicologia', 'view')
              and (user_id = auth.uid() or public.is_company_admin(company_id)));

drop policy if exists psych_professionals_update on public.psych_professionals;
create policy psych_professionals_update on public.psych_professionals
  for update to authenticated
  using (company_id = (select public.current_company_id())
         and public.has_module_permission('psicologia', 'view')
         and (user_id = auth.uid() or public.is_company_admin(company_id)))
  with check (company_id = (select public.current_company_id())
              and (user_id = auth.uid() or public.is_company_admin(company_id)));

---------------------------------------------------------------------------
-- 5) REGRAS DO PACIENTE
---------------------------------------------------------------------------
create or replace function public.psych_patient_rules()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    -- Empresa sendo apagada: deixa a cascata seguir
    if exists (select 1 from public.companies where id = old.company_id)
       and (exists (select 1 from public.psych_sessions where patient_id = old.id)
            or exists (select 1 from public.psych_packages where patient_id = old.id)
            or exists (select 1 from public.psych_records where patient_id = old.id)) then
      raise exception 'Este paciente tem sessões, pacote ou prontuário e não pode ser excluído. Mude a situação para "Alta".';
    end if;

    return old;
  end if;

  new.updated_at := now();

  if tg_op = 'UPDATE' then
    if new.client_id <> old.client_id or new.company_id <> old.company_id then
      raise exception 'O cliente do paciente não pode ser trocado.';
    end if;

    -- Trocar o psicólogo dá acesso ao prontuário: só quem atende transfere. O
    -- administrador só transfere se ele saiu da empresa, ou se não há nada escrito.
    if new.psychologist_id <> old.psychologist_id
       and auth.uid() is distinct from old.psychologist_id
       and (exists (select 1 from public.psych_records where patient_id = old.id)
            or exists (select 1 from public.psych_session_notes where patient_id = old.id))
       and not (public.is_company_admin(old.company_id)
                and not exists (select 1 from public.company_members
                                 where company_id = old.company_id and user_id = old.psychologist_id)) then
      raise exception 'Só o psicólogo responsável pode transferir este paciente, porque a transferência dá acesso ao prontuário.';
    end if;
  elsif not exists (select 1 from public.clients where id = new.client_id and company_id = new.company_id) then
    raise exception 'Escolha um cliente desta empresa.';
  end if;

  if (tg_op = 'INSERT' or new.psychologist_id <> old.psychologist_id) and not exists (
    select 1 from public.company_members m
     where m.company_id = new.company_id and m.user_id = new.psychologist_id
       and (m.is_admin or exists (
         select 1 from public.company_member_permissions p
          where p.company_id = m.company_id and p.user_id = m.user_id and p.module = 'psicologia' and p.can_view))
  ) then
    raise exception 'O psicólogo escolhido precisa ser usuário desta empresa com a tela Psicologia liberada.';
  end if;

  return new;
end;
$$;

drop trigger if exists psych_patients_rules on public.psych_patients;
create trigger psych_patients_rules
  before insert or update or delete on public.psych_patients
  for each row execute function public.psych_patient_rules();

create or replace function public.psych_touch()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists psych_records_touch on public.psych_records;
create trigger psych_records_touch before update on public.psych_records
  for each row execute function public.psych_touch();

drop trigger if exists psych_session_notes_touch on public.psych_session_notes;
create trigger psych_session_notes_touch before update on public.psych_session_notes
  for each row execute function public.psych_touch();

-- Quem pode ser escolhido como psicólogo (só nome; a tela não precisa ver o resto)
create or replace function public.psych_list_professionals()
returns table (user_id uuid, name text, crp text, document text)
language sql
stable
security definer
set search_path = public
as $$
  select m.user_id,
         coalesce(d.full_name, nullif(btrim(p.full_name), ''), u.email::text),
         d.crp, d.document
    from public.company_members m
    left join public.profiles p on p.user_id = m.user_id
    left join auth.users u on u.id = m.user_id
    left join public.psych_professionals d on d.company_id = m.company_id and d.user_id = m.user_id
   where m.company_id = public.current_company_id()
     and public.has_module_permission('psicologia', 'view')
     and (m.is_admin or exists (
       select 1 from public.company_member_permissions x
        where x.company_id = m.company_id and x.user_id = m.user_id and x.module = 'psicologia' and x.can_view))
   order by 2
$$;

-- Cliente que é paciente não é excluído
create or replace function public.clients_block_psych()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.companies where id = old.company_id)
     and exists (select 1 from public.psych_patients where client_id = old.id) then
    raise exception 'O cliente "%" tem cadastro no módulo Psicologia e não pode ser excluído. Use "Inativar".', old.name;
  end if;

  return old;
end;
$$;

drop trigger if exists clients_block_psych on public.clients;
create trigger clients_block_psych
  before delete on public.clients
  for each row execute function public.clients_block_psych();

create or replace function public.delete_block_reason(p_table text, p_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p_table = 'collaborators' then (
      select 'O colaborador "' || c.name || '" tem nota de serviço e não pode ser excluído. Use "Inativar".'
        from public.collaborators c
       where c.id = p_id and c.company_id = public.current_company_id()
         and exists (select 1 from public.service_invoices where provider_id = c.id)
    )
    else coalesce(
      public.delete_block_reason_for_company(p_table, p_id, public.current_company_id()),
      case when p_table = 'clients' then (
        select 'O cliente "' || c.name || '" tem cadastro no módulo Psicologia e não pode ser excluído. Use "Inativar".'
          from public.clients c
         where c.id = p_id and c.company_id = public.current_company_id()
           and exists (select 1 from public.psych_patients where client_id = c.id)
      ) end
    )
  end;
$$;

revoke all on function public.delete_block_reason(text, uuid) from public, anon;
grant execute on function public.delete_block_reason(text, uuid) to authenticated;

---------------------------------------------------------------------------
-- 6) COBRANÇA: cria a conta a receber do paciente
--    (descrição neutra: não fala em psicologia nas telas do financeiro)
---------------------------------------------------------------------------
create or replace function public.psych_create_receivable(
  p_patient public.psych_patients,
  p_description text,
  p_amount numeric,
  p_due date
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if p_due is null then
    raise exception 'Informe o vencimento da cobrança.';
  end if;

  insert into public.receivables (
    user_id, company_id, client_id, description, category, management_account_id,
    original_value, interest, penalty, issue_date, due_date, status,
    installment_group_id, installment_index, installment_count
  ) values (
    auth.uid(), p_patient.company_id, p_patient.client_id, p_description,
    p_patient.management_account_path, p_patient.management_account_id,
    round(p_amount, 2), 0, 0, public.today_br(), p_due, 'pendente',
    gen_random_uuid(), 1, 1
  )
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.psych_create_receivable(public.psych_patients, text, numeric, date) from public, anon, authenticated;

-- Paciente da empresa aberta, já com a permissão conferida
create or replace function public.psych_get_patient(p_patient_id uuid, p_action text)
returns public.psych_patients
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  p public.psych_patients%rowtype;
begin
  if not public.has_module_permission('psicologia', p_action) then
    raise exception 'Você não tem permissão para fazer isso na Psicologia.';
  end if;

  select * into p from public.psych_patients
   where id = p_patient_id and company_id = public.current_company_id();

  if not found then
    raise exception 'Paciente não encontrado.';
  end if;

  return p;
end;
$$;

revoke all on function public.psych_get_patient(uuid, text) from public, anon, authenticated;

---------------------------------------------------------------------------
-- 7) REGISTRAR A SESSÃO (tudo ou nada): sessão, anotação, agenda e cobrança
---------------------------------------------------------------------------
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
  p_due date,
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
    v_receivable := public.psych_create_receivable(
      p, 'Atendimento de ' || to_char(p_date, 'DD/MM/YYYY'), v_amount, p_due);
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

---------------------------------------------------------------------------
-- 8) COBRAR VÁRIAS SESSÕES NUMA CONTA SÓ (fechamento do mês)
---------------------------------------------------------------------------
create or replace function public.psych_charge_sessions(p_patient_id uuid, p_session_ids uuid[], p_due date)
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

  v_receivable := public.psych_create_receivable(
    p,
    case
      when cardinality(v_ids) = 1 then 'Atendimento de ' || to_char(v_first, 'DD/MM/YYYY')
      when date_trunc('month', v_first) = date_trunc('month', v_last)
        then cardinality(v_ids) || ' atendimentos de ' || to_char(v_first, 'MM/YYYY')
      else cardinality(v_ids) || ' atendimentos de ' || to_char(v_first, 'DD/MM/YYYY') || ' a ' || to_char(v_last, 'DD/MM/YYYY')
    end,
    v_total, p_due);

  update public.psych_sessions set receivable_id = v_receivable where id = any (v_ids);

  return v_receivable;
end;
$$;

---------------------------------------------------------------------------
-- 9) PACOTE DE SESSÕES
---------------------------------------------------------------------------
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
          public.psych_create_receivable(p, 'Pacote de ' || p_sessions || ' atendimentos', p_amount, p_due), auth.uid())
  returning id into v_id;

  return v_id;
end;
$$;

---------------------------------------------------------------------------
-- 10) DESFAZER: cobrança, pacote e sessão
---------------------------------------------------------------------------
-- Exclui a conta só se nada foi recebido nem renegociado
create or replace function public.psych_drop_receivable(p_receivable_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
begin
  select status into v_status from public.receivables where id = p_receivable_id for update;

  if not found then
    return;
  end if;

  if v_status = 'recebido' then
    raise exception 'Esta cobrança já foi recebida. Estorne o recebimento em Contas a Receber antes.';
  elsif v_status <> 'pendente' then
    raise exception 'Esta cobrança foi renegociada. Desfaça a renegociação em Contas a Receber antes.';
  end if;

  delete from public.receivables where id = p_receivable_id;
end;
$$;

revoke all on function public.psych_drop_receivable(uuid) from public, anon, authenticated;

-- Cancela a cobrança; as sessões voltam para "a cobrar"
create or replace function public.psych_cancel_charge(p_receivable_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_patient uuid;
begin
  select patient_id into v_patient from public.psych_sessions
   where receivable_id = p_receivable_id and company_id = public.current_company_id() limit 1;

  if v_patient is null then
    raise exception 'Cobrança não encontrada.';
  end if;

  perform public.psych_get_patient(v_patient, 'update');
  perform public.psych_drop_receivable(p_receivable_id);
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

  if exists (select 1 from public.psych_sessions where package_id = k.id) then
    raise exception 'Este pacote já tem sessão usada e não pode ser excluído.';
  end if;

  perform public.psych_drop_receivable(k.receivable_id);
  delete from public.psych_packages where id = k.id;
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

  if s.receivable_id is not null then
    if exists (select 1 from public.psych_sessions where receivable_id = s.receivable_id and id <> s.id) then
      raise exception 'Esta sessão está numa cobrança com outras sessões. Cancele a cobrança antes.';
    end if;

    perform public.psych_drop_receivable(s.receivable_id);
  end if;

  delete from public.psych_sessions where id = s.id;
end;
$$;

---------------------------------------------------------------------------
-- 11) COBRANÇAS DA PSICOLOGIA (com o restante de baixa parcial) E RECIBO
---------------------------------------------------------------------------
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
    left join public.psych_receipts n on n.receivable_id = x.id
   where public.has_module_permission('psicologia', 'view')
     and (p_patient_id is null or t.patient_id = p_patient_id)
   order by x.due_date desc, x.description
$$;

-- Dados do recibo. O número é dado na primeira vez e não muda.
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
    from public.psych_receipts where receivable_id = p_receivable_id;

  if v_number is null then
    select coalesce(max(number), 0) + 1 into v_number from public.psych_receipts where company_id = company;
    insert into public.psych_receipts (company_id, number, receivable_id, created_by)
    values (company, v_number, p_receivable_id, auth.uid())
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

---------------------------------------------------------------------------
-- 12) REGISTRO DE ATIVIDADES: a ação, sem nome do paciente nem conteúdo
---------------------------------------------------------------------------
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
        v_msg := case tg_op when 'INSERT' then 'Cadastrou' when 'DELETE' then 'Excluiu' else 'Alterou' end || ' o cadastro de um paciente';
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
        || ' um pacote de ' || (r->>'sessions_total') || ' sessões de ' || public.audit_money(r->>'amount');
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

do $$
declare
  t text;
begin
  foreach t in array array['psych_patients', 'psych_sessions', 'psych_packages', 'psych_records', 'psych_session_notes'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_audit', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_psych()', t || '_audit', t);
  end loop;
end $$;

drop trigger if exists psych_receipts_audit on public.psych_receipts;
create trigger psych_receipts_audit after insert on public.psych_receipts
  for each row execute function public.audit_psych();

---------------------------------------------------------------------------
-- 13) QUEM PODE CHAMAR AS FUNÇÕES
---------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'psych_list_professionals()',
    'psych_save_session(uuid, uuid, date, time, integer, text, text, text, numeric, uuid, date, text)',
    'psych_charge_sessions(uuid, uuid[], date)',
    'psych_sell_package(uuid, integer, numeric, date)',
    'psych_cancel_charge(uuid)',
    'psych_delete_package(uuid)',
    'psych_delete_session(uuid)',
    'psych_list_charges(uuid)',
    'psych_issue_receipt(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;
