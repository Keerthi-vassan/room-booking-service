import "./globals.css";

export const metadata = {
  title: "Room Booking",
  description: "Find, book and manage office meeting rooms",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
