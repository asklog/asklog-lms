import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AdminGate } from "@/components/admin/AdminGate";
import { AdminNav } from "@/components/admin/AdminNav";
import styles from "@/components/admin/Admin.module.css";

export const metadata: Metadata = {
  title: "Admin",
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <main className={`container ${styles.page}`}>
      <p className="t-eyebrow c-3" style={{ marginBottom: 16 }}>
        Streamer admin
      </p>
      <AdminGate>
        <AdminNav />
        {children}
      </AdminGate>
    </main>
  );
}
