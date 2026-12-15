import type { ReactNode } from "react";

// Shared layout of the draft legal pages.
export function PolicyPage({ title, footerLink, children }: { title: string; footerLink: ReactNode; children: ReactNode }) {
  return (
    <>
      <header className="policy-header">
        <a className="brand auth-brand" href="index.html"><span className="brand-name">Skill Flex</span></a>
        <a href="login.html">Back to Skill Flex</a>
      </header>
      <article className="policy-card">
        <p className="policy-draft" role="status">Draft, pending review</p>
        <p className="eyebrow">SKILL FLEX POLICIES</p>
        <h1>{title}</h1>
        <p className="auth-intro">Draft for review. This page contains placeholders and is not final policy text.</p>
        {children}
        <footer className="policy-footer">{footerLink}<a href="login.html">Back to sign in</a></footer>
      </article>
    </>
  );
}
