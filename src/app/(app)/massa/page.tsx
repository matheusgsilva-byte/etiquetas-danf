import type { Metadata } from "next";
import { MassList } from "@/components/mass/mass-list";
import { MassWorkspace } from "@/components/mass/mass-workspace";
import { TrashList } from "@/components/trash-list";

export const metadata: Metadata = { title: "Impressão em massa" };

export default function MassPage() {
  return (
    <MassWorkspace
      initialBatchId={null}
      emptyExtra={
        <>
          <MassList />
          <TrashList kind="MASS" />
        </>
      }
    />
  );
}
