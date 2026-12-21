// The notice-board flyer beside the form. Each tear-off tab is a marketplace
// category; tearing one off changes the headline, pressing it again puts it back.
import { useState } from "react";

const flyers = [
  { tab: "Tutoring", headline: "Stuck on calculus? Someone here passed it.", detail: "Get tutoring from students who know the course." },
  { tab: "Design", headline: "Event on Friday and still no poster?", detail: "Student designers make flyers, logos and slides." },
  { tab: "Writing", headline: "Get a second pair of eyes on that draft.", detail: "Proofreading and feedback from students who write well." },
  { tab: "Tech support", headline: "Laptop won’t start? Ask the next hall.", detail: "Repairs, setup and software help from students." },
  { tab: "Media & editing", headline: "Great footage. No time to edit it.", detail: "Hand your photos and videos to a student editor." },
  { tab: "Events", headline: "You have the venue. Now find a DJ.", detail: "Students who host, play, decorate and take photos." },
  { tab: "Lifestyle", headline: "New hair before the weekend?", detail: "Braids, barbering, makeup and more, on campus." },
];
const pinned = { headline: "Someone on campus can do that.", detail: "Find a student with the skill you need, or put your own on the board." };

export function Poster() {
  const [torn, setTorn] = useState(-1);
  const { headline, detail } = flyers[torn] ?? pinned;
  return (
    <section className="auth-wall" aria-label="About Skill Flex">
      <a className="brand auth-brand" href="index.html"><span className="brand-name">Skill Flex</span></a>
      <div className="flyer">
        <div className="flyer-sheet" aria-live="polite">
          <h1>{headline}</h1>
          <p>{detail}</p>
        </div>
        <div className="flyer-tabs" role="group" aria-label="Tear off a skill to see an example">
          {flyers.map(({ tab }, index) => (
            <button key={tab} className="flyer-tab" type="button" aria-pressed={torn === index} onClick={() => setTorn(torn === index ? -1 : index)}><span>{tab}</span></button>
          ))}
        </div>
      </div>
    </section>
  );
}
