import { createFileRoute, getRouteApi, redirect, useRouter } from "@tanstack/react-router";
import { MemberProfileDetailsSection } from "@/features/members/components/MemberProfileDetailsSection";
import { MemberSecuritySection } from "@/features/members/components/MemberSecuritySection";
import { getOwnMemberProfileFn, getSecurityOverviewFn } from "@/features/members/server-fns";
import { m } from "@/paraglide/messages";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";
import "@/features/members/member-profile.css";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/members/profile")({
  beforeLoad: async ({ location }) => {
    const profile = await getOwnMemberProfileFn();
    if (!profile) {
      throw redirect({
        to: "/login",
        search: { redirect: location.pathname },
      });
    }
    const security = await getSecurityOverviewFn();
    return { profile, security };
  },
  loader: async ({ context }) => ({
    profile: context.profile,
    security: context.security,
  }),
  head: ({ matches }) =>
    buildLocalizedRouteHead({ sv: "Min profil", en: "My profile", fi: "Oma profiili" }, matches, {
      noIndex: true,
    }),
  component: MemberProfilePage,
});

function MemberProfilePage() {
  const { profile, security } = Route.useLoaderData();
  const { association, currentUser } = rootRouteApi.useLoaderData();
  const router = useRouter();
  const heading = profile.username || profile.name;

  return (
    <div className="member-profile">
      <header className="member-profile__header">
        <h1 id="profile-heading" className="member-profile__title">
          {heading}
        </h1>
        <span
          className="member-profile__status-pill"
          data-active={profile.hasActiveSubscription ? "true" : "false"}
        >
          {profile.hasActiveSubscription
            ? m.profile_active_subscription()
            : m.profile_no_subscription()}
        </span>
      </header>

      <MemberProfileDetailsSection
        profile={profile}
        associationEmail={association.email}
        showFunctionaries={association.features.functionaries}
        showExpenses={association.features.expenses}
        onSaved={() => router.invalidate()}
      />

      <MemberSecuritySection
        initialTwoFactorEnabled={profile.twoFactorEnabled}
        security={security}
        isStaff={Boolean(currentUser?.isStaff)}
        onInvalidate={() => router.invalidate()}
      />
    </div>
  );
}
