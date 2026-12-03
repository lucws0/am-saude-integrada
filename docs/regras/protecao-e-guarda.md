# Regras propostas de proteção, registro e guarda

Versão 1.0 — 31/10/2026. Estado: proposta técnica para decisões D-01 a D-22; sem aprovação profissional. Este documento descreve o comportamento desejado do produto, não um parecer jurídico ou termo de consentimento pronto para uso.

Referências: [matriz de decisões](../homologacao/decisoes.md) e [levantamento normativo](fontes-normativas.md).

## Organização assistencial e acesso

Propor um dossiê assistencial único por paciente, com classificação explícita de cada conteúdo:

| Classe                         | Conteúdo proposto                                                              | Acesso ordinário na aplicação                                                           |
| ------------------------------ | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| Administrativo                 | Contatos, responsável, agenda e dados mínimos de cobrança                      | Perfis autorizados por finalidade; sem texto clínico                                    |
| Assistencial compartilhável    | Resumo publicado pelo profissional, somente com informação necessária à equipe | Profissionais vinculados e autorizados; escopo a validar em D-04                        |
| Clínico de especialidade       | Avaliação e evolução completas, documentos e anexos clínicos                   | Política da especialidade e do vínculo aprovada; nunca concedido só pelo perfil admin   |
| NotaPrivada                    | Anotação psicológica individual do autor                                       | Somente psicólogo autor, sem concessão transitiva por perfil ou vínculo                 |
| Material de avaliação restrito | Protocolos e instrumentos eventualmente anexados                               | Classificação e acesso aprovados pelo RT; não confundir automaticamente com NotaPrivada |

A estrutura é proposta para evitar prontuários desconectados sem transformar trabalho em equipe em acesso a todo conteúdo. Ninguém publica um resumo copiando notas privadas automaticamente. Sua redação é uma ação profissional distinta, com autoria e finalidade. Alterar classificação não é atalho para liberar uma nota exclusiva; objetos dessa classe não aceitam migração de visibilidade pela recepção ou admin.

Uma solicitação do titular, fiscalização ou ordem legal é tratada no protocolo próprio. A exclusividade da aplicação não decide, por si só, se o documento deve ou não ser entregue legalmente. Pendências são encaminhadas ao responsável competente, com justificativa, sem omitir a existência de um pedido ou prometer recusa automática.

## Registro e documentos

- Separar data/hora do atendimento, criação, finalização, assinatura e adendo; usar o fuso da clínica na apresentação.
- Registrar identidade estável do autor e conselho/UF/número quando aplicável. Desativação de conta não apaga essa identidade nem altera autoria passada.
- Preservar versões e impedir edição destrutiva de conteúdo finalizado. Evoluções de especialidades distintas têm formulários e habilitações próprias.
- RT fisioterapia deve mapear os campos da avaliação/diagnóstico/plano/evolução aos requisitos de N-07. O cadastro inicial mínimo de pacientes não é certificado como prontuário completo.
- RT psicologia deve definir o registro sintético profissional independentemente de NotaPrivada; ausência de nota privada não significa ausência de registro obrigatório.
- Modelo de PDF tem categoria, profissão habilitada, versão, finalidade, destinatário e estado de emissão. Recepção pode preparar dados administrativos sem redigir/assinar como profissional.
- Documento assinado preserva hash e evidência do mecanismo de assinatura adotado. Hash verifica integridade; não prova sozinho autoria legal ou certificação.
- Anexo recebido é marcado como recebido, com origem e metadados disponíveis. Upload não certifica digitalização, autenticidade do original ou direito de destruir papel.

## Consentimento e menores

Propor registros separados de aviso de privacidade, consentimento assistencial e escolha de canal opcional. Cada evidência deve informar versão do texto, finalidade, signatário, papel, data, meio de coleta e eventual revogação. Não tornar contato de emergência ou pagador representante legal automaticamente.

Para menores, armazenar os poderes do representante e restrições aplicáveis como evidência privada com vigência. Não presumir que ausência de guarda, pagamento ou vínculo familiar isoladamente resolve o direito de acesso. O profissional deve avaliar situações de conflito e o protocolo aprovado deverá indicar como documentar a decisão, inclusive exceções de atendimento sem representante disponível. Sem liberação automática de prontuário a familiar.

A revogação deve afetar as finalidades que dependem dela, preservando o histórico do ato. Tela de cobrança ou de agenda não pode interromper atendimento ou apagar prontuário por conta própria. O protocolo aprovado definirá o efeito clínico/contratual aplicável.

## Catálogo de guarda a aprovar

| Categoria                                     | Proposta para análise                                                                                | Marco e revisão                                                                    | Situação inicial                           |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------ |
| Prontuário e registros clínicos associados    | Referência legal de N-02, com análise por categoria e impedimentos                                   | Último registro do dossiê, sujeito à definição aprovada; adendo pode alterar marco | Descarte desabilitado                      |
| NotaPrivada e material psicológico restrito   | Classificar expressamente em D-05/D-07; não presumir prazo menor por visibilidade                    | Definir vínculo com dossiê e fundamento antes de parametrizar                      | Descarte desabilitado                      |
| Documentos, anexos e assinatura               | Herdar a política do documento/dossiê, com regras próprias quando exigidas                           | Emissão/registro e impedimentos conforme política aprovada                         | Descarte desabilitado                      |
| Cadastro, consentimentos e pedidos do titular | Vincular finalidade e obrigações efetivas, sem atribuir automaticamente o prazo do prontuário a tudo | Jurídico/privacidade definem prazos e justificativas                               | Sem rotina de eliminação até aprovação     |
| Financeiro e documentos fiscais               | Contabilidade define obrigações e marco por emitente/artefato                                        | Revisão após enquadramento PF/PJ e fluxo fiscal                                    | Sem prazo clínico aplicado automaticamente |
| Auditoria clínica                             | Propor preservação alinhada ao registro auditado, com minimização de metadados                       | D-08 deve delimitar categoria, prazo e bloqueio legal                              | Sem expurgo automático não aprovado        |
| Logs operacionais sanitizados                 | Proposta técnica inicial: 30 dias, sem conteúdo de pacientes                                         | Segurança/privacidade avaliam finalidade e necessidade                             | Prazo proposto, não implementado           |
| Backups operacionais                          | Proposta técnica inicial: rotação de 30 dias, com cópias excepcionais justificadas                   | D-08/T-7.5 aprovam cobertura, expiração e impedimentos                             | Não substituir guarda primária por backup  |

Toda política aprovada precisa de ID/versão, categoria, fundamento, responsável, duração, marco inicial, eventos que reiniciam contagem, impedimentos, destino, evidência de eliminação e tratamento de cópias. É vedado usar o menor prazo disponível entre documentos normativos sem analisar sua aplicação conjunta.

Proposta para descarte futuro: listar candidatos sem eliminá-los, verificar obrigações e bloqueios legais, revisar escopo, aprovar formalmente, executar de forma idempotente e registrar resultado por categoria. Para backup imutável ainda dentro de vigência, registrar a expiração e impedir reintrodução operacional após restauração. Não afirmar eliminação definitiva enquanto cópias alcançadas pelo pedido permanecerem sem tratamento definido.

## Desligamento e custódia

1. Antes do desligamento planejado, RT e profissional conferem registros necessários à continuidade e o procedimento de custódia aprovado.
2. Profissional pode produzir documentação autorizada e, quando aprovado, entrega/lacre com inventário e comprovante por fluxo próprio; não é exportação genérica do admin.
3. Desativar acesso e revogar sessões; preservar autoria, registros e chaves necessárias à guarda. Não permitir login usando a identidade do autor desligado.
4. Não oferecer ao sucessor a identidade/autoria antiga nem reatribuir NotaPrivada. Se o procedimento profissional exigir algo incompatível, D-06 precisa de decisão explícita e revisão de requisitos antes da produção.
5. Incapacidade, falecimento ou encerramento não têm solução automática neste MVP. A clínica deve definir previamente o procedimento assistencial/legal e sua viabilidade técnica, sem depender de reconstrução de senha ou bypass administrativo.

## Teleatendimento e comunicações

O campo de link não certifica habilitação clínica nem adequação do fornecedor. Propor avaliação de modalidade pelo profissional, registro da ciência do paciente, alternativas presenciais e protocolo de intercorrência. Gravação permanece desligada e fora do MVP. Credenciais da sala não aparecem em logs, financeiro ou notificações por padrão.

A liberação remota depende de D-17/D-18; referências emergenciais antigas não bastam. Lembretes, pagamentos externos, TISS e portal continuam como backlog. Compartilhamento com convênio ou outro destinatário deve ter DTO específico; não anexar prontuário completo como conveniência operacional.
