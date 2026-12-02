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
type NavItem = { href: string; label: string; cap: Capability; personal?: boolean; group: NavGroup };

// The everyday pages sit in the bar; the rest live in three small menus, so
// the whole nav fits on one line without scrolling.
const STAFF_NAV: NavItem[] = [
  { href: "/", label: "dashboard", cap: "financials", group: "main" },
  { href: "/operations", label: "operations", cap: "deals", group: "main" },
  { href: "/search", label: "ask", cap: "deals", group: "main" },
  { href: "/tickets", label: "deals", cap: "deals", group: "main" },
  { href: "/orders", label: "orders", cap: "deals", group: "main" },
  { href: "/customers", label: "customers", cap: "deals", group: "main" },
  { href: "/revenue", label: "revenue", cap: "financials", group: "money" },
  { href: "/analytics", label: "analytics", cap: "financials", group: "money" },
  { href: "/payouts", label: "payouts", cap: "payouts", group: "money" },
  { href: "/partners", label: "partner hub", cap: "partners", group: "partners" },
  { href: "/coaches", label: "coaches", cap: "coaches", group: "partners" },
  { href: "/content", label: "content", cap: "coaches", group: "partners" },
  { href: "/leaderboard", label: "leaderboard", cap: "leaderboard", group: "partners" },
  { href: "/issues", label: "issues", cap: "deals", group: "more" },
  { href: "/tasks", label: "tasks", cap: "deals", group: "more" },
  { href: "/me", label: "my performance", cap: "deals", personal: true, group: "more" },
  { href: "/products", label: "products", cap: "products", group: "more" },
  { href: "/inventory", label: "inventory", cap: "products", group: "more" },
  { href: "/workers", label: "workers", cap: "workers", group: "more" },
  { href: "/fraud", label: "fraud", cap: "fraud", group: "more" },
  { href: "/audit", label: "audit", cap: "audit", group: "more" },
  { href: "/settings", label: "settings", cap: "settings", group: "more" },
  { href: "/permissions", label: "permissions", cap: "settings", group: "more" },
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

  return (
    <header className="sticky top-0 z-40 border-b border-border/70 bg-background/70 backdrop-blur-xl">
      <div className="mx-auto grid h-16 max-w-[84rem] grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-4 px-5">
        {/* wordmark */}
        <Link href="/" className="group flex items-center gap-2.5 justify-self-start whitespace-nowrap">
          {/* The shop's logo, from its Discord server icon. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="" width={36} height={36} className="size-9 rounded-lg ring-1 ring-foreground/10" />
          <span className="flex items-baseline gap-2">
            <span className="font-heading text-lg font-semibold tracking-tight">ShahACCS CRM</span>
          </span>
        </Link>

        {/* desktop nav: one line, everyday pages plus three small menus */}
        <nav className="hidden items-center justify-center gap-0.5 lg:flex" aria-label="Main">
          {NAV.filter((n) => n.group === "main").map((item) => (
            <NavLink key={item.href} item={item} label={t(item.label)} active={isActive(pathname, item.href)} />
          ))}
          {MENUS.map((m) => {
            const items = NAV.filter((n) => n.group === m.group);
            if (!items.length) return null;
            const current = items.some((n) => isActive(pathname, n.href));
            return (
              <DropdownMenu key={m.group}>
                <DropdownMenuTrigger
                  className={cn(
                    "flex items-center gap-1 rounded-lg px-3 py-2 text-[15px] font-medium capitalize outline-none transition-colors",
                    current ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {t(m.label)}
                  <ChevronDown className="size-3.5 opacity-70" />
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-52">
                  {items.map((item) => (
                    <DropdownMenuItem
                      key={item.href}
                      render={<Link href={item.href} />}
                      className={cn(
                        "py-2 text-sm font-medium capitalize",
                        isActive(pathname, item.href) && "bg-muted text-foreground"
                      )}
                    >
                      {t(item.label)}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            );
          })}
        </nav>

        {/* right controls */}
        <div className="col-start-3 flex items-center justify-self-end gap-2 whitespace-nowrap md:gap-3">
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
          <div className="lg:hidden">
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

      {/* mobile menu panel (hidden at md+) */}
      {open && (
        <nav className="border-t border-border/70 bg-background/95 px-3 py-2 backdrop-blur-xl lg:hidden">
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
        "rounded-lg px-3 py-2 text-[15px] font-medium capitalize transition-colors",
        active ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
      )}
    >
      {label}
    </Link>
  );
}
