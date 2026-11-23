import type { apurarRateioRepasse } from "./rateio";
type Posicao = ReturnType<typeof apurarRateioRepasse>;
/** Diferenças por unidade/profissional de posições já calculadas; não autoriza gravações. */
export function diferencasDireitosRateio(anterior: Posicao | null, atual: Posicao) {
  // A chave inclui o profissional: manter o ID da unidade não transfere seu passado.
  const posicoes = new Map<
    string,
    {
      unidadeId: string;
      profissionalId: string;
      direitoAnteriorCentavos: number;
      direitoAtualCentavos: number;
    }
  >();
  for (const [composicao, campo] of [
    [anterior, "direitoAnteriorCentavos"],
    [atual, "direitoAtualCentavos"],
  ] as const) {
    for (const u of composicao?.unidades ?? []) {
      if (!u.profissionalId) continue;
      const chave = `${u.id}:${u.profissionalId}`;
      const p = posicoes.get(chave) ?? {
        unidadeId: u.id,
        profissionalId: u.profissionalId,
        direitoAnteriorCentavos: 0,
        direitoAtualCentavos: 0,
      };
      p[campo] = u.direitoAtualCentavos;
      posicoes.set(chave, p);
    }
  }
  const unidades = [...posicoes.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, p]) =>
      Object.freeze({
        ...p,
        movimentoCentavos: p.direitoAtualCentavos - p.direitoAnteriorCentavos,
      }),
    );
  const profissionais = new Map<
    string,
    {
      profissionalId: string;
      direitoAnteriorCentavos: number;
      direitoAtualCentavos: number;
    }
  >();
  for (const u of unidades) {
    const p = profissionais.get(u.profissionalId) ?? {
      profissionalId: u.profissionalId,
      direitoAnteriorCentavos: 0,
      direitoAtualCentavos: 0,
    };
    p.direitoAnteriorCentavos += u.direitoAnteriorCentavos;
    p.direitoAtualCentavos += u.direitoAtualCentavos;
    profissionais.set(u.profissionalId, p);
  }
  return Object.freeze({
    unidades: Object.freeze(unidades),
    profissionais: Object.freeze(
      [...profissionais.values()]
        .sort((a, b) => (a.profissionalId < b.profissionalId ? -1 : 1))
        .map((p) =>
          Object.freeze({
            ...p,
            movimentoCentavos: p.direitoAtualCentavos - p.direitoAnteriorCentavos,
          }),
        ),
    ),
  });
}
