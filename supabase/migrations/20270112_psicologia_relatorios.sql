-- Psicologia, 3ª etapa: valores do painel e do relatório financeiro.
--
-- Rode DEPOIS de 20270111_psicologia_etapa2.sql. Pode rodar mais de uma vez.
-- Só cria uma função de leitura: não muda nenhum dado.
--
-- Os valores são do ponto de vista do PACIENTE, igual aos recibos:
--   charged       cobrado no período (cartão: o valor cheio, sem descontar a taxa)
--   paid          pago pelo paciente no período (cartão: no dia em que passou o cartão)
--   open_amount   o que o paciente ainda deve hoje
--   overdue       parte do que deve que já venceu
--   renegotiated  virou outra conta no Contas a Receber (acompanha por lá)
--   to_charge     sessões feitas que ainda não viraram cobrança

begin;

create or replace function public.psych_financial_report(p_start date, p_end date)
returns table (
  patient_id uuid, charged numeric, paid numeric, open_amount numeric,
  overdue numeric, renegotiated numeric, to_charge numeric
)
language sql
stable
security definer
set search_path = public
as $$
  -- psych_list_charges já limita à empresa atual e a quem pode ver a Psicologia
  with charges as (
    select l.*, (l.payment_method = 'credito' or l.card_fee is not null) is true as is_card
      from public.psych_list_charges() l
  ), entries as (
    -- Contas a receber (sem as vendas do Caixa)
    select c.patient_id,
           case when c.is_card then case when c.receipt_on between p_start and p_end then c.receipt_amount end
                when c.issue_date between p_start and p_end then c.total end as charged,
           case when c.receipt_on between p_start and p_end then c.receipt_amount end as paid,
           case when not c.is_card and c.status = 'pendente' then c.total end as open_amount,
           case when not c.is_card and c.status = 'pendente' and c.due_date < public.today_br() then c.total end as overdue,
           case when not c.is_card and c.status = 'renegociada' then c.total end as renegotiated
      from charges c
     where c.sale_number is null

    union all

    -- Recebidas pelo Caixa: só o crediário fica devendo, na proporção da consulta dentro da venda
    select c.patient_id,
           case when c.issue_date between p_start and p_end then c.total end,
           case when c.issue_date <= p_end
                then greatest(c.total - round(d.unpaid_end * d.share, 2), 0)
                   - case when c.issue_date < p_start then greatest(c.total - round(d.unpaid_before * d.share, 2), 0) else 0 end end,
           round(d.pending * d.share, 2),
           round(d.late * d.share, 2),
           round(d.renegotiated * d.share, 2)
      from charges c
      cross join lateral (
        select coalesce(c.total / nullif((select v.total from public.cash_sales v where v.id = c.receivable_id), 0), 0) as share,
               coalesce(sum(k.value) filter (where not k.received or k.receipt_date > p_end), 0) as unpaid_end,
               coalesce(sum(k.value) filter (where not k.received or k.receipt_date >= p_start), 0) as unpaid_before,
               coalesce(sum(k.value) filter (where k.status = 'pendente'), 0) as pending,
               coalesce(sum(k.value) filter (where k.status = 'pendente' and k.due_date < public.today_br()), 0) as late,
               coalesce(sum(k.value) filter (where k.status = 'renegociada'), 0) as renegotiated
          from (
            select r.status, r.status = 'recebido' as received, r.receipt_date, r.due_date,
                   r.original_value + coalesce(r.interest, 0) + coalesce(r.penalty, 0) as value
              from public.receivables r
              join public.cash_sale_payments m on m.id = r.sale_payment_id
             where r.sale_id = c.receivable_id and m.method = 'crediario'
          ) k
      ) d
     where c.sale_number is not null
  ), waiting as (
    select s.patient_id, sum(s.amount) as value
      from public.psych_sessions s
     where s.company_id = public.current_company_id()
       and s.billing in ('sessao', 'mes') and s.receivable_id is null and s.sale_item_id is null
     group by s.patient_id
  ), sums as (
    select e.patient_id, sum(e.charged) as charged, sum(e.paid) as paid, sum(e.open_amount) as open_amount,
           sum(e.overdue) as overdue, sum(e.renegotiated) as renegotiated
      from entries e
     group by e.patient_id
  )
  select p.id, coalesce(s.charged, 0), coalesce(s.paid, 0), coalesce(s.open_amount, 0),
         coalesce(s.overdue, 0), coalesce(s.renegotiated, 0), coalesce(w.value, 0)
    from public.psych_patients p
    left join sums s on s.patient_id = p.id
    left join waiting w on w.patient_id = p.id
   where p.company_id = public.current_company_id()
     and public.has_module_permission('psicologia', 'view')
   order by p.id
$$;

revoke all on function public.psych_financial_report(date, date) from public, anon;
grant execute on function public.psych_financial_report(date, date) to authenticated;

notify pgrst, 'reload schema';

commit;
