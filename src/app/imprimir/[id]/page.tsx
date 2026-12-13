import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PrintPage } from "@/components/print-page";
import { getSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Imprimir" };

export default async function PrintJobPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await getSession())) redirect("/login");
  const { id } = await params;
  return <PrintPage jobId={id} />;
}
