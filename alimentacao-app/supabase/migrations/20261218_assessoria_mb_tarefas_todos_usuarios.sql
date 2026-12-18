-- Assessoria MB: qualquer pessoa com acesso ao painel pode CRIAR tarefa.
-- As regras de UPDATE, DELETE e configurações não são alteradas.
--
-- Rode no SQL Editor do projeto NERITES depois de
-- 20261201_assessoria_mb_tarefas_edicao_administrativo.sql.

do $$
begin
  if to_regclass('public.mb_tarefas') is null then
    raise exception 'Rode 20261116_assessoria_mb.sql antes deste. Pare aqui.';
  end if;
  if not exists (select 1 from pg_proc where proname = 'can_access_assessoria_mb') then
    raise exception 'Rode 20261116c_assessoria_mb_acesso_externo.sql antes deste. Pare aqui.';
  end if;
end $$;

drop policy if exists mb_tarefas_insert on public.mb_tarefas;
create policy mb_tarefas_insert on public.mb_tarefas
  for insert to authenticated
  with check (public.can_access_assessoria_mb());

notify pgrst, 'reload schema';
