import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Card } from "primereact/card";
import { ArrowRight, BookOpen, Compass, Cpu, Eye, Sparkles, Target, Users } from "lucide-react";
import { useDocumentMetadata } from "../hooks/useDocumentMetadata";
import { formatCount, LEARNERS_WORLDWIDE, SANSKRIT_COURSES, VYOMA_FOUNDED_YEAR } from "../data/communityStats";
import "./About.css";

const COMMUNITY_STATS = [
  { value: LEARNERS_WORLDWIDE, suffix: "+", label: "learners worldwide", icon: Users },
  { value: SANSKRIT_COURSES, suffix: "+", label: "structured Sanskrit courses", icon: BookOpen }
];

// Counts up from 0 the first time the number scrolls into view. Shows the final number
// straight away with reduced motion or without IntersectionObserver.
const canAnimateCount = () =>
  typeof window !== "undefined" &&
  typeof IntersectionObserver !== "undefined" &&
  !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function CountUp({ value, suffix = "" }) {
  const ref = useRef(null);
  const [animate] = useState(canAnimateCount);
  const [shown, setShown] = useState(() => (animate ? 0 : value));

  useEffect(() => {
    const node = ref.current;
    if (!node || !animate) return undefined;

    let frame = 0;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        const start = performance.now();
        const tick = (now) => {
          const progress = Math.min((now - start) / 1400, 1);
          setShown(value * (1 - Math.pow(1 - progress, 3)));
          if (progress < 1) frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
      },
      { threshold: 0.4 }
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [animate, value]);

  return (
    <span ref={ref} className="about-stat-value">
      <span aria-hidden="true">{formatCount(shown)}{suffix}</span>
      <span className="about-sr-only">{formatCount(value)}{suffix}</span>
    </span>
  );
}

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
          <Card className="about-card" title={<h2>About Digital Sanskrit Guru</h2>}>
            <p>
              Digital Sanskrit Guru is Vyoma&apos;s dedicated platform for Sanskrit learning resources. It brings together
              structured digital courses, learning kits, grammar books and reference materials in one place, so learners
              can easily find the right resource for every stage of their journey.
            </p>
            <p>
              From first lessons in the language to advanced study of grammar and literature, Digital Sanskrit Guru
              supports individuals and families in learning Sanskrit in a way that suits their needs.
            </p>
          </Card>
        </section>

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
            <p>
              To create active Sanskrit consciousness across the world and contribute towards making Sanskrit a living
              and practised language in society.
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
              To reach <strong>1 million learners</strong> worldwide.
            </p>
          </Card>
        </section>

        <section className="about-community" aria-labelledby="about-community-title">
          <h2 id="about-community-title" className="about-community-title">Our Community</h2>
          <div className="about-stats">
            {COMMUNITY_STATS.map((stat) => {
              const Icon = stat.icon;
              return (
                <Card key={stat.label} className="about-stat-card">
                  <span className="about-stat-icon" aria-hidden="true"><Icon size={24} /></span>
                  <CountUp value={stat.value} suffix={stat.suffix} />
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
