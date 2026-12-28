-- =========================================================================
-- CAIXA (PDV): guarda a bandeira também na venda no DÉBITO
-- Rode este arquivo inteiro no Supabase (SQL Editor > New query > Run).
-- Pode rodar mais de uma vez. Não muda nenhuma venda já feita.
-- =========================================================================
create or replace function public.create_cash_sale(
  p_request_id uuid,
  p_cash_account_id uuid,
  p_items jsonb,
  p_expected_total numeric,
  p_payment_method text,
  p_discount numeric default 0,
  p_client_id uuid default null,
  p_received numeric default null,
  p_bank_account_id uuid default null,
  p_card_brand text default null,
  p_installments integer default 1,
  p_first_due date default null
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
  item jsonb;
  v_sale uuid;
  v_number integer;
  v_position integer := 0;
  v_quantity integer;
  v_subtotal numeric(14, 2) := 0;
  v_discount numeric(14, 2) := round(coalesce(p_discount, 0), 2);
  v_total numeric(14, 2);
  v_received numeric(14, 2);
  v_change numeric(14, 2) := 0;
  v_rate numeric(5, 2) := 0;
  v_fee numeric(14, 2) := 0;
  v_net numeric(14, 2);
  v_count integer := coalesce(p_installments, 1);
  v_brand text := nullif(btrim(coalesce(p_card_brand, '')), '');
  v_today date := public.today_br();
  v_account uuid;
  v_category text;
  v_each numeric(14, 2);
  v_value numeric(14, 2);
  v_due date;
  v_group uuid := gen_random_uuid();
  v_label text;
  v_method text;
  v_receivable uuid;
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

  -- Cliente (obrigatório só no crediário)
  if p_client_id is not null then
    select * into client from public.clients where id = p_client_id and company_id = company;

    if not found then
      raise exception 'Cliente não encontrado nesta empresa.';
    end if;
  end if;

  -- Forma de pagamento
  if p_payment_method is null or p_payment_method not in ('dinheiro', 'pix', 'debito', 'credito', 'crediario') then
    raise exception 'Escolha a forma de pagamento.';
  end if;

  if p_payment_method not in ('credito', 'crediario') then
    v_count := 1;
  elsif p_payment_method = 'credito' and v_count not between 1 and 24 then
    raise exception 'No cartão de crédito, escolha de 1 a 24 parcelas.';
  elsif p_payment_method = 'crediario' and v_count not between 1 and 60 then
    raise exception 'No crediário, escolha de 1 a 60 parcelas.';
  end if;

  if p_payment_method = 'credito' and v_brand is null then
    raise exception 'Escolha a bandeira do cartão.';
  end if;

  if p_payment_method = 'crediario' then
    if p_client_id is null then
      raise exception 'No crediário, escolha o cliente da venda.';
    end if;

    if p_first_due is null then
      raise exception 'Informe a data do primeiro vencimento.';
    end if;

    if p_first_due < v_today then
      raise exception 'O primeiro vencimento não pode ser antes de hoje.';
    end if;
  end if;

  if p_payment_method = 'pix' then
    select * into bank from public.bank_accounts where id = p_bank_account_id and company_id = company;

    if not found or bank.account_type <> 'banco' then
      raise exception 'Escolha a conta bancária que recebe o Pix.';
    end if;
  end if;

  -- Itens: o preço é o do cadastro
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

    v_subtotal := v_subtotal + round(svc.unit_price * v_quantity, 2);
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

  -- Dinheiro: valor recebido e troco
  if p_payment_method = 'dinheiro' then
    v_received := round(coalesce(p_received, 0), 2);

    if v_received < v_total then
      raise exception 'O valor recebido (R$ %) é menor que o total (R$ %).', public.brl(v_received), public.brl(v_total);
    end if;

    v_change := v_received - v_total;
  end if;

  -- Cartão: taxa e prazo da maquininha
  select * into cfg from public.card_machine_settings where company_id = company;

  if p_payment_method = 'debito' then
    v_rate := coalesce(cfg.debit_rate, 0);
  elsif p_payment_method = 'credito' then
    v_rate := case when v_count > 1 then coalesce(cfg.credit_installment_rate, 0) else coalesce(cfg.credit_rate, 0) end;
  end if;

  v_fee := round(v_total * v_rate / 100, 2);
  v_net := v_total - v_fee;

  if round(v_net * 100) < v_count then
    raise exception 'Parcelas demais para o valor da venda: cada parcela precisa ter pelo menos R$ 0,01.';
  end if;

  -- Grava a venda
  select coalesce(max(number), 0) + 1 into v_number from public.cash_sales where company_id = company;

  insert into public.cash_sales (
    company_id, user_id, number, request_id, cash_session_id, cash_account_id,
    client_id, client_name, payment_method, card_brand, installments, first_due_date, bank_account_id,
    subtotal, discount, total, received_amount, change_amount, fee_rate, fee_amount, net_amount
  ) values (
    company, auth.uid(), v_number, p_request_id, turn.id, cash.id,
    p_client_id, client.name, p_payment_method,
    case when p_payment_method in ('debito', 'credito') then v_brand end,
    v_count,
    case when p_payment_method = 'crediario' then p_first_due end,
    case when p_payment_method = 'pix' then bank.id end,
    v_subtotal, v_discount, v_total, v_received, v_change, v_rate, v_fee, v_net
  )
  returning id into v_sale;

  for item in select value from jsonb_array_elements(p_items) loop
    v_position := v_position + 1;
    v_quantity := (item->>'quantity')::integer;
    select * into svc from public.services where id = (item->>'service_id')::uuid and company_id = company;

    insert into public.cash_sale_items (
      sale_id, company_id, position, service_id, service_code, description,
      quantity, unit_price, total, management_account_id, category
    ) values (
      v_sale, company, v_position, svc.id, svc.code, svc.description,
      v_quantity, svc.unit_price, round(svc.unit_price * v_quantity, 2), svc.management_account_id, svc.category
    );
  end loop;

  -- Preço alterado por outra pessoa entre as duas leituras: desfaz tudo
  if (select sum(total) from public.cash_sale_items where sale_id = v_sale) <> v_subtotal then
    raise exception 'O preço de algum serviço mudou agora. Confira a venda de novo.';
  end if;

  -- Conta gerencial da conta a receber: a de maior valor na venda
  -- (os relatórios abrem a venda pelos itens quando há mais de uma)
  select i.management_account_id, max(i.category)
    into v_account, v_category
    from public.cash_sale_items i
   where i.sale_id = v_sale
   group by i.management_account_id
   order by sum(i.total) desc, (i.management_account_id is null), min(i.position)
   limit 1;

  v_method := case p_payment_method
    when 'dinheiro' then 'Dinheiro'
    when 'pix' then 'Pix'
    when 'debito' then 'Cartão de débito' || coalesce(' ' || v_brand, '')
    when 'credito' then 'Cartão de crédito ' || v_brand
    when 'crediario' then 'Crediário'
  end;

  v_label := 'Venda nº ' || v_number || ' - ' || v_method;

  -- Contas a receber: os centavos que sobram ficam na 1ª parcela
  v_each := trunc(v_net / v_count, 2);

  for i in 1..v_count loop
    v_value := case when i = 1 then v_net - v_each * (v_count - 1) else v_each end;
    v_due := case p_payment_method
      when 'debito' then v_today + coalesce(cfg.debit_days, 1)
      when 'credito' then v_today + coalesce(cfg.credit_days, 30) + 30 * (i - 1)
      when 'crediario' then (p_first_due + make_interval(months => i - 1))::date
      else v_today
    end;

    insert into public.receivables (
      user_id, company_id, client_id, sale_id, description, document_number, category, management_account_id,
      original_value, interest, penalty, issue_date, due_date, notes, status,
      installment_group_id, installment_index, installment_count
    ) values (
      auth.uid(), company, p_client_id, v_sale,
      v_label || case when v_count > 1 then ' (' || i || '/' || v_count || ')' else '' end,
      'VENDA-' || v_number, v_category, v_account,
      v_value, 0, 0, v_today, v_due,
      case when v_fee > 0
        then 'Venda de R$ ' || public.brl(v_total) || ' menos a taxa da maquininha de R$ ' || public.brl(v_fee)
             || ' (' || replace(v_rate::text, '.', ',') || '%)'
      end,
      'pendente', v_group, i, v_count
    )
    returning id into v_receivable;

    if p_payment_method = 'dinheiro' then
      perform public.settle_receivable_row(v_receivable, cash, v_today, v_value, 'Dinheiro', false, null);
    elsif p_payment_method = 'pix' then
      perform public.settle_receivable_row(v_receivable, bank, v_today, v_value, 'Pix', false, null);
    end if;
  end loop;

  perform public.audit_write(
    company, 'Caixa', 'vendeu',
    'Fez a venda nº ' || v_number || ' de R$ ' || public.brl(v_total) || ' no caixa "' || cash.name || '" ('
      || v_method || case when v_count > 1 then ' em ' || v_count || 'x' else '' end || ')'
      || case when p_client_id is not null then ' para ' || client.name else '' end
      || case when v_discount > 0 then ', com desconto de R$ ' || public.brl(v_discount) else '' end,
    v_sale
  );

  return v_sale;
end;
$$;

notify pgrst, 'reload schema';
