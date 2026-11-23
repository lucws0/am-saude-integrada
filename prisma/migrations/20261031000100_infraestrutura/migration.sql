-- Fundação técnica necessária às futuras reservas com exclusão GiST.
-- Sem tabelas de pacientes, autenticação ou outros modelos de domínio.
CREATE EXTENSION IF NOT EXISTS btree_gist;
