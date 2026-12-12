-- Tipo do documento (etiqueta, DANFE, declaração) para juntar etiqueta + DANFE do mesmo pedido
ALTER TABLE "Label" ADD COLUMN "docType" TEXT;
