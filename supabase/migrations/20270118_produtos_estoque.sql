-- PRODUTOS E ESTOQUE
--
-- O que faz:
--   1) Três telas novas com permissão própria: Cadastro de produtos, Importação de NF-e e
--      Movimentação de estoque (entram no plano "Completo").
--   2) Duas opções no cadastro da empresa: "Utilizar campos da reforma tributária" e
--      "Permitir estoque negativo".
--   3) Cadastro de produtos (informações, valores, tributação e estoque).
--   4) Movimentação de estoque: entrada, saída, saldo e custo médio, tudo calculado no banco.
--   5) Importação de NF-e: fornecedor, produtos, entrada no estoque e contas a pagar.
--   6) O Caixa passa a vender produtos (com quantidade quebrada) e dá baixa no estoque;
--      cancelar a venda devolve.
--
-- Rode DEPOIS de 20270117_crediario_sem_credito.sql.
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.
-- Pode rodar mais de uma vez.

begin;

---------------------------------------------------------------------------
-- 1) PERMISSÕES E PLANO
---------------------------------------------------------------------------
alter table public.company_member_permissions
  drop constraint if exists company_member_permissions_module_check;

alter table public.company_member_permissions
  add constraint company_member_permissions_module_check check (module in (
    'painel', 'relatorios', 'clientes', 'fornecedores', 'contas_pagar', 'contas_receber',
    'caixa', 'contas_bancarias', 'cartoes', 'contas_gerenciais', 'agenda',
    'servicos', 'notas_servico', 'colaboradores', 'psicologia',
    'produtos', 'importacao_nfe', 'estoque'
  ));

-- Só na primeira vez: se o master desligar depois, rodar de novo não religa
do $$
begin
  if to_regclass('public.products') is null then
    update public.plans p
       set modules = p.modules || array(
         select m from unnest(array['produtos', 'importacao_nfe', 'estoque']) m where not (m = any (p.modules))
       )
     where lower(p.name) = 'completo';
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
     'servicos', 'notas_servico', 'colaboradores', 'psicologia',
     'produtos', 'importacao_nfe', 'estoque'
   );

  update public.company_members m
     set can_create = m.is_admin or exists (select 1 from public.company_member_permissions p where p.company_id = m.company_id and p.user_id = m.user_id and p.can_create),
         can_update = m.is_admin or exists (select 1 from public.company_member_permissions p where p.company_id = m.company_id and p.user_id = m.user_id and p.can_update),
         can_delete = m.is_admin or exists (select 1 from public.company_member_permissions p where p.company_id = m.company_id and p.user_id = m.user_id and p.can_delete),
         can_settle = m.is_admin or exists (select 1 from public.company_member_permissions p where p.company_id = m.company_id and p.user_id = m.user_id and p.can_settle)
   where m.company_id = p_company_id and m.user_id = p_user_id;
end;
$$;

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
                          'notas_servico', 'psicologia', 'produtos', 'importacao_nfe', 'estoque', 'conciliacao', 'open_finance', 'google_agenda']) as k
       where not public.company_module_enabled(c.id, k)
    ), '[]'::jsonb)
  )
    from public.companies c
    left join public.company_groups g on g.id = c.group_id
    left join public.plans p on p.id = g.plan_id
   where c.id = public.current_company_id()
$$;

---------------------------------------------------------------------------
-- 2) OPÇÕES DA EMPRESA
---------------------------------------------------------------------------
alter table public.companies
  add column if not exists use_tax_reform boolean not null default false,
  add column if not exists allow_negative_stock boolean not null default false;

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
      ('nfse_environment', 'ambiente da NFS-e'),
      ('use_tax_reform', 'campos da reforma tributária'), ('allow_negative_stock', 'permitir estoque negativo')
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

---------------------------------------------------------------------------
-- 3) CADASTRO DE PRODUTOS
---------------------------------------------------------------------------
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.current_company_id()
    references public.companies (id) on delete cascade,
  user_id uuid default auth.uid(),

  -- Informações
  code text not null check (btrim(code) <> '' and length(code) <= 60),
  barcode text check (barcode ~ '^[0-9]{8,14}$'),
  description text not null check (btrim(description) <> '' and length(description) <= 300),
  unit text not null default 'UN' check (btrim(unit) <> '' and length(unit) <= 6),
  category text,
  brand text,
  supplier_id uuid references public.suppliers (id) on delete set null,
  active boolean not null default true,
  notes text,

  -- Valores
  cost_price numeric(14, 4) not null default 0 check (cost_price >= 0),
  average_cost numeric(14, 4) not null default 0 check (average_cost >= 0),
  sale_price numeric(14, 2) not null default 0 check (sale_price >= 0),
  management_account_id uuid references public.management_accounts (id) on delete set null,
  management_category text,

  -- Fiscal
  ncm text check (ncm ~ '^[0-9]{8}$'),
  cest text check (cest ~ '^[0-9]{7}$'),
  origin smallint not null default 0 check (origin between 0 and 8),
  benefit_code text check (length(benefit_code) <= 10),
  cfop_in_state text check (cfop_in_state ~ '^[0-9]{4}$'),
  cfop_out_state text check (cfop_out_state ~ '^[0-9]{4}$'),
  icms_cst text check (icms_cst ~ '^[0-9]{2,3}$'),
  icms_rate numeric(5, 2) not null default 0 check (icms_rate between 0 and 100),
  icms_base_reduction numeric(5, 2) not null default 0 check (icms_base_reduction between 0 and 100),
  icms_st_mva numeric(7, 2) not null default 0 check (icms_st_mva between 0 and 9999),
  icms_st_rate numeric(5, 2) not null default 0 check (icms_st_rate between 0 and 100),
  fcp_rate numeric(5, 2) not null default 0 check (fcp_rate between 0 and 100),
  ipi_cst text check (ipi_cst ~ '^[0-9]{2}$'),
  ipi_rate numeric(5, 2) not null default 0 check (ipi_rate between 0 and 100),
  pis_cst text check (pis_cst ~ '^[0-9]{2}$'),
  pis_rate numeric(5, 2) not null default 0 check (pis_rate between 0 and 100),
  cofins_cst text check (cofins_cst ~ '^[0-9]{2}$'),
  cofins_rate numeric(5, 2) not null default 0 check (cofins_rate between 0 and 100),

  -- Reforma tributária (a tela só mostra com a opção ligada na empresa; nunca obrigatório)
  ibs_cbs_cst text check (ibs_cbs_cst ~ '^[0-9]{3}$'),
  ibs_cbs_class_trib text check (ibs_cbs_class_trib ~ '^[0-9]{6}$'),
  is_cst text check (is_cst ~ '^[0-9]{3}$'),
  is_class_trib text check (is_class_trib ~ '^[0-9]{6}$'),
  is_rate numeric(5, 2) not null default 0 check (is_rate between 0 and 100),

  -- Estoque
  track_stock boolean not null default true,
  stock_quantity numeric(14, 3) not null default 0,
  min_stock numeric(14, 3) not null default 0 check (min_stock >= 0),
  max_stock numeric(14, 3) not null default 0 check (max_stock >= 0),
  location text,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists products_company_code_uidx on public.products (company_id, lower(btrim(code)));
create unique index if not exists products_company_barcode_uidx on public.products (company_id, barcode) where barcode is not null;
create index if not exists products_supplier_idx on public.products (supplier_id) where supplier_id is not null;
create index if not exists products_management_account_idx on public.products (management_account_id) where management_account_id is not null;

alter table public.products enable row level security;
revoke all on public.products from public, anon;
grant select, insert, update, delete on public.products to authenticated;
grant all on public.products to service_role;

drop policy if exists products_select on public.products;
create policy products_select on public.products
  for select to authenticated
  using (company_id = (select public.current_company_id()));

drop policy if exists products_insert on public.products;
create policy products_insert on public.products
  for insert to authenticated
  with check (company_id = (select public.current_company_id()) and public.has_module_permission('produtos', 'create'));

drop policy if exists products_update on public.products;
create policy products_update on public.products
  for update to authenticated
  using (company_id = (select public.current_company_id()) and public.has_module_permission('produtos', 'update'))
  with check (company_id = (select public.current_company_id()) and public.has_module_permission('produtos', 'update'));

drop policy if exists products_delete on public.products;
create policy products_delete on public.products
  for delete to authenticated
  using (company_id = (select public.current_company_id()) and public.has_module_permission('produtos', 'delete'));

-- Saldo e custo médio são do banco: pela tela só dá para informar o estoque inicial.
-- (sem security definer de propósito: quem escreve direto na tabela é o "authenticated")
create or replace function public.products_guard_stock()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user <> 'authenticated' then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if not new.track_stock then
      new.stock_quantity := 0;
    elsif new.stock_quantity < 0 then
      raise exception 'O estoque inicial não pode ser negativo.';
    end if;

    new.average_cost := case when new.stock_quantity > 0 then new.cost_price else 0 end;
  else
    new.stock_quantity := old.stock_quantity;
    new.average_cost := old.average_cost;
  end if;

  return new;
end;
$$;

drop trigger if exists products_a_guard on public.products;
create trigger products_a_guard
  before insert or update on public.products
  for each row execute function public.products_guard_stock();

create or replace function public.products_validate()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.code := btrim(new.code);
  new.description := btrim(new.description);
  new.updated_at := now();

  if new.management_account_id is not null
     and (tg_op = 'INSERT' or new.management_account_id is distinct from old.management_account_id)
     and not exists (
       select 1 from public.management_accounts
        where id = new.management_account_id and company_id = new.company_id and type = 'receita'
     ) then
    raise exception 'Escolha uma conta gerencial de receita desta empresa.';
  end if;

  if new.supplier_id is not null
     and (tg_op = 'INSERT' or new.supplier_id is distinct from old.supplier_id)
     and not exists (select 1 from public.suppliers where id = new.supplier_id and company_id = new.company_id) then
    raise exception 'Fornecedor não encontrado nesta empresa.';
  end if;

  if new.max_stock > 0 and new.max_stock < new.min_stock then
    raise exception 'O estoque máximo não pode ser menor que o mínimo.';
  end if;

  if exists (
    select 1 from public.products
     where company_id = new.company_id and lower(btrim(code)) = lower(new.code) and id <> new.id
  ) then
    raise exception 'Já existe um produto com o código "%".', new.code;
  end if;

  if new.barcode is not null and exists (
    select 1 from public.products
     where company_id = new.company_id and barcode = new.barcode and id <> new.id
  ) then
    raise exception 'Já existe um produto com o código de barras %.', new.barcode;
  end if;

  return new;
end;
$$;

drop trigger if exists products_b_validate on public.products;
create trigger products_b_validate
  before insert or update on public.products
  for each row execute function public.products_validate();

---------------------------------------------------------------------------
-- 4) NOTAS DE COMPRA E MOVIMENTAÇÃO DE ESTOQUE
---------------------------------------------------------------------------
create table if not exists public.purchase_invoices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  user_id uuid default auth.uid(),
  -- 44 posições; aceita letras (CNPJ alfanumérico)
  access_key text not null check (access_key ~ '^[0-9A-Z]{44}$'),
  number text not null,
  series text,
  issue_date date not null,
  entry_date date not null,
  supplier_id uuid not null references public.suppliers (id),
  supplier_name text not null,
  total numeric(14, 2) not null check (total >= 0),
  update_cost boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, access_key)
);

create index if not exists purchase_invoices_supplier_idx on public.purchase_invoices (supplier_id);

create table if not exists public.purchase_invoice_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.purchase_invoices (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  position integer not null,
  supplier_code text,
  description text not null,
  ncm text,
  cfop text,
  unit text,
  quantity numeric(15, 4) not null check (quantity > 0),
  total_cost numeric(14, 2) not null check (total_cost >= 0),
  -- Sem produto = item que não entra no estoque (uso e consumo, por exemplo)
  product_id uuid references public.products (id),
  factor numeric(14, 4) not null default 1 check (factor > 0),
  stock_quantity numeric(14, 3),
  previous_cost numeric(14, 4),
  new_cost numeric(14, 4)
);

create index if not exists purchase_invoice_items_invoice_idx on public.purchase_invoice_items (invoice_id);
create index if not exists purchase_invoice_items_product_idx on public.purchase_invoice_items (product_id) where product_id is not null;

-- Código do fornecedor -> produto: a próxima nota já vem ligada
create table if not exists public.supplier_product_codes (
  company_id uuid not null references public.companies (id) on delete cascade,
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  supplier_code text not null,
  product_id uuid not null references public.products (id) on delete cascade,
  factor numeric(14, 4) not null default 1 check (factor > 0),
  primary key (supplier_id, supplier_code)
);

create index if not exists supplier_product_codes_product_idx on public.supplier_product_codes (product_id);
create index if not exists supplier_product_codes_company_idx on public.supplier_product_codes (company_id);

-- Venda de produto no Caixa: quantidade quebrada (1,250 kg)
alter table public.cash_sale_items
  add column if not exists product_id uuid references public.products (id);
alter table public.cash_sale_items drop constraint if exists cash_sale_items_quantity_check;
alter table public.cash_sale_items alter column quantity type numeric(14, 3);
alter table public.cash_sale_items add constraint cash_sale_items_quantity_check
  check (quantity > 0 and quantity <= 99999);
create index if not exists cash_sale_items_product_idx on public.cash_sale_items (product_id) where product_id is not null;

create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  -- Ordem em que aconteceu no sistema: é por ela que o saldo e o custo médio são calculados
  seq bigint generated always as identity,
  company_id uuid not null references public.companies (id) on delete cascade,
  user_id uuid default auth.uid(),
  product_id uuid not null references public.products (id) on delete cascade,
  movement_date date not null,
  direction text not null check (direction in ('entrada', 'saida')),
  origin text not null check (origin in ('inicial', 'manual', 'nfe', 'venda', 'cancelamento')),
  document_number text,
  supplier_id uuid references public.suppliers (id) on delete set null,
  client_id uuid references public.clients (id) on delete set null,
  party_name text,
  quantity numeric(14, 3) not null check (quantity > 0),
  unit_value numeric(14, 4) not null default 0 check (unit_value >= 0),
  total numeric(14, 2) not null default 0 check (total >= 0),
  -- Entrada com custo: entra na conta do custo médio
  changes_cost boolean not null default false,
  balance_after numeric(14, 3) not null,
  notes text,
  sale_id uuid references public.cash_sales (id) on delete cascade,
  sale_item_id uuid references public.cash_sale_items (id) on delete cascade,
  invoice_id uuid references public.purchase_invoices (id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists stock_movements_product_idx on public.stock_movements (product_id, seq);
create index if not exists stock_movements_company_date_idx on public.stock_movements (company_id, movement_date);
create index if not exists stock_movements_sale_idx on public.stock_movements (sale_id) where sale_id is not null;
create index if not exists stock_movements_invoice_idx on public.stock_movements (invoice_id) where invoice_id is not null;
create index if not exists stock_movements_supplier_idx on public.stock_movements (supplier_id) where supplier_id is not null;
create index if not exists stock_movements_client_idx on public.stock_movements (client_id) where client_id is not null;

alter table public.payables
  add column if not exists purchase_invoice_id uuid references public.purchase_invoices (id) on delete set null;
create index if not exists payables_purchase_invoice_idx on public.payables (purchase_invoice_id) where purchase_invoice_id is not null;

-- Só leitura pela tela; quem grava são as funções abaixo
do $$
declare
  t text;
begin
  foreach t in array array['purchase_invoices', 'purchase_invoice_items', 'supplier_product_codes', 'stock_movements'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
  end loop;
end $$;

create policy purchase_invoices_select on public.purchase_invoices
  for select to authenticated
  using (company_id = (select public.current_company_id()) and (select public.has_module_permission('importacao_nfe', 'view')));

create policy purchase_invoice_items_select on public.purchase_invoice_items
  for select to authenticated
  using (company_id = (select public.current_company_id()) and (select public.has_module_permission('importacao_nfe', 'view')));

create policy supplier_product_codes_select on public.supplier_product_codes
  for select to authenticated
  using (company_id = (select public.current_company_id()) and (select public.has_module_permission('importacao_nfe', 'view')));

create policy stock_movements_select on public.stock_movements
  for select to authenticated
  using (
    company_id = (select public.current_company_id())
    and ((select public.has_module_permission('estoque', 'view')) or (select public.has_module_permission('produtos', 'view')))
  );

---------------------------------------------------------------------------
-- 5) CONTAS DO ESTOQUE (uso interno)
---------------------------------------------------------------------------
-- 1.250 -> "1,25"
create or replace function public.qty_br(p_value numeric)
returns text
language sql
immutable
as $$
  select replace(trim_scale(p_value)::text, '.', ',');
$$;

-- Uma movimentação por vez em cada empresa: o saldo nunca é lido pela metade
create or replace function public.stock_lock(p_company uuid)
returns void
language sql
set search_path = public
as $$
  select pg_advisory_xact_lock(hashtextextended('stock:' || p_company::text, 0));
$$;

-- Registra a movimentação e atualiza saldo e custo médio
create or replace function public.stock_apply(
  p_product_id uuid,
  p_movement public.stock_movements
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.products%rowtype;
  m public.stock_movements := p_movement;
  v_balance numeric(14, 3);
  v_average numeric(14, 4);
  v_id uuid;
begin
  perform public.stock_lock((select company_id from public.products where id = p_product_id));
  select * into p from public.products where id = p_product_id for update;

  if not found then
    raise exception 'Produto não encontrado. Atualize a página.';
  end if;

  if m.quantity is null or m.quantity <= 0 then
    raise exception 'Informe a quantidade de "%".', p.description;
  end if;

  v_average := p.average_cost;

  if m.direction = 'saida' then
    v_balance := p.stock_quantity - m.quantity;

    if v_balance < 0 and not (select allow_negative_stock from public.companies where id = p.company_id) then
      raise exception 'Estoque insuficiente de "%": tem % % e a saída é de %.',
        p.description, public.qty_br(p.stock_quantity), p.unit, public.qty_br(m.quantity);
    end if;
  else
    v_balance := p.stock_quantity + m.quantity;

    if coalesce(m.changes_cost, false) then
      -- Sem saldo anterior, o custo médio é o desta entrada
      v_average := case when p.stock_quantity <= 0 then m.unit_value
        else (p.stock_quantity * p.average_cost + m.quantity * m.unit_value) / (p.stock_quantity + m.quantity) end;
    end if;
  end if;

  insert into public.stock_movements (
    company_id, user_id, product_id, movement_date, direction, origin, document_number,
    supplier_id, client_id, party_name, quantity, unit_value, total, changes_cost, balance_after, notes,
    sale_id, sale_item_id, invoice_id
  ) values (
    p.company_id, auth.uid(), p.id, m.movement_date, m.direction, m.origin, m.document_number,
    m.supplier_id, m.client_id, m.party_name, m.quantity, coalesce(m.unit_value, 0), coalesce(m.total, 0),
    coalesce(m.changes_cost, false), v_balance, m.notes, m.sale_id, m.sale_item_id, m.invoice_id
  )
  returning id into v_id;

  update public.products set stock_quantity = v_balance, average_cost = v_average where id = p.id;

  return v_id;
end;
$$;

-- Refaz saldo e custo médio do começo (depois de excluir uma movimentação)
create or replace function public.stock_recalculate(p_product_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.products%rowtype;
  r record;
  v_balance numeric(14, 3) := 0;
  v_average numeric(14, 4) := 0;
begin
  select * into p from public.products where id = p_product_id for update;

  for r in select * from public.stock_movements where product_id = p.id order by seq loop
    if r.direction = 'saida' then
      v_balance := v_balance - r.quantity;
    else
      if r.changes_cost then
        v_average := case when v_balance <= 0 then r.unit_value
          else (v_balance * v_average + r.quantity * r.unit_value) / (v_balance + r.quantity) end;
      end if;

      v_balance := v_balance + r.quantity;
    end if;

    if r.balance_after <> v_balance then
      update public.stock_movements set balance_after = v_balance where id = r.id;
    end if;
  end loop;

  if v_balance < 0 and v_balance < p.stock_quantity
     and not (select allow_negative_stock from public.companies where id = p.company_id) then
    raise exception 'Não dá para desfazer: "%" ficaria com estoque negativo (%), porque parte já saiu.',
      p.description, public.qty_br(v_balance);
  end if;

  update public.products set stock_quantity = v_balance, average_cost = v_average where id = p.id;
end;
$$;

-- Produto cadastrado já com estoque: vira a primeira movimentação
create or replace function public.products_initial_stock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.stock_movements (
    company_id, user_id, product_id, movement_date, direction, origin, quantity, unit_value, total,
    changes_cost, balance_after, notes
  ) values (
    new.company_id, auth.uid(), new.id, public.today_br(), 'entrada', 'inicial', new.stock_quantity,
    new.cost_price, round(new.cost_price * new.stock_quantity, 2), new.cost_price > 0, new.stock_quantity, 'Estoque inicial'
  );

  return null;
end;
$$;

drop trigger if exists products_initial_stock on public.products;
create trigger products_initial_stock
  after insert on public.products
  for each row when (new.stock_quantity > 0)
  execute function public.products_initial_stock();

---------------------------------------------------------------------------
-- 6) MOVIMENTAÇÃO MANUAL
---------------------------------------------------------------------------
create or replace function public.create_stock_movement(
  p_product_id uuid,
  p_direction text,
  p_date date,
  p_quantity numeric,
  p_unit_value numeric default 0,
  p_document text default null,
  p_supplier_id uuid default null,
  p_client_id uuid default null,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  company uuid := public.current_company_id();
  p public.products%rowtype;
  m public.stock_movements%rowtype;
  v_id uuid;
begin
  if company is null then
    raise exception 'Abra uma empresa primeiro.';
  end if;

  if not public.has_module_permission('estoque', 'create') then
    raise exception 'Você não tem permissão para movimentar o estoque.';
  end if;

  select * into p from public.products where id = p_product_id and company_id = company;

  if not found then
    raise exception 'Escolha o produto.';
  end if;

  if not p.track_stock then
    raise exception 'O produto "%" não controla estoque. Ligue em Cadastro de produtos, aba Estoque.', p.description;
  end if;

  if p_direction is null or p_direction not in ('entrada', 'saida') then
    raise exception 'Escolha se é entrada ou saída.';
  end if;

  if p_date is null or p_date > public.today_br() then
    raise exception 'Informe uma data até hoje.';
  end if;

  if p_quantity is null or round(p_quantity, 3) <= 0 or p_quantity > 9999999 then
    raise exception 'Informe uma quantidade maior que zero.';
  end if;

  if coalesce(p_unit_value, 0) < 0 then
    raise exception 'O valor não pode ser negativo.';
  end if;

  m.direction := p_direction;
  m.origin := 'manual';
  m.movement_date := p_date;
  m.quantity := round(p_quantity, 3);
  m.unit_value := round(coalesce(p_unit_value, 0), 4);
  m.total := round(m.quantity * m.unit_value, 2);
  m.changes_cost := p_direction = 'entrada' and m.unit_value > 0;
  m.document_number := nullif(btrim(coalesce(p_document, '')), '');
  m.notes := left(nullif(btrim(coalesce(p_notes, '')), ''), 500);

  if p_direction = 'entrada' and p_supplier_id is not null then
    select id, name into m.supplier_id, m.party_name from public.suppliers where id = p_supplier_id and company_id = company;
    if not found then raise exception 'Fornecedor não encontrado nesta empresa.'; end if;
  elsif p_direction = 'saida' and p_client_id is not null then
    select id, name into m.client_id, m.party_name from public.clients where id = p_client_id and company_id = company;
    if not found then raise exception 'Cliente não encontrado nesta empresa.'; end if;
  end if;

  v_id := public.stock_apply(p.id, m);

  perform public.audit_write(
    company, 'Estoque', 'movimentou',
    'Lançou ' || case when p_direction = 'entrada' then 'entrada' else 'saída' end || ' manual de '
      || public.qty_br(m.quantity) || ' ' || p.unit || ' de "' || p.description || '"'
      || case when m.notes is not null then ' — ' || m.notes else '' end,
    p.id
  );

  return v_id;
end;
$$;

create or replace function public.delete_stock_movement(p_movement_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  company uuid := public.current_company_id();
  m public.stock_movements%rowtype;
  p public.products%rowtype;
begin
  if not public.has_module_permission('estoque', 'delete') then
    raise exception 'Você não tem permissão para excluir movimentação de estoque.';
  end if;

  perform public.stock_lock(company);
  select * into m from public.stock_movements where id = p_movement_id and company_id = company for update;

  if not found then
    raise exception 'Movimentação não encontrada. Atualize a página.';
  end if;

  if m.origin = 'nfe' then
    raise exception 'Esta entrada veio de uma NF-e. Desfaça a importação da nota em Importação de NF-e.';
  elsif m.origin in ('venda', 'cancelamento') then
    raise exception 'Esta movimentação veio de uma venda. Ela só muda cancelando a venda no Caixa.';
  end if;

  select * into p from public.products where id = m.product_id;
  delete from public.stock_movements where id = m.id;
  perform public.stock_recalculate(m.product_id);

  perform public.audit_write(
    company, 'Estoque', 'excluiu',
    'Excluiu a ' || case when m.direction = 'entrada' then 'entrada' else 'saída' end || ' de '
      || public.qty_br(m.quantity) || ' ' || p.unit || ' de "' || p.description || '" do dia ' || public.audit_date(m.movement_date::text),
    p.id
  );
end;
$$;

---------------------------------------------------------------------------
-- 7) IMPORTAÇÃO DE NF-e (tudo ou nada)
---------------------------------------------------------------------------
create or replace function public.import_purchase_invoice(
  p_invoice jsonb,
  p_supplier jsonb,
  p_items jsonb,
  p_payables jsonb default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  company uuid := public.current_company_id();
  s public.suppliers%rowtype;
  p public.products%rowtype;
  m public.stock_movements%rowtype;
  item jsonb;
  np jsonb;
  parcel jsonb;
  v_invoice uuid;
  v_key text := upper(regexp_replace(coalesce(p_invoice->>'access_key', ''), '[^0-9A-Za-z]', '', 'g'));
  v_number text := nullif(btrim(coalesce(p_invoice->>'number', '')), '');
  v_issue date := (p_invoice->>'issue_date')::date;
  v_entry date := coalesce((p_invoice->>'entry_date')::date, public.today_br());
  v_update_cost boolean := coalesce((p_invoice->>'update_cost')::boolean, true);
  v_document text := upper(regexp_replace(coalesce(p_supplier->>'document', ''), '[^0-9A-Za-z]', '', 'g'));
  v_product uuid;
  v_quantity numeric(15, 4);
  v_factor numeric(14, 4);
  v_stock numeric(14, 3);
  v_cost numeric(14, 2);
  v_unit_cost numeric(14, 4);
  v_position integer := 0;
  v_entries integer := 0;
  v_created integer := 0;
  v_count integer;
  v_group uuid := gen_random_uuid();
  v_i integer := 0;
  v_value numeric(14, 2);
  v_account uuid;
begin
  if company is null then
    raise exception 'Abra uma empresa primeiro.';
  end if;

  if not public.has_module_permission('importacao_nfe', 'create') then
    raise exception 'Você não tem permissão para importar NF-e.';
  end if;

  if v_key !~ '^[0-9A-Z]{44}$' or v_number is null or v_issue is null then
    raise exception 'Nota sem chave de acesso, número ou data. Confira o arquivo.';
  end if;

  if v_entry > public.today_br() or v_entry < v_issue then
    raise exception 'A data de entrada precisa ser entre a emissão da nota e hoje.';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 990 then
    raise exception 'Nota sem itens.';
  end if;

  -- Trava: a mesma nota não entra duas vezes
  perform public.stock_lock(company);

  if exists (select 1 from public.purchase_invoices where company_id = company and access_key = v_key) then
    raise exception 'A NF-e nº % já foi importada.', v_number;
  end if;

  -- Fornecedor: o escolhido, o do mesmo CNPJ/CPF, ou um novo
  if p_supplier->>'id' is not null then
    select * into s from public.suppliers where id = (p_supplier->>'id')::uuid and company_id = company;
    if not found then raise exception 'Fornecedor não encontrado nesta empresa.'; end if;
  else
    if v_document <> '' then
      select * into s from public.suppliers
       where company_id = company and upper(regexp_replace(coalesce(document, ''), '[^0-9A-Za-z]', '', 'g')) = v_document
       order by active desc, created_at limit 1;
    end if;

    if s.id is null then
      if not public.has_module_permission('fornecedores', 'create') then
        raise exception 'O fornecedor da nota não está cadastrado e você não tem permissão para cadastrar.';
      end if;

      if nullif(btrim(coalesce(p_supplier->>'name', '')), '') is null then
        raise exception 'Nota sem o nome do fornecedor.';
      end if;

      insert into public.suppliers (
        user_id, company_id, name, document, trade_name, state_registration, type, phone, email,
        zip_code, street, address_number, complement, neighborhood, city, state, city_code
      ) values (
        auth.uid(), company, btrim(p_supplier->>'name'), nullif(p_supplier->>'document', ''), nullif(p_supplier->>'trade_name', ''),
        nullif(p_supplier->>'state_registration', ''), nullif(p_supplier->>'type', ''), nullif(p_supplier->>'phone', ''), nullif(p_supplier->>'email', ''),
        nullif(p_supplier->>'zip_code', ''), nullif(p_supplier->>'street', ''), nullif(p_supplier->>'address_number', ''),
        nullif(p_supplier->>'complement', ''), nullif(p_supplier->>'neighborhood', ''), nullif(p_supplier->>'city', ''),
        nullif(p_supplier->>'state', ''), nullif(p_supplier->>'city_code', '')
      )
      returning * into s;
    end if;
  end if;

  insert into public.purchase_invoices (
    company_id, user_id, access_key, number, series, issue_date, entry_date, supplier_id, supplier_name, total, update_cost
  ) values (
    company, auth.uid(), v_key, v_number, nullif(p_invoice->>'series', ''), v_issue, v_entry, s.id, s.name,
    round(coalesce((p_invoice->>'total')::numeric, 0), 2), v_update_cost
  )
  returning id into v_invoice;

  for item in select value from jsonb_array_elements(p_items) loop
    v_position := v_position + 1;
    v_product := (item->>'product_id')::uuid;
    np := case when jsonb_typeof(item->'new_product') = 'object' then item->'new_product' end;
    v_quantity := (item->>'quantity')::numeric;
    v_factor := coalesce((item->>'factor')::numeric, 1);
    v_cost := round(coalesce((item->>'total_cost')::numeric, 0), 2);

    if v_quantity is null or v_quantity <= 0 or v_factor <= 0 or v_cost < 0 then
      raise exception 'Confira a quantidade do item % da nota.', v_position;
    end if;

    v_stock := round(v_quantity * v_factor, 3);

    if (v_product is not null or np is not null) and v_stock <= 0 then
      raise exception 'Confira a quantidade do item % da nota.', v_position;
    end if;

    p := null;
    v_unit_cost := case when v_stock > 0 then round(v_cost / v_stock, 4) else 0 end;

    if v_product is not null then
      select * into p from public.products where id = v_product and company_id = company for update;
      if not found then raise exception 'Produto do item % não encontrado. Atualize a página.', v_position; end if;
    elsif np is not null then
      if not public.has_module_permission('produtos', 'create') then
        raise exception 'Você não tem permissão para cadastrar produtos. Ligue os itens a produtos que já existem.';
      end if;

      insert into public.products (
        company_id, user_id, code, barcode, description, unit, supplier_id, cost_price, sale_price,
        ncm, cest, origin, management_account_id, management_category
      ) values (
        company, auth.uid(), np->>'code', nullif(np->>'barcode', ''), np->>'description', coalesce(nullif(np->>'unit', ''), 'UN'),
        s.id, v_unit_cost, round(coalesce((np->>'sale_price')::numeric, 0), 2),
        nullif(np->>'ncm', ''), nullif(np->>'cest', ''), coalesce((np->>'origin')::smallint, 0),
        (np->>'management_account_id')::uuid, nullif(np->>'management_category', '')
      )
      returning * into p;

      v_created := v_created + 1;
    end if;

    insert into public.purchase_invoice_items (
      invoice_id, company_id, position, supplier_code, description, ncm, cfop, unit, quantity, total_cost,
      product_id, factor, stock_quantity, previous_cost, new_cost
    ) values (
      v_invoice, company, v_position, nullif(item->>'supplier_code', ''), coalesce(nullif(btrim(item->>'description'), ''), 'Item ' || v_position),
      nullif(item->>'ncm', ''), nullif(item->>'cfop', ''), nullif(item->>'unit', ''), v_quantity, v_cost,
      p.id, v_factor, case when p.id is not null then v_stock end,
      case when v_product is not null and v_update_cost then p.cost_price end,
      case when v_product is not null and v_update_cost and v_unit_cost > 0 then v_unit_cost end
    );

    continue when p.id is null;

    if p.track_stock then
      m := null;
      m.direction := 'entrada';
      m.origin := 'nfe';
      m.movement_date := v_entry;
      m.document_number := v_number;
      m.supplier_id := s.id;
      m.party_name := s.name;
      m.quantity := v_stock;
      m.unit_value := v_unit_cost;
      m.total := v_cost;
      m.changes_cost := v_unit_cost > 0;
      m.invoice_id := v_invoice;
      perform public.stock_apply(p.id, m);
      v_entries := v_entries + 1;
    end if;

    if v_product is not null and v_update_cost and v_unit_cost > 0 then
      update public.products set cost_price = v_unit_cost where id = p.id;
    end if;

    if nullif(item->>'supplier_code', '') is not null then
      insert into public.supplier_product_codes (company_id, supplier_id, supplier_code, product_id, factor)
      values (company, s.id, item->>'supplier_code', p.id, v_factor)
      on conflict (supplier_id, supplier_code) do update set product_id = excluded.product_id, factor = excluded.factor;
    end if;
  end loop;

  -- Parcelas da nota no Contas a Pagar (se a pessoa quis)
  if p_payables is not null and jsonb_typeof(p_payables->'parcels') = 'array' and jsonb_array_length(p_payables->'parcels') > 0 then
    if not public.has_module_permission('contas_pagar', 'create') then
      raise exception 'Você não tem permissão para lançar no Contas a Pagar.';
    end if;

    v_count := jsonb_array_length(p_payables->'parcels');
    v_account := (p_payables->>'management_account_id')::uuid;

    if v_count > 120 then
      raise exception 'Parcelas demais (máximo 120).';
    end if;

    if v_account is not null and not exists (
      select 1 from public.management_accounts where id = v_account and company_id = company and type = 'despesa'
    ) then
      raise exception 'Escolha uma conta gerencial de despesa desta empresa.';
    end if;

    for parcel in select value from jsonb_array_elements(p_payables->'parcels') loop
      v_i := v_i + 1;
      v_value := round((parcel->>'amount')::numeric, 2);

      if (parcel->>'due_date') is null or v_value is null or v_value <= 0 then
        raise exception 'Confira o vencimento e o valor da %ª parcela.', v_i;
      end if;

      insert into public.payables (
        user_id, company_id, supplier_id, description, document_number, category, management_account_id,
        original_value, interest, penalty, issue_date, due_date, status,
        installment_group_id, installment_index, installment_count, purchase_invoice_id, is_boleto
      ) values (
        auth.uid(), company, s.id,
        'NF-e ' || v_number || ' - ' || s.name || case when v_count > 1 then ' (' || v_i || '/' || v_count || ')' else '' end,
        v_number, nullif(p_payables->>'category', ''), v_account,
        v_value, 0, 0, v_issue, (parcel->>'due_date')::date, 'pendente',
        v_group, v_i, v_count, v_invoice, coalesce((p_payables->>'is_boleto')::boolean, false)
      );
    end loop;
  end if;

  perform public.audit_write(
    company, 'Estoque', 'importou NF-e',
    'Importou a NF-e nº ' || v_number || ' de "' || s.name || '" (' || public.audit_money(p_invoice->>'total') || '): '
      || v_entries || ' entrada(s) no estoque'
      || case when v_created > 0 then ', ' || v_created || ' produto(s) novo(s)' else '' end
      || case when v_i > 0 then ', ' || v_i || ' parcela(s) no Contas a Pagar' else '' end,
    v_invoice
  );

  return v_invoice;
end;
$$;

create or replace function public.undo_purchase_invoice(p_invoice_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  company uuid := public.current_company_id();
  i public.purchase_invoices%rowtype;
  r record;
  v_products uuid[];
  v_payables integer;
begin
  if not public.has_module_permission('importacao_nfe', 'delete') then
    raise exception 'Você não tem permissão para desfazer a importação.';
  end if;

  perform public.stock_lock(company);
  select * into i from public.purchase_invoices where id = p_invoice_id and company_id = company for update;

  if not found then
    raise exception 'Nota não encontrada. Atualize a página.';
  end if;

  perform 1 from public.payables where purchase_invoice_id = i.id order by id for update;

  if exists (select 1 from public.payables where purchase_invoice_id = i.id and status <> 'pendente') then
    raise exception 'A NF-e nº % tem parcela já paga ou renegociada. Estorne em Contas a Pagar antes de desfazer.', i.number;
  end if;

  select count(*) into v_payables from public.payables where purchase_invoice_id = i.id;

  if v_payables > 0 and not public.has_module_permission('contas_pagar', 'delete') then
    raise exception 'A nota tem parcelas no Contas a Pagar e você não tem permissão para excluir lá.';
  end if;

  delete from public.payables where purchase_invoice_id = i.id;

  -- Preço de custo volta ao de antes, se ninguém mudou depois
  for r in
    select product_id, previous_cost, new_cost from public.purchase_invoice_items
     where invoice_id = i.id and new_cost is not null order by position desc
  loop
    update public.products set cost_price = r.previous_cost where id = r.product_id and cost_price = r.new_cost;
  end loop;

  select array_agg(distinct product_id) into v_products from public.stock_movements where invoice_id = i.id;
  delete from public.purchase_invoices where id = i.id;

  for r in select unnest(v_products) as id order by 1 loop
    perform public.stock_recalculate(r.id);
  end loop;

  perform public.audit_write(
    company, 'Estoque', 'desfez NF-e',
    'Desfez a importação da NF-e nº ' || i.number || ' de "' || i.supplier_name || '"'
      || case when v_payables > 0 then ' e excluiu ' || v_payables || ' parcela(s) do Contas a Pagar' else '' end,
    i.id
  );
end;
$$;

---------------------------------------------------------------------------
-- 8) VENDA NO CAIXA: produto com baixa no estoque (o resto não mudou)
---------------------------------------------------------------------------
create or replace function public.finish_cash_sale(
  p_request_id uuid,
  p_cash_account_id uuid,
  p_items jsonb,
  p_expected_total numeric,
  p_payments jsonb,
  p_discount numeric default 0,
  p_client_id uuid default null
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
  prod public.products%rowtype;
  mov public.stock_movements%rowtype;
  cfg public.card_machine_settings%rowtype;
  machine public.card_machines%rowtype;
  pay public.cash_sale_payments%rowtype;
  item jsonb;
  parcel jsonb;
  v_sale uuid;
  v_number integer;
  v_position integer := 0;
  v_quantity numeric(14, 3);
  v_subtotal numeric(14, 2) := 0;
  v_discount numeric(14, 2) := round(coalesce(p_discount, 0), 2);
  v_total numeric(14, 2);
  v_paid numeric(14, 2) := 0;
  v_fees numeric(14, 2) := 0;
  v_sum numeric(14, 2);
  v_today date := public.today_br();
  v_last date;
  v_account uuid;
  v_category text;
  v_each numeric(14, 2);
  v_value numeric(14, 2);
  v_due date;
  v_group uuid;
  v_label text;
  v_methods text := '';
  v_receivable uuid;
  v_center uuid;
  v_payments integer;
  v_price numeric(14, 2);
  v_changed text := '';
  chg record;
  v_item uuid;
  v_consultation boolean := false;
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

  -- Trava do estoque antes de gravar qualquer item: a venda espera a importação de nota
  -- (ou outra movimentação) terminar, em vez de uma travar a outra
  if jsonb_typeof(p_items) = 'array' and exists (
    select 1 from jsonb_array_elements(p_items) x where x->>'product_id' is not null
  ) then
    perform public.stock_lock(company);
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

  if p_client_id is not null then
    select * into client from public.clients where id = p_client_id and company_id = company;

    if not found then
      raise exception 'Cliente não encontrado nesta empresa.';
    end if;
  end if;

  -- Itens: o preço é o do cadastro, ou o digitado na venda (só esta venda muda)
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Coloque pelo menos um item na venda.';
  end if;

  if jsonb_array_length(p_items) > 200 then
    raise exception 'Itens demais numa venda só (máximo 200).';
  end if;

  if (select count(x->>'charge_id') <> count(distinct x->>'charge_id') from jsonb_array_elements(p_items) x) then
    raise exception 'A mesma consulta está duas vezes na venda.';
  end if;

  for item in select value from jsonb_array_elements(p_items) loop
    -- Consulta da Psicologia finalizada e ainda não recebida
    if item->>'charge_id' is not null then
      -- Trava: a mesma consulta não é recebida em dois lugares ao mesmo tempo
      perform 1 from public.psych_sessions
        where company_id = company and (id = (item->>'charge_id')::uuid or receivable_id = (item->>'charge_id')::uuid)
        order by id for update;
      perform 1 from public.receivables where id = (item->>'charge_id')::uuid and company_id = company for update;

      select * into chg from public.psych_open_charges_of(company) c where c.charge_id = (item->>'charge_id')::uuid;

      if not found then
        raise exception 'Esta consulta já foi recebida ou cobrada. Atualize a página.';
      end if;

      if p_client_id is distinct from chg.client_id then
        raise exception 'A venda com consulta precisa ser no nome do paciente.';
      end if;

      v_consultation := true;
      v_subtotal := v_subtotal + chg.amount;
      continue;
    end if;

    -- Produto: aceita quantidade quebrada (1,250 kg); o estoque é conferido ao gravar
    if item->>'product_id' is not null then
      select * into prod from public.products
       where id = (item->>'product_id')::uuid and company_id = company;

      if not found then
        raise exception 'Produto não encontrado. Atualize a página.';
      end if;

      if not prod.active then
        raise exception 'O produto "%" está inativo.', prod.description;
      end if;

      if prod.sale_price <= 0 then
        raise exception 'O produto "%" está sem preço de venda no cadastro.', prod.description;
      end if;

      if (item->>'quantity') is null or (item->>'quantity')::numeric not between 0.001 and 99999
         or (item->>'quantity')::numeric <> round((item->>'quantity')::numeric, 3) then
        raise exception 'Quantidade inválida em "%".', prod.description;
      end if;

      v_quantity := (item->>'quantity')::numeric;

      if (item->>'unit_price') is not null then
        if (item->>'unit_price')::numeric not between 0.01 and 99999999.99 then
          raise exception 'Informe um preço maior que zero em "%".', prod.description;
        end if;

        if round((item->>'unit_price')::numeric, 2) <> prod.sale_price
           and not public.has_module_permission('caixa', 'update') then
          raise exception 'Você não tem permissão para alterar o preço no caixa.';
        end if;
      end if;

      v_price := coalesce((item->>'unit_price')::numeric, prod.sale_price);

      if round(v_price * v_quantity, 2) <= 0 then
        raise exception 'A quantidade de "%" é pequena demais: o total fica zerado.', prod.description;
      end if;

      v_subtotal := v_subtotal + round(v_price * v_quantity, 2);
      continue;
    end if;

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

    if (item->>'unit_price') is not null then
      if (item->>'unit_price')::numeric not between 0.01 and 99999999.99 then
        raise exception 'Informe um preço maior que zero em "%".', svc.description;
      end if;

      if round((item->>'unit_price')::numeric, 2) <> svc.unit_price
         and not public.has_module_permission('caixa', 'update') then
        raise exception 'Você não tem permissão para alterar o preço no caixa.';
      end if;
    end if;

    v_price := coalesce((item->>'unit_price')::numeric, svc.unit_price);
    v_subtotal := v_subtotal + round(v_price * v_quantity, 2);
  end loop;

  if v_discount < 0 then
    raise exception 'O desconto não pode ser negativo.';
  end if;

  if v_discount >= v_subtotal then
    raise exception 'O desconto precisa ser menor que o total da venda.';
  end if;

  v_total := v_subtotal - v_discount;

  if p_expected_total is null or round(p_expected_total, 2) <> v_total then
    raise exception 'O preço de algum item mudou (total agora: R$ %). Confira a venda de novo.', public.brl(v_total);
  end if;

  -- Formas de pagamento: a soma precisa fechar com o total
  if p_payments is null or jsonb_typeof(p_payments) <> 'array' or jsonb_array_length(p_payments) = 0 then
    raise exception 'Escolha a forma de pagamento.';
  end if;

  v_payments := jsonb_array_length(p_payments);

  if v_payments > 10 then
    raise exception 'Pagamentos demais numa venda só (máximo 10).';
  end if;

  if (select count(*) from jsonb_array_elements(p_payments) x where x->>'method' = 'dinheiro') > 1
     or (select count(*) from jsonb_array_elements(p_payments) x where x->>'method' = 'crediario') > 1 then
    raise exception 'Dinheiro e crediário só podem aparecer uma vez na mesma venda.';
  end if;

  for item in select value from jsonb_array_elements(p_payments) loop
    v_value := round((item->>'amount')::numeric, 2);

    if v_value is null or v_value <= 0 then
      raise exception 'Informe o valor pago em cada forma de pagamento.';
    end if;

    v_paid := v_paid + v_value;
  end loop;

  if v_paid <> v_total then
    raise exception 'A soma dos pagamentos (R$ %) é diferente do total da venda (R$ %).', public.brl(v_paid), public.brl(v_total);
  end if;

  -- Grava a venda (taxa, troco e resumo do pagamento entram no fim)
  select coalesce(max(number), 0) + 1 into v_number from public.cash_sales where company_id = company;

  insert into public.cash_sales (
    company_id, user_id, number, request_id, cash_session_id, cash_account_id,
    client_id, client_name, payment_method, subtotal, discount, total, net_amount
  ) values (
    company, auth.uid(), v_number, p_request_id, turn.id, cash.id,
    p_client_id, client.name, 'varias', v_subtotal, v_discount, v_total, v_total
  )
  returning id into v_sale;

  for item in select value from jsonb_array_elements(p_items) loop
    v_position := v_position + 1;

    if item->>'charge_id' is not null then
      select * into chg from public.psych_open_charges_of(company) c where c.charge_id = (item->>'charge_id')::uuid;

      insert into public.cash_sale_items (
        sale_id, company_id, position, service_code, description, quantity, unit_price, total,
        management_account_id, category, charge_kind, charge_due
      ) values (
        v_sale, company, v_position, 'CONSULTA', chg.description, 1, chg.amount, chg.amount,
        chg.management_account_id, chg.category, chg.kind, chg.due_date
      )
      returning id into v_item;

      -- A consulta passa a ser desta venda; a conta que estava em aberto sai
      update public.psych_sessions set sale_item_id = v_item, receivable_id = null
       where (chg.kind = 'sessao' and id = chg.charge_id) or (chg.kind = 'cobranca' and receivable_id = chg.charge_id);

      if chg.kind = 'cobranca' then
        update public.psych_packages set sale_item_id = v_item, receivable_id = null where receivable_id = chg.charge_id;
        perform public.psych_drop_receivable(chg.charge_id);
      end if;

      continue;
    end if;

    if item->>'product_id' is not null then
      v_quantity := (item->>'quantity')::numeric;
      select * into prod from public.products where id = (item->>'product_id')::uuid and company_id = company;

      v_price := coalesce((item->>'unit_price')::numeric, prod.sale_price);

      if v_price <> prod.sale_price then
        v_changed := v_changed || case when v_changed <> '' then '; ' else '' end
          || '"' || prod.description || '" de R$ ' || public.brl(prod.sale_price) || ' por R$ ' || public.brl(v_price);
      end if;

      insert into public.cash_sale_items (
        sale_id, company_id, position, product_id, service_code, description,
        quantity, unit_price, total, management_account_id, category, list_price
      ) values (
        v_sale, company, v_position, prod.id, prod.code, prod.description,
        v_quantity, v_price, round(v_price * v_quantity, 2), prod.management_account_id, prod.management_category,
        case when v_price <> prod.sale_price then prod.sale_price end
      )
      returning id into v_item;

      if prod.track_stock then
        mov := null;
        mov.direction := 'saida';
        mov.origin := 'venda';
        mov.movement_date := v_today;
        mov.document_number := 'VENDA-' || v_number;
        mov.client_id := p_client_id;
        mov.party_name := coalesce(client.name, 'Consumidor final');
        mov.quantity := v_quantity;
        mov.unit_value := v_price;
        mov.total := round(v_price * v_quantity, 2);
        mov.sale_id := v_sale;
        mov.sale_item_id := v_item;
        perform public.stock_apply(prod.id, mov);
      end if;

      continue;
    end if;

    v_quantity := (item->>'quantity')::integer;
    select * into svc from public.services where id = (item->>'service_id')::uuid and company_id = company;

    v_price := coalesce((item->>'unit_price')::numeric, svc.unit_price);

    if v_price <> svc.unit_price then
      v_changed := v_changed || case when v_changed <> '' then '; ' else '' end
        || '"' || svc.description || '" de R$ ' || public.brl(svc.unit_price) || ' por R$ ' || public.brl(v_price);
    end if;

    insert into public.cash_sale_items (
      sale_id, company_id, position, service_id, service_code, description,
      quantity, unit_price, total, management_account_id, category, list_price
    ) values (
      v_sale, company, v_position, svc.id, svc.code, svc.description,
      v_quantity, v_price, round(v_price * v_quantity, 2), svc.management_account_id, svc.category,
      case when v_price <> svc.unit_price then svc.unit_price end
    );
  end loop;

  -- Preço alterado por outra pessoa entre as duas leituras: desfaz tudo
  if (select sum(total) from public.cash_sale_items where sale_id = v_sale) <> v_subtotal then
    raise exception 'O preço de algum item mudou agora. Confira a venda de novo.';
  end if;

  -- Conta gerencial das contas a receber: a de maior valor na venda
  -- (os relatórios abrem a venda pelos itens quando há mais de uma)
  select i.management_account_id, max(i.category)
    into v_account, v_category
    from public.cash_sale_items i
   where i.sale_id = v_sale
   group by i.management_account_id
   order by sum(i.total) desc, (i.management_account_id is null), min(i.position)
   limit 1;

  v_position := 0;

  for item in select value from jsonb_array_elements(p_payments) loop
    v_position := v_position + 1;

    -- Começa limpo: nada de um pagamento passa para o seguinte
    pay := null;
    machine := null;
    cfg := null;
    bank := null;
    v_center := null;
    v_group := gen_random_uuid();

    pay.id := gen_random_uuid();
    pay.sale_id := v_sale;
    pay.company_id := company;
    pay.position := v_position;
    pay.method := item->>'method';
    pay.amount := round((item->>'amount')::numeric, 2);
    pay.change_amount := 0;
    pay.installments := 1;
    pay.fee_rate := 0;
    pay.fee_amount := 0;

    if pay.method is null or pay.method not in ('dinheiro', 'pix', 'debito', 'credito', 'crediario') then
      raise exception 'Escolha a forma de pagamento.';
    end if;

    if pay.method = 'dinheiro' then
      pay.received_amount := round(coalesce((item->>'received')::numeric, 0), 2);

      if pay.received_amount < pay.amount then
        raise exception 'O valor recebido (R$ %) é menor que o total em dinheiro (R$ %).',
          public.brl(pay.received_amount), public.brl(pay.amount);
      end if;

      pay.change_amount := pay.received_amount - pay.amount;

    elsif pay.method = 'pix' then
      select * into bank from public.bank_accounts
       where id = (item->>'bank_account_id')::uuid and company_id = company;

      if not found or bank.account_type <> 'banco' then
        raise exception 'Escolha a conta bancária que recebe o Pix.';
      end if;

      pay.bank_account_id := bank.id;

    elsif pay.method in ('debito', 'credito') then
      pay.card_brand := nullif(btrim(coalesce(item->>'card_brand', '')), '');

      if pay.method = 'credito' then
        pay.installments := coalesce((item->>'installments')::integer, 1);

        if pay.installments not between 1 and 24 then
          raise exception 'No cartão de crédito, escolha de 1 a 24 parcelas.';
        end if;

        if pay.card_brand is null then
          raise exception 'Escolha a bandeira do cartão.';
        end if;
      end if;

      -- Banco, prazo e taxa da máquina (a taxa é opcional)
      if item->>'card_machine_id' is not null then
        select * into machine from public.card_machines
         where id = (item->>'card_machine_id')::uuid and company_id = company;

        if not found then
          raise exception 'Maquininha não encontrada. Atualize a página.';
        end if;
      elsif (select count(*) from public.card_machines where company_id = company) > 1 then
        raise exception 'Escolha a maquininha.';
      else
        select * into machine from public.card_machines where company_id = company;
      end if;

      if machine.id is not null then
        -- Centro inativado depois do cadastro: a venda sai sem centro, em vez de travar
        select id into v_center from public.business_dimensions where id = machine.profit_center_id and active;

        cfg.debit_days := machine.debit_days;
        cfg.credit_days := machine.credit_days;
        pay.card_machine_id := machine.id;
        pay.card_machine_name := machine.name;
        pay.bank_account_id := machine.bank_account_id;

        -- Taxa da bandeira; sem ela, a de "todas as bandeiras"; sem nenhuma, 0
        select (r->>'rate')::numeric into pay.fee_rate
          from jsonb_array_elements(machine.rates) r
         where r->>'kind' = pay.method
           and pay.installments between (r->>'from')::integer and (r->>'to')::integer
           and (r->>'brand' is null or r->>'brand' = pay.card_brand)
         order by (r->>'brand' is null)
         limit 1;
      else
        -- Empresa sem nenhuma máquina no cadastro novo: vale a taxa única de antes, se houver
        select * into cfg from public.card_machine_settings where company_id = company;
        pay.fee_rate := case
          when pay.method = 'debito' then cfg.debit_rate
          when pay.installments > 1 then cfg.credit_installment_rate
          else cfg.credit_rate
        end;
      end if;

      pay.fee_rate := coalesce(pay.fee_rate, 0);
      pay.fee_amount := round(pay.amount * pay.fee_rate / 100, 2);

    else
      -- Crediário: sempre no nome de um cliente
      if p_client_id is null or lower(btrim(client.name)) like 'consumidor final%' then
        raise exception 'No crediário, escolha o cliente da venda (não pode ser Consumidor final).';
      end if;

      pay.parcels := item->'parcels';

      if pay.parcels is null or jsonb_typeof(pay.parcels) <> 'array'
         or jsonb_array_length(pay.parcels) not between 1 and 60 then
        raise exception 'No crediário, escolha de 1 a 60 parcelas.';
      end if;

      pay.installments := jsonb_array_length(pay.parcels);
      v_sum := 0;
      v_last := null;

      for i in 1..pay.installments loop
        parcel := pay.parcels->(i - 1);
        v_due := (parcel->>'due_date')::date;
        v_value := round((parcel->>'amount')::numeric, 2);

        if v_due is null then
          raise exception 'Informe a data do % vencimento.', case when i = 1 then 'primeiro' else i || 'º' end;
        end if;

        if v_due < v_today then
          raise exception 'O % vencimento não pode ser antes de hoje.', case when i = 1 then 'primeiro' else i || 'º' end;
        end if;

        if v_due < v_last then
          raise exception 'A %ª parcela não pode vencer antes da %ª.', i, i - 1;
        end if;

        if v_due > v_today + 3650 then
          raise exception 'Confira a data da %ª parcela: está longe demais.', i;
        end if;

        if v_value is null or v_value <= 0 then
          raise exception 'A %ª parcela precisa ter um valor maior que zero.', i;
        end if;

        v_sum := v_sum + v_value;
        v_last := v_due;
        pay.parcels := jsonb_set(pay.parcels, array[(i - 1)::text], jsonb_build_object('due_date', v_due, 'amount', v_value));
      end loop;

      if v_sum <> pay.amount then
        raise exception 'A soma das parcelas (R$ %) é diferente do valor no crediário (R$ %).', public.brl(v_sum), public.brl(pay.amount);
      end if;
    end if;

    pay.net_amount := pay.amount - pay.fee_amount;

    if round(pay.net_amount * 100) < pay.installments then
      raise exception 'Parcelas demais para o valor da venda: cada parcela precisa ter pelo menos R$ 0,01.';
    end if;

    insert into public.cash_sale_payments select pay.*;

    v_fees := v_fees + pay.fee_amount;
    v_label := case pay.method
      when 'dinheiro' then 'Dinheiro'
      when 'pix' then 'Pix'
      when 'debito' then 'Cartão de débito' || coalesce(' ' || pay.card_brand, '')
      when 'credito' then 'Cartão de crédito ' || pay.card_brand
      when 'crediario' then 'Crediário'
    end;
    v_methods := v_methods || case when v_position > 1 then ' + ' else '' end || v_label
      || case when pay.installments > 1 then ' em ' || pay.installments || 'x' else '' end
      || case when v_payments > 1 then ' R$ ' || public.brl(pay.amount) else '' end;

    -- Contas a receber: no cartão, os centavos que sobram ficam na 1ª parcela
    v_each := trunc(pay.net_amount / pay.installments, 2);

    for i in 1..pay.installments loop
      if pay.method = 'crediario' then
        v_value := (pay.parcels->(i - 1)->>'amount')::numeric;
        v_due := (pay.parcels->(i - 1)->>'due_date')::date;
      else
        v_value := case when i = 1 then pay.net_amount - v_each * (pay.installments - 1) else v_each end;
        v_due := case pay.method
          when 'debito' then v_today + coalesce(cfg.debit_days, 1)
          when 'credito' then v_today + coalesce(cfg.credit_days, 30) + 30 * (i - 1)
          else v_today
        end;
      end if;

      insert into public.receivables (
        user_id, company_id, client_id, sale_id, sale_payment_id, description, document_number, category,
        management_account_id, profit_center_id, original_value, interest, penalty, issue_date, due_date, notes, status,
        installment_group_id, installment_index, installment_count
      ) values (
        auth.uid(), company, p_client_id, v_sale, pay.id,
        'Venda nº ' || v_number || ' - ' || v_label
          || case when pay.installments > 1 then ' (' || i || '/' || pay.installments || ')' else '' end,
        'VENDA-' || v_number, v_category, v_account,
        v_center, v_value, 0, 0, v_today, v_due,
        nullif(concat_ws('. ',
          case when pay.fee_amount > 0
            then case when v_payments > 1 then 'Parte de R$ ' else 'Venda de R$ ' end || public.brl(pay.amount)
                 || ' menos a taxa da maquininha de R$ ' || public.brl(pay.fee_amount)
                 || ' (' || replace(pay.fee_rate::text, '.', ',') || '%)'
          end,
          'Maquininha: ' || pay.card_machine_name
        ), ''),
        'pendente', v_group, i, pay.installments
      )
      returning id into v_receivable;

      if pay.method = 'dinheiro' then
        perform public.settle_receivable_row(v_receivable, cash, v_today, v_value, 'Dinheiro', false, null);
      elsif pay.method = 'pix' then
        perform public.settle_receivable_row(v_receivable, bank, v_today, v_value, 'Pix', false, null);
      end if;
    end loop;
  end loop;

  -- Resumo na venda. Com uma forma só, os dados dela ficam também na venda
  update public.cash_sales s
     set payment_method = case when v_payments = 1 then p.method else 'varias' end,
         card_brand = case when v_payments = 1 then p.card_brand end,
         installments = case when v_payments = 1 then p.installments else 1 end,
         first_due_date = case when v_payments = 1 then (p.parcels->0->>'due_date')::date end,
         bank_account_id = case when v_payments = 1 then p.bank_account_id end,
         card_machine_id = case when v_payments = 1 then p.card_machine_id end,
         card_machine_name = case when v_payments = 1 then p.card_machine_name end,
         fee_rate = case when v_payments = 1 then p.fee_rate else 0 end,
         received_amount = (select max(received_amount) from public.cash_sale_payments where sale_id = v_sale),
         change_amount = (select sum(change_amount) from public.cash_sale_payments where sale_id = v_sale),
         fee_amount = v_fees,
         net_amount = v_total - v_fees
    from public.cash_sale_payments p
   where s.id = v_sale and p.sale_id = v_sale and p.position = 1;

  perform public.audit_write(
    company, 'Caixa', 'vendeu',
    'Fez a venda nº ' || v_number || ' de R$ ' || public.brl(v_total) || ' no caixa "' || cash.name || '" (' || v_methods || ')'
      || case when v_consultation then ' com consulta'
              when p_client_id is not null then ' para ' || client.name else '' end
      || case when v_discount > 0 then ', com desconto de R$ ' || public.brl(v_discount) else '' end
      || case when v_changed <> '' then ', com preço alterado: ' || v_changed else '' end,
    v_sale
  );

  return v_sale;
end;
$$;

-- Cancelou a venda: o que saiu do estoque volta
create or replace function public.cash_sale_return_stock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.stock_movements%rowtype;
  m public.stock_movements%rowtype;
begin
  for r in select * from public.stock_movements where sale_id = new.id and origin = 'venda' order by seq loop
    m := r;
    m.direction := 'entrada';
    m.origin := 'cancelamento';
    m.movement_date := public.today_br();
    m.changes_cost := false;
    m.notes := 'Venda nº ' || new.number || ' cancelada';
    perform public.stock_apply(r.product_id, m);
  end loop;

  return null;
end;
$$;

drop trigger if exists cash_sales_return_stock on public.cash_sales;
create trigger cash_sales_return_stock
  after update of status on public.cash_sales
  for each row when (old.status = 'finalizada' and new.status = 'cancelada')
  execute function public.cash_sale_return_stock();

---------------------------------------------------------------------------
-- 9) EXCLUSÃO COM MOVIMENTO: avisa e não deixa
---------------------------------------------------------------------------
create or replace function public.product_block_reason(p_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select 'O produto "' || p.description || '" tem movimentação de estoque ou venda e não pode ser excluído. Use "Inativar".'
    from public.products p
   where p.id = p_id
     and (exists (select 1 from public.stock_movements where product_id = p.id and origin <> 'inicial')
       or exists (select 1 from public.cash_sale_items where product_id = p.id)
       or exists (select 1 from public.purchase_invoice_items where product_id = p.id));
$$;

create or replace function public.supplier_block_reason(p_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select 'O fornecedor "' || s.name || '" tem nota de compra ou movimentação de estoque e não pode ser excluído. Use "Inativar".'
    from public.suppliers s
   where s.id = p_id
     and (exists (select 1 from public.purchase_invoices where supplier_id = s.id)
       or exists (select 1 from public.stock_movements where supplier_id = s.id));
$$;

create or replace function public.block_delete_with_stock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text;
begin
  -- Empresa sendo apagada: deixa a cascata seguir
  if not exists (select 1 from public.companies where id = old.company_id) then
    return old;
  end if;

  v_reason := case tg_table_name
    when 'products' then public.product_block_reason(old.id)
    else public.supplier_block_reason(old.id)
  end;

  if v_reason is not null then
    raise exception '%', v_reason;
  end if;

  return old;
end;
$$;

drop trigger if exists products_block_delete on public.products;
create trigger products_block_delete
  before delete on public.products
  for each row execute function public.block_delete_with_stock();

drop trigger if exists suppliers_block_stock on public.suppliers;
create trigger suppliers_block_stock
  before delete on public.suppliers
  for each row execute function public.block_delete_with_stock();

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
    when p_table = 'products' then (
      select public.product_block_reason(p.id)
        from public.products p where p.id = p_id and p.company_id = public.current_company_id()
    )
    else coalesce(
      public.delete_block_reason_for_company(p_table, p_id, public.current_company_id()),
      case when p_table = 'clients' then (
        select 'O cliente "' || c.name || '" tem cadastro no módulo Psicologia e não pode ser excluído. Use "Inativar".'
          from public.clients c
         where c.id = p_id and c.company_id = public.current_company_id()
           and exists (select 1 from public.psych_patients where client_id = c.id)
      ) end,
      case when p_table = 'suppliers' then (
        select public.supplier_block_reason(s.id)
          from public.suppliers s where s.id = p_id and s.company_id = public.current_company_id()
      ) end
    )
  end;
$$;

---------------------------------------------------------------------------
-- 10) REGISTRO DE ATIVIDADES
---------------------------------------------------------------------------
create or replace function public.audit_products()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  r jsonb := coalesce(n, o);
  v_name text := '"' || (r->>'description') || '" (código ' || (r->>'code') || ')';
  v_changes text[] := '{}';
  v_field record;
  -- Saldo e custo médio mudam sozinhos: não são alteração de cadastro
  v_ignore text[] := array['updated_at', 'stock_quantity', 'average_cost', 'description', 'code', 'sale_price', 'cost_price', 'active'];
  v_action text;
  v_msg text;
begin
  if tg_op = 'INSERT' then
    v_action := 'cadastrou';
    v_msg := 'Cadastrou o produto ' || v_name || ', preço de venda ' || public.audit_money(n->>'sale_price');
  elsif tg_op = 'DELETE' then
    -- Empresa sendo apagada: não há onde registrar
    if not exists (select 1 from public.companies where id = old.company_id) then
      return null;
    end if;
    v_action := 'excluiu';
    v_msg := 'Excluiu o produto ' || v_name;
  elsif (o->>'active') is distinct from (n->>'active') then
    v_action := case when new.active then 'reativou' else 'inativou' end;
    v_msg := case when new.active then 'Reativou' else 'Inativou' end || ' o produto ' || v_name;
  else
    for v_field in select * from (values ('code', 'código'), ('description', 'descrição')) as f(col, label) loop
      if (o->>v_field.col) is distinct from (n->>v_field.col) then
        v_changes := v_changes || (v_field.label || ' "' || (o->>v_field.col) || '" → "' || (n->>v_field.col) || '"');
      end if;
    end loop;

    for v_field in select * from (values ('sale_price', 'preço de venda'), ('cost_price', 'preço de custo')) as f(col, label) loop
      if (o->>v_field.col)::numeric is distinct from (n->>v_field.col)::numeric then
        v_changes := v_changes || (v_field.label || ' ' || public.audit_money(o->>v_field.col) || ' → ' || public.audit_money(n->>v_field.col));
      end if;
    end loop;

    if (o - v_ignore) is distinct from (n - v_ignore) then
      v_changes := v_changes || 'outros dados'::text;
    end if;

    if cardinality(v_changes) = 0 then
      return null;
    end if;

    v_action := 'alterou';
    v_msg := 'Alterou o produto ' || v_name || ': ' || array_to_string(v_changes, '; ');
  end if;

  perform public.audit_write((r->>'company_id')::uuid, 'Produtos', v_action, v_msg, (r->>'id')::uuid);
  return null;
end;
$$;

drop trigger if exists products_audit on public.products;
create trigger products_audit
  after insert or update or delete on public.products
  for each row execute function public.audit_products();

---------------------------------------------------------------------------
-- 11) QUEM PODE CHAMAR
---------------------------------------------------------------------------
revoke all on function public.apply_module_permissions(uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.my_company_features() from public, anon;
grant execute on function public.my_company_features() to authenticated;
revoke all on function public.audit_companies() from public, anon, authenticated;
revoke all on function public.products_guard_stock() from public, anon, authenticated;
revoke all on function public.products_validate() from public, anon, authenticated;
revoke all on function public.products_initial_stock() from public, anon, authenticated;
revoke all on function public.stock_lock(uuid) from public, anon, authenticated;
revoke all on function public.stock_apply(uuid, public.stock_movements) from public, anon, authenticated;
revoke all on function public.stock_recalculate(uuid) from public, anon, authenticated;
revoke all on function public.cash_sale_return_stock() from public, anon, authenticated;
revoke all on function public.product_block_reason(uuid) from public, anon, authenticated;
revoke all on function public.supplier_block_reason(uuid) from public, anon, authenticated;
revoke all on function public.block_delete_with_stock() from public, anon, authenticated;
revoke all on function public.audit_products() from public, anon, authenticated;

revoke all on function public.create_stock_movement(uuid, text, date, numeric, numeric, text, uuid, uuid, text) from public, anon;
grant execute on function public.create_stock_movement(uuid, text, date, numeric, numeric, text, uuid, uuid, text) to authenticated;
revoke all on function public.delete_stock_movement(uuid) from public, anon;
grant execute on function public.delete_stock_movement(uuid) to authenticated;
revoke all on function public.import_purchase_invoice(jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.import_purchase_invoice(jsonb, jsonb, jsonb, jsonb) to authenticated;
revoke all on function public.undo_purchase_invoice(uuid) from public, anon;
grant execute on function public.undo_purchase_invoice(uuid) to authenticated;
revoke all on function public.finish_cash_sale(uuid, uuid, jsonb, numeric, jsonb, numeric, uuid) from public, anon;
grant execute on function public.finish_cash_sale(uuid, uuid, jsonb, numeric, jsonb, numeric, uuid) to authenticated;
revoke all on function public.delete_block_reason(text, uuid) from public, anon;
grant execute on function public.delete_block_reason(text, uuid) to authenticated;

commit;

notify pgrst, 'reload schema';
