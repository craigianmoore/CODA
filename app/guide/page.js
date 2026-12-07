export const metadata = {
  title: "How to Use CODA",
  description: "User guide for CODA, the Coach Observation Development App, supplied by Coach In Mind.",
};

const section = { maxWidth: "42rem", margin: "0 auto", padding: "2rem 1rem", fontFamily: "var(--font-body), Arial, sans-serif", color: "#0f172a", lineHeight: 1.6 };
const btn = { display: "inline-block", padding: "0.75rem 1.25rem", borderRadius: "0.5rem", background: "#004890", color: "#ffffff", fontWeight: 700, textDecoration: "none", marginRight: "0.75rem", marginBottom: "0.75rem" };
const btn2 = { ...btn, background: "#ffffff", color: "#004890", border: "2px solid #004890" };

export default function GuidePage() {
  return (
    <main style={section}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "1rem" }}>
        <h1 style={{ fontSize: "2rem", color: "#004890", margin: "0 0 0.5rem" }}>How to Use CODA</h1>
        <img src="/images/coach-in-mind-logo.png" alt="Coach In Mind logo" width="64" style={{ height: "auto", flexShrink: 0 }} />
      </div>
      <p>A step-by-step guide to CODA (Coach Observation Development App) for Football Australia member federations and their coach educators. Supplied by Coach In Mind. Updated 7 December 2026.</p>
      <h2 style={{ fontSize: "1.25rem", marginTop: "1.5rem" }}>Download the guide</h2>
      <p>
        <a href="/CODA_How_To_Use.pdf" download style={btn}>Download PDF (about 212 KB)</a>
        <a href="/CODA_How_To_Use.docx" download style={btn2}>Download Word (about 204 KB)</a>
      </p>
      <p>
        Or <a href="/CODA_How_To_Use.pdf" style={{ color: "#004890" }}>read the PDF in your browser</a>. The contents page links to each section, and the PDF has bookmarks and structure for screen readers.
      </p>
      <h2 style={{ fontSize: "1.25rem", marginTop: "1.5rem" }}>What is in the guide</h2>
      <ul>
        <li>Signing in with a 6-digit PIN, as a CET or an admin</li>
        <li>Observations, Completed Tasks, Logistics and History</li>
        <li>RAPA risk assessments and the Risk Library</li>
        <li>FIFA CE</li>
        <li>Admin roles and who can see what</li>
        <li>How data is protected</li>
      </ul>
      <p>To use CODA itself you need a PIN from your federation&apos;s administrator. This guide does not need one.</p>
    </main>
  );
}
