-- =========================================================================
-- CONTA MASTER DO SISTEMA (ID EMPRESA 1) — fase 1
--
-- * O ID 1 é a conta master. Quem for ADMINISTRADOR de uma empresa do ID 1 e
--   entrar com o ID 1 vê o Painel Master.
-- * Planos: cada ID EMPRESA (cliente) tem um plano; o plano diz quais telas e
--   recursos o cliente tem. O master ainda pode ligar/desligar telas para um
--   cliente específico (exceções).
-- * A trava das telas vale no BANCO: tela desligada não funciona nem por fora.
-- * O master vê e edita o cadastro das empresas, o plano e lê o registro de
--   atividades. NÃO vê contas, extratos e caixa dos clientes.
-- * Quem já usa o sistema (ID 2) fica no plano "Completo", com tudo liberado.
--
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.
-- Pode rodar mais de uma vez sem problema.
-- =========================================================================

---------------------------------------------------------------------------
-- 1) PLANOS
---------------------------------------------------------------------------
create table if not exists public.plans (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  description text,
  price numeric(12, 2) not null default 0 check (price >= 0),
  max_companies integer check (max_companies is null or max_companies > 0),
  max_users integer check (max_users is null or max_users > 0),
  -- telas e recursos incluídos (chaves das telas + conciliacao, open_finance, google_agenda)
  modules text[] not null default '{}',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists plans_name_uidx on public.plans (lower(name));

alter table public.company_groups
  -- plano em uso não pode ser excluído (o cliente ficaria sem plano)
  add column if not exists plan_id uuid references public.plans (id) on delete restrict,
  add column if not exists status text not null default 'ativo',
  add column if not exists module_overrides jsonb not null default '{}'::jsonb,
  add column if not exists master_notes text;

alter table public.company_groups drop constraint if exists company_groups_status_check;
alter table public.company_groups add constraint company_groups_status_check
  check (status in ('ativo', 'suspenso'));

-- Plano "Completo" com tudo, para quem já usa o sistema
insert into public.plans (name, description, price, modules)
select 'Completo', 'Todas as telas e recursos do sistema', 0,
       array['painel', 'relatorios', 'clientes', 'fornecedores', 'contas_pagar', 'contas_receber',
             'caixa', 'contas_bancarias', 'cartoes', 'contas_gerenciais', 'agenda', 'servicos',
             'notas_servico', 'conciliacao', 'open_finance', 'google_agenda']
 where not exists (select 1 from public.plans where lower(name) = 'completo');

update public.company_groups
   set plan_id = (select id from public.plans where lower(name) = 'completo')
 where plan_id is null;

---------------------------------------------------------------------------
-- 2) O ID 1 (conta master) e o primeiro usuário master
--    O primeiro master é o dono do ID 2 (quem criou o sistema).
---------------------------------------------------------------------------
insert into public.company_groups (id, name, created_by, plan_id)
select 1, 'ARC · Conta Master', g.created_by, (select id from public.plans where lower(name) = 'completo')
  from public.company_groups g
 where g.id = 2
   and not exists (select 1 from public.company_groups where id = 1);

insert into public.companies (name, trade_name, group_id, code, created_by)
select 'ARC Master', 'ARC · Painel Master', 1, 1, g.created_by
  from public.company_groups g
 where g.id = 1
   and not exists (select 1 from public.companies where group_id = 1);

insert into public.company_members (company_id, user_id, is_admin, can_create, can_update, can_delete, can_settle)
select c.id, g.created_by, true, true, true, true, true
  from public.companies c
  join public.company_groups g on g.id = c.group_id
 where c.group_id = 1
   and g.created_by is not null
   and not exists (select 1 from public.company_members m where m.company_id = c.id and m.user_id = g.created_by);

---------------------------------------------------------------------------
-- 3) QUEM É MASTER: administrador de empresa do ID 1, entrando com o ID 1
---------------------------------------------------------------------------
create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.current_group_id() = 1, false)
     and exists (
       select 1
         from public.company_members m
         join public.companies c on c.id = m.company_id
        where m.user_id = auth.uid() and m.is_admin and c.group_id = 1
     );
$$;

revoke all on function public.is_platform_admin() from public, anon;
grant execute on function public.is_platform_admin() to authenticated;

---------------------------------------------------------------------------
-- 4) TELA LIGADA PARA A EMPRESA? (plano + exceções; cliente suspenso = nada)
---------------------------------------------------------------------------
create or replace function public.company_module_enabled(p_company_id uuid, p_module text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when g.id is null then true
    when g.status = 'suspenso' then false
    when g.module_overrides ? p_module then (g.module_overrides ->> p_module)::boolean
    when g.plan_id is null then true
    else coalesce((select p_module = any (p.modules) from public.plans p where p.id = g.plan_id), true)
  end
    from public.companies c
    left join public.company_groups g on g.id = c.group_id
   where c.id = p_company_id
$$;

revoke all on function public.company_module_enabled(uuid, text) from public, anon;
grant execute on function public.company_module_enabled(uuid, text) to authenticated;

-- A permissão de cada tela passa a exigir a tela ligada no plano do cliente
create or replace function public.has_module_permission(p_module text, p_action text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.company_module_enabled(public.current_company_id(), p_module), false)
     and coalesce((
       select m.is_admin or coalesce((
         select case p_action
                  when 'view'   then p.can_view
                  when 'create' then p.can_create
                  when 'update' then p.can_update
                  when 'delete' then p.can_delete
                  when 'settle' then p.can_settle
                  else false
                end
           from public.company_member_permissions p
          where p.company_id = m.company_id
            and p.user_id = m.user_id
            and p.module = p_module
       ), false)
         from public.company_members m
        where m.user_id = auth.uid()
          and m.company_id = public.current_company_id()
     ), false)
$$;

-- O que está ligado/desligado na empresa aberta (para o menu)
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
        from unnest(array['painel', 'relatorios', 'clientes', 'fornecedores', 'contas_pagar', 'contas_receber',
                          'caixa', 'contas_bancarias', 'cartoes', 'contas_gerenciais', 'agenda', 'servicos',
                          'notas_servico', 'conciliacao', 'open_finance', 'google_agenda']) as k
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
-- 5) REGRAS DE ACESSO DO MASTER
---------------------------------------------------------------------------
alter table public.plans enable row level security;

drop policy if exists plans_select on public.plans;
create policy plans_select on public.plans for select to authenticated using (true);

drop policy if exists plans_master_insert on public.plans;
create policy plans_master_insert on public.plans for insert to authenticated
  with check ((select public.is_platform_admin()));

drop policy if exists plans_master_update on public.plans;
create policy plans_master_update on public.plans for update to authenticated
  using ((select public.is_platform_admin())) with check ((select public.is_platform_admin()));

drop policy if exists plans_master_delete on public.plans;
create policy plans_master_delete on public.plans for delete to authenticated
  using ((select public.is_platform_admin()));

grant select, insert, update, delete on public.plans to authenticated;

-- Master lê e edita o cadastro de qualquer empresa (não exclui)
drop policy if exists companies_master_select on public.companies;
create policy companies_master_select on public.companies for select to authenticated
  using ((select public.is_platform_admin()));

drop policy if exists companies_master_update on public.companies;
create policy companies_master_update on public.companies for update to authenticated
  using ((select public.is_platform_admin())) with check ((select public.is_platform_admin()));

-- Master lê o registro de atividades de todas as empresas
drop policy if exists audit_logs_master_select on public.audit_logs;
create policy audit_logs_master_select on public.audit_logs for select to authenticated
  using ((select public.is_platform_admin()));

---------------------------------------------------------------------------
-- 6) PAINEL MASTER: lista dos clientes e salvar plano/telas/situação
---------------------------------------------------------------------------
create or replace function public.master_overview()
returns table (
  group_id integer,
  group_name text,
  status text,
  plan_id uuid,
  plan_name text,
  module_overrides jsonb,
  master_notes text,
  created_at timestamptz,
  companies jsonb,
  users_count integer,
  last_activity timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Só a conta master pode ver isto.';
  end if;

  return query
  select g.id, g.name, g.status, g.plan_id, p.name, g.module_overrides, g.master_notes, g.created_at,
         coalesce((
           select jsonb_agg(jsonb_build_object(
                    'id', c.id, 'code', c.code, 'name', c.name, 'trade_name', c.trade_name,
                    'document', c.document, 'city', c.city, 'state', c.state, 'email', c.email
                  ) order by c.code)
             from public.companies c where c.group_id = g.id
         ), '[]'::jsonb),
         (select count(distinct m.user_id)::integer
            from public.company_members m join public.companies c on c.id = m.company_id
           where c.group_id = g.id),
         (select max(a.created_at)
            from public.audit_logs a join public.companies c on c.id = a.company_id
           where c.group_id = g.id)
    from public.company_groups g
    left join public.plans p on p.id = g.plan_id
   order by g.id;
end;
$$;

revoke all on function public.master_overview() from public, anon;
grant execute on function public.master_overview() to authenticated;

create or replace function public.master_save_group(
  p_group_id integer,
  p_plan_id uuid,
  p_status text,
  p_overrides jsonb,
  p_notes text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  g public.company_groups%rowtype;
  v_old_plan text;
  v_new_plan text;
  v_changes text[] := '{}';
  v_key text;
  v_clean jsonb := '{}'::jsonb;
  c record;
begin
  if not public.is_platform_admin() then
    raise exception 'Só a conta master pode alterar isto.';
  end if;

  select * into g from public.company_groups where id = p_group_id for update;
  if not found then
    raise exception 'Cliente (ID %) não encontrado.', p_group_id;
  end if;

  if p_group_id = 1 and p_status = 'suspenso' then
    raise exception 'A conta master não pode ser suspensa.';
  end if;

  if p_status not in ('ativo', 'suspenso') then
    raise exception 'Situação inválida.';
  end if;

  if p_plan_id is not null and not exists (select 1 from public.plans where id = p_plan_id) then
    raise exception 'Plano não encontrado.';
  end if;

  -- Só guarda exceções válidas (true/false)
  for v_key in select jsonb_object_keys(coalesce(p_overrides, '{}'::jsonb)) loop
    if jsonb_typeof(p_overrides -> v_key) = 'boolean' then
      v_clean := v_clean || jsonb_build_object(v_key, p_overrides -> v_key);
    end if;
  end loop;

  select name into v_old_plan from public.plans where id = g.plan_id;
  select name into v_new_plan from public.plans where id = p_plan_id;

  if g.plan_id is distinct from p_plan_id then
    v_changes := v_changes || ('plano ' || coalesce(v_old_plan, 'nenhum') || ' → ' || coalesce(v_new_plan, 'nenhum'));
  end if;
  if g.status is distinct from p_status then
    v_changes := v_changes || (case when p_status = 'suspenso' then 'cliente SUSPENSO' else 'cliente reativado' end);
  end if;
  if g.module_overrides is distinct from v_clean then
    v_changes := v_changes || ('exceções de telas: ' || coalesce(nullif(
      (select string_agg(k || case when (v_clean ->> k)::boolean then ' ligada' else ' desligada' end, ', ')
         from jsonb_object_keys(v_clean) k), ''), 'nenhuma'));
  end if;

  update public.company_groups
     set plan_id = p_plan_id,
         status = p_status,
         module_overrides = v_clean,
         master_notes = nullif(btrim(p_notes), '')
   where id = p_group_id;

  -- Registro: aparece para o cliente e para o master
  if cardinality(v_changes) > 0 then
    for c in select id from public.companies where group_id in (p_group_id, 1) loop
      perform public.audit_write(
        c.id, 'Conta master', 'alterou plano',
        'Conta master alterou o cliente ID ' || p_group_id || ' (' || g.name || '): ' || array_to_string(v_changes, '; '),
        null
      );
    end loop;
  end if;
end;
$$;

revoke all on function public.master_save_group(integer, uuid, text, jsonb, text) from public, anon;
grant execute on function public.master_save_group(integer, uuid, text, jsonb, text) to authenticated;

---------------------------------------------------------------------------
-- 7) REGISTRO: alteração no cadastro da empresa (pelo cliente ou pelo master)
---------------------------------------------------------------------------
create or replace function public.audit_companies()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  n jsonb := to_jsonb(new);
  o jsonb := to_jsonb(old);
  v_changes text[] := '{}';
  v_who text := case when public.is_platform_admin() and new.group_id <> 1 then 'Conta master alterou' else 'Alterou' end;
  v_field record;
begin
  for v_field in
    select * from (values
      ('name', 'razão social'), ('trade_name', 'nome fantasia'), ('document', 'CPF/CNPJ'),
      ('state_registration', 'inscrição estadual'), ('municipal_registration', 'inscrição municipal'),
      ('tax_regime', 'enquadramento'), ('email', 'e-mail'), ('phone', 'telefone'),
      ('zip_code', 'CEP'), ('street', 'rua'), ('address_number', 'número'), ('neighborhood', 'bairro'),
      ('city', 'cidade'), ('state', 'UF'), ('cnae', 'CNAE'), ('nfse_enabled', 'emissão de NFS-e'),
      ('nfse_environment', 'ambiente da NFS-e')
    ) as f(col, label)
  loop
    if (o ->> v_field.col) is distinct from (n ->> v_field.col) then
      v_changes := v_changes || (v_field.label || ': "' || coalesce(o ->> v_field.col, '') || '" → "' || coalesce(n ->> v_field.col, '') || '"');
    end if;
  end loop;

  if cardinality(v_changes) = 0 then
    return null;
  end if;

  perform public.audit_write(
    new.id, case when v_who like 'Conta master%' then 'Conta master' else 'Empresa' end, 'alterou empresa',
    v_who || ' o cadastro da empresa "' || coalesce(new.trade_name, new.name) || '": ' || array_to_string(v_changes, '; '),
    new.id
  );
  return null;
end;
$$;

revoke all on function public.audit_companies() from public, anon, authenticated;

drop trigger if exists companies_audit on public.companies;
create trigger companies_audit after update on public.companies
  for each row execute function public.audit_companies();

notify pgrst, 'reload schema';
