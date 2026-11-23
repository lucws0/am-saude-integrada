"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { Botao } from "@/shared/ui/componentes";
import type { carregarApoioAgenda } from "@/modules/agenda/infrastructure/pagina";
import { Bloqueios } from "./bloqueios";
import { Espera } from "./espera";
export function ApoioAgenda({
  inicial,
}: {
  inicial: Awaited<ReturnType<typeof carregarApoioAgenda>>;
}) {
  const [aba, setAba] = useState<"bloqueios" | "espera">("bloqueios"),
    [sucesso, setSucesso] = useState("");
  const mensagem = useRef<HTMLParagraphElement>(null);
  function concluir(s: string) {
    setSucesso(s);
    setTimeout(() => mensagem.current?.focus(), 0);
  }
  return (
    <div className="apoio-agenda">
      <nav className="abas-apoio" aria-label="Organização da agenda">
        <Botao
          aparencia={aba === "bloqueios" ? "primario" : "secundario"}
          aria-pressed={aba === "bloqueios"}
          onClick={() => {
            setAba("bloqueios");
            setSucesso("");
          }}
        >
          Bloqueios
        </Botao>
        <Botao
          aparencia={aba === "espera" ? "primario" : "secundario"}
          aria-pressed={aba === "espera"}
          onClick={() => {
            setAba("espera");
            setSucesso("");
          }}
        >
          Lista de espera
        </Botao>
      </nav>
      {sucesso && (
        <p className="feedback-apoio" role="status" ref={mensagem} tabIndex={-1}>
          {sucesso} <Link href="/agenda">Consultar agenda</Link>
        </p>
      )}
      {aba === "bloqueios" ? (
        <Bloqueios
          hoje={inicial.contexto.hoje}
          fuso={inicial.contexto.fusoHorario}
          proprioProfissional={inicial.contexto.proprioProfissional}
          profissionalId={inicial.contexto.profissionalId}
          profissionais={inicial.profissionais}
          salas={inicial.cadastros.inicial.sala}
          aoConcluir={concluir}
        />
      ) : (
        <Espera
          fuso={inicial.contexto.fusoHorario}
          admin={inicial.cadastros.admin}
          pacientes={inicial.cadastros.inicial.paciente}
          servicos={inicial.cadastros.inicial.servico}
          salas={inicial.cadastros.inicial.sala}
          aoConcluir={concluir}
        />
      )}
    </div>
  );
}
