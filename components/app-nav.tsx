"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, Lock, Menu, X, Sparkles } from "lucide-react";
import { LangToggle } from "@/components/lang-toggle";
import { useT } from "@/lib/i18n/client";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { ThemeToggle } from "@/components/theme-toggle";
import { PushToggle } from "@/components/push-toggle";
import { signOut } from "@/lib/actions/auth";

import { can, type Capability, type Role } from "@/lib/permissions";

type NavGroup = "main" | "money" | "partners" | "more";
type NavItem = { href: string; label: string; cap: Capability; personal?: boolean; group: NavGroup; hint?: string; soon?: boolean };

// The everyday pages sit in the bar; the rest live in three small menus, so
// the whole nav fits on one line without scrolling.
const STAFF_NAV: NavItem[] = [
  { href: "/", label: "dashboard", cap: "financials", group: "main" },
  { href: "/operations", label: "operations", cap: "deals", group: "main" },
  { href: "/search", label: "ask", cap: "deals", group: "main" },
  { href: "/tickets", label: "tickets", cap: "deals", group: "main" },
  { href: "/orders", label: "orders", cap: "deals", group: "main" },
  { href: "/customers", label: "customers", cap: "deals", group: "main" },
  { href: "/revenue", label: "revenue", cap: "financials", group: "money", hint: "Money in, by day and product" },
  { href: "/analytics", label: "analytics", cap: "financials", group: "money", hint: "Trends, conversion and top products" },
  { href: "/payouts", label: "payouts", cap: "payouts", group: "money", hint: "Pay coaches what they earned" },
  { href: "/partners", label: "partner hub", cap: "partners", group: "partners", hint: "Every partner, videos, rewards, contracts" },
  { href: "/outreach", label: "outreach", cap: "partners", group: "partners", hint: "Find new partners. Under construction", soon: true },
  { href: "/coaches", label: "coaches", cap: "coaches", group: "partners", hint: "Promo codes, logins, commission" },
  { href: "/content", label: "content", cap: "coaches", group: "partners", hint: "Coach posts and how they performed" },
  { href: "/leaderboard", label: "leaderboard", cap: "leaderboard", group: "partners", hint: "Top coaches by buyers" },
  { href: "/issues", label: "issues", cap: "deals", group: "more", hint: "Problems with delivered accounts" },
  { href: "/tasks", label: "tasks", cap: "deals", group: "more", hint: "Reminders and things to follow up" },
  { href: "/me", label: "my performance", cap: "deals", personal: true, group: "more", hint: "Your own sales and replies" },
  { href: "/products", label: "products", cap: "products", group: "more", hint: "What you sell and the prices" },
  { href: "/inventory", label: "inventory", cap: "products", group: "more", hint: "Accounts in stock" },
  { href: "/workers", label: "workers", cap: "workers", group: "more", hint: "Staff logins and roles" },
  { href: "/fraud", label: "fraud", cap: "fraud", group: "more", hint: "Risky buyers and blocked users" },
  { href: "/audit", label: "audit", cap: "audit", group: "more", hint: "Who changed what, and when" },
  { href: "/knowledge", label: "knowledge", cap: "deals", group: "more", hint: "Approved answers the AI support uses" },
  { href: "/settings", label: "settings", cap: "settings", group: "more", hint: "Payments, wallets, AI rules" },
  { href: "/permissions", label: "permissions", cap: "settings", group: "more", hint: "What each role can see and do" },
];

const MENUS: { group: Exclude<NavGroup, "main">; label: string }[] = [
  { group: "money", label: "money" },
  { group: "partners", label: "partners" },
  { group: "more", label: "more" },
];

const COACH_NAV: NavItem[] = [{ href: "/coach", label: "dashboard", cap: "deals", group: "main" }];

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

export function AppNav({ role = "owner", allowed }: { role?: Role; allowed?: Capability[] }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const t = useT();
  const personal = role === "worker" || role === "manager"; // owner/admin use /workers instead
  const permit = (cap: Capability) => (allowed ? allowed.includes(cap) : can(role, cap));
  const NAV =
    role === "coach"
      ? COACH_NAV
      : STAFF_NAV.filter((n) => permit(n.cap) && (!n.personal || personal));

  // Close the mobile menu on navigation.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setOpen(false), [pathname]);

  // The PIN screen stands alone — no nav behind the lock.
  if (pathname === "/login") return null;

  // Everyday links and the three menus, split either side of Ask.
  const ask = NAV.find((n) => n.href === "/search");
  const entries: React.ReactNode[] = NAV.filter((n) => n.group === "main" && n.href !== "/search").map((item) => (
    <NavLink key={item.href} item={item} label={t(item.label)} active={isActive(pathname, item.href)} />
  ));
  for (const m of MENUS) {
    const items = NAV.filter((n) => n.group === m.group);
    if (!items.length) continue;
    const current = items.some((n) => isActive(pathname, n.href));
    // Partners: the Partner Hub is its own tab; coaches, content, leaderboard
    // and outreach are reached from inside it.
    const hub = m.group === "partners" ? items.find((n) => n.href === "/partners") : undefined;
    if (hub) {
      entries.push(<NavLink key="partners" item={hub} label={t("Partner Hub")} active={current} />);
      continue;
    }
    // Money: one tab; revenue, analytics and payouts are toggles on that page.
    if (m.group === "money") {
      entries.push(<NavLink key="money" item={items[0]} label={t("Money")} active={current} />);
      continue;
    }
    entries.push(
      <DropdownMenu key={m.group}>
        <DropdownMenuTrigger
          className={cn(
            "flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-2 text-[14px] font-medium capitalize outline-none transition-colors xl:px-3 xl:text-[15px]",
            current ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
          )}
        >
          {t(m.label)}
          <ChevronDown className="size-3.5 opacity-70" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-72">
          {items.map((item) => (
            <DropdownMenuItem
              key={item.href}
              render={<Link href={item.href} />}
              className={cn("flex flex-col items-start gap-0.5 py-2", isActive(pathname, item.href) && "bg-muted text-foreground")}
            >
              <span className="flex items-center gap-2 text-sm font-medium capitalize">
                {t(item.label)}
                {item.soon && <span className="rounded-full bg-amber-500/15 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">{t("soon")}</span>}
              </span>
              {item.hint && <span className="text-xs leading-snug text-muted-foreground">{t(item.hint)}</span>}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }
  // Page links on the left of Ask, the three menus on its right (the controls sit there too).
  const half = NAV.filter((n) => n.group === "main" && n.href !== "/search").length
  const left = entries.slice(0, half)
  const right = entries.slice(half)

  return (
    <header className="sticky top-0 z-40 border-b border-border/70 bg-background/70 backdrop-blur-xl">
      <div className="mx-auto grid h-16 max-w-[84rem] grid-cols-[auto_0px_minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center px-5 2xl:max-w-[112rem]">
        {/* left: wordmark, then the first half of the links ending next to Ask */}
        <div className="flex min-w-0 items-center gap-4">
        {/* wordmark */}
        <Link href="/" className="group flex items-center gap-2.5 justify-self-start whitespace-nowrap">
          {/* The shop's logo, from its Discord server icon. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="" width={36} height={36} className="size-9 rounded-lg ring-1 ring-foreground/10" />
          <span className="flex items-baseline gap-2">
            <span className="font-heading text-lg font-semibold tracking-tight max-sm:hidden xl:hidden min-[1760px]:inline">ShahACCS CRM</span>
          </span>
        </Link>
          <nav className="ml-auto hidden items-center gap-0.5 whitespace-nowrap xl:flex" aria-label="Main">{left}</nav>
        </div>

        {/* centre: Ask, at the exact middle of the page */}
        <div className="hidden px-3 xl:block">{ask && <AskButton label={t(ask.label)} active={isActive(pathname, ask.href)} />}</div>

        {/* right: the other half of the links, then the controls */}
        <div className="col-start-3 flex min-w-0 items-center gap-2 2xl:gap-4">
          <nav className="hidden items-center gap-0.5 whitespace-nowrap xl:flex" aria-label="More">{right}</nav>


        {/* right controls */}
        <div className="ml-auto flex items-center gap-1.5 whitespace-nowrap 2xl:gap-3">
          {(role === "admin" || role === "owner") && (
            <button
              type="button"
              aria-label="What's new"
              title="What's new"
              onClick={() => window.dispatchEvent(new Event("open-whatsnew"))}
              className="grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Sparkles className="size-4" />
            </button>
          )}
          {(role === "admin" || role === "owner") && <PushToggle />}
          <LangToggle />
          <ThemeToggle />
          <form action={signOut}>
            <button
              type="submit"
              aria-label="Lock"
              title="Lock"
              className="grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Lock className="size-4" />
            </button>
          </form>
          {/* mobile menu toggle. Wrapper carries md:hidden so it wins by
              specificity over the button's base `grid` display utility. */}
          <div className="xl:hidden">
            <button
              type="button"
              aria-label={open ? "Close menu" : "Open menu"}
              aria-expanded={open}
              onClick={() => setOpen((v) => !v)}
              className="grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              {open ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
          </div>
        </div>
        </div>
      </div>

      {/* mobile menu panel (hidden at md+) */}
      {open && (
        <nav className="border-t border-border/70 bg-background/95 px-3 py-2 backdrop-blur-xl xl:hidden">
          {NAV.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center rounded-md px-3 py-2.5 font-mono text-[13px] uppercase tracking-[0.12em] transition-colors",
                  active
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                )}
              >
                {active && <span className="mr-2 text-primary">▸</span>}
                {t(item.label)}
              </Link>
            );
          })}
        </nav>
      )}
    </header>
  );
}

function NavLink({ item, label, active }: { item: NavItem; label: string; active: boolean }) {
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "rounded-lg px-2.5 py-2 text-[14px] font-medium capitalize transition-colors xl:px-3 xl:text-[15px]",
        active ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
      )}
    >
      {label}
    </Link>
  );
}

/** Ask the CRM: the one special button in the menu. */
function AskButton({ label, active }: { label: string; active: boolean }) {
  return (
    <Link
      href="/search"
      aria-current={active ? "page" : undefined}
      className={cn(
        "group relative flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-gradient-to-r from-primary to-primary/75 min-w-[9.5rem] px-7 py-2 text-[15px] font-semibold capitalize text-primary-foreground shadow-md shadow-primary/25 transition-all hover:-translate-y-px hover:shadow-lg hover:shadow-primary/35",
        active && "ring-2 ring-primary/40 ring-offset-2 ring-offset-background"
      )}
    >
      <span className="pointer-events-none absolute inset-0 animate-pulse rounded-xl bg-primary/30 blur-md" aria-hidden />
      <Sparkles className="relative size-4 transition-transform group-hover:rotate-12" />
      <span className="relative">{label}</span>
    </Link>
  );
}
