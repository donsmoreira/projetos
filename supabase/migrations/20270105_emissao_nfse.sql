-- =========================================================================
-- EMISSÃO DA NFS-e NO PORTAL NACIONAL
--
--   * O número da série é reservado no banco, um por vez: duas notas nunca
--     saem com o mesmo número.
--   * Nota recusada pelo portal pode ser corrigida e reenviada com o mesmo
--     número (o portal não gastou esse número).
--   * Se o portal não responder, a nota fica "Processando" com o XML guardado:
--     ao continuar, o sistema consulta antes de reenviar, para não duplicar.
--   * Nota de TESTE (homologação) não tem valor fiscal: pode ser excluída e não
--     impede cancelar a venda do Caixa. Ela também não lança nada no financeiro.
--
-- Quem envia é a função do servidor "nfse-emit". A tela não consegue marcar
-- uma nota como autorizada nem escolher o número.
--
-- Não muda nenhuma nota já feita.
-- Rode DEPOIS de 20270104_preco_pdv_e_tributos.sql.
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.
-- Pode rodar mais de uma vez.
-- =========================================================================
begin;

---------------------------------------------------------------------------
-- 1) ARQUIVOS E CONTROLE DO ENVIO
---------------------------------------------------------------------------
create table if not exists public.service_invoice_emissions (
  invoice_id uuid primary key references public.service_invoices (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,

  -- Número guardado para esta nota
  reserved_series text,
  reserved_environment text,
  reserved_number bigint,

  dps_id text,
  dps_xml text,        -- XML assinado, igual ao que foi enviado
  nfse_xml text,       -- NFS-e devolvida pelo portal
  alerts jsonb,
  last_error text,     -- por que ainda está "processando"

  attempts integer not null default 0,
  busy_until timestamptz,   -- envio em andamento: ninguém mais mexe até aqui
  updated_at timestamptz not null default now()
);

alter table public.service_invoice_emissions enable row level security;

revoke all on public.service_invoice_emissions from public, anon, authenticated;
grant select on public.service_invoice_emissions to authenticated;
grant select, insert, update, delete on public.service_invoice_emissions to service_role;

drop policy if exists service_invoice_emissions_select on public.service_invoice_emissions;
create policy service_invoice_emissions_select on public.service_invoice_emissions
  for select to authenticated
  using (company_id = (select public.current_company_id()) and public.has_module_permission('notas_servico', 'view'));

-- O mesmo número nunca aparece em duas notas
create unique index if not exists service_invoices_dps_uidx
  on public.service_invoices (company_id, environment, series, dps_number) where dps_number is not null;

---------------------------------------------------------------------------
-- 2) O QUE A TELA NÃO PODE MUDAR
--    (nome com "a_guard" para rodar antes dos outros gatilhos da nota)
---------------------------------------------------------------------------
create or replace function public.service_invoice_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(current_setting('razao.nfse_system', true), '') = 'on' then
    return new;
  end if;

  if tg_op = 'UPDATE' and old.status not in ('rascunho', 'rejeitada') then
    raise exception 'Só nota em rascunho pode ser alterada.';
  end if;

  -- Nota recusada que é corrigida volta a ser rascunho
  if tg_op = 'UPDATE' and old.status = 'rejeitada' and new.status = 'rejeitada' then
    new.status := 'rascunho';
  end if;

  if new.status <> 'rascunho' then
    raise exception 'O status da nota só muda pela emissão.';
  end if;

  -- Dados da emissão: só o servidor grava
  new.dps_number := null;
  new.nfse_number := null;
  new.access_key := null;
  new.verification_code := null;
  new.rejection_reason := null;
  new.cancel_reason := null;
  new.authorized_at := null;
  new.canceled_at := null;
  new.pdf_url := null;
  new.xml_url := null;

  return new;
end;
$$;

drop trigger if exists service_invoices_a_guard on public.service_invoices;
create trigger service_invoices_a_guard
  before insert or update on public.service_invoices
  for each row execute function public.service_invoice_guard();

-- Cálculo dos valores: igual ao de antes, só que a nota recusada também pode ser corrigida
create or replace function public.service_invoice_compute()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_base numeric;
begin
  if tg_op = 'UPDATE' and old.status not in ('rascunho', 'rejeitada')
     and coalesce(current_setting('razao.nfse_system', true), '') <> 'on' then
    raise exception 'Só nota em rascunho pode ser alterada.';
  end if;

  v_base := round(new.amount - new.unconditional_discount - new.deductions, 2);

  if v_base <= 0 then
    raise exception 'O valor do serviço precisa ser maior que o desconto e as deduções.';
  end if;

  new.tax_base := v_base;
  new.iss_amount := case when new.iss_taxation = 'tributavel' then round(v_base * coalesce(new.iss_rate, 0) / 100, 2) else 0 end;
  new.pis_amount := round(v_base * new.pis_rate / 100, 2);
  new.cofins_amount := round(v_base * new.cofins_rate / 100, 2);
  new.csll_amount := round(v_base * new.csll_rate / 100, 2);
  new.irrf_amount := round(v_base * new.irrf_rate / 100, 2);
  new.inss_amount := round(v_base * new.inss_rate / 100, 2);

  -- Líquido = valor − desconto incondicional − retenções
  -- (ISS, PIS, COFINS e CSLL só quando retidos; IRRF e INSS sempre)
  new.net_amount := round(
    new.amount - new.unconditional_discount
    - case when new.iss_withheld then new.iss_amount else 0 end
    - case when new.pis_withheld then new.pis_amount else 0 end
    - case when new.cofins_withheld then new.cofins_amount else 0 end
    - case when new.csll_withheld then new.csll_amount else 0 end
    - new.irrf_amount - new.inss_amount,
    2
  );

  if new.net_amount < 0 then
    raise exception 'As retenções são maiores que o valor da nota.';
  end if;

  if not exists (select 1 from public.clients where id = new.client_id and company_id = new.company_id) then
    raise exception 'Escolha um cliente (tomador) desta empresa.';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

---------------------------------------------------------------------------
-- 3) EXCLUIR A NOTA E CANCELAR A VENDA
---------------------------------------------------------------------------
create or replace function public.service_invoice_block_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- A empresa inteira está sendo excluída
  if not exists (select 1 from public.companies where id = old.company_id) then
    return old;
  end if;

  if old.status in ('rascunho', 'rejeitada') then
    return old;
  end if;

  if old.environment <> 'homologacao' then
    raise exception 'Só nota em rascunho pode ser excluída. Nota emitida se cancela.';
  end if;

  if exists (select 1 from public.service_invoice_emissions where invoice_id = old.id and busy_until > now()) then
    raise exception 'Esta nota está sendo enviada agora. Espere um minuto e tente de novo.';
  end if;

  return old;
end;
$$;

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
     where sale_id = new.id and status in ('processando', 'autorizada') and environment = 'producao'
  ) then
    raise exception 'A venda nº % tem nota de serviço emitida. Cancele a nota em Notas de serviço antes de cancelar a venda.', new.number;
  end if;

  if exists (
    select 1
      from public.service_invoices i
      join public.service_invoice_emissions e on e.invoice_id = i.id
     where i.sale_id = new.id and i.status = 'processando' and e.busy_until > now()
  ) then
    raise exception 'A nota da venda nº % está sendo enviada agora. Espere um minuto e tente de novo.', new.number;
  end if;

  perform set_config('razao.nfse_system', 'on', true);

  -- Rascunhos, recusadas e notas de teste (sem valor fiscal)
  update public.service_invoices
     set status = 'cancelada', canceled_at = now(), cancel_reason = 'Venda nº ' || new.number || ' do Caixa cancelada'
   where sale_id = new.id and status <> 'cancelada';

  perform set_config('razao.nfse_system', v_system, true);

  return new;
end;
$$;

---------------------------------------------------------------------------
-- 4) DADOS PARA A EMISSÃO (chamada em nome do usuário: confere a permissão)
---------------------------------------------------------------------------
create or replace function public.service_invoice_emission_data(p_invoice_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  company uuid := public.current_company_id();
  inv public.service_invoices%rowtype;
begin
  if company is null then
    raise exception 'Abra uma empresa primeiro.';
  end if;

  if not public.has_module_permission('notas_servico', 'settle') then
    raise exception 'Você não tem permissão para emitir notas nesta empresa.';
  end if;

  select * into inv from public.service_invoices where id = p_invoice_id and company_id = company;

  if not found then
    raise exception 'Nota não encontrada.';
  end if;

  if inv.status = 'autorizada' then
    raise exception 'Esta nota já foi emitida.';
  end if;

  if inv.status = 'cancelada' then
    raise exception 'Esta nota está cancelada.';
  end if;

  return jsonb_build_object(
    'invoice', to_jsonb(inv),
    'company', (select to_jsonb(c) from public.companies c where c.id = company),
    'client', (select to_jsonb(c) from public.clients c where c.id = inv.client_id and c.company_id = company),
    'provider', (
      select jsonb_build_object(
        'id', p.id, 'name', p.name, 'active', p.active, 'nfse_series', p.nfse_series,
        'nfse_next_number', p.nfse_next_number, 'nfse_environment', p.nfse_environment
      )
      from public.collaborators p where p.id = inv.provider_id and p.company_id = company
    )
  );
end;
$$;

---------------------------------------------------------------------------
-- 5) COMEÇAR O ENVIO: reserva o número e trava a nota (só o servidor chama)
---------------------------------------------------------------------------
create or replace function public.service_invoice_start_emission(
  p_invoice_id uuid,
  p_user_id uuid,
  p_updated_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  inv public.service_invoices%rowtype;
  em public.service_invoice_emissions%rowtype;
  p public.collaborators%rowtype;
  v_number bigint;
begin
  -- O registro de atividades mostra quem clicou em Emitir
  perform set_config('request.jwt.claims', json_build_object('sub', p_user_id, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);

  select * into inv from public.service_invoices where id = p_invoice_id for update;

  if not found then
    raise exception 'Nota não encontrada.';
  end if;

  select * into em from public.service_invoice_emissions where invoice_id = inv.id;

  -- Continuação de um envio que ficou sem resposta
  if inv.status = 'processando' then
    if em.busy_until > now() then
      raise exception 'Esta nota está sendo enviada agora. Espere um minuto e tente de novo.';
    end if;

    update public.service_invoice_emissions
       set busy_until = now() + interval '3 minutes', attempts = attempts + 1, updated_at = now()
     where invoice_id = inv.id;

    return jsonb_build_object(
      'resumed', true, 'number', inv.dps_number, 'series', inv.series, 'environment', inv.environment,
      'dps_id', em.dps_id, 'dps_xml', em.dps_xml
    );
  end if;

  if inv.status not in ('rascunho', 'rejeitada') then
    raise exception 'Só nota em rascunho pode ser emitida.';
  end if;

  if inv.updated_at <> p_updated_at then
    raise exception 'A nota foi alterada agora há pouco. Atualize a tela e emita de novo.';
  end if;

  -- Trava o prestador: um número por vez
  select * into p from public.collaborators where id = inv.provider_id and company_id = inv.company_id for update;

  if not found or p.nfse_series is null then
    raise exception 'Escolha na nota um prestador de serviço com série.';
  end if;

  if not p.active then
    raise exception 'O prestador "%" está inativo.', p.name;
  end if;

  -- Reaproveita o número que esta nota já tinha, se a série e o ambiente são os mesmos
  if em.reserved_number is not null
     and em.reserved_series = p.nfse_series
     and em.reserved_environment = p.nfse_environment
     and not exists (
       select 1 from public.service_invoices
        where company_id = inv.company_id and environment = p.nfse_environment and series = p.nfse_series
          and dps_number = em.reserved_number and id <> inv.id
     ) then
    v_number := em.reserved_number;
  else
    v_number := p.nfse_next_number;

    while exists (
      select 1 from public.service_invoices
       where company_id = inv.company_id and environment = p.nfse_environment and series = p.nfse_series
         and dps_number = v_number and id <> inv.id
    ) loop
      v_number := v_number + 1;
    end loop;

    if v_number >= 999999999 then
      raise exception 'A numeração da série % acabou. Use outra série.', p.nfse_series;
    end if;

    update public.collaborators set nfse_next_number = v_number + 1 where id = p.id;
  end if;

  insert into public.service_invoice_emissions as e (
    invoice_id, company_id, reserved_series, reserved_environment, reserved_number, attempts, busy_until
  ) values (
    inv.id, inv.company_id, p.nfse_series, p.nfse_environment, v_number, 1, now() + interval '3 minutes'
  )
  on conflict (invoice_id) do update
    set reserved_series = excluded.reserved_series,
        reserved_environment = excluded.reserved_environment,
        reserved_number = excluded.reserved_number,
        dps_id = null, dps_xml = null, nfse_xml = null, alerts = null, last_error = null,
        attempts = e.attempts + 1, busy_until = excluded.busy_until, updated_at = now();

  perform set_config('razao.nfse_system', 'on', true);

  update public.service_invoices
     set status = 'processando', series = p.nfse_series, environment = p.nfse_environment,
         dps_number = v_number, rejection_reason = null
   where id = inv.id;

  perform set_config('razao.nfse_system', '', true);

  return jsonb_build_object(
    'resumed', false, 'number', v_number, 'series', p.nfse_series, 'environment', p.nfse_environment,
    'dps_id', null, 'dps_xml', null
  );
end;
$$;

---------------------------------------------------------------------------
-- 6) TERMINAR O ENVIO: autorizada, rejeitada ou pendente (só o servidor chama)
---------------------------------------------------------------------------
create or replace function public.service_invoice_finish_emission(
  p_invoice_id uuid,
  p_user_id uuid,
  p_result text,
  p_reason text default null,
  p_access_key text default null,
  p_nfse_number text default null,
  p_nfse_xml text default null,
  p_alerts jsonb default null,
  p_release_number boolean default false
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  inv public.service_invoices%rowtype;
begin
  if p_result not in ('autorizada', 'rejeitada', 'pendente') then
    raise exception 'Resultado desconhecido.';
  end if;

  if p_result = 'autorizada' and coalesce(p_access_key, '') !~ '^[0-9A-Z]{50}$' then
    raise exception 'O portal não devolveu a chave de acesso.';
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', p_user_id, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);

  select * into inv from public.service_invoices where id = p_invoice_id for update;

  if not found then
    raise exception 'Nota não encontrada.';
  end if;

  if inv.status <> 'processando' then
    return inv.status;
  end if;

  update public.service_invoice_emissions
     set busy_until = null,
         last_error = case when p_result = 'autorizada' then null else left(p_reason, 2000) end,
         nfse_xml = coalesce(p_nfse_xml, nfse_xml),
         alerts = p_alerts,
         reserved_number = case when p_release_number then null else reserved_number end,
         updated_at = now()
   where invoice_id = inv.id;

  if p_result = 'pendente' then
    return 'processando';
  end if;

  perform set_config('razao.nfse_system', 'on', true);

  if p_result = 'autorizada' then
    update public.service_invoices
       set status = 'autorizada', access_key = p_access_key, nfse_number = p_nfse_number,
           authorized_at = now(), rejection_reason = null
     where id = inv.id;
  else
    update public.service_invoices
       set status = 'rejeitada', rejection_reason = left(p_reason, 2000),
           dps_number = case when p_release_number then null else dps_number end
     where id = inv.id;
  end if;

  perform set_config('razao.nfse_system', '', true);

  return p_result;
end;
$$;

---------------------------------------------------------------------------
-- 7) REGISTRO DE ATIVIDADES: diz quando a nota é de teste
---------------------------------------------------------------------------
create or replace function public.audit_service_invoices()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.service_invoices%rowtype := case when tg_op = 'DELETE' then old else new end;
  v_test text := case when r.environment = 'homologacao' then ' (teste, sem valor fiscal)' else '' end;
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
    v_msg := case when old.status in ('rascunho', 'rejeitada')
      then 'Excluiu o rascunho da nota de serviço ' || v_label
      else 'Excluiu a nota de serviço ' || v_label || coalesce(' nº ' || old.nfse_number, '') || v_test end;
  elsif old.status is distinct from new.status and not (old.status = 'rejeitada' and new.status = 'rascunho') then
    v_action := new.status;
    v_msg := 'Nota de serviço ' || v_label || ': ' || case new.status
      when 'autorizada' then 'autorizada' || coalesce(' (nº ' || new.nfse_number || ')', '') || v_test
      when 'cancelada' then 'cancelada' || coalesce(' — motivo: ' || new.cancel_reason, '')
      when 'rejeitada' then 'rejeitada' || coalesce(' — ' || new.rejection_reason, '')
      when 'processando' then 'enviada para emissão, série ' || coalesce(new.series, '?') || ' nº ' || coalesce(new.dps_number::text, '?') || v_test
      else new.status end;
  else
    v_action := 'alterou';
    v_msg := 'Alterou o rascunho da nota de serviço ' || v_label;
  end if;

  perform public.audit_write(r.company_id, 'Notas de serviço', v_action, v_msg, r.id);
  return null;
end;
$$;

---------------------------------------------------------------------------
-- 8) QUEM PODE CHAMAR
---------------------------------------------------------------------------
revoke all on function public.service_invoice_guard() from public, anon, authenticated;
revoke all on function public.service_invoice_block_delete() from public, anon, authenticated;
revoke all on function public.cash_sale_cancel_invoices() from public, anon, authenticated;
revoke all on function public.audit_service_invoices() from public, anon, authenticated;

revoke all on function public.service_invoice_emission_data(uuid) from public, anon;
grant execute on function public.service_invoice_emission_data(uuid) to authenticated;

revoke all on function public.service_invoice_start_emission(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.service_invoice_start_emission(uuid, uuid, timestamptz) to service_role;

revoke all on function public.service_invoice_finish_emission(uuid, uuid, text, text, text, text, text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.service_invoice_finish_emission(uuid, uuid, text, text, text, text, text, jsonb, boolean) to service_role;

commit;

notify pgrst, 'reload schema';
