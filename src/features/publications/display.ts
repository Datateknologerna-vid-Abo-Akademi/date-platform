export function publicationPreview(description: string, wordLimit: 18 | 22) {
  const words = description.trim().split(/\s+/);
  return words.slice(0, wordLimit).join(" ") + (words.length > wordLimit ? "…" : "");
}
