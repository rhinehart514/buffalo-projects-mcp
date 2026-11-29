export type ProjectHintDimension =
  | "clarity"
  | "evidence"
  | "specificity"
  | "recency"
  | "skills"
  | "outcomes";

export function isProjectPlaceholder(value: string): boolean {
  const text = value.trim().toLowerCase();
  return (
    text.startsWith("add ") ||
    text.startsWith("write one sentence") ||
    text.includes("concrete action or artifact")
  );
}

export function inferProjectEvidenceType(
  source: string,
  fallback: "link" | "file",
): "repo" | "loom" | "pdf" | "screenshot" | "link" | "file" {
  const lower = source.toLowerCase();
  if (lower.includes("github.com")) return "repo";
  if (lower.includes("loom.com")) return "loom";
  if (lower.endsWith(".pdf")) return "pdf";
  if (/\.(png|jpg|jpeg|gif|webp)$/i.test(lower)) return "screenshot";
  return /^https?:\/\//i.test(source) ? "link" : fallback;
}
