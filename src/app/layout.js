export const metadata = {
  title: "Room Booking API",
  description: "Backend service for booking office meeting rooms",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: "2rem" }}>{children}</body>
    </html>
  );
}
