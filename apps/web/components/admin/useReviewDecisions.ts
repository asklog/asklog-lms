import { useState } from "react";

export interface DecisionState {
  busy: boolean;
  setBusy: (saving: boolean) => void;
}

/** Different cards may save together, but paging and decisions must not overlap. */
export function useReviewDecisions(paging: boolean) {
  const [pending, setPending] = useState<string[]>([]);
  function card(id: string): DecisionState {
    return {
      busy: paging || pending.includes(id),
      setBusy: (saving) => setPending((ids) => saving ? [...ids, id] : ids.filter((other) => other !== id)),
    };
  }
  return { card, canPage: !paging && pending.length === 0 };
}
