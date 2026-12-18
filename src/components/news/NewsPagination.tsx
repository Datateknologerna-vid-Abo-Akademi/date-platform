import type * as React from "react";
import { buildPaginationTokens } from "@/components/ui/pagination";
import { m } from "@/paraglide/messages";

const baseClass =
  "mx-1 inline-flex items-center justify-center rounded-[5px] px-4 py-2 text-base transition-colors";

export const newsPaginationLinkClass = `${baseClass} border border-[#ddd] bg-[var(--assoc-primary-lighter)] text-[#eaeaea]`;
const newsPaginationActiveClass = `${baseClass} border border-[var(--assoc-link)] bg-[var(--assoc-primary-lighter)] text-white`;
const newsPaginationDisabledClass = `${baseClass} bg-[var(--assoc-primary-lighter)] text-[#eaeaea]`;

export function NewsPagination({
  page,
  totalPages,
  renderLink,
}: {
  page: number;
  totalPages: number;
  renderLink: (targetPage: number, label: React.ReactNode, ariaLabel?: string) => React.ReactNode;
}) {
  if (totalPages <= 1) return null;

  const wrap = (key: string, node: React.ReactNode) => (
    <span key={key} className="contents">
      {node}
    </span>
  );

  return (
    <nav aria-label="Pagination" className="mt-[30px] text-center">
      <div className="inline-flex flex-wrap justify-center">
        {page > 1 ? (
          wrap("prev", renderLink(page - 1, <>&laquo;</>, m.common_previous()))
        ) : (
          <span className={newsPaginationDisabledClass}>&laquo;</span>
        )}
        {buildPaginationTokens(page, totalPages).map((token) => {
          if (typeof token !== "number") {
            return (
              <span key={token} aria-hidden="true" className={newsPaginationDisabledClass}>
                &hellip;
              </span>
            );
          }
          if (token === page) {
            return (
              <span key={token} aria-current="page" className={newsPaginationActiveClass}>
                {token}
              </span>
            );
          }
          return wrap(`page-${token}`, renderLink(token, token));
        })}
        {page < totalPages ? (
          wrap("next", renderLink(page + 1, <>&raquo;</>, m.common_next()))
        ) : (
          <span className={newsPaginationDisabledClass}>&raquo;</span>
        )}
      </div>
    </nav>
  );
}
