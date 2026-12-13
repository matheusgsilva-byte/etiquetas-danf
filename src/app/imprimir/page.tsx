import type { Metadata } from "next";
import { PrintPage } from "@/components/print-page";

export const metadata: Metadata = { title: "Gerando PDF" };

/** Aberta na hora do clique (antes de o PDF existir), para o navegador não bloquear a aba. */
export default function PrintWaitingPage() {
  return <PrintPage jobId={null} />;
}
