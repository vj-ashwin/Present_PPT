import type { Metadata } from "next";
import { AdminPanel } from "@/components/admin/admin-panel";

export const metadata: Metadata = { title: "Admin | Present_PPT" };

export default function AdminPage() {
  return <AdminPanel />;
}