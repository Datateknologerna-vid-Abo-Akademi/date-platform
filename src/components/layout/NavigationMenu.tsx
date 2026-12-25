import type { SupportedLocale } from "@associations/schema";
import { Link } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { NavigationNode } from "@/features/pages/validation";
import { pickLocalizedText } from "@/platform/i18n";
import { resolveInternalNavHref } from "@/platform/routing/legacy-redirects";
import {
  dropdownNavLinkClass,
  isDesktopViewport,
  isExternalHttpHref,
  navigationLabels,
  resolveHoverMenuTriggerClick,
  topLevelNavLinkClass,
} from "./site-chrome-helpers";

function NestedNavigationBranch({
  node,
  locale,
  currentHref,
  parentOpen,
  onNavigate,
  mobile = false,
}: {
  node: NavigationNode;
  locale: SupportedLocale;
  currentHref: string;
  parentOpen: boolean;
  onNavigate: () => void;
  mobile?: boolean;
}) {
  const { item, children } = node;
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const openedByHoverRef = useRef(false);

  useEffect(() => {
    if (!parentOpen) {
      setOpen(false);
    }
  }, [parentOpen]);

  useEffect(() => {
    if (!open) {
      openedByHoverRef.current = false;
    }
  }, [open]);

  const label = pickLocalizedText({ sv: item.labelSv, en: item.labelEn, fi: item.labelFi }, locale);
  const resolvedHref = item.href ? resolveInternalNavHref(item.href) : "";
  const isSpaInternal =
    resolvedHref.startsWith("/") &&
    !resolvedHref.startsWith("//") &&
    !resolvedHref.startsWith("/api/");
  const isCurrent = Boolean(resolvedHref && resolvedHref === currentHref);
  const linkClass = mobile
    ? "flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-md px-3 text-base text-inherit transition-colors hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
    : dropdownNavLinkClass;

  return (
    <li
      className="min-w-0"
      onMouseEnter={() => {
        if (!mobile && children.length && isDesktopViewport()) {
          if (!open) {
            openedByHoverRef.current = true;
          }
          setOpen(true);
        }
      }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <div className="flex items-center">
        {resolvedHref ? (
          isSpaInternal ? (
            <Link
              to={resolvedHref as string}
              aria-current={isCurrent ? "page" : undefined}
              onClick={onNavigate}
              className={`${linkClass} flex-1`}
            >
              <span>{label}</span>
            </Link>
          ) : (
            <a
              href={resolvedHref}
              target={isExternalHttpHref(resolvedHref) ? "_blank" : undefined}
              rel={isExternalHttpHref(resolvedHref) ? "noopener noreferrer" : undefined}
              aria-current={isCurrent ? "page" : undefined}
              onClick={onNavigate}
              className={`${linkClass} flex-1`}
            >
              <span>{label}</span>
            </a>
          )
        ) : null}
        {children.length ? (
          <button
            type="button"
            ref={trigger}
            aria-label={item.href ? `${navigationLabels[locale].showGroup} ${label}` : undefined}
            aria-controls={id}
            aria-expanded={open}
            onClick={() => {
              const decision = resolveHoverMenuTriggerClick(open, openedByHoverRef.current);
              openedByHoverRef.current = decision.openedByHover;
              setOpen(decision.nextOpen);
            }}
            className={
              item.href
                ? mobile
                  ? "inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center rounded-md px-3 text-inherit hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
                  : "inline-flex min-h-9 shrink-0 cursor-pointer items-center justify-center rounded-md px-2 text-inherit hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
                : linkClass
            }
          >
            {item.href ? null : <span>{label}</span>}
            <ChevronDown
              aria-hidden="true"
              className={`size-3.5 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
            />
          </button>
        ) : null}
      </div>
      {children.length ? (
        <ul
          id={id}
          hidden={!open}
          className="ms-3 mt-0.5 space-y-0.5 border-s border-current/25 ps-2"
        >
          {children.map((child) => (
            <NestedNavigationBranch
              key={child.item.id}
              node={child}
              locale={locale}
              currentHref={currentHref}
              parentOpen={open}
              onNavigate={onNavigate}
              mobile={mobile}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function TopLevelNavigationItem({
  node,
  locale,
  currentHref,
  open,
  alignEnd,
  onOpen,
  onHoverClose,
  onClose,
  onNavigate,
  mobile = false,
}: {
  node: NavigationNode;
  locale: SupportedLocale;
  currentHref: string;
  open: boolean;
  alignEnd: boolean;
  onOpen: () => void;
  onHoverClose: () => void;
  onClose: () => void;
  onNavigate: () => void;
  mobile?: boolean;
}) {
  const { item, children } = node;
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const openedByHoverRef = useRef(false);

  useEffect(() => {
    if (!open) {
      openedByHoverRef.current = false;
    }
  }, [open]);
  const label = pickLocalizedText({ sv: item.labelSv, en: item.labelEn, fi: item.labelFi }, locale);
  const resolvedHref = item.href ? resolveInternalNavHref(item.href) : "";
  const isSpaInternal =
    resolvedHref.startsWith("/") &&
    !resolvedHref.startsWith("//") &&
    !resolvedHref.startsWith("/api/");
  const isCurrent = Boolean(resolvedHref && resolvedHref === currentHref);
  const linkClass = mobile
    ? "flex min-h-12 w-full cursor-pointer items-center justify-between gap-2 rounded-md px-3 text-base font-medium text-inherit transition-colors hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
    : topLevelNavLinkClass;

  return (
    <li
      className="relative min-w-0"
      onMouseEnter={() => {
        if (!mobile && children.length && isDesktopViewport()) {
          if (!open) {
            openedByHoverRef.current = true;
          }
          onOpen();
        }
      }}
      onMouseLeave={() => {
        if (!mobile && children.length && isDesktopViewport()) {
          onHoverClose();
        }
      }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.stopPropagation();
          onClose();
          trigger.current?.focus();
        }
      }}
    >
      <div className="flex items-center">
        {resolvedHref ? (
          isSpaInternal ? (
            <Link
              to={resolvedHref as string}
              aria-current={isCurrent ? "page" : undefined}
              onClick={onNavigate}
              className={linkClass}
            >
              <span>{label}</span>
            </Link>
          ) : (
            <a
              href={resolvedHref}
              target={isExternalHttpHref(resolvedHref) ? "_blank" : undefined}
              rel={isExternalHttpHref(resolvedHref) ? "noopener noreferrer" : undefined}
              aria-current={isCurrent ? "page" : undefined}
              onClick={onNavigate}
              className={linkClass}
            >
              <span>{label}</span>
            </a>
          )
        ) : null}
        {children.length ? (
          <button
            type="button"
            ref={trigger}
            aria-label={item.href ? `${navigationLabels[locale].showGroup} ${label}` : undefined}
            aria-controls={id}
            aria-expanded={open}
            onClick={() => {
              const decision = resolveHoverMenuTriggerClick(open, openedByHoverRef.current);
              openedByHoverRef.current = decision.openedByHover;
              if (decision.nextOpen) {
                onOpen();
              } else {
                onClose();
              }
            }}
            className={
              item.href
                ? mobile
                  ? "inline-flex min-h-12 shrink-0 cursor-pointer items-center justify-center rounded-md px-3 text-inherit hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
                  : "inline-flex min-h-10 shrink-0 cursor-pointer items-center justify-center rounded-md px-1.5 text-inherit hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
                : linkClass
            }
          >
            {item.href ? null : <span>{label}</span>}
            <ChevronDown
              aria-hidden="true"
              className={`size-3.5 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
            />
          </button>
        ) : null}
      </div>
      {children.length ? (
        mobile ? (
          <div
            className={`grid transition-[grid-template-rows] duration-200 ease-out ${
              open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
            }`}
          >
            <ul
              id={id}
              aria-hidden={!open}
              inert={!open}
              className="overflow-hidden ms-3 space-y-0.5 border-s border-current/25 ps-2"
            >
              <li className="pt-0.5" aria-hidden="true" />
              {children.map((child) => (
                <NestedNavigationBranch
                  key={child.item.id}
                  node={child}
                  locale={locale}
                  currentHref={currentHref}
                  parentOpen={open}
                  onNavigate={onNavigate}
                  mobile={mobile}
                />
              ))}
              <li className="pb-1" aria-hidden="true" />
            </ul>
          </div>
        ) : (
          <ul
            id={id}
            hidden={!open}
            className={`ms-3 mt-0.5 space-y-0.5 border-s border-current/25 ps-2 lg:absolute lg:top-full lg:z-50 lg:m-0 lg:max-h-[calc(100vh-5rem)] lg:min-w-52 lg:max-w-72 lg:space-y-0.5 lg:overflow-y-auto lg:rounded-md lg:border lg:border-current/20 lg:bg-[var(--assoc-primary-transparent)] lg:p-1.5 lg:text-[var(--assoc-primary-foreground)] lg:shadow-xl lg:backdrop-blur-md ${
              alignEnd ? "lg:end-0 lg:start-auto" : "lg:start-0"
            }`}
          >
            {children.map((child) => (
              <NestedNavigationBranch
                key={child.item.id}
                node={child}
                locale={locale}
                currentHref={currentHref}
                parentOpen={open}
                onNavigate={onNavigate}
                mobile={mobile}
              />
            ))}
          </ul>
        )
      ) : null}
    </li>
  );
}
