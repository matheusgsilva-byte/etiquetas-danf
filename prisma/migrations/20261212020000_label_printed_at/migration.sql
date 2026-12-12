-- Quando cada página saiu num PDF gerado
ALTER TABLE "Label" ADD COLUMN "printedAt" TIMESTAMP(3);

-- Impressões em massa já feitas: páginas dos lotes escolhidos em cada PDF gerado
UPDATE "Label" l SET "printedAt" = x.at
FROM (
  SELECT l2.id, max(j."finishedAt") AS at
  FROM "Label" l2
  JOIN "Job" j ON j."batchId" = l2."batchId" AND j.status = 'COMPLETED' AND j."finishedAt" IS NOT NULL
  WHERE l2.excluded = false
    AND (
      (j.settings ? 'lotKeys' AND (j.settings->'lotKeys') ? coalesce(l2."lotKey", '__MISTO__'))
      OR NOT (j.settings ? 'lotKeys')
    )
  GROUP BY l2.id
) x
WHERE x.id = l.id;
