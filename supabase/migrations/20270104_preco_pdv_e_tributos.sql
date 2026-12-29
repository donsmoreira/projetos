-- =========================================================================
-- Preço editável no PDV e campos de imposto da NFS-e
--   * PDV: o preço do serviço pode ser alterado só naquela venda. O cadastro
--     não muda. Precisa da permissão "Alterar" no Caixa, e o registro de
--     atividades guarda o preço antigo e o novo.
--   * Alíquota do ISS pode ficar em branco (não informada), diferente de 0%.
--   * Tributos aproximados: tipo (Simples Nacional, não informar, percentual
--     ou valor em R$) e os valores em R$.
--
-- Não altera nenhum serviço, nota ou venda que já existe.
-- Rodar depois de 20270103_colaboradores_prestador.sql. Pode rodar de novo.
-- =========================================================================

begin;

---------------------------------------------------------------------------
-- 1) COLUNAS
---------------------------------------------------------------------------
-- Preço do cadastro na hora da venda (só quando foi alterado no PDV)
alter table public.cash_sale_items add column if not exists list_price numeric(14, 2);

alter table public.services
  alter column iss_rate drop not null,
  alter column iss_rate drop default,
  add column if not exists approx_tax_type text,
  add column if not exists approx_tax_federal_amount numeric(14, 2) not null default 0,
  add column if not exists approx_tax_state_amount numeric(14, 2) not null default 0,
  add column if not exists approx_tax_municipal_amount numeric(14, 2) not null default 0;

alter table public.services drop constraint if exists services_approx_tax_check;
alter table public.services add constraint services_approx_tax_check check (
  (approx_tax_type is null or approx_tax_type in ('simples', 'nao_informar', 'percentual', 'valor'))
  and approx_tax_federal_amount >= 0
  and approx_tax_state_amount >= 0
  and approx_tax_municipal_amount >= 0
);

alter table public.service_invoices
  alter column iss_rate drop not null,
  alter column iss_rate drop default,
  add column if not exists approx_tax_type text,
  add column if not exists approx_tax_federal_amount numeric(14, 2) not null default 0,
  add column if not exists approx_tax_state_amount numeric(14, 2) not null default 0,
  add column if not exists approx_tax_municipal_amount numeric(14, 2) not null default 0;

alter table public.service_invoices drop constraint if exists service_invoices_approx_tax_check;
alter table public.service_invoices add constraint service_invoices_approx_tax_check check (
  (approx_tax_type is null or approx_tax_type in ('simples', 'nao_informar', 'percentual', 'valor'))
  and approx_tax_federal_amount >= 0
  and approx_tax_state_amount >= 0
  and approx_tax_municipal_amount >= 0
);

---------------------------------------------------------------------------
-- 2) CÁLCULO DA NOTA: alíquota do ISS em branco conta como zero
---------------------------------------------------------------------------
create or replace function public.service_invoice_compute()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_base numeric;
begin
  if tg_op = 'UPDATE' and old.status <> 'rascunho'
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
-- 3) VENDA NO PDV: aceita o preço digitado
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
  cfg public.card_machine_settings%rowtype;
  machine public.card_machines%rowtype;
  pay public.cash_sale_payments%rowtype;
  item jsonb;
  parcel jsonb;
  v_sale uuid;
  v_number integer;
  v_position integer := 0;
  v_quantity integer;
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
    raise exception 'Coloque pelo menos um serviço na venda.';
  end if;

  if jsonb_array_length(p_items) > 200 then
    raise exception 'Itens demais numa venda só (máximo 200).';
  end if;

  for item in select value from jsonb_array_elements(p_items) loop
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
    raise exception 'O preço de algum serviço mudou (total agora: R$ %). Confira a venda de novo.', public.brl(v_total);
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
    raise exception 'O preço de algum serviço mudou agora. Confira a venda de novo.';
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
      || case when p_client_id is not null then ' para ' || client.name else '' end
      || case when v_discount > 0 then ', com desconto de R$ ' || public.brl(v_discount) else '' end
      || case when v_changed <> '' then ', com preço alterado: ' || v_changed else '' end,
    v_sale
  );

  return v_sale;
end;
$$;

commit;

notify pgrst, 'reload schema';
