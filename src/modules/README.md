# Módulos

Cada módulo tem `domain` (regras puras), `application` (casos de uso),
`infrastructure` (banco e integrações) e `ui` (apresentação).

Rotas em `src/app` delegam aos casos de uso. UI não acessa Prisma diretamente.
`src/shared` contém apenas recursos transversais; não é depósito de regras de negócio.
As pastas vazias são pontos de organização, sem funcionalidades antecipadas.
