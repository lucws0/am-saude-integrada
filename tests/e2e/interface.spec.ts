import { appendFile, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { test, expect, abrirModulo } from "./fixtures";

test("início em português, salto por teclado e liveness sem cache", async ({ page, request }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Cuidado que conecta.", level: 1 })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Pular para o conteúdo" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#conteudo")).toBeFocused();
  const resposta = await request.get("/api/health");
  expect(resposta.status()).toBe(200);
  expect(await resposta.json()).toEqual({ status: "ok" });
  expect(resposta.headers()["cache-control"]).toContain("no-store");
});

test("entrada pública e acesso cabem em 375 px com navegação por teclado", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const entrar = page.getByRole("link", { name: "Acessar com e-mail e senha" });
  await entrar.focus();
  await expect(entrar).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/login$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.goto("/");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("módulos do protótipo mantêm reflow em 320 px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/prototipo");
  await page.getByRole("combobox", { name: "Perfil de demonstração" }).selectOption("admin");
  for (const modulo of ["Visão geral", "Agenda", "Pacientes", "Financeiro", "Relatórios"]) {
    await abrirModulo(page, modulo);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `Sem rolagem horizontal em ${modulo}`,
    ).toBe(true);
  }
});

test("menu do protótipo mantém contraste de texto em desktop e celular", async ({ page }) => {
  await page.goto("/prototipo");
  const contrastes = await page.evaluate(() => {
    function luminosidade(cor: string) {
      const canais = cor
        .match(/[\d.]+/g)
        ?.slice(0, 3)
        .map(Number);
      if (!canais || canais.length !== 3) throw new Error(`Cor inválida: ${cor}`);
      const [vermelho, verde, azul] = canais.map((canal) => {
        const valor = canal / 255;
        return valor <= 0.04045 ? valor / 12.92 : ((valor + 0.055) / 1.055) ** 2.4;
      });
      return vermelho * 0.2126 + verde * 0.7152 + azul * 0.0722;
    }
    function razao(texto: Element, fundo: Element) {
      const claro = Math.max(
        luminosidade(getComputedStyle(texto).color),
        luminosidade(getComputedStyle(fundo).backgroundColor),
      );
      const escuro = Math.min(
        luminosidade(getComputedStyle(texto).color),
        luminosidade(getComputedStyle(fundo).backgroundColor),
      );
      return (claro + 0.05) / (escuro + 0.05);
    }
    const lateral = document.querySelector(".clinica-lateral");
    const legenda = document.querySelector(".nav-legenda");
    const ativo = document.querySelector(".navegacao button[aria-current]");
    if (!lateral || !legenda || !ativo) throw new Error("Menu do protótipo ausente");
    return { legenda: razao(legenda, lateral), ativo: razao(ativo, ativo) };
  });
  expect(contrastes.legenda).toBeGreaterThanOrEqual(4.5);
  expect(contrastes.ativo).toBeGreaterThanOrEqual(4.5);
});

test("rotas clínicas não exibem conteúdo sem sessão", async ({ page }) => {
  for (const rota of ["/pacientes", "/agenda", "/prontuario", "/financeiro/caixa"]) {
    await page.goto(rota);
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { name: "Entre na clínica" })).toBeVisible();
  }
});

test("navegação e escopos visuais dos cinco perfis", async ({ page }) => {
  await page.goto("/prototipo");
  const destinos = {
    admin: [
      "Visão geral",
      "Agenda",
      "Pacientes",
      "Financeiro",
      "Relatórios",
      "Equipe e permissões",
    ],
    recepcao: ["Agenda", "Pacientes", "Financeiro", "Relatórios"],
    psicologo: ["Agenda", "Pacientes", "Prontuário", "Minha produção", "Visão geral", "Relatórios"],
    fisioterapeuta: [
      "Agenda",
      "Pacientes",
      "Prontuário",
      "Minha produção",
      "Visão geral",
      "Relatórios",
    ],
    financeiro: ["Financeiro", "Pacientes", "Agenda", "Visão geral", "Relatórios"],
  };
  for (const [perfil, telas] of Object.entries(destinos)) {
    await page
      .getByRole("combobox", { name: "Perfil de demonstração", exact: true })
      .selectOption(perfil);
    for (const tela of telas) {
      await abrirModulo(page, tela);
      await expect(page.locator("h1")).toHaveCount(1);
    }
    if (["admin", "recepcao", "financeiro"].includes(perfil)) {
      await expect(
        page.getByRole("navigation").getByRole("button", { name: "Prontuário", exact: true }),
      ).toHaveCount(0);
    }
    await abrirModulo(page, "Agenda");
    if (perfil === "financeiro")
      await expect(page.getByRole("button", { name: "Nova sessão", exact: true })).toHaveCount(0);
    if (perfil === "psicologo")
      await expect(page.getByRole("heading", { name: "Rafael Lima", exact: true })).toHaveCount(0);
    if (perfil === "fisioterapeuta")
      await expect(page.getByRole("heading", { name: "Marina Costa", exact: true })).toHaveCount(0);
  }
});

test("estados de carregamento, vazio, erro e acesso negado têm recuperação", async ({ page }) => {
  await page.goto("/prototipo");
  for (const [estado, titulo] of [
    ["carregando", "Carregando informações…"],
    ["vazio", "Nenhum resultado neste período"],
    ["erro", "Não foi possível carregar esta tela"],
    ["negado", "Você não tem acesso a estas informações"],
  ]) {
    await page
      .getByRole("combobox", { name: "Estado de demonstração", exact: true })
      .selectOption(estado);
    await expect(page.getByRole("heading", { name: titulo, exact: true })).toBeVisible();
    if (estado === "erro") await page.getByRole("button", { name: "Tentar novamente" }).click();
  }
  await expect(page.getByRole("button", { name: "Nova sessão", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Voltar à agenda", exact: true }).click();
  await expect(
    page.getByRole("combobox", { name: "Estado de demonstração", exact: true }),
  ).toHaveValue("pronto");
});

test("formulário preserva valores, foca erro, confina foco e fecha por Escape", async ({
  page,
}) => {
  await page.goto("/prototipo");
  const acionador = page.getByRole("button", { name: "Nova sessão", exact: true });
  await acionador.click();
  const dialogo = page.getByRole("dialog", { name: "Nova sessão", exact: true });
  await dialogo.getByRole("button", { name: "Confirmar prévia" }).click();
  await expect(dialogo.getByRole("alert")).toBeVisible();
  const paciente = dialogo.getByRole("combobox", { name: "Paciente", exact: true });
  await expect(paciente).toBeFocused();
  await paciente.selectOption("Marina Costa");
  await dialogo.getByRole("button", { name: "Fechar diálogo" }).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(dialogo.getByRole("button", { name: "Confirmar prévia" })).toBeFocused();
  for (let indice = 0; indice < 15; indice++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest("dialog")))).toBe(
      true,
    );
  }
  await expect(paciente).toHaveValue("Marina Costa");
  await dialogo.getByRole("button", { name: "Confirmar prévia" }).click();
  await expect(page.getByRole("status")).toContainText("Nenhuma sessão foi gravada");
  await acionador.click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(acionador).toBeFocused();
});

test("cancelamento exige confirmação e não persiste ao recarregar", async ({ page }) => {
  await page.goto("/prototipo");
  const cancelar = page.getByRole("button", {
    name: "Cancelar sessão de Marina Costa",
    exact: true,
  });
  await cancelar.click();
  await page.getByRole("button", { name: "Manter sessão", exact: true }).click();
  await expect(cancelar).toBeEnabled();
  await cancelar.click();
  await page.getByRole("button", { name: "Simular cancelamento", exact: true }).click();
  await expect(cancelar).toBeDisabled();
  await page.getByRole("button", { name: "Semana", exact: true }).click();
  await expect(
    page
      .locator(".semana-sessao")
      .filter({ hasText: "Marina Costa" })
      .filter({ hasText: "Cancelado" }),
  ).toHaveCount(1);
  await page.reload();
  await expect(cancelar).toBeEnabled();
});

test("filtros, busca vazia e layout mantêm o conteúdo dentro da página", async ({ page }) => {
  await page.goto("/prototipo");
  await page
    .getByRole("main")
    .getByRole("combobox", { name: "Profissional", exact: true })
    .selectOption("Clara Martins");
  await expect(page.locator(".agenda-sessao")).toHaveCount(2);
  await page
    .getByRole("main")
    .getByRole("combobox", { name: "Local", exact: true })
    .selectOption("Online");
  await expect(page.locator(".agenda-sessao")).toHaveCount(1);
  await page.getByRole("button", { name: "Semana", exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await abrirModulo(page, "Pacientes");
  await page.getByRole("searchbox", { name: "Buscar paciente" }).fill("nome inexistente");
  await expect(page.getByRole("heading", { name: "Nenhum resultado neste período" })).toBeVisible();
  await page.getByRole("button", { name: "Limpar filtros" }).click();
  await abrirModulo(page, "Financeiro");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("login preserva digitação e foco quando arquivos de execução mudam", async ({ page }) => {
  const raiz = path.resolve(".local");
  const pasta = await mkdtemp(path.join(raiz, "estabilidade-interface-"));
  try {
    await page.goto("/login");
    const email = page.getByLabel("E-mail", { exact: true });
    await email.fill("estabilidade@example.invalid");
    await email.focus();
    let navegacoes = 0;
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) navegacoes++;
    });
    // Janela de observação intencional: recarregamentos espontâneos apagavam o formulário.
    for (let i = 0; i < 4; i++) {
      await appendFile(path.join(pasta, "previa.log"), `evento fictício ${i}\n`);
      await writeFile(path.join(pasta, "estado.txt"), `estado fictício ${i} p-${i + 1}`);
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    expect(navegacoes).toBe(0);
    await expect(email).toHaveValue("estabilidade@example.invalid");
    await expect(email).toBeFocused();
  } finally {
    if (
      (await realpath(pasta)) !== pasta ||
      path.dirname(pasta) !== raiz ||
      !path.basename(pasta).startsWith("estabilidade-interface-")
    )
      throw new Error("Limpeza de estabilidade recusada.");
    await rm(pasta, { recursive: true });
  }
});
