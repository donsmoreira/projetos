-- MOVIMENTAÇÕES MANUAIS: centro de custos/lucros e unidade de negócios
--
--   Saída avulsa (sangria, tarifa...):        centro de custos  + unidade
--   Entrada avulsa (suprimento, rendimento...): centro de lucros + unidade
--
-- Tudo OPCIONAL: quem não preencher lança exatamente como antes, e as
-- movimentações que já existem ficam sem preencher.
-- Pagamentos e recebimentos de contas continuam usando o centro da própria conta.
-- Centro/unidade usado em movimentação não pode ser excluído (só inativado).
--
-- Rode DEPOIS de 20261219_centros_nas_contas.sql.
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.
-- Pode rodar mais de uma vez sem problema.

---------------------------------------------------------------------------
-- 1) Campos novos
---------------------------------------------------------------------------
alter table public.bank_transactions
  add column if not exists cost_center_id uuid references public.business_dimensions (id),
  add column if not exists profit_center_id uuid references public.business_dimensions (id),
  add column if not exists business_unit_id uuid references public.business_dimensions (id);

create index if not exists bank_transactions_cost_center_idx on public.bank_transactions (cost_center_id) where cost_center_id is not null;
create index if not exists bank_transactions_profit_center_idx on public.bank_transactions (profit_center_id) where profit_center_id is not null;
create index if not exists bank_transactions_business_unit_idx on public.bank_transactions (business_unit_id) where business_unit_id is not null;

---------------------------------------------------------------------------
-- 2) Conferência: só quando algum dos campos foi preenchido
---------------------------------------------------------------------------
create or replace function public.bank_transactions_validate_dimensions()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  is_new boolean := tg_op = 'INSERT';
begin
  if new.cost_center_id is null and new.profit_center_id is null and new.business_unit_id is null then
    return new;
  end if;

  if new.transaction_type <> 'manual' then
    raise exception 'Centro e unidade só podem ser informados em movimentações manuais.';
  end if;

  if new.cost_center_id is not null and new.value >= 0 then
    raise exception 'Centro de custos é só para saídas. Em entradas, use o centro de lucros.';
  end if;

  if new.profit_center_id is not null and new.value < 0 then
    raise exception 'Centro de lucros é só para entradas. Em saídas, use o centro de custos.';
  end if;

  if is_new or new.cost_center_id is distinct from old.cost_center_id then
    perform public.check_business_dimension(
      new.cost_center_id, new.company_id, 'centro_custo', 'Centro de custos', true);
  end if;

  if is_new or new.profit_center_id is distinct from old.profit_center_id then
    perform public.check_business_dimension(
      new.profit_center_id, new.company_id, 'centro_lucro', 'Centro de lucros', true);
  end if;

  if is_new or new.business_unit_id is distinct from old.business_unit_id then
    perform public.check_business_dimension(
      new.business_unit_id, new.company_id, 'unidade_negocio', 'Unidade de negócios', true);
  end if;

  return new;
end;
$$;

revoke all on function public.bank_transactions_validate_dimensions() from public, anon, authenticated;

drop trigger if exists bank_transactions_validate_dimensions on public.bank_transactions;
create trigger bank_transactions_validate_dimensions
  before insert or update of cost_center_id, profit_center_id, business_unit_id, value, transaction_type
  on public.bank_transactions
  for each row execute function public.bank_transactions_validate_dimensions();

---------------------------------------------------------------------------
-- 3) Conciliação: lançamento avulso com centro e unidade
--    (a versão antiga sai para não ficarem duas com o mesmo nome; quem chama
--    sem os campos novos continua funcionando)
---------------------------------------------------------------------------
drop function if exists public.reconcile_statement_line_new(uuid, text);

create or replace function public.reconcile_statement_line_new(
  p_line_id uuid,
  p_description text default null,
  p_center_id uuid default null,
  p_business_unit_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  company uuid := public.current_company_id();
  line public.bank_statement_lines%rowtype;
  v_tx uuid;
begin
  if company is null then
    raise exception 'Abra uma empresa primeiro.';
  end if;

  if not public.has_module_permission('contas_bancarias', 'create') then
    raise exception 'Você não tem permissão para lançar movimentações nesta empresa.';
  end if;

  select * into line
    from public.bank_statement_lines
   where id = p_line_id and company_id = company
   for update;

  if not found then
    raise exception 'Lançamento do extrato não encontrado.';
  end if;

  if line.status <> 'pendente' then
    raise exception 'Este lançamento do extrato já foi conciliado ou ignorado.';
  end if;

  -- O centro é de custos na saída e de lucros na entrada; o gatilho confere
  insert into public.bank_transactions (
    user_id, company_id, bank_account_id, transaction_date, description, value,
    transaction_type, reference_type, reference_id,
    cost_center_id, profit_center_id, business_unit_id
  ) values (
    auth.uid(), company, line.bank_account_id, line.posted_date,
    coalesce(nullif(btrim(p_description), ''), line.description),
    line.amount, 'manual', 'statement', line.id,
    case when line.amount < 0 then p_center_id end,
    case when line.amount >= 0 then p_center_id end,
    p_business_unit_id
  )
  returning id into v_tx;

  update public.bank_statement_lines
     set status = 'conciliado',
         reconcile_kind = 'created',
         bank_transaction_id = v_tx,
         reconciled_by = auth.uid(),
         reconciled_at = now()
   where id = line.id;
end;
$$;

revoke all on function public.reconcile_statement_line_new(uuid, text, uuid, uuid) from public, anon;
grant execute on function public.reconcile_statement_line_new(uuid, text, uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
