-- Código do pedido UpSeller: mantém juntas as páginas de continuação do mesmo DANFE
ALTER TABLE "Label" ADD COLUMN "orderRef" TEXT;
