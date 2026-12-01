# Prontidão privada e inventário de monitoramento

Entrega técnica limitada, sem produção configurada ou homologação. Não houve QA visual.

`GET /api/health` permanece liveness estático. Novo `GET /api/readiness` exige sessão válida, usuário ativo e perfil admin carregado do banco. Só responde 200 com `AM_READINESS_ENABLED=true`; fora disso, falha fechada. Sempre usa JSON mínimo (`status=ready|unavailable`), private/no-store, no-cache, no-referrer e nosniff. Não retorna SQL, fila, nomes de serviços, IDs, versões, host ou credenciais. Falta de sessão: 401; perfil insuficiente: 403; falha/opt-in ausente: 503. Não usar query string como senha ou token. Não foi criado token de máquina nem ampliada matriz de autorização.

O probe faz `SELECT 1` dentro de transação com maxWait 1s/timeout 3s, depois de autenticar e conferir perfil. A autenticação e a aquisição inicial de conexão mantêm os limites do cliente existente (não se promete SLA de 3s para o request inteiro). Readiness 200 comprova **somente autenticação/autorização e leitura do banco**. Não comprova schema completo, storage privado, ClamAV, chaves clínicas recuperáveis, SMTP, backups ou workers. Não usar como gate único de produção. O adaptador HTTP está em `src/modules/privacidade/infrastructure/readiness-http.ts`, agrupado com a preparação técnica de privacidade; a rota mantém a fronteira de apresentação sem acesso direto ao banco.

## Como ligar ao monitoramento

Por padrão não habilitar. Após configurar sessão administrativa de monitoramento com custódia apropriada, habilitar a variável no ambiente identificado e restringir a rota também no proxy/rede privada. Sessão deve ser enviada por canal protegido; não colar cookies em histórico, URL, logs ou exemplos versionados. O monitor deve alertar sobre 401/403 (credencial/perfil expirado), além de 503; não interpretá-los como saúde do banco. Alertas externos dependem do provedor e credenciais do operador; nada foi instalado por esta entrega.

Separar indicadores internos, com coleta autenticada fora da resposta pública:

| Sinal           | Evidência mínima esperada                                                                               | Dono a designar          |
| --------------- | ------------------------------------------------------------------------------------------------------- | ------------------------ |
| HTTP            | status/latência agregada de liveness e readiness, sem URL com parâmetros ou cookies                     | Operação                 |
| Banco           | conexão, espaço, duração/espera de transações, idade da última cópia verificada                         | DBA/operação             |
| Workers         | serviço ativo, última execução bem-sucedida, pendências/falhas e idade do item mais antigo              | Operação + financeiro/RT |
| Storage/scanner | acesso privado validado, objetos sem versão/backup, idade da quarentena, indisponibilidade ClamAV       | Operação + segurança     |
| Segurança       | revogação de sessão, falhas de login agregadas, expiração de certificado, versão de chaves sem conteúdo | Segurança                |

Limiares, frequência, escalonamento e RTO/RPO são decisões do ambiente e precisam ser registrados; não foram inventados valores de disponibilidade clínica. Não exportar conteúdo de prontuário, nomes de pacientes, payloads de fila ou segredos para métricas.

## Validação

Testes unitários de fronteira verificam acesso, opt-in, resposta mínima, privacidade e falhas opacas; usam mocks e não certificam banco nem deploy real. Smokes autenticados/revogação e falha real de banco aguardam slot de integração do coordenador. Não houve alteração do health ou CI.
