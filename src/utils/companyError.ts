/** Mensagens do banco em português para o que a pessoa não pode fazer. */
export function translateCompanyError(message: string): string {
  if (/row-level security|permission denied/i.test(message)) {
    return "Você não tem permissão para fazer isso nesta empresa.";
  }

  return message;
}
