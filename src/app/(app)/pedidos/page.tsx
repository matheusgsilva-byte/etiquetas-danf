import type { Metadata } from "next";
import { UpsellerOrders } from "@/components/upseller/orders-page";

export const metadata: Metadata = { title: "Pedidos UpSeller" };

export default function PedidosPage() {
  return <UpsellerOrders />;
}
