import { test as base, expect, type Page } from "@playwright/test";
import { INSTANTE_FIXO } from "../fixtures/pacientes";

export const test = base.extend({
  page: async ({ page }, disponibilizar) => {
    await page.clock.setFixedTime(INSTANTE_FIXO);
    const erros: string[] = [];
    page.on("pageerror", (erro) => erros.push(erro.message));
    page.on("console", (mensagem) => {
      if (mensagem.type() === "error") erros.push(mensagem.text());
    });
    await disponibilizar(page);
    expect(erros, "Erros de execução, console ou hidratação").toEqual([]);
  },
});
export { expect };

export async function abrirModulo(page: Page, nome: string) {
  const navegacao = page.getByRole("navigation", { name: "Módulos da clínica" });
  if (!(await navegacao.isVisible()))
    await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await navegacao.getByRole("button", { name: nome, exact: true }).click();
  await expect(page.locator("h1")).toBeFocused();
}
