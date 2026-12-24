import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { LoadingState } from "@/components/ui/States";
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
      <Suspense fallback={<LoadingState label="Checking your account" rows={2} />}>
        <AdminGate>
          <AdminNav />
          {children}
        </AdminGate>
      </Suspense>
    </main>
  );
}
