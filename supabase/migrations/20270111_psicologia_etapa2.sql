-- =========================================================================
-- PSICOLOGIA, 2ª ETAPA: avaliações, plano terapêutico, tarefas e humor
--
--   * Tudo aqui é SIGILOSO, com a mesma regra do prontuário: só o psicólogo
--     responsável pelo paciente lê e escreve. Administrador, secretária e
--     conta master não têm acesso pelo sistema.
--   * Paciente com qualquer um destes registros não pode ser excluído, e só o
--     psicólogo dele pode transferi-lo.
--   * O registro de atividades mostra que algo foi feito, nunca o conteúdo.
--
-- Não apaga nem altera nada já cadastrado.
-- Rode DEPOIS de 20270110_maquininha_e_agenda.sql.
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.
-- Pode rodar mais de uma vez.
-- =========================================================================
begin;

---------------------------------------------------------------------------
-- 1) TABELAS
---------------------------------------------------------------------------
create table if not exists public.psych_assessments (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.psych_patients (id) on delete cascade,
  assessed_on date not null,
  kind text not null check (kind in ('entrevista', 'anamnese', 'escala', 'teste', 'observacao', 'outro')),
  title text not null check (btrim(title) <> ''),
  result text,
  conclusion text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists psych_assessments_patient_idx on public.psych_assessments (patient_id, assessed_on);

-- Objetivos do plano terapêutico
create table if not exists public.psych_goals (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.psych_patients (id) on delete cascade,
  title text not null check (btrim(title) <> ''),
  strategy text,
  status text not null default 'andamento' check (status in ('andamento', 'pausado', 'alcancado')),
  progress integer not null default 0 check (progress between 0 and 100),
  started_on date not null,
  review_on date,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, patient_id),
  constraint psych_goals_review_check check (review_on is null or review_on >= started_on),
  constraint psych_goals_done_check check (status <> 'alcancado' or progress = 100)
);

create index if not exists psych_goals_patient_idx on public.psych_goals (patient_id);

-- Tarefas combinadas para entre as sessões
create table if not exists public.psych_tasks (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.psych_patients (id) on delete cascade,
  goal_id uuid,
  description text not null check (btrim(description) <> ''),
  given_on date not null,
  due_on date,
  status text not null default 'combinada' check (status in ('combinada', 'feita', 'parcial', 'nao_feita')),
  outcome text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint psych_tasks_due_check check (due_on is null or due_on >= given_on),
  -- O objetivo é sempre do mesmo paciente; excluído o objetivo, a tarefa fica
  foreign key (goal_id, patient_id) references public.psych_goals (id, patient_id) on delete set null (goal_id)
);

create index if not exists psych_tasks_patient_idx on public.psych_tasks (patient_id, given_on);
create index if not exists psych_tasks_goal_idx on public.psych_tasks (goal_id);

-- Humor: 1 = muito ruim, 5 = muito bom
create table if not exists public.psych_moods (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.psych_patients (id) on delete cascade,
  registered_on date not null,
  score integer not null check (score between 1 and 5),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists psych_moods_patient_idx on public.psych_moods (patient_id, registered_on);

---------------------------------------------------------------------------
-- 2) REGRAS DO PACIENTE E REGISTRO DE ATIVIDADES
---------------------------------------------------------------------------
-- Há algo sigiloso escrito sobre este paciente?
create or replace function public.psych_has_clinical(p_patient_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.psych_records where patient_id = p_patient_id)
      or exists (select 1 from public.psych_session_notes where patient_id = p_patient_id)
      or exists (select 1 from public.psych_assessments where patient_id = p_patient_id)
      or exists (select 1 from public.psych_goals where patient_id = p_patient_id)
      or exists (select 1 from public.psych_tasks where patient_id = p_patient_id)
      or exists (select 1 from public.psych_moods where patient_id = p_patient_id)
$$;

-- Uso interno do banco: a tela não pergunta se há registros
revoke all on function public.psych_has_clinical(uuid) from public, anon, authenticated;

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
            or public.psych_has_clinical(old.id)) then
      raise exception 'Este paciente tem sessões, pacote ou registros do prontuário e não pode ser excluído. Mude a situação para "Alta".';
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
       and public.psych_has_clinical(old.id)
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
    when 'psych_assessments' then
      v_msg := case tg_op when 'INSERT' then 'Registrou' when 'DELETE' then 'Excluiu' else 'Alterou' end || ' uma avaliação de um paciente';
    when 'psych_goals' then
      v_msg := case tg_op when 'INSERT' then 'Criou' when 'DELETE' then 'Excluiu' else 'Alterou' end || ' um objetivo do plano terapêutico de um paciente';
    when 'psych_tasks' then
      v_msg := case tg_op when 'INSERT' then 'Combinou' when 'DELETE' then 'Excluiu' else 'Alterou' end || ' uma tarefa de um paciente';
    when 'psych_moods' then
      v_msg := case tg_op when 'INSERT' then 'Fez' when 'DELETE' then 'Excluiu' else 'Alterou' end || ' um registro de humor de um paciente';
    else
      v_msg := 'Emitiu o recibo nº ' || (r->>'number');
  end case;

  perform public.audit_write(v_company, 'Psicologia', v_action, v_msg, coalesce(r->>'id', r->>'session_id', r->>'patient_id')::uuid);
  return null;
end;
$$;

---------------------------------------------------------------------------
-- 3) SIGILO: só o psicólogo responsável, para qualquer operação
---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['psych_assessments', 'psych_goals', 'psych_tasks', 'psych_moods'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);

    execute format('drop policy if exists %I on public.%I', t || '_psychologist', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using (public.is_patient_psychologist(patient_id)) with check (public.is_patient_psychologist(patient_id))',
      t || '_psychologist', t);

    execute format('drop trigger if exists %I on public.%I', t || '_touch', t);
    execute format('create trigger %I before update on public.%I for each row execute function public.psych_touch()', t || '_touch', t);

    execute format('drop trigger if exists %I on public.%I', t || '_audit', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_psych()', t || '_audit', t);
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;
