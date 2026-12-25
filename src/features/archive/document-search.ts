export type DocumentSearchSort =
  "title" | "-title" | "collection" | "-collection" | "date" | "-date";

export interface DocumentSearch {
  title__contains?: string;
  collection?: string;
  sort?: DocumentSearchSort;
  page?: number;
}

const VALID_DOCUMENT_SORTS = new Set<DocumentSearchSort>([
  "title",
  "-title",
  "collection",
  "-collection",
  "date",
  "-date",
]);

/**
 * Pure route search parser for `/archive/documents` matching `documentSearchSchema`
 * without pulling Zod into the eager client entry chunk.
 */
export function parseDocumentSearch(search: Record<string, unknown>): DocumentSearch {
  const out: DocumentSearch = {};

  if (typeof search.title__contains === "string") {
    const trimmed = search.title__contains.trim();
    if (trimmed.length <= 150) {
      out.title__contains = trimmed;
    }
  }

  if (typeof search.collection === "string") {
    if (search.collection.length <= 120) {
      out.collection = search.collection;
    }
  } else if (typeof search.collection === "number" && Number.isSafeInteger(search.collection)) {
    out.collection = String(search.collection);
  }

  if (
    typeof search.sort === "string" &&
    VALID_DOCUMENT_SORTS.has(search.sort as DocumentSearchSort)
  ) {
    out.sort = search.sort as DocumentSearchSort;
  }

  if (search.page !== undefined && search.page !== null && search.page !== "") {
    const parsedPage = Number(search.page);
    if (Number.isSafeInteger(parsedPage) && parsedPage > 0) {
      out.page = parsedPage;
    }
  }

  return out;
}
