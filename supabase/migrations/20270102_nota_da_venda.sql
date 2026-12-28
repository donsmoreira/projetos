-- =========================================================================
-- NFS-e montada a partir da VENDA DO CAIXA
--
--   * A nota fica ligada à venda e ao serviço vendido (uma nota por serviço).
--   * O mesmo serviço da venda não gera duas notas.
--   * Valor e desconto da nota são os da venda.
--   * A forma de pagamento é a usada no Caixa, e a nota NÃO lança de novo no
--     Contas a Receber (o dinheiro já entrou pela venda).
--   * Cancelar a venda cancela o rascunho da nota; com nota emitida, é preciso
--     cancelar a nota antes.
--
-- Não muda nenhuma nota nem venda já feita.
-- Rode DEPOIS de 20270101_pagamento_dividido.sql.
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.
-- Pode rodar mais de uma vez.
-- =========================================================================
begin;

---------------------------------------------------------------------------
-- 1) LIGAÇÃO DA NOTA COM A VENDA
---------------------------------------------------------------------------
alter table public.service_invoices
  add column if not exists sale_id uuid references public.cash_sales (id) on delete cascade,
  add column if not exists sale_item_id uuid references public.cash_sale_items (id) on delete cascade;

create index if not exists service_invoices_sale_idx
  on public.service_invoices (sale_id) where sale_id is not null;

create unique index if not exists service_invoices_sale_item_uidx
  on public.service_invoices (sale_item_id) where sale_item_id is not null and status <> 'cancelada';

---------------------------------------------------------------------------
-- 2) REGRAS DA NOTA DE VENDA
--    (o nome começa com "a_sale" para rodar antes dos outros gatilhos da nota)
---------------------------------------------------------------------------
create or replace function public.service_invoice_sale_rules()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  sale public.cash_sales%rowtype;
  item public.cash_sale_items%rowtype;
  pay public.cash_sale_payments%rowtype;
  v_before numeric;
begin
  if tg_op = 'UPDATE' then
    if new.sale_id is distinct from old.sale_id or new.sale_item_id is distinct from old.sale_item_id then
      raise exception 'A ligação da nota com a venda do Caixa não pode ser trocada.';
    end if;
  end if;

  if new.sale_id is null and new.sale_item_id is null then
    return new;
  end if;

  -- Emissão, retorno e cancelamento não mexem nos valores
  if new.status <> 'rascunho' then
    return new;
  end if;

  -- Trava a venda: não dá para cancelar nem montar outra nota ao mesmo tempo
  select * into sale from public.cash_sales where id = new.sale_id and company_id = new.company_id for update;

  if not found then
    raise exception 'Venda do Caixa não encontrada.';
  end if;

  select * into item from public.cash_sale_items where id = new.sale_item_id and sale_id = sale.id;

  if not found then
    raise exception 'O serviço não faz parte da venda nº %.', sale.number;
  end if;

  if sale.status <> 'finalizada' then
    raise exception 'A venda nº % está cancelada: não dá para montar nota dela.', sale.number;
  end if;

  if new.service_id is distinct from item.service_id then
    raise exception 'O serviço da nota precisa ser o que foi vendido na venda nº %.', sale.number;
  end if;

  if exists (
    select 1 from public.service_invoices
     where sale_item_id = item.id and status <> 'cancelada' and id <> new.id
  ) then
    raise exception 'Já existe nota deste serviço da venda nº %. Veja em Notas de serviço.', sale.number;
  end if;

  -- Desconto da venda dividido pelos serviços, sem sobrar nem faltar centavo
  select coalesce(sum(total), 0) into v_before
    from public.cash_sale_items where sale_id = sale.id and position < item.position;

  new.amount := item.total;
  new.unconditional_discount := round(sale.discount * (v_before + item.total) / sale.subtotal, 2)
    - round(sale.discount * v_before / sale.subtotal, 2);

  -- Resumo da forma de pagamento: a de maior valor. O detalhe fica na venda.
  select * into pay
    from public.cash_sale_payments where sale_id = sale.id
   order by amount desc, position limit 1;

  new.payment_method := coalesce(pay.method, 'pix');
  new.payment_term := case when new.payment_method in ('credito', 'crediario') then 'a_prazo' else 'a_vista' end;
  new.payment_account_id := null;
  new.installments := 1;
  new.first_due_date := null;
  new.card_interest_mode := 'sem_juros';
  new.card_interest_rate := 0;

  return new;
end;
$$;

drop trigger if exists service_invoices_a_sale on public.service_invoices;
create trigger service_invoices_a_sale
  before insert or update on public.service_invoices
  for each row execute function public.service_invoice_sale_rules();

---------------------------------------------------------------------------
-- 3) CANCELAR A VENDA: cuida das notas dela
---------------------------------------------------------------------------
create or replace function public.cash_sale_cancel_invoices()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_system text := coalesce(current_setting('razao.nfse_system', true), '');
begin
  if exists (
    select 1 from public.service_invoices
     where sale_id = new.id and status in ('processando', 'autorizada')
  ) then
    raise exception 'A venda nº % tem nota de serviço emitida. Cancele a nota em Notas de serviço antes de cancelar a venda.', new.number;
  end if;

  perform set_config('razao.nfse_system', 'on', true);

  update public.service_invoices
     set status = 'cancelada', canceled_at = now(), cancel_reason = 'Venda nº ' || new.number || ' do Caixa cancelada'
   where sale_id = new.id and status in ('rascunho', 'rejeitada');

  perform set_config('razao.nfse_system', v_system, true);

  return new;
end;
$$;

drop trigger if exists cash_sales_cancel_invoices on public.cash_sales;
create trigger cash_sales_cancel_invoices
  before update of status on public.cash_sales
  for each row when (old.status = 'finalizada' and new.status = 'cancelada')
  execute function public.cash_sale_cancel_invoices();

---------------------------------------------------------------------------
-- 4) NOTA AUTORIZADA: a de venda do Caixa não lança no Contas a Receber
---------------------------------------------------------------------------
create or replace function public.service_invoice_post_receivables(p_invoice_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  company uuid := public.current_company_id();
  inv public.service_invoices%rowtype;
  acc public.bank_accounts%rowtype;
  svc public.services%rowtype;
  p record;
  v_group uuid := gen_random_uuid();
  v_label text;
  v_method text;
  v_description text;
  v_id uuid;
  v_count integer := 0;
begin
  if company is null then
    raise exception 'Abra uma empresa primeiro.';
  end if;

  if not public.has_module_permission('notas_servico', 'settle') then
    raise exception 'Você não tem permissão para emitir notas nesta empresa.';
  end if;

  select * into inv
    from public.service_invoices
   where id = p_invoice_id and company_id = company
   for update;

  if not found then
    raise exception 'Nota não encontrada.';
  end if;

  if inv.status <> 'autorizada' then
    raise exception 'Só nota autorizada vai para o Contas a Receber.';
  end if;

  -- Nota de venda do Caixa: o dinheiro já foi lançado pela venda
  if inv.sale_id is not null then
    return 0;
  end if;

  if exists (select 1 from public.receivables where service_invoice_id = inv.id) then
    raise exception 'Esta nota já foi lançada no Contas a Receber.';
  end if;

  if round(inv.net_amount, 2) <= 0 then
    raise exception 'A nota não tem valor a receber (o líquido é zero).';
  end if;

  if inv.payment_term = 'a_prazo' and round(inv.net_amount * 100) < inv.installments then
    raise exception 'Parcelas demais para o valor da nota: cada parcela precisa ter pelo menos R$ 0,01.';
  end if;

  if inv.card_interest_mode <> 'sem_juros' then
    raise exception 'Juros do parcelamento no cartão ainda não estão disponíveis.';
  end if;

  select * into acc
    from public.bank_accounts
   where id = inv.payment_account_id and company_id = company;

  if not found then
    raise exception 'Escolha na nota a conta ou o caixa que recebe o pagamento.';
  end if;

  select * into svc from public.services where id = inv.service_id;

  v_method := case inv.payment_method
    when 'dinheiro' then 'Dinheiro'
    when 'pix' then 'Pix / depósito'
    when 'debito' then 'Cartão de débito'
    when 'crediario' then 'Crediário'
    when 'credito' then 'Cartão de crédito'
  end;

  v_label := 'NFS-e' || coalesce(' nº ' || inv.nfse_number, '') || ' - ' || left(inv.description, 120);

  for p in select * from public.service_invoice_payment_plan(inv.id) loop
    v_description := v_label || case when inv.installments > 1 then ' (' || p.installment || '/' || inv.installments || ')' else '' end;

    insert into public.receivables (
      user_id, company_id, client_id, description, category, management_account_id,
      original_value, interest, penalty, issue_date, due_date, notes, status,
      installment_group_id, installment_index, installment_count, service_invoice_id
    ) values (
      auth.uid(), company, inv.client_id, v_description, svc.category, svc.management_account_id,
      p.value, 0, 0, inv.issue_date, p.due_date,
      'Forma de pagamento: ' || v_method || case when inv.payment_term = 'a_prazo' then ' · recebe em: ' || acc.name else '' end,
      'pendente', v_group, p.installment, inv.installments, inv.id
    )
    returning id into v_id;

    if p.received then
      perform public.settle_receivable_row(v_id, acc, inv.issue_date, p.value, v_method, false, null);
    end if;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

---------------------------------------------------------------------------
-- 5) QUEM PODE CHAMAR
---------------------------------------------------------------------------
revoke all on function public.service_invoice_sale_rules() from public, anon, authenticated;
revoke all on function public.cash_sale_cancel_invoices() from public, anon, authenticated;
revoke all on function public.service_invoice_post_receivables(uuid) from public, anon;
grant execute on function public.service_invoice_post_receivables(uuid) to authenticated;

commit;

notify pgrst, 'reload schema';
