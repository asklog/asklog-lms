import { Overview } from "@/components/admin/Overview";

export default function AdminPage() {
  return (
    <>
      <h1 className="t-h2" style={{ marginBottom: 24 }}>
        What is waiting
      </h1>
      <Overview />
    </>
  );
}
