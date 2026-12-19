-- CENTRO DE CUSTOS, CENTRO DE LUCROS e UNIDADE DE NEGÓCIOS nas contas
--
--   Contas a pagar:   centro de custos  + unidade de negócios
--   Contas a receber: centro de lucros  + unidade de negócios
-- Todos opcionais. As contas que já existem ficam sem preencher.
--
-- - Baixa parcial: o restante em aberto leva os mesmos centro e unidade.
-- - Renegociação: as contas novas levam o centro/unidade das antigas quando
--   todas as antigas usam o mesmo; se forem diferentes, ficam sem.
-- - Centro/unidade usado em alguma conta não pode ser excluído (só inativado).
--
-- Rode DEPOIS de 20261219_cadastros_gerenciais.sql e 20261219_boleto.sql.
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.

---------------------------------------------------------------------------
-- 1) Campos novos
---------------------------------------------------------------------------
alter table public.payables
  add column if not exists cost_center_id uuid references public.business_dimensions (id),
  add column if not exists business_unit_id uuid references public.business_dimensions (id);

alter table public.receivables
  add column if not exists profit_center_id uuid references public.business_dimensions (id),
  add column if not exists business_unit_id uuid references public.business_dimensions (id);

create index if not exists payables_cost_center_idx on public.payables (cost_center_id) where cost_center_id is not null;
create index if not exists payables_business_unit_idx on public.payables (business_unit_id) where business_unit_id is not null;
create index if not exists receivables_profit_center_idx on public.receivables (profit_center_id) where profit_center_id is not null;
create index if not exists receivables_business_unit_idx on public.receivables (business_unit_id) where business_unit_id is not null;

---------------------------------------------------------------------------
-- 2) Baixa parcial e renegociação herdam o centro e a unidade
--    (os gatilhos payables_copy_document / receivables_copy_document já
--    existem e continuam chamando estas funções)
---------------------------------------------------------------------------
create or replace function public.payables_copy_document_from_parent()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  parent public.payables%rowtype;
begin
  if new.partial_of is not null then
    select * into parent from public.payables where id = new.partial_of;

    if found then
      new.document_number := coalesce(new.document_number, parent.document_number);
      new.is_boleto := new.is_boleto or parent.is_boleto;
      new.cost_center_id := coalesce(new.cost_center_id, parent.cost_center_id);
      new.business_unit_id := coalesce(new.business_unit_id, parent.business_unit_id);
    end if;

  elsif new.renegotiated_from is not null then
    -- Só herda quando TODAS as antigas têm o mesmo
    if new.cost_center_id is null then
      select case when count(*) = count(cost_center_id) and count(distinct cost_center_id) = 1
                  then min(cost_center_id::text)::uuid end
        into new.cost_center_id
        from public.payables
       where company_id = new.company_id and renegotiation_id = new.renegotiated_from;
    end if;

    if new.business_unit_id is null then
      select case when count(*) = count(business_unit_id) and count(distinct business_unit_id) = 1
                  then min(business_unit_id::text)::uuid end
        into new.business_unit_id
        from public.payables
       where company_id = new.company_id and renegotiation_id = new.renegotiated_from;
    end if;
  end if;

  return new;
end;
$$;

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

---------------------------------------------------------------------------
-- 3) Conferência: o item é do cadastro certo, da mesma empresa e ativo
---------------------------------------------------------------------------
create or replace function public.check_business_dimension(
  p_id uuid,
  p_company uuid,
  p_kind text,
  p_label text,
  p_check_active boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.business_dimensions%rowtype;
begin
  if p_id is null then
    return;
  end if;

  select * into d from public.business_dimensions where id = p_id;

  if not found or d.company_id <> p_company or d.kind <> p_kind then
    raise exception '% não encontrado(a) nesta empresa.', p_label;
  end if;

  if p_check_active and not d.active then
    raise exception '% "%" está inativo(a). Escolha outro(a) ou reative no cadastro.', p_label, d.name;
  end if;
end;
$$;

revoke all on function public.check_business_dimension(uuid, uuid, text, text, boolean) from public, anon, authenticated;

create or replace function public.entries_validate_dimensions()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  n jsonb := to_jsonb(new);
  o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
  -- Restante e renegociação herdam mesmo que o cadastro tenha sido inativado
  v_active boolean := new.partial_of is null and new.renegotiated_from is null;
  v_field text := case when tg_table_name = 'payables' then 'cost_center_id' else 'profit_center_id' end;
begin
  if o is null or (n->>v_field) is distinct from (o->>v_field) then
    perform public.check_business_dimension(
      (n->>v_field)::uuid, new.company_id,
      case when tg_table_name = 'payables' then 'centro_custo' else 'centro_lucro' end,
      case when tg_table_name = 'payables' then 'Centro de custos' else 'Centro de lucros' end,
      v_active or o is not null
    );
  end if;

  if o is null or (n->>'business_unit_id') is distinct from (o->>'business_unit_id') then
    perform public.check_business_dimension(
      new.business_unit_id, new.company_id, 'unidade_negocio', 'Unidade de negócios',
      v_active or o is not null
    );
  end if;

  return new;
end;
$$;

-- O nome começa com "v" para rodar DEPOIS do gatilho que herda os campos
drop trigger if exists payables_validate_dimensions on public.payables;
create trigger payables_validate_dimensions
  before insert or update of cost_center_id, business_unit_id on public.payables
  for each row execute function public.entries_validate_dimensions();

drop trigger if exists receivables_validate_dimensions on public.receivables;
create trigger receivables_validate_dimensions
  before insert or update of profit_center_id, business_unit_id on public.receivables
  for each row execute function public.entries_validate_dimensions();

---------------------------------------------------------------------------
-- 4) Registro de atividades: troca de centro ou unidade numa conta
---------------------------------------------------------------------------
create or replace function public.audit_entry_dimensions()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  is_pay boolean := tg_table_name = 'payables';
  n jsonb := to_jsonb(new);
  o jsonb := to_jsonb(old);
  v_field text := case when is_pay then 'cost_center_id' else 'profit_center_id' end;
  v_changes text[] := '{}';
begin
  if (o->>v_field) is distinct from (n->>v_field) then
    v_changes := v_changes || (
      case when is_pay then 'centro de custos ' else 'centro de lucros ' end
      || coalesce((select '"' || name || '"' from public.business_dimensions where id::text = o->>v_field), 'nenhum')
      || ' → '
      || coalesce((select '"' || name || '"' from public.business_dimensions where id::text = n->>v_field), 'nenhum'));
  end if;

  if old.business_unit_id is distinct from new.business_unit_id then
    v_changes := v_changes || (
      'unidade de negócios '
      || coalesce((select '"' || name || '"' from public.business_dimensions where id = old.business_unit_id), 'nenhuma')
      || ' → '
      || coalesce((select '"' || name || '"' from public.business_dimensions where id = new.business_unit_id), 'nenhuma'));
  end if;

  if cardinality(v_changes) > 0 then
    perform public.audit_write(
      new.company_id,
      case when is_pay then 'Contas a pagar' else 'Contas a receber' end,
      'alterou',
      'Alterou a conta a ' || case when is_pay then 'pagar' else 'receber' end
        || ' "' || new.description || '": ' || array_to_string(v_changes, '; '),
      new.id
    );
  end if;

  return null;
end;
$$;

drop trigger if exists payables_audit_dimensions on public.payables;
create trigger payables_audit_dimensions
  after update of cost_center_id, business_unit_id on public.payables
  for each row execute function public.audit_entry_dimensions();

drop trigger if exists receivables_audit_dimensions on public.receivables;
create trigger receivables_audit_dimensions
  after update of profit_center_id, business_unit_id on public.receivables
  for each row execute function public.audit_entry_dimensions();

notify pgrst, 'reload schema';
