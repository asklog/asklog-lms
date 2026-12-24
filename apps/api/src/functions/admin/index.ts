import {
  adminCourseCreateInput,
  adminCourseCreateOutput,
  adminCourseDeleteInput,
  adminCourseDeleteOutput,
  adminCourseInput,
  adminCourseOutlineInput,
  adminCourseOutlineOutput,
  adminCourseOutput,
  adminCoursePublishInput,
  adminCoursePublishOutput,
  adminCoursesInput,
  adminCoursesOutput,
  adminCourseUpdateInput,
  adminCourseUpdateOutput,
  adminIngestInput,
  adminIngestOutput,
  adminLibraryInput,
  adminLibraryOutput,
  adminSectionAvailabilityInput,
  adminSectionAvailabilityOutput,
  adminSessionInput,
  adminSessionOutput,
  adminTopicInput,
  adminTopicOutput,
  adminTopicSectionUpdateInput,
  adminTopicSectionUpdateOutput,
  adminTopicsInput,
  adminTopicsOutput,
  adminTopicUpdateInput,
  adminTopicUpdateOutput,
  adminVideoResolveInput,
  adminVideoResolveOutput,
  adminVideosInput,
  adminVideosOutput,
  adminVideoUpdateInput,
  adminVideoUpdateOutput,
} from "@asklog-lms/contracts";
import type { AnyApiFunction } from "../../core/types.js";
import { db } from "../../db/client.js";
import { ingestHealth } from "../../ingest/health.js";
import { createCourse, deleteCourse, getCourse, library, listCourses, publishCourse, saveOutline, updateCourse } from "./courses.js";
import { sectionAvailability } from "./sections.js";
import { getTopic, listTopics, updateTopic, updateTopicSection } from "./topics.js";
import { listVideos, resolveFlag, updateVideo } from "./videos.js";

// The streamer's admin. Every function here is `auth: "admin"`: the api
// refuses anyone else (src/core/execute.ts), whatever the web app shows.
// Schemas are in @asklog-lms/contracts (admin*.ts).

export const group = "admin";

export const functions: AnyApiFunction[] = [
  {
    name: "session",
    auth: "admin",
    inputSchema: adminSessionInput,
    outputSchema: adminSessionOutput,
    run: async (_input, { caller }) => ({ id: caller.id, role: caller.role }),
  },
  {
    name: "section-availability",
    auth: "admin",
    inputSchema: adminSectionAvailabilityInput,
    outputSchema: adminSectionAvailabilityOutput,
    run: async ({ sectionIds }) => sectionAvailability(db(), sectionIds),
  },
  {
    name: "ingest",
    auth: "admin",
    inputSchema: adminIngestInput,
    outputSchema: adminIngestOutput,
    run: async () => ingestHealth(db()),
  },
  {
    name: "topics",
    auth: "admin",
    inputSchema: adminTopicsInput,
    outputSchema: adminTopicsOutput,
    run: async (input) => listTopics(db(), input),
  },
  {
    name: "topic",
    auth: "admin",
    inputSchema: adminTopicInput,
    outputSchema: adminTopicOutput,
    run: async ({ topicId }) => getTopic(db(), topicId),
  },
  {
    name: "topic-update",
    auth: "admin",
    inputSchema: adminTopicUpdateInput,
    outputSchema: adminTopicUpdateOutput,
    run: async ({ topicId, ...change }) => updateTopic(db(), topicId, change),
  },
  {
    name: "topic-section-update",
    auth: "admin",
    inputSchema: adminTopicSectionUpdateInput,
    outputSchema: adminTopicSectionUpdateOutput,
    run: async ({ topicId, sectionId, status, expectedName, expectedSectionTitle }) =>
      updateTopicSection(db(), topicId, sectionId, status, { topicName: expectedName, sectionTitle: expectedSectionTitle }),
  },
  {
    name: "courses",
    auth: "admin",
    inputSchema: adminCoursesInput,
    outputSchema: adminCoursesOutput,
    run: async () => ({ courses: await listCourses(db()) }),
  },
  {
    name: "course",
    auth: "admin",
    inputSchema: adminCourseInput,
    outputSchema: adminCourseOutput,
    run: async ({ courseId }) => getCourse(db(), courseId),
  },
  {
    name: "course-create",
    auth: "admin",
    inputSchema: adminCourseCreateInput,
    outputSchema: adminCourseCreateOutput,
    run: async (input) => createCourse(db(), input),
  },
  {
    name: "course-update",
    auth: "admin",
    inputSchema: adminCourseUpdateInput,
    outputSchema: adminCourseUpdateOutput,
    run: async (input) => updateCourse(db(), input),
  },
  {
    name: "course-outline",
    auth: "admin",
    inputSchema: adminCourseOutlineInput,
    outputSchema: adminCourseOutlineOutput,
    run: async (input) => saveOutline(db(), input),
  },
  {
    name: "course-publish",
    auth: "admin",
    inputSchema: adminCoursePublishInput,
    outputSchema: adminCoursePublishOutput,
    run: async ({ courseId, revision, published }) => publishCourse(db(), courseId, revision, published),
  },
  {
    name: "course-delete",
    auth: "admin",
    inputSchema: adminCourseDeleteInput,
    outputSchema: adminCourseDeleteOutput,
    run: async ({ courseId, revision }) => {
      await deleteCourse(db(), courseId, revision);
      return {};
    },
  },
  {
    name: "library",
    auth: "admin",
    inputSchema: adminLibraryInput,
    outputSchema: adminLibraryOutput,
    run: async (input) => library(db(), input),
  },
  {
    name: "videos",
    auth: "admin",
    inputSchema: adminVideosInput,
    outputSchema: adminVideosOutput,
    run: async (input) => listVideos(db(), input),
  },
  {
    name: "video-resolve",
    auth: "admin",
    inputSchema: adminVideoResolveInput,
    outputSchema: adminVideoResolveOutput,
    run: async ({ videoId, flaggedAt, resolution }) => resolveFlag(db(), videoId, flaggedAt, resolution),
  },
  {
    name: "video-update",
    auth: "admin",
    inputSchema: adminVideoUpdateInput,
    outputSchema: adminVideoUpdateOutput,
    run: async ({ videoId, ...change }, { caller }) => updateVideo(db(), videoId, change, caller.id),
  },
];
