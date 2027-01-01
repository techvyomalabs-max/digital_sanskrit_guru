import { Link } from "react-router-dom";
import { Card } from "primereact/card";
import { ArrowRight, BookOpen, Compass, Cpu, Eye, Sparkles, Target, Users } from "lucide-react";
import CountUp from "../components/common/CountUp";
import { useDocumentMetadata } from "../hooks/useDocumentMetadata";
import { formatCount, VYOMA_FOUNDED_YEAR } from "../data/communityStats";
import { useCommunityStats } from "../hooks/useCommunityStats";
import "./About.css";

const communityStatItems = ({ learners, courses }) => [
  { value: learners, suffix: "+", label: "learners worldwide", icon: Users },
  { value: courses, suffix: "+", label: "structured Sanskrit courses", icon: BookOpen }
];

// Counts up from 0 the first time the number scrolls into view. Shows the final number
// straight away with reduced motion or without IntersectionObserver.
function About() {
  const communityStats = communityStatItems(useCommunityStats());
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
        <section className="about-pillars about-pillars--two">
          <Card
            className="pillar-card"
            header={<span className="pillar-icon-wrap"><Compass size={28} className="pillar-icon" aria-hidden="true" /></span>}
            title={<h3>Why We Exist</h3>}
          >
            <p>
              Sanskrit is more than a language. It is a living tradition of knowledge, wisdom and values. Since {VYOMA_FOUNDED_YEAR},
              Vyoma has been striving to make this rich tradition accessible to everyone who seeks to learn and
              experience it, wherever they are.
            </p>
          </Card>

          <Card
            className="pillar-card"
            header={<span className="pillar-icon-wrap"><Cpu size={28} className="pillar-icon" aria-hidden="true" /></span>}
            title={<h3>How We Work</h3>}
          >
            <p>
              Our learning resources are developed in collaboration with experienced Sanskrit scholars and made
              accessible to learners through the thoughtful use of technology. For us, technology is a means of
              Sevā, never the purpose itself.
            </p>
          </Card>
        </section>

        <section className="about-section vision-mission-grid">
          <Card
            className="about-card vision-card"
            title={
              <h2>
                <Eye size={22} aria-hidden="true" className="about-card-icon" />
                Our Vision
              </h2>
            }
          >
            <p>To transform every individual through &lsquo;3S*&rsquo; consciousness.</p>
            <p className="about-vision-note">*3S: Saṃskṛta, Saṃskṛti and Saṃskāra</p>
          </Card>
          <Card
            className="about-card mission-card"
            title={
              <h2>
                <Target size={22} aria-hidden="true" className="about-card-icon" />
                Our Mission
              </h2>
            }
          >
            <p className="about-mission-statement">
              To reach <strong>1 million learners</strong>.
            </p>
          </Card>
        </section>

        <section className="about-community" aria-labelledby="about-community-title">
          <h2 id="about-community-title" className="about-community-title">Our Community</h2>
          <div className="about-stats">
            {communityStats.map((stat) => {
              const Icon = stat.icon;
              return (
                <Card key={stat.label} className="about-stat-card">
                  <span className="about-stat-icon" aria-hidden="true"><Icon size={24} /></span>
                  <CountUp key={stat.value} value={stat.value} suffix={stat.suffix} format={formatCount} className="about-stat-value" />
                  <span className="about-stat-label">{stat.label}</span>
                </Card>
              );
            })}
          </div>
        </section>

        <section className="about-cta">
          <span className="about-cta-icon" aria-hidden="true"><Sparkles size={26} /></span>
          <h2>Begin Your Journey</h2>
          <p>
            Whether you are a beginner, a dedicated student, a scholar or an institution, Digital Sanskrit Guru offers
            learning kits, books and digital courses to support your Sanskrit learning journey.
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
