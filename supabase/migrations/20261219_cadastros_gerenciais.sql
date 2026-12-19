-- CADASTROS GERENCIAIS: Centro de custos, Centro de lucros e Unidade de negócios
--
-- Uma tabela só (business_dimensions), separada pelo campo "kind":
--   centro_custo     = Centro de custos
--   centro_lucro     = Centro de lucros
--   unidade_negocio  = Unidade de negócios
-- Cada cadastro é uma árvore (item principal e subitens), como a conta gerencial.
--
-- Por enquanto são só os cadastros. O campo para escolher centro/unidade nas
-- contas a pagar e a receber vem numa próxima etapa.
--
-- Permissão: a mesma da tela Contas Gerenciais (ver, cadastrar, editar, excluir).
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.

create table if not exists public.business_dimensions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.current_company_id()
    references public.companies (id) on delete cascade,
  user_id uuid default auth.uid(),

  kind text not null
    check (kind in ('centro_custo', 'centro_lucro', 'unidade_negocio')),

  -- Item principal (null) ou subitem de outro do mesmo cadastro
  parent_id uuid references public.business_dimensions (id) on delete restrict,

  code text,
  name text not null,
  description text,
  active boolean not null default true,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint business_dimensions_name_check check (btrim(name) <> ''),
  constraint business_dimensions_code_check check (code is null or btrim(code) <> '')
);

-- Nome único no mesmo nível; código único dentro do mesmo cadastro
create unique index if not exists business_dimensions_unique_name_idx
  on public.business_dimensions (
    company_id,
    kind,
    coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid),
    lower(btrim(name))
  );

create unique index if not exists business_dimensions_unique_code_idx
  on public.business_dimensions (company_id, kind, lower(btrim(code)))
  where code is not null;

create index if not exists business_dimensions_company_kind_idx
  on public.business_dimensions (company_id, kind);

---------------------------------------------------------------------------
-- Segurança: cada empresa só vê e mexe nos seus; permissão de Contas Gerenciais
---------------------------------------------------------------------------
alter table public.business_dimensions enable row level security;

-- Libera a tabela para quem está logado (as regras abaixo dizem o que cada um pode)
grant select, insert, update, delete on public.business_dimensions to authenticated;

drop policy if exists business_dimensions_select on public.business_dimensions;
create policy business_dimensions_select on public.business_dimensions
  for select to authenticated
  using (company_id = (select public.current_company_id()));

drop policy if exists business_dimensions_insert on public.business_dimensions;
create policy business_dimensions_insert on public.business_dimensions
  for insert to authenticated
  with check (company_id = (select public.current_company_id()) and public.has_module_permission('contas_gerenciais', 'create'));

drop policy if exists business_dimensions_update on public.business_dimensions;
create policy business_dimensions_update on public.business_dimensions
  for update to authenticated
  using (company_id = (select public.current_company_id()) and public.has_module_permission('contas_gerenciais', 'update'))
  with check (company_id = (select public.current_company_id()) and public.has_module_permission('contas_gerenciais', 'update'));

drop policy if exists business_dimensions_delete on public.business_dimensions;
create policy business_dimensions_delete on public.business_dimensions
  for delete to authenticated
  using (company_id = (select public.current_company_id()) and public.has_module_permission('contas_gerenciais', 'delete'));

---------------------------------------------------------------------------
-- Árvore: o item pai é do mesmo cadastro e da mesma empresa, sem dar volta
---------------------------------------------------------------------------
create or replace function public.business_dimensions_validate()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  parent_row public.business_dimensions%rowtype;
  ancestor uuid;
begin
  new.name := btrim(new.name);
  new.code := nullif(btrim(coalesce(new.code, '')), '');
  new.description := nullif(btrim(coalesce(new.description, '')), '');
  new.updated_at := now();

  if tg_op = 'UPDATE' and new.kind <> old.kind then
    raise exception 'Não é possível mudar um item de cadastro (ex.: de centro de custos para unidade de negócios).';
  end if;

  if new.parent_id is null then
    return new;
  end if;

  if new.parent_id = new.id then
    raise exception 'Um item não pode ficar dentro dele mesmo.';
  end if;

  select * into parent_row
    from public.business_dimensions
   where id = new.parent_id;

  if not found or parent_row.company_id <> new.company_id or parent_row.kind <> new.kind then
    raise exception 'Item pai não encontrado neste cadastro.';
  end if;

  -- Não deixa o pai ser um dos próprios subitens
  ancestor := parent_row.parent_id;
  while ancestor is not null loop
    if ancestor = new.id then
      raise exception 'Esse item pai está dentro do próprio item.';
    end if;

    select parent_id into ancestor
      from public.business_dimensions
     where id = ancestor;
  end loop;

  return new;
end;
$$;

drop trigger if exists business_dimensions_validate on public.business_dimensions;
create trigger business_dimensions_validate
  before insert or update on public.business_dimensions
  for each row execute function public.business_dimensions_validate();

---------------------------------------------------------------------------
-- Registro de atividades (tela "Cadastros gerenciais")
---------------------------------------------------------------------------
create or replace function public.audit_business_dimensions()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.business_dimensions%rowtype := case when tg_op = 'DELETE' then old else new end;
  v_what text;
  v_name text;
  v_msg text;
  v_action text;
begin
  v_what := case r.kind
    when 'centro_custo' then 'o centro de custos'
    when 'centro_lucro' then 'o centro de lucros'
    else 'a unidade de negócios'
  end;

  v_name := '"' || r.name || '"' || case when r.code is not null then ' (código ' || r.code || ')' else '' end;

  if tg_op = 'INSERT' then
    v_action := 'cadastrou';
    v_msg := 'Cadastrou ' || v_what || ' ' || v_name;
  elsif tg_op = 'DELETE' then
    v_action := 'excluiu';
    v_msg := 'Excluiu ' || v_what || ' ' || v_name;
  elsif old.active is distinct from new.active then
    v_action := case when new.active then 'reativou' else 'inativou' end;
    v_msg := case when new.active then 'Reativou ' else 'Inativou ' end || v_what || ' ' || v_name;
  else
    if (to_jsonb(old) - 'updated_at') = (to_jsonb(new) - 'updated_at') then
      return null;
    end if;
    v_action := 'alterou';
    v_msg := 'Alterou ' || v_what || ' ' || v_name
      || case when old.name is distinct from new.name then ' (nome antes: "' || old.name || '")' else '' end;
  end if;

  perform public.audit_write(r.company_id, 'Cadastros gerenciais', v_action, v_msg, r.id);
  return null;
end;
$$;

drop trigger if exists business_dimensions_audit on public.business_dimensions;
create trigger business_dimensions_audit
  after insert or update or delete on public.business_dimensions
  for each row execute function public.audit_business_dimensions();

notify pgrst, 'reload schema';
