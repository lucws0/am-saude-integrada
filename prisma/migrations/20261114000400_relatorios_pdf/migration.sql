ALTER TABLE "EventoExportacaoRelatorio" ADD COLUMN formato varchar(3) NOT NULL DEFAULT 'csv' CHECK (formato IN ('csv','pdf'));
