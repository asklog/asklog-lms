import { CourseList } from "@/components/admin/CourseList";

export const metadata = { title: "Courses · Admin" };

export default function AdminCoursesPage() {
  return (
    <>
      <h1 className="t-h2" style={{ marginBottom: 24 }}>
        Courses
      </h1>
      <CourseList />
    </>
  );
}
