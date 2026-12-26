-- Controle Financeiro Pessoal: dados bancários de quem recebe um pagamento programado.
-- Banco Nerites. Idempotente; só acrescenta uma coluna opcional.
alter table public.fp_tarefas add column if not exists dados_bancarios jsonb;
notify pgrst, 'reload schema';
