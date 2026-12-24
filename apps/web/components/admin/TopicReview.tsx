"use client";

import type {
  AdminTopic,
  AdminTopicSection,
  AdminTopicsOutput,
  ReviewStatus,
} from "@asklog-lms/contracts";
import { formatTimecode } from "@asklog-lms/design";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { FilterChip } from "@/components/ui/Chip";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { AdminError, adminCall, failureText } from "@/lib/admin";
import { topicHref } from "@/lib/links";
import { useLoad } from "@/lib/useLoad";
import styles from "./Admin.module.css";
import { useReviewDecisions, type DecisionState } from "./useReviewDecisions";

const FILTERS: { value: ReviewStatus | undefined; label: string }[] = [
  { value: "proposed", label: "To review" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
  { value: undefined, label: "All" },
];

const PAGE = 50;

/** Topics the agents proposed: approve, reject or rename each, and each section tagged with it. */
export function TopicReview() {
  const [filter, setFilter] = useState<ReviewStatus | undefined>("proposed");
  return (
    <>
      <div className={styles.toolbar} role="group" aria-label="Show topics">
        {FILTERS.map((f) => (
          <FilterChip
            key={f.label}
            selected={filter === f.value}
            onClick={() => setFilter(f.value)}
          >
            {f.label}
          </FilterChip>
        ))}
      </div>
      <TopicList key={filter ?? "all"} filter={filter} />
    </>
  );
}

function TopicList({ filter }: { filter: ReviewStatus | undefined }) {
  const [after, setAfter] = useState<AdminTopicsOutput["nextCursor"]>(null);
  const loaded = useLoad(
    () => adminCall<AdminTopicsOutput>("topics", { status: filter, limit: PAGE, after: after ?? undefined }),
    [filter, after],
  );
  const [topics, setTopics] = useState<AdminTopic[]>([]);
  const decisions = useReviewDecisions(loaded.status === "loading");
  const answer = loaded.status === "ready" ? loaded.data : undefined;
  useEffect(() => {
    if (!answer) return;
    setTopics((shown) => [...shown, ...answer.topics.filter((x) => !shown.some((s) => s.id === x.id))]);
  }, [answer]);

  const replace = (topic: AdminTopic) => setTopics((all) => all.map((t) => (t.id === topic.id ? topic : t)));

  return (
    <>
      {loaded.status === "loading" && topics.length === 0 && <LoadingState label="Loading topics" />}
      {loaded.status === "error" && (
        <ErrorState title="The topics could not load" actions={<Button onClick={loaded.retry} disabled={!decisions.canPage}>Try again</Button>}>
          {failureText(loaded.error)}
        </ErrorState>
      )}
      {answer?.topics.length === 0 && topics.length === 0 && (
        <EmptyState title={filter === "proposed" ? "Nothing to review" : "No topics here"}>
          {filter === "proposed" ? "Every proposed topic has a decision." : "No topic is in this state."}
        </EmptyState>
      )}
      {topics.length > 0 && (
        <div className={styles.list}>
          {topics.map((topic) => (
            <TopicCard key={topic.id} topic={topic} onChange={replace} {...decisions.card(topic.id)} />
          ))}
        </div>
      )}
      {answer?.page.hasMore && !answer.nextCursor && (
        <p className={styles.error} role="alert">The admin is updating. Reload in a moment to see more topics.</p>
      )}
      {answer?.nextCursor && (
        <div className={styles.toolbar} style={{ marginTop: 20 }}>
          <Button onClick={() => setAfter(answer.nextCursor)} disabled={!decisions.canPage}>
            Show more topics
          </Button>
        </div>
      )}
    </>
  );
}

function TopicCard({ topic, onChange, busy, setBusy }: DecisionState & {
  topic: AdminTopic;
  onChange: (topic: AdminTopic) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(topic.name);

  // Another tab may have changed the topic: show it as it is now, for a fresh decision.
  async function refused(e: unknown) {
    setError(failureText(e));
    if (!(e instanceof AdminError) || e.code !== "CONFLICT") return;
    try {
      onChange(await adminCall<AdminTopic>("topic", { topicId: topic.id }));
    } catch {
      // The refusal already says what is in the way.
    }
  }

  async function update(change: { name?: string; status?: "approved" | "rejected" }) {
    setBusy(true);
    setError(null);
    try {
      onChange(await adminCall<AdminTopic>("topic-update", { topicId: topic.id, expectedName: topic.name, ...change }));
      setRenaming(false);
    } catch (e) {
      await refused(e);
    } finally {
      setBusy(false);
    }
  }

  function startRename() {
    setName(topic.name);
    setRenaming(true);
  }

  function rename(e: FormEvent) {
    e.preventDefault();
    if (name.trim() && name.trim() !== topic.name) void update({ name: name.trim() });
    else setRenaming(false);
  }

  async function decideSection(section: AdminTopicSection, status: "approved" | "rejected") {
    setBusy(true);
    setError(null);
    try {
      const updated = await adminCall<AdminTopicSection>("topic-section-update", {
        topicId: topic.id,
        expectedName: topic.name,
        sectionId: section.sectionId,
        expectedSectionTitle: section.sectionTitle,
        status,
      });
      onChange({ ...topic, sections: topic.sections.map((s) => (s.sectionId === updated.sectionId ? updated : s)) });
    } catch (e) {
      await refused(e);
    } finally {
      setBusy(false);
    }
  }

  const pending = topic.sections.filter((section) => section.status === "proposed").length;
  const meta = [
    topic.proposedBy && `Proposed by ${topic.proposedBy}`,
    topic.aliases.length > 0 && `Also called ${topic.aliases.join(", ")}`,
    `${topic.sections.length} ${topic.sections.length === 1 ? "section" : "sections"}`,
    topic.status === "approved" && pending > 0 && `${pending} to review`,
  ].filter(Boolean);

  return (
    <article className={styles.card} aria-label={topic.name}>
      <div className={styles.cardHead}>
        <div style={{ minWidth: 0, flex: "1 1 280px" }}>
          {renaming ? (
            <form className={styles.inline} onSubmit={rename}>
              <label className="sr-only" htmlFor={`name-${topic.id}`}>
                Topic name
              </label>
              <input
                id={`name-${topic.id}`}
                className={styles.input}
                value={name}
                maxLength={80}
                onChange={(e) => setName(e.target.value)}
                autoFocus
              />
              <Button type="submit" variant="ink" size="sm" disabled={busy}>
                Save name
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setError(null);
                  setRenaming(false);
                }}
              >
                Cancel
              </Button>
            </form>
          ) : (
            <h2 className={`t-h3 ${styles.cardTitle}`}>
              {topic.name} <Status status={topic.status} />
            </h2>
          )}
          <p className={styles.meta}>{meta.join(" · ")}</p>
          {/* What viewers see once the topic is approved. */}
          <p className={styles.meta}>
            {topicHref(topic.slug)} · {topic.categoryName ? `Category: ${topic.categoryName}` : "No category"}
          </p>
          <p className="t-small" style={{ marginTop: 8 }}>{topic.description || "No description."}</p>
          {topic.note && <p className="t-small c-2" style={{ marginTop: 8 }}>Agent’s note: {topic.note}</p>}
        </div>
        <div className={styles.actions}>
          {!renaming && (
            <Button size="sm" variant="ghost" onClick={startRename} disabled={busy}>
              Rename
            </Button>
          )}
          {/* Decisions, on sections too, are on the saved name: they wait for Save name or Cancel. */}
          {topic.status !== "rejected" && (
            <Button size="sm" onClick={() => update({ status: "rejected" })} disabled={busy || renaming}>
              Reject
            </Button>
          )}
          {topic.status !== "approved" && (
            <Button size="sm" variant="teal" icon="check" onClick={() => update({ status: "approved" })} disabled={busy || renaming}>
              Approve
            </Button>
          )}
        </div>
      </div>
      {error && (
        <p className={styles.error} role="alert" style={{ marginTop: 12 }}>
          {error}
        </p>
      )}
      {topic.sections.length > 0 && (
        <ul className={styles.rows} aria-label={`Sections tagged ${topic.name}`}>
          {topic.sections.map((section) => (
            <li key={section.sectionId} className={styles.row}>
              <div className={styles.rowText}>
                <span>{section.sectionTitle}</span> <Status status={section.status} />
                <p className={styles.meta}>
                  {section.videoTitle} ·{" "}
                  <span className="t-mono">
                    {formatTimecode(section.startSeconds)}
                    {section.endSeconds !== null && `-${formatTimecode(section.endSeconds)}`}
                  </span>
                  {section.note && ` · ${section.note}`}
                </p>
              </div>
              <div className={styles.actions}>
                {section.status !== "rejected" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => decideSection(section, "rejected")}
                    disabled={busy || renaming}
                    aria-label={`Reject ${section.sectionTitle} under ${topic.name}`}
                  >
                    Reject
                  </Button>
                )}
                {section.status !== "approved" && (
                  <Button
                    size="sm"
                    variant="soft"
                    onClick={() => decideSection(section, "approved")}
                    disabled={busy || renaming || topic.status === "rejected"}
                    aria-label={`Approve ${section.sectionTitle} under ${topic.name}`}
                    title={topic.status === "rejected" ? "Approve the topic first" : undefined}
                  >
                    Approve
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

const STATUS_LABELS: Record<string, string> = {
  proposed: "To review",
  approved: "Approved",
  rejected: "Rejected",
  draft: "Draft",
  published: "Published",
};

/** A review or publishing state as a small label. */
export function Status({ status, label }: { status: string; label?: string }) {
  return <span className={`${styles.status} ${styles[status] ?? ""}`}>{label ?? STATUS_LABELS[status] ?? status}</span>;
}
