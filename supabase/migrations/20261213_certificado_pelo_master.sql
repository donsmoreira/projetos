-- Certificado digital pela conta master
-- A conta master (ID 1) passa a ver os dados públicos do certificado de
-- qualquer empresa, para importar ou trocar pelo Painel Master (suporte).
-- O arquivo e a senha continuam criptografados e ninguém os lê pela tela.
--
-- Rode DEPOIS de 20261213_conta_master.sql.
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.

create or replace function public.company_certificate_info(p_company_id uuid)
returns table (
  kind text,
  subject_name text,
  document text,
  issuer text,
  valid_from timestamptz,
  valid_until timestamptz,
  file_name text,
  uploaded_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select c.kind, c.subject_name, c.document, c.issuer, c.valid_from, c.valid_until, c.file_name, c.uploaded_at
    from public.company_certificates c
   where c.company_id = p_company_id
     and (
       exists (
         select 1 from public.company_members m
          where m.company_id = p_company_id and m.user_id = auth.uid()
       )
       or public.is_platform_admin()
     );
$$;

revoke all on function public.company_certificate_info(uuid) from public, anon;
grant execute on function public.company_certificate_info(uuid) to authenticated;

notify pgrst, 'reload schema';
