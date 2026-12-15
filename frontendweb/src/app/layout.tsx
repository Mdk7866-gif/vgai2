import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "@/components/ThemeProvider";
import { AuthProvider } from "@/context/AuthContext";
import { CreditBalanceProvider } from "@/context/CreditBalanceContext";
import { ProjectsProvider } from "@/context/ProjectsContext";
import LoginModal from "@/components/LoginModal";
import AccessRevokedModal from "@/components/AccessRevokedModal";
import { FOUNDER, SITE_DESCRIPTION, SITE_NAME, SITE_URL, SUPPORT_EMAIL } from "@/lib/site";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "vgAI2 | AI Video Creation Studio",
    template: "%s | vgAI2",
  },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  authors: [{ name: FOUNDER.name, url: `${SITE_URL}/about` }],
  creator: FOUNDER.name,
  publisher: SITE_NAME,
  category: "video creation",
  keywords: [
    "AI video creation studio",
    "script to scenes",
    "AI scene generator",
    "reusable AI characters",
    "faceless video assets",
  ],
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, "max-image-preview": "large" } },
  openGraph: {
    type: "website",
    locale: "en_US",
    siteName: SITE_NAME,
    title: "vgAI2 | AI Video Creation Studio",
    description: SITE_DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: "vgAI2 | AI Video Creation Studio",
    description: SITE_DESCRIPTION,
  },
};

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${SITE_URL}/#organization`,
      name: SITE_NAME,
      url: SITE_URL,
      email: SUPPORT_EMAIL,
      description: SITE_DESCRIPTION,
      founder: { "@id": `${SITE_URL}/about#mujahid-khan` },
    },
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      url: SITE_URL,
      name: SITE_NAME,
      description: SITE_DESCRIPTION,
      publisher: { "@id": `${SITE_URL}/#organization` },
    },
    {
      "@type": "Person",
      "@id": `${SITE_URL}/about#mujahid-khan`,
      name: FOUNDER.name,
      jobTitle: "Founder",
      email: FOUNDER.email,
      telephone: FOUNDER.telephone,
      url: `${SITE_URL}/about`,
      alumniOf: { "@type": "CollegeOrUniversity", name: "National Institute of Technology Warangal" },
      worksFor: { "@id": `${SITE_URL}/#organization` },
      affiliation: { "@type": "Organization", name: FOUNDER.studioName, url: FOUNDER.studioUrl },
    },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col bg-background text-foreground transition-colors duration-200">
        {/* Runs before paint (inline, non-async scripts execute during HTML parse)
            so the theme class is on <html> before first paint — no flash of the
            wrong theme. Deliberately NOT wrapped in a manual <head>: the App
            Router owns <head> via the Metadata API and de-dupes what goes in it,
            so a hand-written <head> in the root layout is unsupported. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                try {
                  var savedTheme = localStorage.getItem('theme');
                  var systemPrefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
                  if (savedTheme === 'dark' || (!savedTheme && systemPrefersDark)) {
                    document.documentElement.classList.add('dark');
                  } else {
                    document.documentElement.classList.remove('dark');
                  }
                  
                } catch (e) {}
              })()
            `,
          }}
        />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, "\\u003c") }} />
        <ThemeProvider>
          <AuthProvider>
            <CreditBalanceProvider>
              <ProjectsProvider>
                {children}
                <LoginModal />
                <AccessRevokedModal />
              </ProjectsProvider>
            </CreditBalanceProvider>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
