import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

// Public homepage. No authentication, storage or API access.
// Header, main and footer are separate containers in landing.html, so each is
// its own part. Everything works without JavaScript: the menu button stays
// hidden (the nav shows instead), FAQs are native <details>, and reveals only
// start once JavaScript runs.

const navLinks = [
  ["#how-it-works", "How it works"],
  ["#community", "Our community"],
  ["#faqs", "FAQs"],
] as const;

// The section in view, shared from <main> (which owns the sections) to the
// header (which marks its link). The parts are separate React roots, and a
// part's effects run when it commits, so neither may query the other's DOM.
const sectionInView = {
  href: null as string | null,
  listeners: new Set<() => void>(),
  set(href: string) {
    if (href === this.href) return;
    this.href = href;
    this.listeners.forEach((listener) => listener());
  },
  subscribe(listener: () => void) {
    sectionInView.listeners.add(listener);
    return () => { sectionInView.listeners.delete(listener); };
  },
};

function useSectionSpy() {
  useEffect(() => {
    if (!("IntersectionObserver" in window)) return;
    const spy = new IntersectionObserver((entries) => {
      entries.forEach((entry) => { if (entry.isIntersecting) sectionInView.set(`#${entry.target.id}`); });
    }, { rootMargin: "-40% 0px -55% 0px" });
    navLinks.forEach(([href]) => { const target = document.querySelector(href); if (target) spy.observe(target); });
    return () => spy.disconnect();
  }, []);
}

export function LandingHeader() {
  const [menuReady, setMenuReady] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const current = useSyncExternalStore(sectionInView.subscribe, () => sectionInView.href, () => null);
  const menu = useRef<HTMLButtonElement>(null);

  // Before first paint: show the menu button and let CSS collapse the nav.
  useLayoutEffect(() => {
    document.documentElement.classList.add("has-menu");
    setMenuReady(true);
    return () => document.documentElement.classList.remove("has-menu");
  }, []);

  useEffect(() => {
    const close = () => setExpanded(false);
    const mobile = window.matchMedia("(max-width: 800px)");
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || menu.current?.getAttribute("aria-expanded") !== "true") return;
      close();
      menu.current?.focus();
    };
    const outside = (event: Event) => { if (!(event.target as Element | null)?.closest?.(".site-header")) close(); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("click", outside);
    document.addEventListener("focusin", outside);
    mobile.addEventListener("change", close);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("click", outside);
      document.removeEventListener("focusin", outside);
      mobile.removeEventListener("change", close);
    };
  }, []);

  return (
    <div className="container nav-row">
      <a className="wordmark" href="/" aria-label="Skill Flex home">Skill Flex</a>
      <button ref={menu} className="menu-toggle" type="button" aria-expanded={expanded} aria-controls="main-nav" hidden={!menuReady} onClick={() => setExpanded(!expanded)}>
        <span>Menu</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16M4 16h16" /></svg>
      </button>
      <nav className={expanded ? "main-nav is-open" : "main-nav"} id="main-nav" aria-label="Main navigation"
        onClick={event => { if ((event.target as Element).closest("a")) setExpanded(false); }}>
        {/* The link for the section in view gets aria-current (gold underline). */}
        {navLinks.map(([href, label]) => <a key={href} href={href} aria-current={current === href ? "true" : undefined}>{label}</a>)}
        <div className="nav-account"><a href="/login.html">Log in</a><a className="button button-small" href="/login.html?mode=signup">Get started</a></div>
      </nav>
    </div>
  );
}

// Scroll reveals: sections fade in once, only with JavaScript and without reduced motion.
function useReveal() {
  useLayoutEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!("IntersectionObserver" in window) || motion.matches) return;
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.remove("reveal-pending");
        observer.unobserve(entry.target);
      });
    }, { threshold: 0.08 });
    const elements = [...document.querySelectorAll("[data-reveal]")];
    elements.forEach((element) => { element.classList.add("reveal-pending"); observer.observe(element); });
    const showAll = () => {
      if (!motion.matches) return;
      observer.disconnect();
      document.querySelectorAll(".reveal-pending").forEach((element) => element.classList.remove("reveal-pending"));
    };
    // Never leave a keyboard-focused link hidden while waiting for a scroll event.
    const onFocus = (event: FocusEvent) => (event.target as Element | null)?.closest?.(".reveal-pending")?.classList.remove("reveal-pending");
    motion.addEventListener("change", showAll);
    document.addEventListener("focusin", onFocus);
    return () => {
      observer.disconnect();
      motion.removeEventListener("change", showAll);
      document.removeEventListener("focusin", onFocus);
      elements.forEach((element) => element.classList.remove("reveal-pending"));
    };
  }, []);
}

const faqs: [question: string, answer: string][] = [
  ["What is Skill Flex?", "Skill Flex is a student services marketplace. You can discover services, view student provider profiles, message providers, request bookings, and publish your own skills as services. You can also post a campus request when you need help finding the right service."],
  ["How do I find services?", "Create an account or log in, then explore Discover. Search for a service, browse categories, and filter by price, delivery type, campus verification, or published availability. Open a provider's profile to learn more, save a service, or start a conversation."],
  ["Can I offer my skills?", "Yes. After signing up and completing your profile, use the app's option to offer a service. Add a title, description, category, price, and delivery type. You can manage your listings and publish your availability in My services."],
  ["How do bookings work?", "Choose a service, agree on the scope and price, and send a booking request with your preferred date and details. Choose an available time when the provider has published a schedule. The provider confirms the request, and you can follow its progress in My bookings. Payments are arranged directly with the provider; Skill Flex does not process them."],
  ["How does student verification work?", "Email verification during sign-in is separate from campus verification. To request a campus badge, submit your university email and a clear photo of your current student ID in the app. An administrator reviews the submission privately. The badge appears only after approval, and the ID photo is deleted after review. A campus badge confirms reviewed student status; it does not guarantee the quality of a service."],
];

// Native <details> stay keyboard-operable without JavaScript; with it, opening one closes the others.
function FaqList() {
  const items = useRef<(HTMLDetailsElement | null)[]>([]);
  const onToggle = (index: number) => {
    if (!items.current[index]?.open) return;
    items.current.forEach((other, otherIndex) => { if (other && otherIndex !== index) other.open = false; });
  };
  return (
    <div className="faq-list" data-reveal="">
      {faqs.map(([question, answer], index) => (
        <details key={question} ref={element => { items.current[index] = element; }} onToggle={() => onToggle(index)}>
          <summary>{question}<span aria-hidden="true">+</span></summary>
          <div className="faq-answer"><p>{answer}</p></div>
        </details>
      ))}
    </div>
  );
}

const Pin = () => <i className="pin" aria-hidden="true"></i>;
const Tabs = () => <span className="tabs"><b></b><b></b><b></b><b></b></span>;

function ProblemCard({ art, index, title, text }: { art: ReactNode; index: string; title: ReactNode; text: string }) {
  return (
    <article className="problem-card" data-reveal=""><Pin />{art}<span className="card-index">{index}</span><h3>{title}</h3><p>{text}</p></article>
  );
}

function Step({ visual, number, title, text }: { visual: ReactNode; number: string; title: string; text: string }) {
  return (
    <article className="step" data-reveal="">{visual}<div className="step-copy"><div className="step-title"><span>{number}</span><h3>{title}</h3></div><p>{text}</p></div></article>
  );
}

export function LandingMain() {
  useReveal();
  useSectionSpy();
  return (
    <>
      {/* 1. Hero: the campus noticeboard */}
      <section className="hero" aria-labelledby="hero-title">
        <div className="container hero-grid">
          <div className="hero-copy">
            <p className="eyebrow tape">The student skills marketplace</p>
            <h1 id="hero-title">Big talent.<br /><span>Right on campus.</span></h1>
            <p className="hero-description">Find a helping hand for your next project, or turn what you're good at into your next opportunity.</p>
            <div className="hero-actions"><a className="button" href="/index.html#home">Find a service</a><a className="button button-outline" href="/login.html?mode=signup">Offer your skill</a></div>
            <p className="hero-note"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z" /><path d="m8 12 3 3 5-6" /></svg>Built around students. Made for your campus.</p>
          </div>

          <div className="board">
            <div className="board-flyers" aria-hidden="true">
              <div className="mini-flyer flyer-yellow"><Pin /><strong>Design</strong><Tabs /></div>
              <div className="mini-flyer flyer-sky"><Pin /><strong>Tutoring</strong><Tabs /></div>
              <div className="mini-flyer flyer-mint"><Pin /><strong>Tech help</strong><Tabs /></div>
            </div>
            <figure className="hero-visual hero-storyset" aria-labelledby="visual-caption">
              <Pin />
              <skillflex-illustration name="onboarding" className="hero-illustration" loading="eager"><img src="/assets/illustrations/storyset/onboarding.svg" width="500" height="500" alt="" fetchPriority="high" /></skillflex-illustration>
              <figcaption id="visual-caption">Find help. Share skills. Grow together.</figcaption>
            </figure>
            <details className="hero-product-preview"><summary>Explore the marketplace preview</summary>
              <div className="product-window">
                <div className="window-bar"><span className="preview-brand">Skill Flex</span><span className="preview-campus">Your campus</span></div>
                <div className="window-body">
                  <div className="preview-heading"><span>Discover something great.</span><small>A little talent goes a long way.</small></div>
                  <div className="preview-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6" /><path d="m15 15 5 5" /></svg>What do you need a hand with?</div>
                  <div className="preview-tags"><span className="selected">Explore</span><span>Design</span><span>Tutoring</span><span>Tech</span></div>
                  <div className="preview-services">
                    <div className="preview-service"><div className="service-art design-art" aria-hidden="true"><span className="design-sheet">MAKE<br /><i>something</i><br />GREAT.</span></div><small>Design &amp; creativity</small><strong>Ideas, brought to life.</strong><span>Discover student designers</span></div>
                    <div className="preview-service"><div className="service-art study-art" aria-hidden="true"><span className="book">Aa</span><span className="study-star">✧</span></div><small>Learning &amp; tutoring</small><strong>Make it click.</strong><span>Find your next study partner</span></div>
                  </div>
                </div>
              </div>
              <div className="floating-note note-top"><span>Your skills.<br /><strong>Someone's next big win.</strong></span></div>
            </details>
          </div>
        </div>
        <div className="container hero-bottom"><a href="#the-problem">Meet your campus, connected<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M6 13l6 6 6-6" /></svg></a></div>
      </section>

      {/* 2. Problem: the messy board */}
      <section className="problem section-space" id="the-problem" aria-labelledby="problem-title">
        <div className="container">
          <div className="section-heading" data-reveal=""><h2 id="problem-title">Campus life shouldn't<br />be this <em>complicated.</em></h2><p>The talent is here. Finding the right person shouldn't be the hard part.</p></div>
          <div className="problem-grid">
            <ProblemCard index="01 · The search" title={<>So many chats.<br />Still no clear answer.</>}
              text="Finding reliable student services can mean endless group chats, forwarded numbers, and guesswork."
              art={<div className="problem-art search-art" aria-hidden="true"><span className="mini-bubble">Anyone know a good designer?</span><span className="mini-bubble reply-bubble">Try asking in the other group…</span><span className="search-loop">?</span></div>} />
            <ProblemCard index="02 · The uncertainty" title={<>A name and a number.<br />But who can you trust?</>}
              text="Without a profile or a clear picture of someone's work, choosing the right person feels like a leap."
              art={<div className="problem-art trust-art" aria-hidden="true"><span className="profile-tile tile-one"><i></i><b></b><b></b></span><span className="profile-tile tile-two"><i></i><b></b><b></b></span><span className="trust-question">?</span></div>} />
            <ProblemCard index="03 · The missed opportunity" title={<>Real talent.<br />Not enough visibility.</>}
              text="You have something to offer. Getting your skills in front of the people who need them is another story."
              art={<div className="problem-art talent-art" aria-hidden="true"><span className="talent-orbit"></span><span className="talent-label">Great skills. Small spotlight.</span></div>} />
          </div>
        </div>
      </section>

      {/* 3. Solution: the tidy board */}
      <section className="solution section-space" id="how-it-works" aria-labelledby="solution-title">
        <div className="container">
          <div className="section-heading centered" data-reveal=""><h2 id="solution-title">One Campus.<br /><span>Endless Possibilities.</span></h2><p>A place to find help, share what you're good at, and move things forward together.</p></div>
          <div className="steps-grid">
            <Step number="01" title="Discover services" text="Browse student services by category. Compare prices, explore profiles, and save the ones you like."
              visual={<div className="step-visual discover-visual" aria-hidden="true"><div className="illustration-search"><svg viewBox="0 0 24 24"><circle cx="10" cy="10" r="6" /><path d="m15 15 5 5" /></svg> A skill for every kind of day.</div><div className="skill-chips"><span>Design</span><span>⌘ Tech help</span><span>✧ Tutoring</span><span>◉ Photography</span></div></div>} />
            <Step number="02" title="Connect with students" text="Message a provider to ask questions, discuss the work, and agree on the details before you book."
              visual={<div className="step-visual connect-visual" aria-hidden="true"><div className="conversation-bubble">Could you help with my project?<small>You</small></div><div className="conversation-bubble outgoing">Let's talk about what you need.<small>Student provider</small></div><span className="example-label">Illustrative conversation</span></div>} />
            <Step number="03" title="Book it. Or offer it." text="Send a booking request and track its progress. Have a skill to share? Create your own service listing."
              visual={<div className="step-visual booking-visual" aria-hidden="true"><div className="booking-paper"><span className="booking-check">✓</span><div><small>Your next step</small><strong>Make it happen.</strong></div><span className="paper-rule"></span><span className="paper-line">Your time. Your agreed details.</span></div></div>} />
          </div>
          <div className="solution-link" data-reveal=""><p>A helping hand today. A new opportunity tomorrow.</p><a className="text-link" href="/login.html?mode=signup">Find your place on Skill Flex</a></div>
        </div>
      </section>

      {/* 4. A community invitation, without invented reviews or claims. */}
      <section className="community section-space" id="community" aria-labelledby="community-title">
        <div className="container community-layout">
          <div className="section-heading" data-reveal="">
            <p className="eyebrow tape">Your campus, your people</p>
            <h2 id="community-title">Everyone has<br />something to offer.</h2>
            <p>A fresh perspective. A skill you've been practising. A little time to help someone out. There's a place for it here.</p>
            <a className="text-link" href="/login.html?mode=signup">Find your place on Skill Flex</a>
          </div>
          <div className="community-paths" data-reveal="">
            <a className="community-path" href="/index.html#home"><span><strong>For the project you're starting.</strong><small>Find design, tech, tutoring, and more.</small></span></a>
            <a className="community-path" href="/login.html?mode=signup"><span><strong>For the skill you want to share.</strong><small>Give your talent a place to be discovered.</small></span></a>
            <a className="community-path" href="/login.html?mode=signup"><span><strong>For the people you'll meet.</strong><small>Connect with students across your campus.</small></span></a>
          </div>
        </div>
      </section>

      {/* 5. FAQs */}
      <section className="faq section-space" id="faqs" aria-labelledby="faq-title">
        <div className="container faq-layout">
          <div className="section-heading" data-reveal=""><h2 id="faq-title">Good questions.<br />Clear answers.</h2><p>Get to know your campus marketplace.</p></div>
          <FaqList />
        </div>
      </section>

      {/* 6. Call to action: a flyer with tear-off tabs */}
      <section className="cta-wrap" aria-labelledby="cta-title">
        <div className="container">
          <div className="cta" data-reveal="">
            <Pin />
            <p className="eyebrow">There's talent all around you</p>
            <h2 id="cta-title">A little help.<br />A lot of possibility.</h2>
            <p>Find the help you need. Share the skills you have.</p>
            <a className="button" href="/login.html?mode=signup">Get started</a>
            <span className="cta-tabs" aria-hidden="true">{Array.from({ length: 8 }, (_, index) => <b key={index}>Skill Flex</b>)}</span>
          </div>
        </div>
      </section>
    </>
  );
}

export function LandingFooter() {
  return (
    <div className="container">
      <div className="footer-top">
        <div className="footer-brand"><a className="wordmark" href="/">Skill Flex</a><p>Find help. Share skills.<br />Grow together.</p></div>
        <nav aria-label="Explore Skill Flex"><h2>Explore</h2><a href="#how-it-works">How it works</a><a href="/index.html#home">Find a service</a><a href="/login.html?mode=signup">Offer your skill</a></nav>
        <nav aria-label="More about Skill Flex"><h2>Get to know us</h2><a href="#community">Our community</a><a href="#faqs">FAQs</a><a href="/login.html">Log in</a></nav>
        <div className="footer-contact"><h2>Made for student life</h2><p>Your next collaboration could be closer than you think.</p><a className="text-link" href="/login.html?mode=signup">Join Skill Flex</a></div>
      </div>
      <div className="footer-bottom">
        <small>© <span id="copyright-year">{new Date().getFullYear()}</span> Skill Flex. Your campus, connected.</small>
        <nav aria-label="Legal"><a className="storyset-credit" href="https://storyset.com">Artwork: Storyset</a><a href="/privacy.html">Privacy Policy</a><a href="/terms.html">Terms of Service</a></nav>
        <a href="#main" className="back-top">Back to top</a>
      </div>
    </div>
  );
}
