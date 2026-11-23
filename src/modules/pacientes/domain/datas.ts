export function dataValida(valor: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const d = new Date(`${valor}T00:00:00.000Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === valor;
}
export function dataCivil(agora: Date, fuso = "America/Maceio") {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: fuso,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(agora);
  const parte = (nome: string) => partes.find((p) => p.type === nome)!.value;
  return `${parte("year")}-${parte("month")}-${parte("day")}`;
}
/** Regra operacional inicial; casos de capacidade civil exigem análise profissional. */
export function menorDeIdade(nascimento: string, hoje: string) {
  if (!dataValida(nascimento) || !dataValida(hoje) || nascimento > hoje)
    throw new Error("Data inválida.");
  const anos = Number(hoje.slice(0, 4)) - Number(nascimento.slice(0, 4));
  return anos < 18 || (anos === 18 && hoje.slice(5) < nascimento.slice(5));
}
