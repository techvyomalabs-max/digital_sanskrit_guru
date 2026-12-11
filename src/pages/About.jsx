import { Link } from "react-router-dom";
import { ArrowRight, Compass, Cpu, Eye, Sparkles, Target } from "lucide-react";
import { useDocumentMetadata } from "../hooks/useDocumentMetadata";
import "./About.css";

function About() {
  useDocumentMetadata(
    "About Us",
    "Digital Sanskrit Guru is an initiative of Vyoma Linguistic Labs Foundation, a non-profit dedicated to the preservation, learning and promotion of Sanskrit."
  );

  return (
    <div className="about-page">
      <section className="about-hero">
        <div className="about-hero-content">
          <span className="about-hero-tagline">Saṃskṛta • Saṃskṛti • Saṃskāra</span>
          <h1>Bringing Sanskrit Closer to Every Learner</h1>
          <p className="about-hero-subtitle">
            Digital Sanskrit Guru is an initiative of <strong>Vyoma Linguistic Labs Foundation</strong>, a non-profit
            organisation dedicated to the preservation, learning and promotion of Sanskrit.
          </p>
        </div>
      </section>

      <div className="about-container">
        <section className="about-section story-section">
          <div className="about-card">
            <h2>About Digital Sanskrit Guru</h2>
            <p>
              Digital Sanskrit Guru is Vyoma&apos;s dedicated platform for Sanskrit learning resources. It brings together
              structured digital courses, learning kits, grammar books and reference materials in one place, so learners
              can easily find the right resource for every stage of their journey.
            </p>
            <p>
              From first lessons in the language to advanced study of grammar and literature, Digital Sanskrit Guru
              supports individuals and families in learning Sanskrit in a way that suits their needs.
            </p>
          </div>
        </section>

        <section className="about-pillars about-pillars--two">
          <div className="pillar-card">
            <div className="pillar-icon-wrap">
              <Compass size={28} className="pillar-icon" aria-hidden="true" />
            </div>
            <h3>Why We Exist</h3>
            <p>
              Sanskrit is more than a language. It is a living tradition of knowledge, wisdom and values. Since 2012,
              Vyoma has been striving to make this rich tradition accessible to everyone who seeks to learn and
              experience it, wherever they are.
            </p>
          </div>

          <div className="pillar-card">
            <div className="pillar-icon-wrap">
              <Cpu size={28} className="pillar-icon" aria-hidden="true" />
            </div>
            <h3>How We Work</h3>
            <p>
              Our learning resources are developed in collaboration with experienced Sanskrit scholars and made
              accessible to learners through the thoughtful use of technology. For us, technology is a means of
              Sevā, never the purpose itself.
            </p>
          </div>
        </section>

        <section className="about-section vision-mission-grid">
          <div className="about-card vision-card">
            <h2>
              <Eye size={22} aria-hidden="true" className="about-card-icon" />
              Our Vision
            </h2>
            <p>
              To create active Sanskrit consciousness across the world and contribute towards making Sanskrit a living
              and practised language in society.
            </p>
          </div>
          <div className="about-card mission-card">
            <h2>
              <Target size={22} aria-hidden="true" className="about-card-icon" />
              Our Mission
            </h2>
            <p className="about-mission-statement">
              To reach <strong>1 million learners</strong> worldwide.
            </p>
          </div>
        </section>

        <section className="about-cta">
          <span className="about-cta-icon" aria-hidden="true"><Sparkles size={26} /></span>
          <h2>Begin Your Journey</h2>
          <p>
            Whether you are a beginner, a dedicated student or a scholar, Digital Sanskrit Guru offers a wide range of
            resources, including books, products, bundled offerings, multimedia resources, learning kits, audio devices
            and web-based learning solutions to support your Sanskrit learning journey.
          </p>
          <p className="about-cta-blessing">Let us join hands in the Sevā of Saṃskṛta, Saṃskṛti and Saṃskāra.</p>
          <Link to="/collection" className="about-cta-btn">
            Explore Our Collection
            <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </section>
      </div>
    </div>
  );
}

export default About;
