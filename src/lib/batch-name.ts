/** Nome para mostrar: o título da equipe (se tiver) junto com o nome com data e hora. */
export function batchLabel(b: { name: string; title?: string | null }) {
  return b.title ? `${b.title} · ${b.name}` : b.name;
}
