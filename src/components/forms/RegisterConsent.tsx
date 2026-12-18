import { m } from "@/paraglide/messages";

export function RegisterConsent() {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" required name="consent" />
      <span>
        {m.register_agree()}{" "}
        <a
          className="underline"
          href="/pages/registerbeskrivning/"
          target="_blank"
          rel="noopener noreferrer"
        >
          {m.register_terms()}
        </a>
      </span>
    </label>
  );
}
