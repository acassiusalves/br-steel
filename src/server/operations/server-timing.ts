/**
 * Cronômetro por etapa de uma requisição. O texto sai no cabeçalho `Server-Timing`, que o navegador mostra na aba
 * Rede, e no log da rota (chamado nº 6, demora para passar card no Kanban).
 */
export type ServerTimer = {
  measure<T>(name: string, run: () => Promise<T>): Promise<T>;
  header(): string;
};

export function createServerTimer(now: () => number = () => performance.now()): ServerTimer {
  const started = now();
  const entries: { name: string; dur: number }[] = [];
  return {
    async measure(name, run) {
      const begin = now();
      try { return await run(); } finally { entries.push({ name, dur: now() - begin }); }
    },
    header() {
      return [...entries, { name: 'total', dur: now() - started }].map(e => `${e.name};dur=${e.dur.toFixed(1)}`).join(', ');
    },
  };
}
