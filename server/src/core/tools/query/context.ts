export interface QueryContext {
  userId: number;
  /** Notes the agent has seen. Its answer can cite only these. */
  seenNotes: Set<number>;
  now: Date;
}
