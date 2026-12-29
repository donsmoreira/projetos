-- CAIXA: recebimento de crediário com a forma de pagamento
--
-- Cada recebimento feito em "Receber crediário" passa a guardar a forma (dinheiro,
-- Pix, débito ou crédito) e o turno do caixa. É o que separa, nos fechamentos e
-- relatórios, o que é venda do que é recebimento de crediário.
--
-- No cartão, a parcela do cliente fica recebida e nasce uma conta a receber da
-- operadora, já com a taxa e a data da maquininha (igual à venda no cartão).
--
-- Rode DEPOIS de 20270115_documento_na_venda.sql.
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.
-- Pode rodar mais de uma vez sem problema. Não muda nenhuma conta que já existe.
begin;

---------------------------------------------------------------------------
-- 1) OS RECEBIMENTOS (só as funções abaixo gravam)
---------------------------------------------------------------------------
create table if not exists public.cash_receipts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  user_id uuid,
  -- código da tentativa: clicar duas vezes não recebe duas vezes
  request_id uuid not null,
  cash_session_id uuid not null references public.cash_sessions (id),
  cash_account_id uuid not null references public.bank_accounts (id),
  client_id uuid references public.clients (id) on delete set null,
  client_name text not null,
  status text not null default 'ativo' check (status in ('ativo', 'estornado')),
  method text not null check (method in ('dinheiro', 'pix', 'debito', 'credito')),
  amount numeric(14, 2) not null check (amount > 0),
  received_amount numeric(14, 2),
  change_amount numeric(14, 2) not null default 0,
  bank_account_id uuid references public.bank_accounts (id) on delete set null,
  card_brand text,
  card_machine_id uuid references public.card_machines (id) on delete set null,
  card_machine_name text,
  installments integer not null default 1,
  fee_amount numeric(14, 2) not null default 0,
  net_amount numeric(14, 2) not null,
  -- contas pagas: [{"description": "...", "amount": 50}]
  entries jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  reversed_at timestamptz,
  reversed_by uuid
);

create unique index if not exists cash_receipts_request_uidx on public.cash_receipts (company_id, request_id);
create index if not exists cash_receipts_session_idx on public.cash_receipts (cash_session_id);
create index if not exists cash_receipts_account_date_idx on public.cash_receipts (cash_account_id, created_at desc);

alter table public.cash_receipts enable row level security;
revoke all on public.cash_receipts from public, anon, authenticated;
grant select on public.cash_receipts to authenticated;
grant all on public.cash_receipts to service_role;

drop policy if exists cash_receipts_select on public.cash_receipts;
create policy cash_receipts_select on public.cash_receipts
  for select to authenticated
  using (company_id = (select public.current_company_id()));

alter table public.receivables
  -- conta do cliente que foi paga neste recebimento
  add column if not exists cash_receipt_id uuid references public.cash_receipts (id) on delete set null,
  -- conta da operadora do cartão, criada por este recebimento
  add column if not exists card_receipt_id uuid references public.cash_receipts (id) on delete set null;

create index if not exists receivables_cash_receipt_idx on public.receivables (cash_receipt_id) where cash_receipt_id is not null;
create index if not exists receivables_card_receipt_idx on public.receivables (card_receipt_id) where card_receipt_id is not null;

---------------------------------------------------------------------------
-- 2) BAIXA SEM CONTA (cartão): a mesma de antes, só não lança no banco
---------------------------------------------------------------------------
create or replace function public.settle_receivable_row(
  p_id uuid,
  p_account public.bank_accounts,
  p_date date,
  p_value numeric,
  p_notes text,
  p_keep_rest_open boolean,
  p_batch uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.receivables%rowtype;
  transaction_id uuid;
  v_value numeric := round(p_value, 2);
  v_total numeric;
  v_left numeric;
  v_take numeric;
  v_original numeric;
  v_penalty numeric;
  v_interest numeric;
begin
  select * into r from public.receivables where id = p_id;

  v_original := round(coalesce(r.original_value, 0), 2);
  v_penalty  := round(coalesce(r.penalty, 0), 2);
  v_interest := round(coalesce(r.interest, 0), 2);
  v_total    := v_original + v_penalty + v_interest;

  if v_value <= 0 then
    raise exception 'Informe um valor recebido maior que zero.';
  end if;

  if v_value > v_total then
    raise exception 'O valor recebido (R$ %) é maior que o total da conta "%" (R$ %). Se houve juros ou multa, lance na conta antes de baixar.',
      public.brl(v_value), r.description, public.brl(v_total);
  end if;

  if coalesce(p_keep_rest_open, true) and v_value < v_total then
    v_left := v_total - v_value;

    insert into public.receivables (
      user_id, company_id, client_id, description, category, management_account_id,
      original_value, interest, penalty, issue_date, due_date, notes, status,
      installment_group_id, installment_index, installment_count, partial_of
    ) values (
      r.user_id, r.company_id, r.client_id,
      case when r.description like '% (restante)' then r.description else r.description || ' (restante)' end,
      r.category, r.management_account_id,
      v_left, 0, 0, r.issue_date, r.due_date, r.notes, 'pendente',
      r.installment_group_id, r.installment_index, r.installment_count, r.id
    );

    v_take := least(v_original, v_left); v_original := v_original - v_take; v_left := v_left - v_take;
    v_take := least(v_penalty,  v_left); v_penalty  := v_penalty  - v_take; v_left := v_left - v_take;
    v_take := least(v_interest, v_left); v_interest := v_interest - v_take; v_left := v_left - v_take;
  end if;

  -- Sem conta = pago no cartão: o dinheiro só entra quando a operadora pagar
  if p_account.id is not null then
  insert into public.bank_transactions (
    user_id, company_id, bank_account_id, receivable_id, transaction_date, description, value,
    transaction_type, reference_type, reference_id
  ) values (
    auth.uid(), r.company_id, p_account.id, r.id, p_date,
    case when p_batch is null then 'Recebimento: ' else 'Recebimento em lote: ' end || r.description,
    v_value, 'receivable_receipt', 'receivable', r.id
  )
  returning id into transaction_id;
  end if;

  update public.receivables
     set status = 'recebido',
         original_value = v_original,
         penalty = v_penalty,
         interest = v_interest,
         payment_method = case when p_account.id is null then null when p_account.account_type = 'caixa' then 'caixa' else 'banco' end,
         payment_date = p_date,
         receipt_date = p_date,
         received_value = v_value,
         payment_notes = nullif(btrim(p_notes), ''),
         bank_account_id = p_account.id,
         bank_transaction_id = transaction_id,
         batch_id = p_batch,
         updated_at = now()
   where id = r.id;
end;
$$;

revoke all on function public.settle_receivable_row(uuid, public.bank_accounts, date, numeric, text, boolean, uuid) from public, anon, authenticated;

-- No registro de atividades, baixa sem conta aparece como "cartão"
create or replace function public.audit_account_name(p_id text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case when p_id is null then 'cartão'
              else coalesce((select name from public.bank_accounts where id::text = p_id), 'conta removida') end;
$$;

---------------------------------------------------------------------------
-- 3) RECEBER NO CAIXA
---------------------------------------------------------------------------
create or replace function public.cash_receive_receivables(
  p_request_id uuid,
  p_cash_account_id uuid,
  p_receivable_ids uuid[],
  p_expected_total numeric,
  p_value numeric,
  p_method text,
  p_keep_rest_open boolean default true,
  p_received numeric default null,
  p_bank_account_id uuid default null,
  p_card_machine_id uuid default null,
  p_card_brand text default null,
  p_installments integer default 1
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  company uuid := public.current_company_id();
  cash public.bank_accounts%rowtype;
  -- conta que recebe; no cartão fica vazia
  target public.bank_accounts%rowtype;
  turn public.cash_sessions%rowtype;
  card record;
  r record;
  g record;
  v_receipt uuid;
  v_ids uuid[];
  v_count integer;
  v_clients integer;
  v_client uuid;
  v_client_name text;
  v_total numeric;
  v_value numeric := round(p_value, 2);
  v_received numeric;
  v_left numeric;
  v_share numeric;
  v_shares numeric := 0;
  v_first uuid;
  v_batch uuid;
  v_today date := public.today_br();
  v_installments integer := 1;
  v_label text;
  v_note text;
  v_entries jsonb;
  v_sum numeric := 0;
  v_net_done numeric := 0;
  v_net numeric;
  v_each numeric;
  v_group uuid;
begin
  if company is null then
    raise exception 'Abra uma empresa primeiro.';
  end if;

  if not public.has_module_permission('caixa', 'view') or not public.has_module_permission('contas_receber', 'settle') then
    raise exception 'Você não tem permissão para receber contas no caixa.';
  end if;

  if p_request_id is null then
    raise exception 'Recebimento sem código. Atualize a página e tente de novo.';
  end if;

  -- Um por vez na empresa: a segunda tentativa do mesmo recebimento só devolve o primeiro
  perform pg_advisory_xact_lock(hashtextextended('cash_receipts:' || company::text, 0));

  select id into v_receipt from public.cash_receipts where company_id = company and request_id = p_request_id;
  if found then
    return v_receipt;
  end if;

  if p_method is null or p_method not in ('dinheiro', 'pix', 'debito', 'credito') then
    raise exception 'Escolha a forma de pagamento.';
  end if;

  -- Caixa aberto
  select * into cash from public.bank_accounts where id = p_cash_account_id and company_id = company;

  if not found or cash.account_type <> 'caixa' or cash.cash_role <> 'operacao' then
    raise exception 'Caixa não encontrado.';
  end if;

  select * into turn
    from public.cash_sessions
   where cash_account_id = cash.id and company_id = company and status = 'aberto'
   for update;

  if not found then
    raise exception 'O caixa "%" está fechado. Abra o caixa antes de receber.', cash.name;
  end if;

  -- Contas: em aberto e do mesmo cliente
  select array_agg(distinct x) into v_ids from unnest(p_receivable_ids) as x where x is not null;

  if v_ids is null then
    raise exception 'Marque pelo menos uma conta.';
  end if;

  perform 1 from public.receivables where id = any (v_ids) and company_id = company order by id for update;

  select count(*), count(distinct coalesce(client_id::text, '')), min(client_id::text)::uuid,
         coalesce(sum(round(original_value + coalesce(interest, 0) + coalesce(penalty, 0), 2)), 0)
    into v_count, v_clients, v_client, v_total
    from public.receivables
   where id = any (v_ids) and company_id = company and status = 'pendente';

  if v_count <> cardinality(v_ids) then
    raise exception 'Alguma conta marcada não foi encontrada ou não está mais pendente. Atualize a lista e tente de novo.';
  end if;

  if v_clients <> 1 or v_client is null then
    raise exception 'No Caixa, receba um cliente por vez: marque contas do mesmo cliente.';
  end if;

  if exists (
    select 1 from public.receivables c
      left join public.cash_sale_payments p on p.id = c.sale_payment_id
     where c.id = any (v_ids)
       and (c.card_receipt_id is not null or p.method in ('debito', 'credito')
            or c.notes like 'Forma de pagamento: Cartão%' or c.notes like '%Maquininha: %')
  ) then
    raise exception 'Conta de cartão não é recebida no Caixa: quem paga é a operadora da maquininha.';
  end if;

  if p_expected_total is null or round(p_expected_total, 2) <> v_total then
    raise exception 'O valor das contas mudou (agora R$ %). Atualize a lista e tente de novo.', public.brl(v_total);
  end if;

  if v_value is null or v_value <= 0 then
    raise exception 'Informe um valor recebido maior que zero.';
  end if;

  if v_value > v_total then
    raise exception 'O valor recebido (R$ %) é maior que o total das contas marcadas (R$ %). Se houve juros ou multa, lance na conta antes.',
      public.brl(v_value), public.brl(v_total);
  end if;

  select name into v_client_name from public.clients where id = v_client;

  select null::uuid as machine_id, null::text as machine_name, null::uuid as bank_account_id, null::uuid as profit_center_id,
         0 as first_days, 0::numeric as fee_rate, 0::numeric as fee_amount, v_value as net_amount
    into card;

  if p_method = 'dinheiro' then
    target := cash;
    v_received := round(coalesce(p_received, v_value), 2);

    if v_received < v_value then
      raise exception 'O dinheiro entregue é menor que o valor a receber.';
    end if;

    v_label := 'Dinheiro';
  elsif p_method = 'pix' then
    select * into target from public.bank_accounts where id = p_bank_account_id and company_id = company;

    if not found or target.account_type <> 'banco' then
      raise exception 'Escolha a conta que recebe o Pix.';
    end if;

    v_label := 'Pix';
  else
    if p_method = 'credito' then
      v_installments := coalesce(p_installments, 1);
    end if;

    if v_installments not between 1 and 24 then
      raise exception 'No crédito, escolha de 1 a 24 parcelas.';
    end if;

    select * into card from public.card_payment_terms(p_card_machine_id, p_method, p_card_brand, v_installments, v_value);

    if card.net_amount * 100 < v_installments then
      raise exception 'Parcelas demais para o valor: cada parcela precisa ter pelo menos R$ 0,01.';
    end if;

    v_label := case p_method when 'debito' then 'Cartão de débito' else 'Cartão de crédito' end;
  end if;

  -- Baixa das contas, da mais antiga para a mais nova
  v_batch := case when v_count > 1 then gen_random_uuid() end;
  v_note := 'Recebido no caixa "' || cash.name || '" - ' || v_label
    || case when card.machine_id is not null then ' ' || p_card_brand else '' end;

  if v_value = v_total or coalesce(p_keep_rest_open, true) then
    v_left := v_value;

    for r in
      select id, round(original_value + coalesce(interest, 0) + coalesce(penalty, 0), 2) as total
        from public.receivables where id = any (v_ids)
       order by due_date, created_at, id
    loop
      exit when v_left <= 0;

      if r.total <= 0 then
        continue;
      end if;

      perform public.settle_receivable_row(r.id, target, v_today, least(v_left, r.total), v_note, true, v_batch);
      v_left := v_left - least(v_left, r.total);
    end loop;
  else
    -- Quitar com desconto: divide o que foi pago na proporção de cada conta
    for r in
      select id, round(original_value + coalesce(interest, 0) + coalesce(penalty, 0), 2) as total
        from public.receivables where id = any (v_ids)
       order by due_date, created_at, id
    loop
      if v_first is null then
        v_first := r.id;
        continue;
      end if;

      v_share := trunc(r.total * v_value / v_total, 2);

      if v_share <= 0 then
        raise exception 'O desconto é grande demais para dividir entre as contas marcadas.';
      end if;

      v_shares := v_shares + v_share;
      perform public.settle_receivable_row(r.id, target, v_today, v_share, v_note, false, v_batch);
    end loop;

    if v_value - v_shares <= 0 then
      raise exception 'O desconto é grande demais para dividir entre as contas marcadas.';
    end if;

    perform public.settle_receivable_row(v_first, target, v_today, v_value - v_shares, v_note, false, v_batch);
  end if;

  select jsonb_agg(jsonb_build_object('description', c.description, 'amount', c.received_value) order by c.due_date, c.created_at, c.id)
    into v_entries
    from public.receivables c
   where c.id = any (v_ids) and c.status = 'recebido';

  insert into public.cash_receipts (
    company_id, user_id, request_id, cash_session_id, cash_account_id, client_id, client_name, method, amount,
    received_amount, change_amount, bank_account_id, card_brand, card_machine_id, card_machine_name,
    installments, fee_amount, net_amount, entries
  ) values (
    company, auth.uid(), p_request_id, turn.id, cash.id, v_client, v_client_name, p_method, v_value,
    v_received, coalesce(v_received - v_value, 0), coalesce(target.id, card.bank_account_id),
    case when card.machine_id is not null then p_card_brand end, card.machine_id, card.machine_name,
    v_installments, card.fee_amount, card.net_amount, v_entries
  )
  returning id into v_receipt;

  update public.receivables set cash_receipt_id = v_receipt where id = any (v_ids) and status = 'recebido';

  -- Cartão: nasce a conta da operadora, no líquido, com a conta gerencial e os centros das contas pagas
  if card.machine_id is not null then
    for g in
      select c.management_account_id, c.category, c.profit_center_id, c.business_unit_id, sum(c.received_value) as paid
        from public.receivables c
       where c.cash_receipt_id = v_receipt
       group by 1, 2, 3, 4
       order by 5 desc, 1, 2, 3, 4
    loop
      -- Divide pelo acumulado: os centavos nunca sobram nem faltam
      v_sum := v_sum + g.paid;
      v_net := round(card.net_amount * v_sum / v_value, 2) - v_net_done;
      v_net_done := v_net_done + v_net;

      if round(v_net * 100) < v_installments then
        raise exception 'Parcelas demais para o valor: cada parcela precisa ter pelo menos R$ 0,01.';
      end if;

      v_each := trunc(v_net / v_installments, 2);
      v_group := gen_random_uuid();

      for i in 1..v_installments loop
        insert into public.receivables (
          user_id, company_id, client_id, description, category, management_account_id, profit_center_id, business_unit_id,
          original_value, interest, penalty, issue_date, due_date, notes, status,
          installment_group_id, installment_index, installment_count, card_receipt_id
        ) values (
          auth.uid(), company, v_client,
          'Rec. crediário - ' || v_label || ' ' || p_card_brand
            || case when v_installments > 1 then ' (' || i || '/' || v_installments || ')' else '' end,
          g.category, g.management_account_id, coalesce(g.profit_center_id, card.profit_center_id), g.business_unit_id,
          case when i = 1 then v_net - v_each * (v_installments - 1) else v_each end, 0, 0,
          v_today, v_today + card.first_days + 30 * (i - 1),
          'Forma de pagamento: ' || v_label
            || public.card_payment_note(p_card_brand, card.machine_name, v_value, card.fee_rate, card.fee_amount),
          'pendente', v_group, i, v_installments, v_receipt
        );
      end loop;
    end loop;
  end if;

  perform public.audit_write(
    company, 'Caixa', 'recebeu crediário',
    'Recebeu R$ ' || public.brl(v_value) || ' de ' || v_client_name || ' no caixa "' || cash.name || '" (' || v_label
      || case when card.machine_id is not null then ' ' || p_card_brand else '' end
      || case when v_installments > 1 then ' em ' || v_installments || 'x' else '' end || ')',
    v_receipt
  );

  return v_receipt;
end;
$$;

revoke all on function public.cash_receive_receivables(uuid, uuid, uuid[], numeric, numeric, text, boolean, numeric, uuid, uuid, text, integer) from public, anon;
grant execute on function public.cash_receive_receivables(uuid, uuid, uuid[], numeric, numeric, text, boolean, numeric, uuid, uuid, text, integer) to authenticated;

---------------------------------------------------------------------------
-- 4) ESTORNO E PROTEÇÃO
--    O botão Estornar é o mesmo de antes: aqui o recebimento acompanha.
---------------------------------------------------------------------------
create or replace function public.receivables_cash_receipt_rules()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_direct boolean := current_user in ('authenticated', 'anon');
  receipt public.cash_receipts%rowtype;
begin
  if tg_op = 'INSERT' then
    if v_direct and (new.cash_receipt_id is not null or new.card_receipt_id is not null) then
      raise exception 'Este recebimento só é lançado pela tela Caixa.';
    end if;

    return new;
  end if;

  if tg_op = 'DELETE' then
    if exists (
      select 1 from public.cash_receipts c join public.companies e on e.id = c.company_id
       where c.id in (old.cash_receipt_id, old.card_receipt_id) and c.status = 'ativo'
    ) then
      raise exception 'Esta conta é de um recebimento feito no Caixa e não pode ser excluída. Estorne o recebimento da conta do cliente.';
    end if;

    return old;
  end if;

  if v_direct and (new.cash_receipt_id is distinct from old.cash_receipt_id
                   or new.card_receipt_id is distinct from old.card_receipt_id) then
    raise exception 'O recebimento ligado a esta conta não pode ser trocado.';
  end if;

  if old.card_receipt_id is not null then
    if v_direct and (new.original_value is distinct from old.original_value or new.client_id is distinct from old.client_id) then
      raise exception 'Esta conta é da operadora do cartão: o valor e o cliente não podem ser alterados. Se estiver errado, estorne o recebimento da conta do cliente.';
    end if;

    if new.status = 'renegociada' and old.status <> 'renegociada' then
      raise exception 'Recebimento de cartão não pode ser renegociado: quem paga é a operadora da maquininha.';
    end if;
  end if;

  if old.cash_receipt_id is null or old.status <> 'recebido' or new.status = 'recebido' then
    return new;
  end if;

  -- Estorno da conta do cliente: o recebimento inteiro sai do turno
  select * into receipt from public.cash_receipts where id = old.cash_receipt_id;

  if receipt.status = 'ativo' then
    perform 1 from public.cash_sessions where id = receipt.cash_session_id for update;

    if exists (select 1 from public.cash_sessions where id = receipt.cash_session_id and status = 'fechado') then
      raise exception 'Este recebimento é de um caixa já fechado e não pode ser estornado. Peça ao administrador para reabrir o caixa.';
    end if;

    if exists (select 1 from public.receivables where card_receipt_id = receipt.id and status <> 'pendente') then
      raise exception 'A operadora do cartão já pagou este recebimento (conta "Rec. crediário"). Estorne essa conta primeiro.';
    end if;

    update public.cash_receipts
       set status = 'estornado', reversed_at = now(), reversed_by = auth.uid()
     where id = receipt.id;

    delete from public.receivables where card_receipt_id = receipt.id;
  end if;

  new.cash_receipt_id := null;
  return new;
end;
$$;

drop trigger if exists receivables_cash_receipt_rules on public.receivables;
create trigger receivables_cash_receipt_rules
  before insert or update or delete on public.receivables
  for each row execute function public.receivables_cash_receipt_rules();

commit;

notify pgrst, 'reload schema';
