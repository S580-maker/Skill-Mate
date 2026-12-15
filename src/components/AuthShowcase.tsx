// Shared left-hand column and theme toggle of the account pages.
// theme.js owns the toggle's state, label and icon after first render.
export function ThemeToggle() {
  return (
    <button className="theme-toggle auth-theme-toggle" type="button" data-theme-toggle="" aria-pressed="false" aria-label="Switch to dark mode">
      <span data-theme-icon aria-hidden="true">☾</span>
    </button>
  );
}

export function AuthShowcase({ kicker, title, text }: { kicker: string; title: string; text: string }) {
  return (
    <section className="auth-showcase" aria-label="About Skill Flex">
      <a className="brand auth-brand" href="index.html"><span className="brand-name">Skill Flex</span></a>
      <div className="showcase-copy">
        <p className="showcase-kicker">{kicker}</p>
        <h1>{title}</h1>
        <p>{text}</p>
      </div>
      <p className="showcase-footer">For students, by students.</p>
    </section>
  );
}
