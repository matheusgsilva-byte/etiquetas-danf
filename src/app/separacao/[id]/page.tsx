import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PickListPrint } from "@/components/mass/pick-list-print";
import { getSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Lista de separação" };

export default async function PickListPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ todos?: string; formato?: string }>;
}) {
  if (!(await getSession())) redirect("/login");
  const { id } = await params;
  const { todos, formato } = await searchParams;
  return <PickListPrint batchId={id} all={todos === "1"} format={formato === "a4" ? "A4" : formato === "10x15" ? "10x15" : "lista"} />;
}
