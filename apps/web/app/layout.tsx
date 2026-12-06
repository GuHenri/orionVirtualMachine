import { cssVariables } from "@juridico-ia/design-system";
import localFont from "next/font/local";
import "./globals.css";

// Fontes do Claude Design (variáveis, subconjunto latino) versionadas em app/fonts: o build não depende do Google Fonts.
// Só definem as variáveis --font-inter/--font-jakarta; as telas antigas seguem com suas próprias fontes.
const inter = localFont({ src: "./fonts/inter-latin-var.woff2", weight: "400 600", variable: "--font-inter", display: "swap" });
const jakarta = localFont({ src: "./fonts/plus-jakarta-sans-latin-var.woff2", weight: "500 700", variable: "--font-jakarta", display: "swap" });

export const metadata = {
  title: "Orion Jurídico",
  description: "Plataforma jurídica multi-tenant",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" className={`${inter.variable} ${jakarta.variable}`}>
      <head>
        <style dangerouslySetInnerHTML={{ __html: cssVariables }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
