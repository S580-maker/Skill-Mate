// The noticeboard beside the form, as on the landing page. Each pinned note is a
// marketplace category; choosing one changes the paper, choosing it again resets it.
import { useState } from "react";

const notes = [
  { skill: "Tutoring", headline: "Stuck on calculus? Someone here passed it.", detail: "Get tutoring from students who know the course." },
  { skill: "Design", headline: "Event on Friday and still no poster?", detail: "Student designers make flyers, logos and slides." },
  { skill: "Writing", headline: "Get a second pair of eyes on that draft.", detail: "Proofreading and feedback from students who write well." },
  { skill: "Tech support", headline: "Laptop won’t start? Ask the next hall.", detail: "Repairs, setup and software help from students." },
  { skill: "Media & editing", headline: "Great footage. No time to edit it.", detail: "Hand your photos and videos to a student editor." },
  { skill: "Events", headline: "You have the venue. Now find a DJ.", detail: "Students who host, play, decorate and take photos." },
  { skill: "Lifestyle", headline: "New hair before the weekend?", detail: "Braids, barbering, makeup and more, on campus." },
];
const pinned = { headline: "Someone on campus can do that.", detail: "Find a student with the skill you need, or put your own on the board." };

export function Poster() {
  const [chosen, setChosen] = useState(-1);
  const { headline, detail } = notes[chosen] ?? pinned;
  return (
    <section className="auth-board" aria-label="About Skill Flex">
      <a className="brand auth-brand" href="index.html"><span className="brand-name">Skill Flex</span></a>
      <div className="board-felt">
        <div className="board-paper" aria-live="polite">
          <h1>{headline}</h1>
          <p>{detail}</p>
        </div>
        <div className="board-notes" role="group" aria-label="Choose a skill to see an example">
          {notes.map(({ skill }, index) => (
            <button key={skill} className="board-note" type="button" aria-pressed={chosen === index} onClick={() => setChosen(chosen === index ? -1 : index)}>{skill}</button>
          ))}
        </div>
      </div>
    </section>
  );
}
