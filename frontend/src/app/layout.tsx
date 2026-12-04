import type { Metadata, Viewport } from "next";
import { Prompt, Sarabun } from "next/font/google";
import { ConfirmDialogProvider } from "@/components/providers/ConfirmDialogProvider";
import { UnsavedChangesProvider } from "@/components/providers/UnsavedChangesProvider";
import "./globals.css";

const sarabun = Sarabun({
  variable: "--font-sarabun",
  subsets: ["thai", "latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

const prompt = Prompt({
  variable: "--font-prompt",
  subsets: ["thai", "latin"],
  weight: ["500", "600", "700"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "โรงพยาบาลสกลนคร | ระบบนำทางอาคารและแผนกบริการ",
  description:
    "ระบบค้นหาอาคาร แผนกบริการ และนำทางเส้นทางเดินภายในโรงพยาบาลสกลนคร",
  manifest: "/manifest.json",
  icons: {
    icon: "/sakon-hospital-logo.png",
    apple: "/sakon-hospital-logo.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#0F766E",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="th"
      suppressHydrationWarning
      className={`${sarabun.variable} ${prompt.variable} h-full antialiased`}
    >
      <body
        suppressHydrationWarning
        className="min-h-full bg-[#F8FAFC] text-[#0F172A] font-sans selection:bg-teal-100 selection:text-teal-900"
      >
        <ConfirmDialogProvider>
          <UnsavedChangesProvider>{children}</UnsavedChangesProvider>
        </ConfirmDialogProvider>
      </body>
    </html>
  );
}
