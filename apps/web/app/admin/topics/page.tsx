import { TopicReview } from "@/components/admin/TopicReview";

export const metadata = { title: "Topics · Admin" };

export default function AdminTopicsPage() {
  return (
    <>
      <h1 className="t-h2" style={{ marginBottom: 8 }}>
        Topics
      </h1>
      <p className="c-2" style={{ marginBottom: 24 }}>
        Approve or reject what the agents proposed. A section shows under a topic once both are approved.
      </p>
      <TopicReview />
    </>
  );
}
