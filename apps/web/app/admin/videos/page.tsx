import { Suspense } from "react";
import { VideoReview } from "@/components/admin/VideoReview";
import { LoadingState } from "@/components/ui/States";

export const metadata = { title: "Videos · Admin" };

export default function AdminVideosPage() {
  return (
    <>
      <h1 className="t-h2" style={{ marginBottom: 8 }}>
        Videos
      </h1>
      <p className="c-2" style={{ marginBottom: 24 }}>
        Resolve videos a course uses that stopped playing, and confirm new ones play for everyone before viewers see them.
      </p>
      <Suspense fallback={<LoadingState label="Loading videos" />}>
        <VideoReview />
      </Suspense>
    </>
  );
}
