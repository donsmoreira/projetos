-- CAIXA: crediário não é recebido no cartão de crédito
--
-- Crediário é uma dívida e não se paga com outra. No Caixa ele é recebido só em
-- dinheiro, Pix ou débito. Recebimento no crédito já estornado continua no histórico.
--
-- Rode DEPOIS de 20270116_recebimento_no_caixa.sql.
-- Como rodar: Supabase > SQL Editor > New query > colar tudo > Run.
-- Pode rodar mais de uma vez sem problema.
alter table public.cash_receipts
  drop constraint if exists cash_receipts_sem_credito;

alter table public.cash_receipts
  add constraint cash_receipts_sem_credito check (method <> 'credito' or status = 'estornado');
