import "./globals.css";

export const metadata = {
  title: "Class face data collection",
  description: "Submit your details and face photos for our class model-training project.",
};
export const viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
