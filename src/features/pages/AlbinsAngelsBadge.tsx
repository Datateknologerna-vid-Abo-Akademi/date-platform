import type { AssociationConfig } from "@associations/schema";
import { toSafeLinkHref } from "@/components/home/PartnerCarousel";

export function AlbinsAngelsBadge({
  badges,
  category,
}: {
  badges: AssociationConfig["branding"]["newsCategoryBadges"];
  category?: string | null;
}) {
  if (!category || badges.length === 0) return null;
  const match = badges.find((badge) => badge.categoryName === category);
  if (!match) return null;
  const safeSrc = toSafeLinkHref(match.imageUrl);
  if (!safeSrc) return null;
  return (
    <img
      alt={match.alt}
      src={safeSrc}
      width={1600}
      height={1600}
      className="mx-auto mb-[2vh] block max-h-[20vh] w-auto max-w-full"
    />
  );
}
