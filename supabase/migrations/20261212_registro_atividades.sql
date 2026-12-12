-- =========================================================================
-- REGISTRO DE ATIVIDADES (log de auditoria)
--
-- Tudo o que é feito no sistema vira uma frase em português, com quem fez e
-- quando. Ex.: "Baixou a conta a receber "Consultoria (1/3)" (cliente Ana):
-- recebeu R$ 500,00 em Sicoob em 12/12/2026".
--
-- * Os registros são gravados pelo próprio banco de dados (gatilhos), então
--   nenhuma ação escapa, venha de onde vier (tela, conciliação, Google...).
-- * Ninguém altera nem apaga um registro (nem administrador).
-- * Só administradores da empresa veem (Configurações → Registro de atividades).
--
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.
-- Pode rodar mais de uma vez sem problema.
-- =========================================================================

create table if not exists public.audit_logs (
  id bigint generated always as identity primary key,
  -- sem chave estrangeira: o registro fica mesmo se a empresa/usuário sumir
  company_id uuid not null,
  user_id uuid,
  user_name text not null,
  module text not null,
  action text not null,
  message text not null,
  entity_id uuid,
  created_at timestamptz not null default now()
);

create index if not exists audit_logs_company_date_idx on public.audit_logs (company_id, created_at desc);
create index if not exists audit_logs_company_user_idx on public.audit_logs (company_id, user_id);

alter table public.audit_logs enable row level security;
revoke all on public.audit_logs from public, anon, authenticated;
grant select on public.audit_logs to authenticated;

drop policy if exists audit_logs_admin_select on public.audit_logs;
create policy audit_logs_admin_select on public.audit_logs
  for select to authenticated
  using (company_id = (select public.current_company_id()) and public.is_company_admin(company_id));

---------------------------------------------------------------------------
-- Apoio
---------------------------------------------------------------------------
-- Quem está fazendo a ação (nome do perfil, senão o e-mail; sem login = Sistema)
create or replace function public.audit_actor_name()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select nullif(btrim(p.full_name), '') from public.profiles p where p.user_id = auth.uid()),
    (select u.email::text from auth.users u where u.id = auth.uid()),
    'Sistema'
  );
$$;

create or replace function public.audit_write(
  p_company uuid,
  p_module text,
  p_action text,
  p_message text,
  p_entity uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := public.audit_actor_name();
begin
  if p_company is null or p_message is null then
    return;
  end if;

  -- Sem login (sincronização automática do Google, rotinas do banco)
  if auth.uid() is null and p_module = 'Agenda' then
    v_name := 'Sistema (Google Agenda)';
  end if;

  insert into public.audit_logs (company_id, user_id, user_name, module, action, message, entity_id)
  values (p_company, auth.uid(), v_name, p_module, p_action, left(p_message, 1000), p_entity);
end;
$$;

-- 12/12/2026
create or replace function public.audit_date(p_value text)
returns text
language sql
immutable
as $$
  select case when p_value is null or p_value = '' then '' else to_char(p_value::date, 'DD/MM/YYYY') end;
$$;

-- R$ 1.234,56
create or replace function public.audit_money(p_value text)
returns text
language sql
immutable
as $$
  select 'R$ ' || public.brl(coalesce(nullif(p_value, ''), '0')::numeric);
$$;

create or replace function public.audit_account_name(p_id text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select name from public.bank_accounts where id::text = p_id), 'conta removida');
$$;

revoke all on function public.audit_write(uuid, text, text, text, uuid) from public, anon, authenticated;
revoke all on function public.audit_actor_name() from public, anon, authenticated;
revoke all on function public.audit_account_name(text) from public, anon, authenticated;

---------------------------------------------------------------------------
-- CONTAS A PAGAR e A RECEBER
---------------------------------------------------------------------------
create or replace function public.audit_entries()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  is_pay boolean := tg_table_name = 'payables';
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  r jsonb := coalesce(n, o);
  v_module text := case when is_pay then 'Contas a pagar' else 'Contas a receber' end;
  v_kind text := case when is_pay then 'conta a pagar' else 'conta a receber' end;
  v_party text;
  v_label text;
  v_total numeric;
  v_paid numeric;
  v_changes text[] := '{}';
  v_msg text;
  v_action text;
begin
  -- Nome do fornecedor/cliente
  if is_pay then
    select name into v_party from public.suppliers where id::text = r->>'supplier_id';
    v_party := case when v_party is not null then ' (fornecedor ' || v_party || ')' else '' end;
  else
    select name into v_party from public.clients where id::text = r->>'client_id';
    v_party := case when v_party is not null then ' (cliente ' || v_party || ')' else '' end;
  end if;

  v_label := '"' || coalesce(r->>'description', '') || '"' || v_party;

  if tg_op = 'INSERT' then
    -- O restante de uma baixa parcial já aparece na própria baixa
    if n->>'partial_of' is not null then
      return null;
    end if;

    v_total := coalesce((n->>'original_value')::numeric, 0) + coalesce((n->>'interest')::numeric, 0) + coalesce((n->>'penalty')::numeric, 0);
    v_action := 'criou';
    v_msg := 'Criou a ' || v_kind || ' ' || v_label || ' de ' || public.audit_money(v_total::text)
      || ', vencimento ' || public.audit_date(n->>'due_date')
      || case when n->>'renegotiated_from' is not null then ' (pela renegociação)' else '' end
      || case when tg_table_name = 'receivables' and n->>'service_invoice_id' is not null then ' (pela nota de serviço)' else '' end;

  elsif tg_op = 'DELETE' then
    -- Restante de parcial e parcelas de renegociação desfeita: já registrados na ação principal
    if o->>'partial_of' is not null or o->>'renegotiated_from' is not null then
      return null;
    end if;

    v_total := coalesce((o->>'original_value')::numeric, 0) + coalesce((o->>'interest')::numeric, 0) + coalesce((o->>'penalty')::numeric, 0);
    v_action := 'excluiu';
    v_msg := 'Excluiu a ' || v_kind || ' ' || v_label || ' de ' || public.audit_money(v_total::text)
      || ', vencimento ' || public.audit_date(o->>'due_date');

  else
    v_total := coalesce((o->>'original_value')::numeric, 0) + coalesce((o->>'interest')::numeric, 0) + coalesce((o->>'penalty')::numeric, 0);
    v_paid := coalesce((n->>(case when is_pay then 'paid_value' else 'received_value' end))::numeric, 0);

    if o->>'status' = 'pendente' and n->>'status' in ('pago', 'recebido') then
      v_action := 'baixou';
      v_msg := 'Baixou a ' || v_kind || ' ' || v_label || ': '
        || case when is_pay then 'pagou ' else 'recebeu ' end || public.audit_money(v_paid::text)
        || case when is_pay then ' de ' else ' em ' end || public.audit_account_name(n->>'bank_account_id')
        || ' em ' || public.audit_date(n->>'payment_date')
        || case
             when v_paid < v_total and exists (select 1 from public.payables where is_pay and partial_of::text = n->>'id')
               then ' (baixa parcial; restante de ' || public.audit_money((v_total - v_paid)::text) || ' ficou em aberto)'
             when v_paid < v_total and exists (select 1 from public.receivables where not is_pay and partial_of::text = n->>'id')
               then ' (baixa parcial; restante de ' || public.audit_money((v_total - v_paid)::text) || ' ficou em aberto)'
             when v_paid < v_total then ' (quitada com desconto de ' || public.audit_money((v_total - v_paid)::text) || ')'
             else ''
           end
        || case when n->>'batch_id' is not null then ' — baixa em lote' else '' end
        || case when n->>'payment_notes' = 'Conciliação bancária' then ' — pela conciliação bancária' else '' end;

    elsif o->>'status' in ('pago', 'recebido') and n->>'status' = 'pendente' then
      v_action := 'estornou';
      v_msg := 'Estornou a baixa da ' || v_kind || ' ' || v_label || ': '
        || public.audit_money(o->>(case when is_pay then 'paid_value' else 'received_value' end))
        || case when is_pay then ' voltou para ' else ' saiu de ' end || public.audit_account_name(o->>'bank_account_id');

    elsif n->>'status' = 'renegociada' and o->>'status' <> 'renegociada' then
      v_action := 'renegociou';
      v_msg := 'Renegociou a ' || v_kind || ' ' || v_label || ' de ' || public.audit_money(v_total::text);

    elsif o->>'status' = 'renegociada' and n->>'status' = 'pendente' then
      v_action := 'desfez renegociação';
      v_msg := 'Desfez a renegociação da ' || v_kind || ' ' || v_label || ' (voltou a ficar pendente)';

    else
      -- Alteração de dados
      if (o->>'description') is distinct from (n->>'description') then
        v_changes := v_changes || ('descrição "' || coalesce(o->>'description', '') || '" → "' || coalesce(n->>'description', '') || '"');
      end if;
      if (o->>'original_value')::numeric is distinct from (n->>'original_value')::numeric then
        v_changes := v_changes || ('valor ' || public.audit_money(o->>'original_value') || ' → ' || public.audit_money(n->>'original_value'));
      end if;
      if (o->>'interest')::numeric is distinct from (n->>'interest')::numeric then
        v_changes := v_changes || ('juros ' || public.audit_money(o->>'interest') || ' → ' || public.audit_money(n->>'interest'));
      end if;
      if (o->>'penalty')::numeric is distinct from (n->>'penalty')::numeric then
        v_changes := v_changes || ('multa ' || public.audit_money(o->>'penalty') || ' → ' || public.audit_money(n->>'penalty'));
      end if;
      if (o->>'due_date') is distinct from (n->>'due_date') then
        v_changes := v_changes || ('vencimento ' || public.audit_date(o->>'due_date') || ' → ' || public.audit_date(n->>'due_date'));
      end if;
      if (o->>'supplier_id') is distinct from (n->>'supplier_id') or (o->>'client_id') is distinct from (n->>'client_id') then
        v_changes := v_changes || (case when is_pay then 'fornecedor trocado' else 'cliente trocado' end);
      end if;
      if (o->>'management_account_id') is distinct from (n->>'management_account_id') then
        v_changes := v_changes || 'conta gerencial trocada'::text;
      end if;

      -- Baixa parcial muda o valor da própria conta: já registrada na baixa
      if cardinality(v_changes) = 0 or o->>'status' <> 'pendente' or n->>'status' <> 'pendente' then
        return null;
      end if;

      v_action := 'alterou';
      v_msg := 'Alterou a ' || v_kind || ' ' || v_label || ': ' || array_to_string(v_changes, '; ');
    end if;
  end if;

  perform public.audit_write((r->>'company_id')::uuid, v_module, v_action, v_msg, (r->>'id')::uuid);
  return null;
end;
$$;

drop trigger if exists payables_audit on public.payables;
create trigger payables_audit after insert or update or delete on public.payables
  for each row execute function public.audit_entries();

drop trigger if exists receivables_audit on public.receivables;
create trigger receivables_audit after insert or update or delete on public.receivables
  for each row execute function public.audit_entries();

---------------------------------------------------------------------------
-- MOVIMENTAÇÕES (avulsas, suprimento, sangria, transferência, ajustes)
-- Pagamentos e recebimentos de contas já aparecem na baixa da conta.
---------------------------------------------------------------------------
create or replace function public.audit_bank_transactions()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.bank_transactions%rowtype := case when tg_op = 'DELETE' then old else new end;
  other public.bank_transactions%rowtype;
  v_account text := public.audit_account_name(r.bank_account_id::text);
  v_msg text;
  v_action text := case when tg_op = 'DELETE' then 'excluiu' else 'lançou' end;
  v_kind text;
begin
  if r.transaction_type in ('payable_payment', 'receivable_receipt', 'card_settlement') then
    return null;
  end if;

  -- O fechamento de caixa registra tudo de uma vez
  if r.reference_type in ('cash_closing', 'cash_opening') then
    return null;
  end if;

  if r.transaction_type = 'transfer' then
    if tg_op = 'INSERT' then
      -- Uma frase por transferência, quando as duas pontas já existem
      select t.* into other
        from public.bank_transactions t
       where t.reference_id = r.reference_id and t.transaction_type = 'transfer' and t.id <> r.id
         and sign(t.value) = -sign(r.value)
       limit 1;

      if not found then
        return null;
      end if;

      v_msg := 'Transferiu ' || public.audit_money(abs(r.value)::text)
        || ' de ' || public.audit_account_name(case when r.value < 0 then r.bank_account_id else other.bank_account_id end::text)
        || ' para ' || public.audit_account_name(case when r.value > 0 then r.bank_account_id else other.bank_account_id end::text)
        || ' em ' || public.audit_date(r.transaction_date::text)
        || coalesce(' — ' || nullif(btrim(r.description), ''), '');
      v_action := 'transferiu';
    else
      -- Desfazer: uma frase só (pela saída)
      if r.value >= 0 then
        return null;
      end if;
      v_msg := 'Desfez a transferência de ' || public.audit_money((-r.value)::text) || ' que saiu de ' || v_account
        || ' em ' || public.audit_date(r.transaction_date::text)
        || coalesce(' — ' || nullif(btrim(r.description), ''), '');
      v_action := 'desfez transferência';
    end if;
  else
    v_kind := case
      when r.reference_type = 'balance_adjustment' then 'ajuste de saldo'
      when r.reference_type = 'statement' then 'lançamento avulso da conciliação'
      when r.transaction_type = 'cash_adjustment' then 'quebra de caixa'
      when r.value >= 0 then 'entrada'
      else 'saída'
    end;
    v_msg := case when tg_op = 'DELETE' then 'Excluiu ' else 'Lançou ' end
      || case when v_kind in ('entrada', 'saída', 'quebra de caixa') then 'uma ' else 'um ' end || v_kind || ' de '
      || public.audit_money(abs(r.value)::text) || case when r.value >= 0 then ' em ' else ' de ' end || v_account
      || ' em ' || public.audit_date(r.transaction_date::text)
      || coalesce(' — ' || nullif(btrim(r.description), ''), '');
  end if;

  perform public.audit_write(r.company_id, 'Bancos e caixa', v_action, v_msg, r.id);
  return null;
end;
$$;

drop trigger if exists bank_transactions_audit on public.bank_transactions;
create trigger bank_transactions_audit after insert or delete on public.bank_transactions
  for each row execute function public.audit_bank_transactions();

---------------------------------------------------------------------------
-- CADASTROS: clientes, fornecedores, contas/caixas, cartões, contas
-- gerenciais e serviços
---------------------------------------------------------------------------
create or replace function public.audit_records()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  r jsonb := coalesce(n, o);
  v_module text;
  v_what text;
  v_name text;
  v_msg text;
  v_action text;
  v_changes text[] := '{}';
begin
  case tg_table_name
    when 'clients' then v_module := 'Cadastros'; v_what := 'o cliente';
    when 'suppliers' then v_module := 'Cadastros'; v_what := 'o fornecedor';
    when 'bank_accounts' then v_module := 'Bancos e caixa';
      v_what := case when r->>'account_type' = 'caixa' then 'o caixa' else 'a conta bancária' end;
    when 'credit_cards' then v_module := 'Cartões'; v_what := 'o cartão';
    when 'management_accounts' then v_module := 'Contas gerenciais'; v_what := 'a conta gerencial';
    when 'services' then v_module := 'Serviços'; v_what := 'o serviço';
    else v_module := tg_table_name; v_what := 'o registro';
  end case;

  v_name := '"' || coalesce(r->>'name', r->>'description', '') || '"'
    || case when tg_table_name = 'services' then ' (código ' || coalesce(r->>'code', '') || ')' else '' end;

  if tg_op = 'INSERT' then
    v_action := 'cadastrou';
    v_msg := 'Cadastrou ' || v_what || ' ' || v_name
      || case when tg_table_name = 'bank_accounts' then ' com saldo inicial de ' || public.audit_money(n->>'initial_balance') else '' end
      || case when tg_table_name = 'services' then ', valor ' || public.audit_money(n->>'unit_price') else '' end;

  elsif tg_op = 'DELETE' then
    v_action := 'excluiu';
    v_msg := 'Excluiu ' || v_what || ' ' || v_name;

  else
    if (o->>'active') is distinct from (n->>'active') and n ? 'active' then
      v_action := case when (n->>'active')::boolean then 'reativou' else 'inativou' end;
      v_msg := case when (n->>'active')::boolean then 'Reativou ' else 'Inativou ' end || v_what || ' ' || v_name;
    else
      if (o->>'name') is distinct from (n->>'name') then
        v_changes := v_changes || ('nome "' || coalesce(o->>'name', '') || '" → "' || coalesce(n->>'name', '') || '"');
      end if;
      if (o->>'document') is distinct from (n->>'document') then
        v_changes := v_changes || 'CPF/CNPJ'::text;
      end if;
      if (o->>'email') is distinct from (n->>'email') or (o->>'phone') is distinct from (n->>'phone') then
        v_changes := v_changes || 'contato'::text;
      end if;
      if (o->>'street') is distinct from (n->>'street') or (o->>'zip_code') is distinct from (n->>'zip_code') or (o->>'city') is distinct from (n->>'city') then
        v_changes := v_changes || 'endereço'::text;
      end if;
      if (o->>'initial_balance')::numeric is distinct from (n->>'initial_balance')::numeric then
        v_changes := v_changes || ('saldo inicial ' || public.audit_money(o->>'initial_balance') || ' → ' || public.audit_money(n->>'initial_balance'));
      end if;
      if (o->>'overdraft_limit')::numeric is distinct from (n->>'overdraft_limit')::numeric then
        v_changes := v_changes || ('limite ' || public.audit_money(o->>'overdraft_limit') || ' → ' || public.audit_money(n->>'overdraft_limit'));
      end if;
      if (o->>'unit_price')::numeric is distinct from (n->>'unit_price')::numeric then
        v_changes := v_changes || ('valor ' || public.audit_money(o->>'unit_price') || ' → ' || public.audit_money(n->>'unit_price'));
      end if;
      if (o->>'credit_limit')::numeric is distinct from (n->>'credit_limit')::numeric
         or (o->>'limit_total')::numeric is distinct from (n->>'limit_total')::numeric then
        v_changes := v_changes || 'limite do cartão'::text;
      end if;

      -- Saldo do banco informado pelo extrato/Open Finance não é alteração de cadastro
      if cardinality(v_changes) = 0 then
        if (o - 'updated_at' - 'bank_balance' - 'bank_balance_date' - 'bank_balance_source' - 'bank_balance_updated_at')
           = (n - 'updated_at' - 'bank_balance' - 'bank_balance_date' - 'bank_balance_source' - 'bank_balance_updated_at') then
          return null;
        end if;
        v_changes := v_changes || 'outros dados'::text;
      end if;

      v_action := 'alterou';
      v_msg := 'Alterou ' || v_what || ' ' || v_name || ': ' || array_to_string(v_changes, '; ');
    end if;
  end if;

  perform public.audit_write((r->>'company_id')::uuid, v_module, v_action, v_msg, (r->>'id')::uuid);
  return null;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['clients', 'suppliers', 'bank_accounts', 'credit_cards', 'management_accounts', 'services'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_audit', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_records()', t || '_audit', t);
  end loop;
end;
$$;

---------------------------------------------------------------------------
-- CAIXA: abrir, fechar, reabrir
---------------------------------------------------------------------------
create or replace function public.audit_cash_sessions()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cash text := public.audit_account_name(new.cash_account_id::text);
  v_msg text;
  v_action text;
begin
  if tg_op = 'INSERT' then
    v_action := 'abriu caixa';
    v_msg := 'Abriu o caixa "' || v_cash || '" com troco contado de ' || public.audit_money(new.opening_counted::text)
      || case when new.opening_difference <> 0
           then ' (diferença de ' || public.audit_money(new.opening_difference::text) || ')' else '' end;
  elsif old.status = 'aberto' and new.status = 'fechado' then
    v_action := 'fechou caixa';
    v_msg := 'Fechou o caixa "' || v_cash || '": contado ' || public.audit_money(new.closing_counted::text)
      || case when coalesce(new.closing_difference, 0) <> 0
           then ', ' || case when new.closing_difference > 0 then 'sobra' else 'falta' end || ' de ' || public.audit_money(abs(new.closing_difference)::text)
           else ', sem diferença' end
      || case when new.to_bank > 0 then ', depositou ' || public.audit_money(new.to_bank::text) || ' em ' || public.audit_account_name(new.bank_account_id::text) else '' end
      || case when new.to_backoffice > 0 then ', enviou ' || public.audit_money(new.to_backoffice::text) || ' para ' || public.audit_account_name(new.backoffice_account_id::text) else '' end
      || ', ficou ' || public.audit_money(coalesce(new.reserve, 0)::text) || ' no caixa';
  elsif old.status = 'fechado' and new.status = 'aberto' then
    v_action := 'reabriu caixa';
    v_msg := 'Reabriu o fechamento do caixa "' || v_cash || '" (o que o fechamento lançou foi desfeito)';
  else
    return null;
  end if;

  perform public.audit_write(new.company_id, 'Caixa', v_action, v_msg, new.id);
  return null;
end;
$$;

drop trigger if exists cash_sessions_audit on public.cash_sessions;
create trigger cash_sessions_audit after insert or update on public.cash_sessions
  for each row execute function public.audit_cash_sessions();

---------------------------------------------------------------------------
-- CONCILIAÇÃO BANCÁRIA
---------------------------------------------------------------------------
create or replace function public.audit_statement_lines()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_line text := '"' || new.description || '" de ' || public.audit_money(new.amount::text) || ' (' || public.audit_date(new.posted_date::text) || ')';
  v_msg text;
  v_action text;
begin
  if old.status = 'pendente' and new.status = 'conciliado' then
    v_action := 'conciliou';
    v_msg := 'Conciliou o lançamento do extrato ' || v_line || ' em ' || public.audit_account_name(new.bank_account_id::text)
      || case new.reconcile_kind
           when 'payable' then ' com a conta a pagar "' || coalesce((select description from public.payables where id = new.payable_id), '') || '"'
           when 'receivable' then ' com a conta a receber "' || coalesce((select description from public.receivables where id = new.receivable_id), '') || '"'
           when 'created' then ' como lançamento avulso'
           else ' com uma movimentação já lançada'
         end;
  elsif old.status = 'pendente' and new.status = 'ignorado' then
    v_action := 'ignorou';
    v_msg := 'Ignorou o lançamento do extrato ' || v_line;
  elsif old.status = 'conciliado' and new.status = 'pendente' then
    v_action := 'desfez conciliação';
    v_msg := 'Desfez a conciliação do lançamento do extrato ' || v_line;
  elsif old.status = 'ignorado' and new.status = 'pendente' then
    v_action := 'voltou a conciliar';
    v_msg := 'Voltou para "a conciliar" o lançamento do extrato ' || v_line;
  else
    return null;
  end if;

  perform public.audit_write(new.company_id, 'Conciliação bancária', v_action, v_msg, new.id);
  return null;
end;
$$;

drop trigger if exists bank_statement_lines_audit on public.bank_statement_lines;
create trigger bank_statement_lines_audit after update on public.bank_statement_lines
  for each row execute function public.audit_statement_lines();

-- Importação: uma frase por arquivo (não uma por linha)
create or replace function public.audit_statement_import()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  rec record;
begin
  for rec in
    select company_id, bank_account_id, source, count(*) as lines, min(posted_date) as first_date, max(posted_date) as last_date
      from new_rows
     group by company_id, bank_account_id, source
  loop
    perform public.audit_write(
      rec.company_id, 'Conciliação bancária', 'importou extrato',
      'Importou ' || rec.lines || ' lançamento(s) do extrato '
        || case rec.source when 'ofx' then '(arquivo OFX)' when 'csv' then '(planilha CSV)' else '(Open Finance)' end
        || ' em ' || public.audit_account_name(rec.bank_account_id::text)
        || ', de ' || public.audit_date(rec.first_date::text) || ' a ' || public.audit_date(rec.last_date::text),
      null
    );
  end loop;
  return null;
end;
$$;

drop trigger if exists bank_statement_lines_import_audit on public.bank_statement_lines;
create trigger bank_statement_lines_import_audit after insert on public.bank_statement_lines
  referencing new table as new_rows
  for each statement execute function public.audit_statement_import();

---------------------------------------------------------------------------
-- AGENDA
---------------------------------------------------------------------------
create or replace function public.audit_appointments()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.appointments%rowtype := case when tg_op = 'DELETE' then old else new end;
  v_client text := (select name from public.clients where id = r.client_id);
  v_label text := '"' || coalesce(nullif(r.title, ''), v_client, 'Agendamento') || '"'
    || case when v_client is not null and coalesce(r.title, '') <> '' then ' (cliente ' || v_client || ')' else '' end;
  v_when text;
  v_msg text;
  v_action text;
  v_status text;
begin
  v_when := public.audit_date(r.appointment_date::text)
    || case when coalesce(r.all_day, false) then ' (dia inteiro)' else ' às ' || to_char(r.start_time, 'HH24:MI') end;

  if tg_op = 'INSERT' then
    v_action := 'agendou';
    v_msg := 'Agendou ' || v_label || ' para ' || v_when;
  elsif tg_op = 'DELETE' then
    v_action := 'excluiu';
    v_msg := 'Excluiu o agendamento ' || v_label || ' de ' || v_when;
  elsif old.status is distinct from new.status then
    v_status := case new.status
      when 'confirmado' then 'confirmado' when 'concluido' then 'concluído'
      when 'cancelado' then 'cancelado' when 'faltou' then 'falta' else 'agendado' end;
    v_action := 'mudou status';
    v_msg := 'Marcou o agendamento ' || v_label || ' de ' || v_when || ' como ' || v_status;
  elsif old.appointment_date is distinct from new.appointment_date
        or old.start_time is distinct from new.start_time
        or old.all_day is distinct from new.all_day then
    v_action := 'moveu';
    v_msg := 'Moveu o agendamento ' || v_label || ' de ' || public.audit_date(old.appointment_date::text)
      || case when coalesce(old.all_day, false) then ' (dia inteiro)' else ' às ' || to_char(old.start_time, 'HH24:MI') end
      || ' para ' || v_when;
  elsif old.title is distinct from new.title or old.client_id is distinct from new.client_id
        or old.responsible_id is distinct from new.responsible_id or old.amount is distinct from new.amount
        or old.notes is distinct from new.notes then
    v_action := 'alterou';
    v_msg := 'Alterou o agendamento ' || v_label || ' de ' || v_when;
  else
    return null;
  end if;

  perform public.audit_write(r.company_id, 'Agenda', v_action, v_msg, r.id);
  return null;
end;
$$;

drop trigger if exists appointments_audit on public.appointments;
create trigger appointments_audit after insert or update or delete on public.appointments
  for each row execute function public.audit_appointments();

---------------------------------------------------------------------------
-- NOTAS DE SERVIÇO
---------------------------------------------------------------------------
create or replace function public.audit_service_invoices()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.service_invoices%rowtype := case when tg_op = 'DELETE' then old else new end;
  v_label text := 'de ' || public.audit_money(r.amount::text) || ' para '
    || coalesce((select name from public.clients where id = r.client_id), 'cliente removido')
    || ' (' || left(r.description, 60) || ')';
  v_msg text;
  v_action text;
begin
  if tg_op = 'INSERT' then
    v_action := 'criou';
    v_msg := 'Montou a nota de serviço ' || v_label || ' (rascunho)';
  elsif tg_op = 'DELETE' then
    v_action := 'excluiu';
    v_msg := 'Excluiu o rascunho da nota de serviço ' || v_label;
  elsif old.status is distinct from new.status then
    v_action := new.status;
    v_msg := 'Nota de serviço ' || v_label || ': ' || case new.status
      when 'autorizada' then 'autorizada' || coalesce(' (nº ' || new.nfse_number || ')', '')
      when 'cancelada' then 'cancelada' || coalesce(' — motivo: ' || new.cancel_reason, '')
      when 'rejeitada' then 'rejeitada' || coalesce(' — ' || new.rejection_reason, '')
      when 'processando' then 'enviada para emissão'
      else new.status end;
  else
    v_action := 'alterou';
    v_msg := 'Alterou o rascunho da nota de serviço ' || v_label;
  end if;

  perform public.audit_write(r.company_id, 'Notas de serviço', v_action, v_msg, r.id);
  return null;
end;
$$;

drop trigger if exists service_invoices_audit on public.service_invoices;
create trigger service_invoices_audit after insert or update or delete on public.service_invoices
  for each row execute function public.audit_service_invoices();

---------------------------------------------------------------------------
-- CARTÕES: compras e pagamento de fatura
---------------------------------------------------------------------------
create or replace function public.audit_card_movements()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  r jsonb := coalesce(n, o);
  v_card text := coalesce((select name from public.credit_cards where id::text = r->>'card_id'), 'cartão');
  v_msg text;
  v_action text;
begin
  if tg_table_name = 'card_transactions' then
    if tg_op = 'UPDATE' then
      return null;
    end if;
    v_action := case when tg_op = 'INSERT' then 'lançou compra' else 'excluiu compra' end;
    v_msg := case when tg_op = 'INSERT' then 'Lançou a compra ' else 'Excluiu a compra ' end
      || '"' || coalesce(r->>'description', '') || '" de ' || public.audit_money(r->>'value')
      || ' no cartão "' || v_card || '" em ' || public.audit_date(r->>'transaction_date')
      || case when coalesce((r->>'installment_count')::int, 1) > 1
           then ' (parcela ' || (r->>'installment_index') || '/' || (r->>'installment_count') || ')' else '' end;
  else
    if tg_op = 'UPDATE' then
      return null;
    end if;
    v_action := case when tg_op = 'INSERT' then 'pagou fatura' else 'estornou fatura' end;
    v_msg := case when tg_op = 'INSERT' then 'Pagou a fatura do cartão "' else 'Estornou o pagamento da fatura do cartão "' end
      || v_card || '": ' || public.audit_money(r->>'value')
      || case when tg_op = 'INSERT' then ' de ' else ' voltou para ' end || public.audit_account_name(r->>'bank_account_id')
      || ' em ' || public.audit_date(r->>'settlement_date');
  end if;

  perform public.audit_write((r->>'company_id')::uuid, 'Cartões', v_action, v_msg, (r->>'id')::uuid);
  return null;
end;
$$;

drop trigger if exists card_transactions_audit on public.card_transactions;
create trigger card_transactions_audit after insert or delete on public.card_transactions
  for each row execute function public.audit_card_movements();

drop trigger if exists card_settlements_audit on public.card_settlements;
create trigger card_settlements_audit after insert or delete on public.card_settlements
  for each row execute function public.audit_card_movements();

---------------------------------------------------------------------------
-- USUÁRIOS DA EMPRESA
---------------------------------------------------------------------------
create or replace function public.audit_members()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.company_members%rowtype := case when tg_op = 'DELETE' then old else new end;
  v_who text := coalesce(
    (select nullif(btrim(full_name), '') from public.profiles where user_id = r.user_id),
    (select email::text from auth.users where id = r.user_id),
    'usuário');
  v_msg text;
  v_action text;
begin
  if tg_op = 'INSERT' then
    v_action := 'adicionou usuário';
    v_msg := 'Adicionou ' || v_who || ' à empresa' || case when r.is_admin then ' como administrador' else '' end;
  elsif tg_op = 'DELETE' then
    v_action := 'removeu usuário';
    v_msg := 'Removeu ' || v_who || ' da empresa';
  elsif old.is_admin is distinct from new.is_admin then
    v_action := 'mudou acesso';
    v_msg := case when new.is_admin then 'Tornou ' || v_who || ' administrador' else 'Tirou de ' || v_who || ' o acesso de administrador' end;
  else
    return null;
  end if;

  perform public.audit_write(r.company_id, 'Usuários', v_action, v_msg, r.user_id);
  return null;
end;
$$;

drop trigger if exists company_members_audit on public.company_members;
create trigger company_members_audit after insert or update or delete on public.company_members
  for each row execute function public.audit_members();

do $$
declare
  f text;
begin
  foreach f in array array[
    'audit_entries', 'audit_bank_transactions', 'audit_records', 'audit_cash_sessions',
    'audit_statement_lines', 'audit_statement_import', 'audit_appointments',
    'audit_service_invoices', 'audit_card_movements', 'audit_members'
  ] loop
    execute format('revoke all on function public.%I() from public, anon, authenticated', f);
  end loop;
end;
$$;

notify pgrst, 'reload schema';
