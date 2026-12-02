# Recuperação isolada no Neon — 02/12/2026

## Resultado

Ensaio aprovado em branch descartável criada por LSN da `main`. Estrutura de
131 tabelas idêntica por SHA-256 das colunas ordenadas; contagens exatas iguais em
Paciente, Profissional, Sessao, Cobranca, Pagamento, AnexoPrivado e migrations.
Somente agregados foram consultados; conteúdo de registros não foi exibido.

Leitura na origem em transação repeatable-read/read-only, sem escrita. Recuperação
em `br-dawn-field-bbh2ivjl`, com endpoint próprio e TLS validado. Uma tabela
temporária com valor sintético foi criada, escrita, lida e revertida no destino.
Tempo da preparação até conferência/escrita: **9.361 ms**.

Destino removido após conferência de ID, nome único, parent e ausência do atributo
default. Listagem posterior confirmou que a branch do ensaio não existe mais.
Nenhuma URL da aplicação foi apontada para ela e nenhum worker foi iniciado.

## Limites

- É recuperação por branch/LSN no mesmo provedor; não é `pg_dump`/`pg_restore`,
  backup externo cifrado nem prova de recuperação em perda total do provedor.
- Contagem de AnexoPrivado não comprova recuperação dos objetos no storage.
- Não foram recuperadas versões do cofre/chaves nem decifrados campos clínicos.
- Schema/contagens não equivalem a comparação integral do conteúdo das linhas.
- O LSN foi coletado após as leituras dentro de uma transação somente de leitura;
  em presença de escrita concorrente pode haver divergência entre os pontos.
  As contagens coincidiram nesta execução; não é promessa para futuras rodadas.
- 9,4 segundos é duração desta amostra, não RTO garantido. O histórico observado
  de 6 horas não comprova política de backup externo ou retenção de longo prazo.
- Não comprova reaplicação de descartes posteriores a um backup antigo: o ponto
  usado foi o atual. T-7.5 permanece aberta.

## Evidências

`.local/validacao/ensaio-neon-20261202.json`: LSN, hashes, contagens agregadas,
etapas, duração e confirmação de remoção. Sem senha, string de conexão, conteúdo
clínico ou identificadores de pacientes.

Uma primeira tentativa recebeu HTTP 401 antes de criar recursos. Sessão renovada
pelo CLI e tentativa arquivada em
`.local/validacao/ensaio-neon-20261202-autenticacao.json`.

[API de criação de branch por LSN](https://neon.com/docs/reference/api/branches/create-project-branch).
