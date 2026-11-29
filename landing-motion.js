/* Homepage motion helpers. Decorative only: every element added here is
   aria-hidden, and all effects stand down when reduced motion is requested. */
(() => {
  "use strict";
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
  const calm = () => motion.matches;

  // 1. Scroll progress bar (CSS scroll timeline when available, rAF fallback otherwise).
  const progress = document.createElement("div");
  progress.className = "scroll-progress";
  progress.setAttribute("aria-hidden", "true");
  document.body.prepend(progress);
  const header = document.querySelector(".site-header");
  const nativeTimeline = window.CSS && CSS.supports && CSS.supports("animation-timeline: scroll()");
  let ticking = false;
  function onScroll() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      if (!nativeTimeline) progress.style.setProperty("--scroll", max > 0 ? String(window.scrollY / max) : "0");
      header?.classList.toggle("is-scrolled", window.scrollY > 12);
    });
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  // 2. Floating skill chips around the hero illustration (categories already named on the page).
  const visual = document.querySelector(".hero-visual");
  if (visual) {
    const chips = document.createElement("div");
    chips.className = "hero-chips";
    chips.setAttribute("aria-hidden", "true");
    for (const label of ["Design", "Tutoring", "Tech help", "Photography"]) {
      const chip = document.createElement("span");
      chip.className = "hero-chip";
      chip.append(document.createElement("i"), document.createTextNode(label));
      chips.append(chip);
    }
    visual.append(chips);

    // 3. Soft light that follows the cursor across the hero card.
    visual.addEventListener("pointermove", (event) => {
      if (calm() || !finePointer.matches) return;
      const box = visual.getBoundingClientRect();
      visual.style.setProperty("--mx", `${((event.clientX - box.left) / box.width) * 100}%`);
      visual.style.setProperty("--my", `${((event.clientY - box.top) / box.height) * 100}%`);
    });
    visual.addEventListener("pointerleave", () => {
      visual.style.removeProperty("--mx");
      visual.style.removeProperty("--my");
    });
  }

  // 4. Gentle 3D tilt on illustration panels.
  const MAX_TILT = 6;
  document.querySelectorAll(".problem-art, .step-visual").forEach((panel) => {
    panel.classList.add("tilt");
    panel.addEventListener("pointermove", (event) => {
      if (calm() || !finePointer.matches) return;
      const box = panel.getBoundingClientRect();
      const x = (event.clientX - box.left) / box.width - 0.5;
      const y = (event.clientY - box.top) / box.height - 0.5;
      panel.style.setProperty("--ry", `${(x * MAX_TILT * 2).toFixed(2)}deg`);
      panel.style.setProperty("--rx", `${(-y * MAX_TILT * 2).toFixed(2)}deg`);
      panel.classList.add("is-tilting");
    });
    panel.addEventListener("pointerleave", () => panel.classList.remove("is-tilting"));
  });
})();
