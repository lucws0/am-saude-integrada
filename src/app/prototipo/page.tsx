import { notFound } from "next/navigation";

export default async function PaginaPrototipo() {
  if (process.env.NODE_ENV === "production" || process.env.AM_EXIBIR_PROTOTIPOS !== "true") {
    notFound();
  }
  const { Prototipo } = await import("./workspace");
  return <Prototipo />;
}
