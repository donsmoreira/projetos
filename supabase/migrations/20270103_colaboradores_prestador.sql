-- =========================================================================
-- COLABORADORES E PRESTADOR DE SERVIÇO (NFS-e nacional)
--
--   * Cadastros > Colaboradores (tela com permissão própria).
--   * Caixa "Prestador de serviço" no colaborador: série, próximo número e
--     ambiente da NFS-e ficam nele. A nota sai pelo CNPJ da empresa.
--   * Duas pessoas da mesma empresa não usam a mesma série (repetiria número).
--   * Nota de serviço ganha: prestador, cidade onde o serviço foi feito e tipo
--     de imunidade. "Optante do Simples" passa a vir do cadastro da empresa.
--   * Empresa ganha: apuração do Simples (ME/EPP), se a inscrição municipal vai
--     na nota e se a prefeitura é conveniada ao sistema nacional.
--
-- Não apaga nem altera nenhuma nota, cliente ou empresa já cadastrada.
-- Rode DEPOIS de 20270102_nota_da_venda.sql.
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.
-- Pode rodar mais de uma vez.
-- =========================================================================
begin;

---------------------------------------------------------------------------
-- 1) TELA NOVA: permissão e plano
--    Só administradores veem no começo (tem CPF e endereço das pessoas); o
--    administrador libera para os outros em Usuários e permissões.
---------------------------------------------------------------------------
alter table public.company_member_permissions
  drop constraint if exists company_member_permissions_module_check;

alter table public.company_member_permissions
  add constraint company_member_permissions_module_check check (module in (
    'painel', 'relatorios', 'clientes', 'fornecedores', 'contas_pagar', 'contas_receber',
    'caixa', 'contas_bancarias', 'cartoes', 'contas_gerenciais', 'agenda',
    'servicos', 'notas_servico', 'colaboradores'
  ));

update public.plans
   set modules = array_append(modules, 'colaboradores')
 where 'clientes' = any (modules) and not ('colaboradores' = any (modules));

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
     'servicos', 'notas_servico', 'colaboradores'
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
-- 2) COLABORADORES
---------------------------------------------------------------------------
create table if not exists public.collaborators (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.current_company_id()
    references public.companies (id) on delete cascade,
  user_id uuid default auth.uid(),

  name text not null check (btrim(name) <> ''),
  type text check (type in ('Pessoa Física', 'Pessoa Jurídica')),
  document text,
  job_title text,
  phone text,
  email text,
  notes text,

  zip_code text,
  street text,
  address_number text,
  complement text,
  neighborhood text,
  city text,
  state text,
  city_code text,

  -- Prestador de serviço (NFS-e)
  is_service_provider boolean not null default false,
  nfse_series text,
  nfse_next_number bigint not null default 1,
  nfse_environment text not null default 'homologacao',

  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- Série da NFS-e nacional: só números, até 5 dígitos, no máximo 89999
  constraint collaborators_series_check
    check (nfse_series is null or nfse_series ~ '^([1-9][0-9]{0,3}|[1-8][0-9]{4})$'),
  constraint collaborators_provider_check
    check (not is_service_provider or nfse_series is not null),
  constraint collaborators_number_check
    check (nfse_next_number between 1 and 999999999),
  constraint collaborators_environment_check
    check (nfse_environment in ('homologacao', 'producao'))
);

create index if not exists collaborators_company_idx on public.collaborators (company_id);

create unique index if not exists collaborators_series_uidx
  on public.collaborators (company_id, nfse_series) where nfse_series is not null;

alter table public.collaborators enable row level security;

drop policy if exists collaborators_select on public.collaborators;
create policy collaborators_select on public.collaborators
  for select to authenticated
  using (company_id = (select public.current_company_id()) and public.has_module_permission('colaboradores', 'view'));

drop policy if exists collaborators_insert on public.collaborators;
create policy collaborators_insert on public.collaborators
  for insert to authenticated
  with check (company_id = (select public.current_company_id()) and public.has_module_permission('colaboradores', 'create'));

drop policy if exists collaborators_update on public.collaborators;
create policy collaborators_update on public.collaborators
  for update to authenticated
  using (company_id = (select public.current_company_id()) and public.has_module_permission('colaboradores', 'update'))
  with check (company_id = (select public.current_company_id()) and public.has_module_permission('colaboradores', 'update'));

drop policy if exists collaborators_delete on public.collaborators;
create policy collaborators_delete on public.collaborators
  for delete to authenticated
  using (company_id = (select public.current_company_id()) and public.has_module_permission('colaboradores', 'delete'));

revoke all on public.collaborators from anon;
grant select, insert, update, delete on public.collaborators to authenticated;

---------------------------------------------------------------------------
-- 3) CAMPOS NOVOS DA EMPRESA, DO SERVIÇO E DA NOTA
---------------------------------------------------------------------------
alter table public.companies
  -- regApTribSN, só para ME/EPP: 1 tudo pelo Simples; 2 federais pelo Simples e
  -- ISS por fora; 3 tudo por fora
  add column if not exists simples_tax_mode smallint,
  -- a inscrição municipal vai na nota? (depende do cadastro da prefeitura)
  add column if not exists nfse_send_im boolean not null default true,
  -- prefeitura conveniada ao sistema nacional? (vazio = não sei)
  add column if not exists nfse_city_agreement boolean;

alter table public.companies drop constraint if exists companies_simples_tax_mode_check;
alter table public.companies add constraint companies_simples_tax_mode_check
  check (simples_tax_mode is null or simples_tax_mode in (1, 2, 3));

alter table public.services add column if not exists iss_immunity_type text;
alter table public.services drop constraint if exists services_immunity_check;
alter table public.services add constraint services_immunity_check
  check (iss_immunity_type is null or iss_immunity_type ~ '^[1-5]$');

alter table public.service_invoices
  add column if not exists provider_id uuid references public.collaborators (id),
  add column if not exists service_city text,
  add column if not exists service_state text,
  add column if not exists service_city_code text,
  add column if not exists iss_immunity_type text;

alter table public.service_invoices drop constraint if exists service_invoices_national_check;
alter table public.service_invoices add constraint service_invoices_national_check check (
  (service_city_code is null or service_city_code ~ '^[0-9]{7}$')
  and (iss_immunity_type is null or iss_immunity_type ~ '^[1-5]$')
);

create index if not exists service_invoices_provider_idx
  on public.service_invoices (provider_id) where provider_id is not null;

---------------------------------------------------------------------------
-- 4) REGRAS DO COLABORADOR
---------------------------------------------------------------------------
create or replace function public.collaborator_rules()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_last integer;
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.companies where id = old.company_id)
       and exists (select 1 from public.service_invoices where provider_id = old.id) then
      raise exception 'O colaborador "%" tem nota de serviço e não pode ser excluído. Use "Inativar".', old.name;
    end if;

    return old;
  end if;

  new.updated_at := now();

  if new.nfse_series is not null and exists (
    select 1 from public.collaborators
     where company_id = new.company_id and nfse_series = new.nfse_series and id <> new.id
  ) then
    raise exception 'A série % já é de outro colaborador desta empresa. Use outra série.', new.nfse_series;
  end if;

  -- Não volta para um número que já foi usado em nota
  select max(dps_number) into v_last
    from public.service_invoices
   where company_id = new.company_id and series = new.nfse_series and environment = new.nfse_environment;

  if v_last >= new.nfse_next_number then
    raise exception 'A nota % da série % já existe. O próximo número precisa ser % ou maior.', v_last, new.nfse_series, v_last + 1;
  end if;

  return new;
end;
$$;

drop trigger if exists collaborators_rules on public.collaborators;
create trigger collaborators_rules
  before insert or update or delete on public.collaborators
  for each row execute function public.collaborator_rules();

-- Quem monta nota precisa escolher o prestador, mas não ver CPF e endereço dele
create or replace function public.list_service_providers()
returns table (id uuid, name text, nfse_series text, nfse_next_number bigint, nfse_environment text, active boolean)
language sql
stable
security definer
set search_path = public
as $$
  select c.id, c.name, c.nfse_series, c.nfse_next_number, c.nfse_environment, c.active
    from public.collaborators c
   where c.company_id = public.current_company_id()
     and c.is_service_provider
     and (public.has_module_permission('notas_servico', 'view') or public.has_module_permission('notas_servico', 'create'))
   order by c.name
$$;

-- Motivo que impede a exclusão (a tela avisa antes de perguntar)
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
    else public.delete_block_reason_for_company(p_table, p_id, public.current_company_id())
  end;
$$;

---------------------------------------------------------------------------
-- 5) REGRAS DA NOTA: prestador, série, ambiente e Simples
--    (nome com "b_" para rodar depois da regra da venda e antes do cálculo)
---------------------------------------------------------------------------
create or replace function public.service_invoice_provider_rules()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.collaborators%rowtype;
  v_regime text;
begin
  -- Emissão, retorno e cancelamento não mexem nestes dados
  if new.status <> 'rascunho' then
    return new;
  end if;

  if new.provider_id is not null then
    select * into c from public.collaborators where id = new.provider_id and company_id = new.company_id;

    if not found then
      raise exception 'Escolha um prestador de serviço desta empresa.';
    end if;

    if tg_op = 'INSERT' or new.provider_id is distinct from old.provider_id then
      if not c.is_service_provider then
        raise exception 'O colaborador "%" não está marcado como prestador de serviço.', c.name;
      end if;

      if not c.active then
        raise exception 'O colaborador "%" está inativo. Reative o cadastro para montar nota.', c.name;
      end if;
    end if;

    new.series := c.nfse_series;
    new.environment := c.nfse_environment;
  end if;

  select tax_regime into v_regime from public.companies where id = new.company_id;
  new.simples_optant := coalesce(v_regime in ('simples', 'simples_mei'), false);

  if v_regime is distinct from 'simples' then
    new.simples_rate := 0;
  end if;

  if new.iss_taxation <> 'imunidade' then
    new.iss_immunity_type := null;
  end if;

  return new;
end;
$$;

drop trigger if exists service_invoices_b_provider on public.service_invoices;
create trigger service_invoices_b_provider
  before insert or update on public.service_invoices
  for each row execute function public.service_invoice_provider_rules();

---------------------------------------------------------------------------
-- 6) REGISTRO DE ATIVIDADES
---------------------------------------------------------------------------
create or replace function public.audit_collaborators()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.collaborators%rowtype := case when tg_op = 'DELETE' then old else new end;
  v_action text := case tg_op when 'INSERT' then 'cadastrou' when 'DELETE' then 'excluiu' else 'alterou' end;
  v_changes text[] := '{}';
begin
  if tg_op = 'UPDATE' then
    if (to_jsonb(old) - 'updated_at') = (to_jsonb(new) - 'updated_at') then
      return null;
    end if;

    if old.active is distinct from new.active then
      v_action := case when new.active then 'reativou' else 'inativou' end;
    end if;

    if old.name <> new.name then v_changes := v_changes || ('nome "' || old.name || '" → "' || new.name || '"'); end if;
    if old.is_service_provider <> new.is_service_provider then
      v_changes := v_changes || case when new.is_service_provider then 'marcou como prestador de serviço' else 'desmarcou prestador de serviço' end;
    end if;
    if old.nfse_series is distinct from new.nfse_series then
      v_changes := v_changes || ('série ' || coalesce(old.nfse_series, 'nenhuma') || ' → ' || coalesce(new.nfse_series, 'nenhuma'));
    end if;
    if old.nfse_next_number <> new.nfse_next_number then
      v_changes := v_changes || ('próximo número ' || old.nfse_next_number || ' → ' || new.nfse_next_number);
    end if;
    if old.nfse_environment <> new.nfse_environment then
      v_changes := v_changes || ('ambiente ' || case new.nfse_environment when 'producao' then 'Homologação → Produção' else 'Produção → Homologação' end);
    end if;
  elsif tg_op = 'INSERT' and new.is_service_provider then
    v_changes := v_changes || ('prestador de serviço, série ' || new.nfse_series);
  end if;

  perform public.audit_write(
    r.company_id, 'Cadastros', v_action,
    upper(left(v_action, 1)) || substr(v_action, 2) || ' o colaborador "' || r.name || '"'
      || case when cardinality(v_changes) > 0 then ': ' || array_to_string(v_changes, '; ') else '' end,
    r.id
  );
  return null;
end;
$$;

drop trigger if exists collaborators_audit on public.collaborators;
create trigger collaborators_audit
  after insert or update or delete on public.collaborators
  for each row execute function public.audit_collaborators();

---------------------------------------------------------------------------
-- 7) QUEM PODE CHAMAR
---------------------------------------------------------------------------
revoke all on function public.collaborator_rules() from public, anon, authenticated;
revoke all on function public.service_invoice_provider_rules() from public, anon, authenticated;
revoke all on function public.audit_collaborators() from public, anon, authenticated;
revoke all on function public.list_service_providers() from public, anon;
grant execute on function public.list_service_providers() to authenticated;
revoke all on function public.delete_block_reason(text, uuid) from public, anon;
grant execute on function public.delete_block_reason(text, uuid) to authenticated;

commit;

notify pgrst, 'reload schema';
