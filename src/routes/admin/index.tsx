import type { SupportedLocale } from "@associations/schema";
import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router";
import {
  Archive,
  ArrowUpRight,
  BarChart3,
  CalendarDays,
  FileText,
  Flag,
  GraduationCap,
  Images,
  Newspaper,
} from "lucide-react";
import { getAdminCopy, translateAdminPhrase } from "@/features/admin/copy";
import { getAdminOverviewFn } from "@/features/admin-overview/server-fns";
import { getActiveLocale } from "@/platform/i18n";

export const Route = createFileRoute("/admin/")({
  loader: async () => {
    const overview = await getAdminOverviewFn();
    return { ...overview, generatedAt: Date.now() };
  },
  component: AdminOverviewPage,
});

const DATE_LOCALE: Record<SupportedLocale, string> = {
  sv: "sv-SE",
  en: "en-GB",
  fi: "fi-FI",
};

const OVERVIEW_COPY = {
  en: {
    title: "Site overview",
    subtitle: "The state of the association site, the board's work, and what needs attention.",
    openEvents: "Open events",
    upcomingEvents: "Upcoming events",
    recentEvents: "Recent events",
    upcomingHint: "The next four events by start date.",
    recentHint: "Your latest events by start date.",
    viewAll: "View all",
    noEvents: "No events yet. Create one from the events workbench.",
    places: (n: number) => `${n} places`,
    noLimit: "No capacity limit",
    needsAttention: "Needs attention",
    attentionHint: "Drafts, hidden pages, and open work.",
    clear: "Clear",
    allClear: "Nothing is waiting. The site is current.",
    quickLinks: "Quick links",
    siteSections: "Site sections",
    siteSectionsHint: "Everything your account can manage.",
    activeAccounts: (n: number) => `${n} active ${n === 1 ? "account" : "accounts"}`,
    eventsHint: (pub: number, up: number) => `${pub} published, ${up} upcoming`,
    newsPart: (n: number) => `${n} news`,
    pagesPart: (n: number) => `${n} pages`,
    expensesWaiting: "Expense claims waiting for review",
    expensesNone: "No expense claims waiting",
    drafts: (n: number) => (n > 0 ? `${n} draft${n === 1 ? "" : "s"}` : "All published"),
    hiddenPages: (n: number) => (n > 0 ? `${n} hidden` : "All visible"),
    photos: (n: number) => `${n} photos`,
    documents: (n: number) => `${n} documents`,
    files: (n: number) => `${n} files`,
    openCount: (n: number) => `${n} open`,
    publishedCount: (n: number) => `${n} published`,
    activeCount: (n: number) => `${n} active`,
    mailingList: "Mailing list addresses",
    attNewsDrafts: (n: number) => `${n} news draft${n === 1 ? "" : "s"}`,
    attHiddenPages: (n: number) => `${n} hidden page${n === 1 ? "" : "s"}`,
    attExpenses: (n: number) => `${n} expense${n === 1 ? "" : "s"} to review`,
    attPolls: (n: number) => `${n} open poll${n === 1 ? "" : "s"}`,
  },
  sv: {
    title: "Webbplatsöversikt",
    subtitle: "Läget på föreningens webbplats, styrelsens arbete och vad som kräver uppmärksamhet.",
    openEvents: "Öppna evenemang",
    upcomingEvents: "Kommande evenemang",
    recentEvents: "Senaste evenemang",
    upcomingHint: "De fyra nästa evenemangen efter startdatum.",
    recentHint: "De senaste evenemangen efter startdatum.",
    viewAll: "Visa alla",
    noEvents: "Inga evenemang ännu. Skapa ett i evenemangsvyn.",
    places: (n: number) => `${n} platser`,
    noLimit: "Ingen platsbegränsning",
    needsAttention: "Kräver uppmärksamhet",
    attentionHint: "Utkast, dolda sidor och öppna ärenden.",
    clear: "Klart",
    allClear: "Inget väntar. Webbplatsen är uppdaterad.",
    quickLinks: "Snabblänkar",
    siteSections: "Avdelningar",
    siteSectionsHint: "Allt som ditt konto har behörighet att hantera.",
    activeAccounts: (n: number) => `${n} ${n === 1 ? "aktivt konto" : "aktiva konton"}`,
    eventsHint: (pub: number, up: number) => `${pub} publicerade, ${up} kommande`,
    newsPart: (n: number) => `${n} nyheter`,
    pagesPart: (n: number) => `${n} sidor`,
    expensesWaiting: "Utlägg som väntar på granskning",
    expensesNone: "Inga utlägg väntar",
    drafts: (n: number) => (n > 0 ? `${n} utkast` : "Alla publicerade"),
    hiddenPages: (n: number) => (n > 0 ? `${n} dolda` : "Alla synliga"),
    photos: (n: number) => `${n} bilder`,
    documents: (n: number) => `${n} dokument`,
    files: (n: number) => `${n} filer`,
    openCount: (n: number) => `${n} öppna`,
    publishedCount: (n: number) => `${n} publicerade`,
    activeCount: (n: number) => `${n} aktiva`,
    mailingList: "E-postadresser på sändlistan",
    attNewsDrafts: (n: number) => `${n} nyhetsutkast`,
    attHiddenPages: (n: number) => `${n} ${n === 1 ? "dold sida" : "dolda sidor"}`,
    attExpenses: (n: number) => `${n} utlägg att granska`,
    attPolls: (n: number) => `${n} ${n === 1 ? "öppen omröstning" : "öppna omröstningar"}`,
  },
  fi: {
    title: "Sivuston yleiskuva",
    subtitle: "Yhdistyksen sivuston tila, hallituksen työ ja huomiota vaativat asiat.",
    openEvents: "Avaa tapahtumat",
    upcomingEvents: "Tulevat tapahtumat",
    recentEvents: "Viimeisimmät tapahtumat",
    upcomingHint: "Neljä seuraavaa tapahtumaa alkamispäivän mukaan.",
    recentHint: "Viimeisimmät tapahtumat alkamispäivän mukaan.",
    viewAll: "Näytä kaikki",
    noEvents: "Ei tapahtumia vielä. Luo tapahtuma tapahtumanäkymässä.",
    places: (n: number) => `${n} paikkaa`,
    noLimit: "Ei osallistujarajaa",
    needsAttention: "Vaatii huomiota",
    attentionHint: "Luonnokset, piilotetut sivut ja avoimet tehtävät.",
    clear: "Valmis",
    allClear: "Ei odottavia asioita. Sivusto on ajan tasalla.",
    quickLinks: "Pikalinkit",
    siteSections: "Sivuston osiot",
    siteSectionsHint: "Kaikki osiot, joihin tililläsi on käyttöoikeus.",
    activeAccounts: (n: number) => `${n} aktiivista tiliä`,
    eventsHint: (pub: number, up: number) => `${pub} julkaistu, ${up} tulossa`,
    newsPart: (n: number) => `${n} uutista`,
    pagesPart: (n: number) => `${n} sivua`,
    expensesWaiting: "Tarkistusta odottavia kulukorvauksia",
    expensesNone: "Ei odottavia kulukorvauksia",
    drafts: (n: number) => (n > 0 ? `${n} luonnosta` : "Kaikki julkaistu"),
    hiddenPages: (n: number) => (n > 0 ? `${n} piilotettu` : "Kaikki näkyvissä"),
    photos: (n: number) => `${n} kuvaa`,
    documents: (n: number) => `${n} asiakirjaa`,
    files: (n: number) => `${n} tiedostoa`,
    openCount: (n: number) => `${n} avoinna`,
    publishedCount: (n: number) => `${n} julkaistu`,
    activeCount: (n: number) => `${n} aktiivista`,
    mailingList: "Postituslistan osoitteet",
    attNewsDrafts: (n: number) => `${n} uutisluonnosta`,
    attHiddenPages: (n: number) => `${n} piilotettua sivua`,
    attExpenses: (n: number) => `${n} tarkistettavaa kulukorvausta`,
    attPolls: (n: number) => `${n} avointa äänestystä`,
  },
} as const;

const rootRouteApi = getRouteApi("__root__");

function AdminOverviewPage() {
  const { association } = rootRouteApi.useLoaderData();
  const data = Route.useLoaderData();
  const { counts, featuredEvents, hasUpcomingEvents } = data;
  const features = association.features;
  const visibility = {
    events: data.visibility.events && features.events,
    news: data.visibility.news && features.news,
    pages: data.visibility.pages && features.pages,
    gallery: data.visibility.gallery && features.gallery,
    archive: data.visibility.archive && features.archive,
    exambank: data.visibility.exambank && features.exambank,
    polls: data.visibility.polls && features.polls,
    booking: data.visibility.booking && features.booking,
    ctf: data.visibility.ctf && features.ctf,
    alumni: data.visibility.alumni && features.alumni,
    members: data.visibility.members,
    expenses: data.visibility.expenses && features.expenses,
  };
  const locale = getActiveLocale();
  const dateLocale = DATE_LOCALE[locale];
  const copy = OVERVIEW_COPY[locale];
  const adminCopy = getAdminCopy(locale);
  const now = new Date(data.generatedAt);

  const showContentCard = visibility.news || visibility.pages;
  const contentCount =
    (visibility.news ? counts.newsTotal : 0) + (visibility.pages ? counts.pagesTotal : 0);
  const contentHintParts: string[] = [];
  if (visibility.news) contentHintParts.push(copy.newsPart(counts.newsTotal));
  if (visibility.pages) contentHintParts.push(copy.pagesPart(counts.pagesTotal));
  const contentHint = contentHintParts.join(", ");

  const statCards = [
    visibility.members
      ? {
          key: "members",
          label: adminCopy.nav.Members ?? "Members",
          value: counts.membersTotal,
          hint: copy.activeAccounts(counts.membersActive),
          href: "/admin/members",
        }
      : null,
    visibility.events
      ? {
          key: "events",
          label: adminCopy.nav.Events ?? "Events",
          value: counts.eventsTotal,
          hint: copy.eventsHint(counts.eventsPublished, counts.eventsUpcoming),
          href: "/admin/events",
        }
      : null,
    showContentCard
      ? {
          key: "content",
          label: adminCopy.groups.Content ?? "Content",
          value: contentCount,
          hint: contentHint,
          href: visibility.news ? "/admin/news" : "/admin/pages",
        }
      : null,
    visibility.expenses
      ? {
          key: "finance",
          label: adminCopy.groups.Finance ?? "Finance",
          value: counts.expensesPending,
          hint: counts.expensesPending > 0 ? copy.expensesWaiting : copy.expensesNone,
          href: "/admin/expenses",
        }
      : null,
  ].filter(
    (card): card is { key: string; label: string; value: number; hint: string; href: string } =>
      card !== null,
  );

  const siteSections = [
    {
      title: adminCopy.nav.News ?? "News",
      href: "/admin/news",
      count: counts.newsTotal,
      detail: copy.drafts(counts.newsDrafts),
      icon: Newspaper,
      show: visibility.news,
    },
    {
      title: adminCopy.nav.Pages ?? "Pages",
      href: "/admin/pages",
      count: counts.pagesTotal,
      detail: copy.hiddenPages(counts.pagesHidden),
      icon: FileText,
      show: visibility.pages,
    },
    {
      title: adminCopy.nav.Gallery ?? "Gallery",
      href: "/admin/gallery",
      count: counts.galleryAlbums,
      detail: copy.photos(counts.galleryPhotos),
      icon: Images,
      show: visibility.gallery,
    },
    {
      title: adminCopy.nav.Archive ?? "Archive",
      href: "/admin/archive",
      count: counts.archiveCollections,
      detail: copy.documents(counts.archiveDocuments),
      icon: Archive,
      show: visibility.archive,
    },
    {
      title: adminCopy.nav["Exam bank"] ?? "Exam bank",
      href: "/admin/exams",
      count: counts.examArchives,
      detail: copy.files(counts.examFiles),
      icon: FileText,
      show: visibility.exambank,
    },
    {
      title: adminCopy.nav.Polls ?? "Polls",
      href: "/admin/polls",
      count: counts.pollsTotal,
      detail: copy.openCount(counts.pollsOpen),
      icon: BarChart3,
      show: visibility.polls,
    },
    {
      title: adminCopy.nav.CTF ?? "CTF",
      href: "/admin/ctf",
      count: counts.ctfTotal,
      detail: copy.publishedCount(counts.ctfPublished),
      icon: Flag,
      show: visibility.ctf,
    },
    {
      title: adminCopy.nav.Booking ?? "Booking",
      href: "/admin/booking",
      count: counts.bookingRooms,
      detail: copy.activeCount(counts.bookingActiveRooms),
      icon: CalendarDays,
      show: visibility.booking,
    },
    {
      title: adminCopy.nav.Alumni ?? "Alumni",
      href: "/admin/alumni",
      count: counts.alumniRecipients,
      detail: copy.mailingList,
      icon: GraduationCap,
      show: visibility.alumni,
    },
  ].filter((section) => section.show);

  const attention = [
    visibility.news && counts.newsDrafts > 0
      ? {
          label: copy.attNewsDrafts(counts.newsDrafts),
          href: "/admin/news",
        }
      : null,
    visibility.pages && counts.pagesHidden > 0
      ? {
          label: copy.attHiddenPages(counts.pagesHidden),
          href: "/admin/pages",
        }
      : null,
    visibility.expenses && counts.expensesPending > 0
      ? {
          label: copy.attExpenses(counts.expensesPending),
          href: "/admin/expenses",
        }
      : null,
    visibility.polls && counts.pollsOpen > 0
      ? {
          label: copy.attPolls(counts.pollsOpen),
          href: "/admin/polls",
        }
      : null,
  ].filter((item): item is { label: string; href: string } => item !== null);

  const quickLinks = [
    visibility.members
      ? { label: adminCopy.nav.Members ?? "Members", href: "/admin/members" }
      : null,
    visibility.gallery
      ? { label: adminCopy.nav.Gallery ?? "Gallery", href: "/admin/gallery" }
      : null,
    visibility.archive
      ? { label: adminCopy.nav.Archive ?? "Archive", href: "/admin/archive" }
      : null,
    visibility.expenses
      ? { label: adminCopy.nav.Expenses ?? "Expenses", href: "/admin/expenses" }
      : null,
  ].filter((item): item is { label: string; href: string } => item !== null);

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold tracking-[0.18em] text-stone-500 uppercase">
            {new Intl.DateTimeFormat(dateLocale, {
              weekday: "long",
              day: "numeric",
              month: "long",
              timeZone: "Europe/Helsinki",
            }).format(now)}
          </p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight text-stone-900">
            {copy.title}
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-stone-600">{copy.subtitle}</p>
        </div>
        {visibility.events ? (
          <Link to="/admin/events" className="admin-primary-button">
            {copy.openEvents} <ArrowUpRight className="h-4 w-4" />
          </Link>
        ) : null}
      </div>

      {statCards.length > 0 ? (
        <div data-admin-tour="overview-stats" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {statCards.map((card) => (
            <StatCard
              key={card.key}
              label={card.label}
              value={card.value}
              hint={card.hint}
              href={card.href}
            />
          ))}
        </div>
      ) : null}

      <div
        className={`grid items-start gap-5 ${visibility.events ? "xl:grid-cols-[1.25fr_1fr]" : ""}`}
      >
        {visibility.events ? (
          <section data-admin-tour="overview-events" className="admin-section overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-4">
              <div>
                <h2 className="text-sm font-semibold text-stone-900">
                  {hasUpcomingEvents ? copy.upcomingEvents : copy.recentEvents}
                </h2>
                <p className="text-xs text-stone-500">
                  {hasUpcomingEvents ? copy.upcomingHint : copy.recentHint}
                </p>
              </div>
              <Link
                to="/admin/events"
                className="text-xs font-semibold text-stone-700 hover:text-stone-950"
              >
                {copy.viewAll}
              </Link>
            </div>
            {featuredEvents.length === 0 ? (
              <p className="px-5 py-8 text-sm text-stone-500">{copy.noEvents}</p>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {featuredEvents.map((event) => {
                  const startDate = new Date(event.eventDateStart);
                  return (
                    <li key={event.id}>
                      <Link
                        to="/admin/events/$eventId"
                        params={{ eventId: event.id }}
                        className="flex items-center gap-4 px-5 py-3.5 hover:bg-stone-50"
                      >
                        <div className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl border border-stone-200 bg-stone-50">
                          <span className="text-[10px] font-semibold tracking-wider text-stone-500 uppercase">
                            {new Intl.DateTimeFormat(dateLocale, {
                              month: "short",
                              timeZone: "Europe/Helsinki",
                            }).format(startDate)}
                          </span>
                          <span className="text-sm font-bold text-stone-900">
                            {new Intl.DateTimeFormat(dateLocale, {
                              day: "numeric",
                              timeZone: "Europe/Helsinki",
                            }).format(startDate)}
                          </span>
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-stone-900">
                            {event.titleSv}
                          </p>
                          <p className="truncate text-xs text-stone-500">
                            {event.slug} ·{" "}
                            {event.signUpMaxParticipants > 0
                              ? copy.places(event.signUpMaxParticipants)
                              : copy.noLimit}
                          </p>
                        </div>
                        <StatusDot
                          published={
                            event.publishedAt !== null && event.publishedAt <= data.generatedAt
                          }
                        />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        ) : null}

        <section data-admin-tour="overview-attention" className="admin-section p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-stone-900">{copy.needsAttention}</h2>
              <p className="mt-1 text-xs text-stone-500">{copy.attentionHint}</p>
            </div>
            {attention.length === 0 ? (
              <span className="rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-700">
                {copy.clear}
              </span>
            ) : null}
          </div>
          {attention.length === 0 ? (
            <p className="mt-5 rounded-xl border border-dashed border-stone-300 px-4 py-6 text-sm text-stone-500">
              {copy.allClear}
            </p>
          ) : (
            <ul className="mt-4 space-y-1.5">
              {attention.map((item) => (
                <li key={item.label}>
                  <Link
                    to={item.href}
                    className="flex items-center justify-between rounded-lg px-3 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50"
                  >
                    {item.label}
                    <ArrowUpRight className="h-3.5 w-3.5 text-stone-400" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {quickLinks.length > 0 ? (
            <div className="mt-6 border-t border-stone-200 pt-4">
              <h3 className="text-[10px] font-semibold tracking-[0.16em] text-stone-500 uppercase">
                {copy.quickLinks}
              </h3>
              <div className="mt-2 grid gap-1 sm:grid-cols-2">
                {quickLinks.map((item) => (
                  <Link
                    key={item.href}
                    to={item.href}
                    className="rounded-lg px-2 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-50 hover:text-stone-900"
                  >
                    {item.label}
                  </Link>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      </div>

      {siteSections.length > 0 ? (
        <section data-admin-tour="overview-sections" className="admin-section overflow-hidden">
          <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-4">
            <div>
              <h2 className="text-sm font-semibold text-stone-900">{copy.siteSections}</h2>
              <p className="text-xs text-stone-500">{copy.siteSectionsHint}</p>
            </div>
          </div>
          <div className="grid gap-px bg-[var(--border)] sm:grid-cols-2 lg:grid-cols-3">
            {siteSections.map((section) => {
              const Icon = section.icon;
              return (
                <Link
                  key={section.href}
                  to={section.href}
                  className="group flex items-center gap-3 bg-white px-5 py-4 hover:bg-stone-50"
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-stone-100 text-stone-600 transition-colors group-hover:bg-[var(--assoc-admin-accent)] group-hover:text-[var(--assoc-admin-accent-fg)]">
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-stone-900">
                      {section.title}
                    </span>
                    <span className="block text-xs text-stone-500">{section.detail}</span>
                  </span>
                  <span className="text-lg font-semibold text-stone-900">{section.count}</span>
                </Link>
              );
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function StatCard({
  label,
  value,
  hint,
  href,
}: {
  label: string;
  value: number;
  hint: string;
  href: string;
}) {
  return (
    <Link
      to={href}
      className="admin-section group block p-5 transition-colors hover:border-stone-400"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
          {label}
        </p>
        <ArrowUpRight className="h-3.5 w-3.5 text-stone-400 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-stone-700" />
      </div>
      <p className="mt-2 text-3xl font-semibold tracking-tight text-stone-900">{value}</p>
      <p className="mt-1 text-xs text-stone-500">{hint}</p>
    </Link>
  );
}

function StatusDot({ published }: { published: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[10px] font-semibold ${
        published ? "bg-emerald-50 text-emerald-700" : "bg-stone-100 text-stone-500"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${published ? "bg-emerald-500" : "bg-stone-400"}`}
      />
      {published ? translateAdminPhrase("Published") : translateAdminPhrase("Draft")}
    </span>
  );
}
