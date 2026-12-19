-- "É boleto?" nas Contas a Pagar e Contas a Receber
-- Marca se a dívida é paga/recebida por boleto. Usado no filtro das telas.
-- Na baixa parcial, o restante em aberto leva o mesmo Nº do documento e a mesma marcação.
--
-- Rode DEPOIS de 20261219_numero_documento.sql.
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.

alter table public.payables add column if not exists is_boleto boolean not null default false;
alter table public.receivables add column if not exists is_boleto boolean not null default false;

-- Baixa parcial: o restante herda o Nº do documento e o boleto da conta original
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
    end if;
  end if;

  return new;
end;
$$;

notify pgrst, 'reload schema';
