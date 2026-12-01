const CHAVE = "am-shell-financeiro";
const EVENTO = "am-shell-financeiro-alterado";
let fallback: boolean | null = null;

export function lerPreferenciaFinanceiro(): boolean | null {
  if (fallback !== null) return fallback;
  try {
    const valor = sessionStorage.getItem(CHAVE);
    return valor === null ? fallback : valor === "true";
  } catch {
    return fallback;
  }
}

export function preferenciaFinanceiroServidor(): null {
  return null;
}

export function assinarPreferenciaFinanceiro(notificar: () => void) {
  const aoArmazenar = () => {
    fallback = null;
    notificar();
  };
  window.addEventListener(EVENTO, notificar);
  window.addEventListener("storage", aoArmazenar);
  return () => {
    window.removeEventListener(EVENTO, notificar);
    window.removeEventListener("storage", aoArmazenar);
  };
}

export function salvarPreferenciaFinanceiro(aberto: boolean) {
  fallback = aberto;
  try {
    sessionStorage.setItem(CHAVE, String(aberto));
  } catch {
    // Mantém a escolha em memória quando o navegador bloqueia armazenamento.
  }
  window.dispatchEvent(new Event(EVENTO));
}
