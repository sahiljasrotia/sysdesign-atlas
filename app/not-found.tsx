import Link from "next/link";

export default function NotFound() {
  return (
    <div className="hero">
      <h1>404 · Lost in the network partition</h1>
      <p className="lead">This page doesn&apos;t exist.</p>
      <Link className="btn btn-primary" href="/">
        Back home
      </Link>
    </div>
  );
}
