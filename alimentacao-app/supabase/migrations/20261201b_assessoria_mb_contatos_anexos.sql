-- Assessoria MB: imagens de conversas vinculadas a um contato específico.
-- O arquivo fica no bucket privado mb-comprovantes; mb_anexos guarda metadados.

begin;

alter table public.mb_anexos
  drop constraint if exists mb_anexos_entidade_check;

alter table public.mb_anexos
  add constraint mb_anexos_entidade_check
  check (entidade in ('lancamento', 'tarefa', 'prestacao', 'contato'));

notify pgrst, 'reload schema';

commit;
