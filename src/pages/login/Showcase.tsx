// The welcome panel beside the sign-in form.
const skills = ["Tutoring", "Design", "Writing", "Tech support", "Events"];

export function Showcase() {
  return (
    <section className="auth-showcase" aria-label="About Skill Flex">
      <a className="brand auth-brand" href="index.html"><span className="brand-name">Skill Flex</span></a>
      <div className="showcase-copy">
        <h1>A little help.<br /> A lot of possibility.</h1>
        <p>There is talent all around you. Find a helping hand on campus, or turn your own skills into someone’s next big win.</p>
      </div>
      <img className="showcase-art" src="/assets/illustrations/storyset/listings.svg" width="500" height="500" alt="" />
      <ul className="showcase-skills" aria-label="Skills you can find on Skill Flex">{skills.map(skill => <li key={skill}>{skill}</li>)}</ul>
    </section>
  );
}
