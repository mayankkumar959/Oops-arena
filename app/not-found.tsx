import Link from "next/link";

export default function NotFound() {
  return (
    <main className="not-found">
      <div className="splash__logo">O</div>
      <h1>Oops! Page not found.</h1>
      <p>That link doesn't lead anywhere. Rooms live behind their invite links.</p>
      <Link href="/" className="btn btn--primary">
        Back to home
      </Link>
    </main>
  );
}
