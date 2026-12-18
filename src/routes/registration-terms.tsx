import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { RichHtmlContent } from "@/components/content/RichHtmlContent";
import { getActiveLocale } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

const CONTENT = {
  sv: {
    title: "Anmälningsvillkor gällande evenemang",
    back: "Tillbaka",
    html: `
      <p>Anmälan till evenemang är bindande från och med att anmälningstiden gått ut. Ifall du får förhinder och inte kan delta ska detta meddelas till evenemangsansvariga så fort som möjligt via de kanaler som är skrivet i anmälningsblanketten.</p>
      <p>Om du avanmäler dig efter att anmälningstiden har gått ut är du skyldig att betala hela avgiften ifall ingen ersättare hittas. Ifall du är anmäld och är på reservlistan är du skyldig att avanmäla dig om du inte kan delta.</p>
      <h2>Reservlista och ersättare</h2>
      <ul>
        <li>Efter att anmälningstiden för evenemanget har gått ut, erbjuds platsen till nästa person på reservlistan i turordning.</li>
        <li>Om en avanmälan sker dagen före evenemanget kontaktas nästa person på reservlistan, som ska svara senast kl. 12:00 följande dag.</li>
        <li>Om en avanmälan sker samma dag som evenemanget och det finns en reservlista, kontaktas de i turordning och har en (1) timme på sig att svara, annars går platsen vidare till nästa person.</li>
        <li>Om ingen från reservlistan tar emot platsen ansvarar den avanmälda deltagaren för att själv hitta en ersättare eller betala deltagaravgiften.</li>
        <li>En ersättare kan anmälas senast 90 minuter innan evenemangets start. Om ingen ersättare anmälts i tid står den avanmälda deltagaren för deltagaravgiften.</li>
      </ul>
    `,
  },
  en: {
    title: "Event registration terms",
    back: "Back",
    html: `
      <p>Your registration becomes binding once the registration period has ended. If you are unable to attend, you must inform the event organizers as soon as possible through the channels listed in the registration form.</p>
      <p>If you cancel after the registration period has ended, you are required to pay the full participation fee unless a replacement is found. If you are registered on the waitlist, you must cancel your registration if you can no longer attend.</p>
      <h2>Waitlist and replacements</h2>
      <ul>
        <li>After the registration period has ended, the spot is offered to the next person on the waitlist in order.</li>
        <li>If a cancellation is made the day before the event, the next person on the waitlist is contacted and must respond by 12:00 the following day.</li>
        <li>If a cancellation is made on the day of the event and a waitlist exists, people are contacted in order and have one (1) hour to respond before the spot is offered to the next person.</li>
        <li>If no one on the waitlist accepts the spot, the participant who canceled is responsible for finding a replacement or paying the participation fee.</li>
        <li>A replacement may be registered no later than 90 minutes before the event begins. If no replacement has been registered in time, the participant who canceled remains responsible for the participation fee.</li>
      </ul>
    `,
  },
} as const;

export const Route = createFileRoute("/registration-terms")({
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      {
        sv: "Anmälningsvillkor",
        en: "Event registration terms",
        fi: "Ilmoittautumisehdot",
      },
      matches,
    ),
  component: RegistrationTermsPage,
});

function RegistrationTermsPage() {
  const locale = getActiveLocale();
  const content = locale === "en" ? CONTENT.en : CONTENT.sv;

  return (
    <div className="mx-auto max-w-[50rem]">
      <Link
        to="/events"
        className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        {content.back}
      </Link>
      <article className="mt-4 rounded-md border border-[var(--border)] bg-[var(--assoc-surface)] p-5 text-[var(--foreground)] sm:p-7">
        <h1 className="text-2xl font-bold sm:text-3xl">{content.title}</h1>
        <div className="mt-4">
          <RichHtmlContent html={content.html} />
        </div>
      </article>
    </div>
  );
}
