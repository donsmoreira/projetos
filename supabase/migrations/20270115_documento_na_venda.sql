-- CAIXA: CPF/CNPJ na venda
--
-- A venda guarda o CPF ou CNPJ informado no Caixa, mesmo sem cliente cadastrado
-- ("CPF na nota"). Sem nada digitado, guarda o documento do cadastro do cliente.
-- É opcional. As vendas que já existem ficam sem o documento.
--
-- Rode DEPOIS de 20270114_fatura_parcial_e_editar_compra.sql.
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.
-- Pode rodar mais de uma vez sem problema.
begin;

alter table public.cash_sales
  add column if not exists client_document text;

alter table public.cash_sales drop constraint if exists cash_sales_client_document_check;
alter table public.cash_sales add constraint cash_sales_client_document_check
  check (client_document is null or client_document ~ '^([0-9]{11}|[0-9]{14})$');

-- A venda continua sendo feita pela finish_cash_sale (que confere tudo);
-- esta só guarda o documento junto, na mesma operação.
create or replace function public.finish_cash_sale_with_document(
  p_request_id uuid,
  p_cash_account_id uuid,
  p_items jsonb,
  p_expected_total numeric,
  p_payments jsonb,
  p_discount numeric default 0,
  p_client_id uuid default null,
  p_client_document text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_document text := nullif(regexp_replace(coalesce(p_client_document, ''), '\D', '', 'g'), '');
  v_sale uuid;
begin
  if v_document is not null and length(v_document) not in (11, 14) then
    raise exception 'O CPF tem 11 números e o CNPJ tem 14.';
  end if;

  v_sale := public.finish_cash_sale(
    p_request_id, p_cash_account_id, p_items, p_expected_total, p_payments, p_discount, p_client_id);

  if v_document is null then
    select regexp_replace(coalesce(c.document, ''), '\D', '', 'g') into v_document
      from public.cash_sales s
      join public.clients c on c.id = s.client_id
     where s.id = v_sale;

    -- Cadastro sem documento, ou incompleto
    if v_document is null or length(v_document) not in (11, 14) then
      return v_sale;
    end if;
  end if;

  update public.cash_sales
     set client_document = v_document
   where id = v_sale and client_document is null;

  return v_sale;
end;
$$;

revoke all on function public.finish_cash_sale_with_document(uuid, uuid, jsonb, numeric, jsonb, numeric, uuid, text) from public, anon;
grant execute on function public.finish_cash_sale_with_document(uuid, uuid, jsonb, numeric, jsonb, numeric, uuid, text) to authenticated;

commit;

notify pgrst, 'reload schema';
