export interface NavItemLike {
  id: string;
  parentKey: string | null;
  labelSv: string;
  labelEn: string | null;
  labelFi: string | null;
  href: string;
  sortOrder: number;
  membersOnly: boolean;
}

export interface NavigationNode<T extends NavItemLike = NavItemLike> {
  item: T;
  children: NavigationNode<T>[];
}

/**
 * Validates navigation link targets (parity with `staticpages/models.py::validate_nav_target`):
 * accepts absolute `http://` / `https://` URLs, `mailto:`, `tel:`, fragment `#...`,
 * or root-relative internal paths starting with `/`. Rejects bare relative paths
 * like `pages/om-oss/` and unsafe schemes like `javascript:`.
 */
export function isValidNavTarget(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed || /[\t\n\r\\]/.test(trimmed)) return false;
  if (trimmed.startsWith("/") || trimmed.startsWith("#")) {
    return !trimmed.startsWith("//");
  }
  if (/^(mailto|tel):.+$/i.test(trimmed)) return true;
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    return Boolean(new URL(trimmed).hostname);
  } catch {
    return false;
  }
}

export function buildNavigationTree<T extends NavItemLike>(
  items: readonly T[],
): NavigationNode<T>[] {
  const byParent = new Map<string | null, T[]>();
  for (const item of items) {
    const siblings = byParent.get(item.parentKey);
    if (siblings) siblings.push(item);
    else byParent.set(item.parentKey, [item]);
  }

  const visited = new Set<string>();
  function build(parentKey: string | null): NavigationNode<T>[] {
    return (byParent.get(parentKey) ?? [])
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : Number(a.id > b.id)))
      .flatMap((item) => {
        if (visited.has(item.id)) return [];
        visited.add(item.id);
        const children = build(item.id);
        return item.href || children.length ? [{ item, children }] : [];
      });
  }

  return build(null);
}

export function filterNavigationForActor<T extends NavItemLike>(
  items: T[],
  options: {
    isAuthenticated: boolean;
    archiveEnabled: boolean;
    exambankEnabled?: boolean;
    isPathEnabled?: (href: string) => boolean;
  },
): T[] {
  const visible = items.filter((item) => {
    if (item.membersOnly && !options.isAuthenticated) return false;
    if (item.href && !isValidNavTarget(item.href)) return false;
    if (!options.archiveEnabled && /^\/archive(?:[/?#]|$)/.test(item.href)) {
      const isExamBankHref = /^\/archive\/exams(?:[/?#]|$)/.test(item.href);
      if (!(options.exambankEnabled && isExamBankHref)) {
        return false;
      }
    }
    if (item.href && options.isPathEnabled && !options.isPathEnabled(item.href)) return false;
    return true;
  });

  function flatten(nodes: NavigationNode<T>[]): T[] {
    return nodes.flatMap(({ item, children }) => [item, ...flatten(children)]);
  }

  // A hidden group must not leak its descendants in the root loader payload.
  return flatten(buildNavigationTree(visible));
}
