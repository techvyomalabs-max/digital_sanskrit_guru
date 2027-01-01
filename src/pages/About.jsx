import { Link } from "react-router-dom";
import { Card } from "primereact/card";
import { ArrowRight, BookOpen, Boxes, Compass, Cpu, Eye, Headphones, Layers, MonitorPlay, Music, Sparkles, Target, Users } from "lucide-react";
import CountUp from "../components/common/CountUp";
import ThreeSCycle from "../components/about/ThreeSCycle";
import { useDocumentMetadata } from "../hooks/useDocumentMetadata";
import { formatCount, VYOMA_FOUNDED_YEAR } from "../data/communityStats";
import { useCommunityStats } from "../hooks/useCommunityStats";
import "./About.css";

// "What We Bring to the World" (About Us text approved Jan 2027)
const OFFERINGS = [
  { title: "Books", text: "", icon: BookOpen },
  {
    title: "Bundled Multimedia Products",
    text: "Available in Web Version and Pen Drive formats, offering an enhanced Sanskrit learning experience.",
    icon: Layers
  },
  {
    title: "Combo Multimedia Product Bundles",
    text: "Available in Web Version and Pen Drive formats, curated for specific learning purposes.",
    icon: Boxes
  },
  { title: "Audio Devices", text: "Studio-recorded, high-quality audio content.", icon: Headphones },
  { title: "Individual Multimedia Products", text: "Available in Web Version and Pen Drive formats.", icon: MonitorPlay },
  { title: "Individual Audio Products", text: "Available in Web Version.", icon: Music }
];

// Vyoma Vision: the three S's of '3S' consciousness
const THREE_S = [
  { number: 1, name: "Saṃskṛtam", meaning: "Knowledge Parampara", note: "not just a transactional language" },
  { number: 2, name: "Saṃskṛtiḥ", meaning: "Wellness, Culture & Heritage", note: "not just individual art forms" },
  { number: 3, name: "Saṃskāraḥ", meaning: "Values & Virtues", note: "not just ritualistic practices, Spiritualistic seeds" }
];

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
    "Digital Sanskrit Guru (DSG) is an initiative of Vyoma Linguistic Labs Foundation, offering self-paced Sanskrit learning resources and products for every learner, from beginners to advanced, children to senior citizens."
  );

  return (
    <div className="about-page">
      <section className="about-hero">
        <div className="about-hero-content">
          <span className="about-hero-tagline">Saṃskṛta • Saṃskṛti • Saṃskāra</span>
          <h1>Bringing Sanskrit Closer to Every Learner</h1>
          <p className="about-hero-subtitle">
            Digital Sanskrit Guru (DSG) is an initiative of <strong>Vyoma Linguistic Labs Foundation</strong>, offering
            self-paced learning resources and products. Our offerings are designed to support learners at every stage,
            from beginners to advanced learners, and across age groups, from children to senior citizens.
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

        <section className="about-offerings" aria-labelledby="about-offerings-title">
          <h2 id="about-offerings-title" className="about-section-title">What We Bring to the World</h2>
          <p className="about-section-intro">
            Digital Sanskrit Guru brings together a wide range of Sanskrit-related products and knowledge resources,
            including:
          </p>
          <ul className="about-offerings-grid">
            {OFFERINGS.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.title} className="about-offering">
                  <span className="about-offering-icon" aria-hidden="true"><Icon size={22} /></span>
                  <span className="about-offering-text">
                    <strong>{item.title}</strong>
                    {item.text && <span>{item.text}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="about-section-outro">You can explore our products and learn at your own pace.</p>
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
            <p className="about-vision-statement">&ldquo;To transform every individual through &lsquo;3S*&rsquo; consciousness&rdquo;</p>
            <ThreeSCycle className="about-3s-diagram" />
            <ol className="about-3s">
              {THREE_S.map((item) => (
                <li key={item.name}>
                  <span className="about-3s-number" aria-hidden="true">{item.number}</span>
                  <span className="about-3s-text">
                    <strong>{item.name}</strong> = {item.meaning}
                    <span className="about-3s-note">({item.note})</span>
                  </span>
                </li>
              ))}
            </ol>
            <p className="about-vision-note">
              *In line with SDG Goal No. 4: &ldquo;Ensure inclusive and equitable quality education and promote lifelong
              learning opportunities for all&rdquo;
            </p>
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
