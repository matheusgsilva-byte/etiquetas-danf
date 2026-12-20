import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { MassWorkspace } from "@/components/mass/mass-workspace";
import { getSession } from "@/lib/auth/session";
import { db } from "@/lib/db";

export const metadata: Metadata = { title: "Impressão em massa" };

export default async function MassBatchPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) redirect("/login");
  const { id } = await params;
  const batch = await db.batch.findFirst({ where: { id, orgId: session.org.id, deletedAt: null }, select: { kind: true } });
  if (!batch) notFound();
  if (batch.kind !== "MASS") redirect(`/unificar/${id}`);
  return <MassWorkspace key={id} initialBatchId={id} />;
}
