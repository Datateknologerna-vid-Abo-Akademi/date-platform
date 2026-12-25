import { createFileRoute, getRouteApi, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { Settings2 } from "lucide-react";
import * as React from "react";
import { AdminAccessDenied, AdminBackLink } from "@/components/admin/admin-chrome";
import { FeedbackSectionNav } from "@/components/admin/admin-section-navs";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { NotificationRecipientsPanel } from "@/components/admin/notification-recipients-panel";
import {
  notificationRecipientsLoaderDeps,
  validateNotificationRecipientsSearch,
} from "@/components/admin/notification-recipients-search";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { adminCancelLabel } from "@/features/admin/copy";
import {
  addFeedbackRecipientFn,
  deleteFeedbackRecipientFn,
  getFeedbackIntroSettingsAdminFn,
  listFeedbackRecipientsAdminPageFn,
  setFeedbackRecipientActiveFn,
  updateFeedbackIntroSettingsFn,
} from "@/features/feedback/server-fns";

const feedbackRouteApi = getRouteApi("/admin/feedback");

const INTRO_BY_LANGUAGE: Record<AdminLanguage, "introTextSv" | "introTextEn" | "introTextFi"> = {
  sv: "introTextSv",
  en: "introTextEn",
  fi: "introTextFi",
};

const LANGUAGE_LABEL: Record<AdminLanguage, string> = { sv: "SV", en: "EN", fi: "FI" };

export const Route = createFileRoute("/admin/feedback/settings")({
  validateSearch: validateNotificationRecipientsSearch,
  loaderDeps: ({ search }) => notificationRecipientsLoaderDeps(search),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("feedback.settings.change")) return null;
    const [intro, directory] = await Promise.all([
      getFeedbackIntroSettingsAdminFn(),
      listFeedbackRecipientsAdminPageFn({ data: { ...deps, pageSize: 25 } }),
    ]);
    return { intro, directory };
  },
  component: AdminFeedbackSettingsPage,
});

function AdminFeedbackSettingsPage() {
  const data = Route.useLoaderData();
  const access = feedbackRouteApi.useLoaderData();
  const back = <AdminBackLink to="/admin/feedback" label="Feedback" />;
  if (!data) {
    return (
      <AdminAccessDenied
        eyebrow="Community"
        icon={<Settings2 className="h-7 w-7" />}
        title="Feedback settings"
        back={back}
        message="You do not have permission to manage feedback settings."
      />
    );
  }
  return <FeedbackSettingsView data={data} access={access} back={back} />;
}

type SettingsData = {
  intro: Awaited<ReturnType<typeof getFeedbackIntroSettingsAdminFn>>;
  directory: Awaited<ReturnType<typeof listFeedbackRecipientsAdminPageFn>>;
};
type Access = ReturnType<typeof feedbackRouteApi.useLoaderData>;

function FeedbackSettingsView({
  data,
  access,
  back,
}: {
  data: SettingsData;
  access: Access;
  back: React.ReactNode;
}) {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const [introSv, setIntroSv] = React.useState(data.intro.introTextSv);
  const [introEn, setIntroEn] = React.useState(data.intro.introTextEn);
  const [introFi, setIntroFi] = React.useState(data.intro.introTextFi);
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [savingIntro, setSavingIntro] = React.useState(false);
  const action = useAdminFormAction({ invalidate: () => router.invalidate() });

  const { intro, directory } = data;
  const introDraft = {
    introTextSv: introSv,
    introTextEn: introEn,
    introTextFi: introFi,
  };
  const introField = INTRO_BY_LANGUAGE[activeLanguage];

  async function saveIntro(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingIntro(true);
    await action.run(
      async () => {
        const result = await updateFeedbackIntroSettingsFn({
          data: { introTextSv: introSv, introTextEn: introEn, introTextFi: introFi },
        });
        if (!result.ok) {
          action.setError("Could not save feedback settings.");
          return false;
        }
        return true;
      },
      {
        trackBusy: false,
        invalidate: true,
        successMessage: (ok) => (ok ? "Feedback intro text saved." : null),
        errorMessage: "Could not save feedback settings.",
        onAfter: () => setSavingIntro(false),
      },
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<Settings2 className="h-7 w-7" />}
        title="Feedback settings"
        description="Control the public feedback form intro copy and who receives feedback notifications."
        back={back}
      />
      <FeedbackSectionNav active="settings" {...access} />

      {action.notice ? (
        <AdminNotice tone={action.notice.tone} onDismiss={() => action.setNotice(null)}>
          {action.notice.message}
        </AdminNotice>
      ) : null}
      {action.error ? (
        <AdminNotice tone="error" onDismiss={() => action.setError(null)}>
          {action.error}
        </AdminNotice>
      ) : null}

      <form onSubmit={saveIntro}>
        <AdminSection
          icon={<Settings2 className="h-4 w-4" />}
          title="Form intro copy"
          description="Shown at the top of the public feedback form in the selected language."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/feedback" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={savingIntro}>
                {savingIntro ? "Saving..." : "Save intro settings"}
              </Button>
            </div>
          }
        >
          <span className="admin-label">Intro text</span>
          <LanguageTabs
            label="Intro language"
            languages={["sv", "en", "fi"]}
            active={activeLanguage}
            onChange={setActiveLanguage}
            filled={{
              sv: Boolean(introSv.trim()),
              en: Boolean(introEn.trim()),
              fi: Boolean(introFi.trim()),
            }}
          />
          <label className="admin-label mt-3" htmlFor={`intro-text-${activeLanguage}`}>
            Intro text ({LANGUAGE_LABEL[activeLanguage]})
            <textarea
              id={`intro-text-${activeLanguage}`}
              className="admin-input"
              rows={4}
              maxLength={4000}
              value={introDraft[introField]}
              onChange={(event) => {
                const value = event.target.value;
                if (introField === "introTextSv") setIntroSv(value);
                else if (introField === "introTextEn") setIntroEn(value);
                else setIntroFi(value);
              }}
            />
          </label>
          <p className="admin-help">
            Switch language with the tabs. Swedish is used as the fallback when another language is
            empty.
          </p>
          {intro.updatedAt && new Date(intro.updatedAt).getTime() > 0 ? (
            <p className="mt-2 text-xs text-stone-500">
              Last updated{" "}
              {new Date(intro.updatedAt).toLocaleString("sv-SE", { timeZone: "Europe/Helsinki" })}
            </p>
          ) : null}
        </AdminSection>
      </form>

      <NotificationRecipientsPanel
        idPrefix="feedback"
        directory={directory}
        search={search}
        setSearch={(updater) => {
          void navigate({ search: updater });
        }}
        action={action}
        onAddRecipient={(email) => addFeedbackRecipientFn({ data: { email } })}
        onSetRecipientActive={(id, isActive) =>
          setFeedbackRecipientActiveFn({ data: { id, isActive } })
        }
        onDeleteRecipient={(id) => deleteFeedbackRecipientFn({ data: { id } })}
        copy={{
          sectionDescription: "Active recipients receive an email when new feedback is submitted.",
          emailPlaceholder: "board@example.org",
          emptyTitle: "No notification recipients yet",
          emptyDescription: "Add the recipients who should receive new feedback by email.",
          duplicateError: "That email is already on the feedback recipient list.",
          addError: "Could not add the feedback recipient.",
          addedSuccess: "Feedback recipient added.",
          notFoundError: "The feedback recipient could not be found.",
          updateError: "Could not update the feedback recipient.",
          removeError: "Could not remove the feedback recipient.",
          removedSuccess: "Feedback recipient removed.",
        }}
      />
    </div>
  );
}
