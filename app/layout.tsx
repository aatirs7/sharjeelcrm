import type { Metadata } from "next";
import { Bricolage_Grotesque, Instrument_Sans, JetBrains_Mono } from "next/font/google";
import { Toaster } from "@/components/ui/sonner";
import { ThemeProvider } from "@/components/theme-provider";
import { AppNav } from "@/components/app-nav";
import { WhatsNew } from "@/components/whats-new";
import { PwaRegistrar } from "@/components/pwa-registrar";
import { getSession } from "@/lib/auth";
import { getRoleOverrides } from "@/lib/settings";
import { effectiveCaps, isStaffRole } from "@/lib/permissions";
import { AssistantWidget } from "@/components/assistant/assistant-widget";
import { LangProvider } from "@/lib/i18n/client";
import { getLang } from "@/lib/i18n/server";
import { assistantAvailable, assistantVisible, opsAiAvailable } from "@/lib/ops/assistant-access";
import "./globals.css";

const display = Bricolage_Grotesque({
  subsets: ["latin"],
  variable: "--font-display",
  weight: ["500", "600", "700"],
});

const body = Instrument_Sans({
  subsets: ["latin"],
  variable: "--font-body",
});

const code = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-code",
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: "ShahACCS CRM",
  description: "Internal CRM for TikTok Shop account sales.",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "ShahACCS CRM", statusBarStyle: "black-translucent" },
  icons: { apple: "/icon-192.png" },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await getSession();
  const lang = await getLang();
  const role = session?.role ?? "owner";
  const allowed =
    role === "admin" || role === "manager"
      ? effectiveCaps(role, await getRoleOverrides())
      : undefined;
  return (
    <html
      lang={lang}
      suppressHydrationWarning
      className={`${display.variable} ${body.variable} ${code.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-background text-foreground">
        <ThemeProvider
          attribute="class"
          defaultTheme="dark"
          enableSystem
          disableTransitionOnChange
        >
          <LangProvider lang={lang}>
          <PwaRegistrar />
          <AppNav role={role} allowed={allowed} />
          <WhatsNew role={role} chatOn={!!session && isStaffRole(session.role) && (await assistantAvailable())} draftsOn={!!session && isStaffRole(session.role) && (await opsAiAvailable())} />
          <main className="flex-1 w-full max-w-[76rem] mx-auto px-5 py-8 md:py-10 space-y-8">
            {children}
          </main>
          {session && isStaffRole(session.role) && (await assistantVisible()) && <AssistantWidget aiOn={await assistantAvailable()} />}
          <Toaster />
          </LangProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
