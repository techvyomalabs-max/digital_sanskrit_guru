import { useEffect, useRef, useState } from "react";
import { Card } from "primereact/card";
import { ProgressBar } from "primereact/progressbar";
import { Tag } from "primereact/tag";
import { BookOpen, History, Target, Users } from "lucide-react";
import CountUp from "./common/CountUp";
import { formatCount, MISSION_LEARNERS, VYOMA_FOUNDED_YEAR, yearsSinceFounding } from "../data/communityStats";
import { useCommunityStats } from "../hooks/useCommunityStats";
import "./HomeStats.css";

// Share of the mission (1 million learners) reached so far, to one decimal place
const missionPercent = (learners) => Math.round((learners / MISSION_LEARNERS) * 1000) / 10;

// True once the element has been on screen (straight away without IntersectionObserver)
function useSeenOnce() {
  const ref = useRef(null);
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === "undefined");

  useEffect(() => {
    const node = ref.current;
    if (!node || seen) return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setSeen(true);
          observer.disconnect();
        }
      },
      { threshold: 0.4 }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [seen]);

  return [ref, seen];
}

function HomeStats() {
  const [progressRef, progressSeen] = useSeenOnce();
  const years = yearsSinceFounding();
  const { learners, courses } = useCommunityStats();
  const percent = missionPercent(learners);

  return (
    <div className="home-stats-cards">
      <Card className="home-stats-card home-stats-card--learners">
        <span className="home-stats-icon" aria-hidden="true"><Users size={26} /></span>
        <CountUp key={learners} value={learners} suffix="+" format={formatCount} className="home-stats-number" />
        <h3 className="home-stats-title">Learners Worldwide</h3>
        <p className="home-stats-desc">Sanskrit enthusiasts and students worldwide studying courses and using digital tools.</p>

        <div className="home-stats-goal" ref={progressRef}>
          <span className="home-stats-goal-label" id="home-stats-goal-label">
            <Target size={14} aria-hidden="true" />
            {percent}% of our mission: 1 million learners
          </span>
          <ProgressBar
            value={progressSeen ? percent : 0}
            showValue={false}
            className="home-stats-progress"
            aria-labelledby="home-stats-goal-label"
          />
        </div>
      </Card>

      <Card className="home-stats-card home-stats-card--courses">
        <span className="home-stats-icon" aria-hidden="true"><BookOpen size={26} /></span>
        <CountUp key={courses} value={courses} suffix="+" format={formatCount} className="home-stats-number" />
        <h3 className="home-stats-title">Sanskrit Courses</h3>
        <p className="home-stats-desc">Structured courses, from first lessons in the language to advanced grammar and literature.</p>
        <div className="home-stats-tags">
          <Tag value="First lessons" rounded className="home-stats-tag" />
          <Tag value="Grammar" rounded className="home-stats-tag" />
          <Tag value="Literature" rounded className="home-stats-tag" />
        </div>
      </Card>

      <Card className="home-stats-card home-stats-card--years">
        <span className="home-stats-icon" aria-hidden="true"><History size={26} /></span>
        <CountUp value={years} suffix="+ Years" className="home-stats-number" />
        <h3 className="home-stats-title">Operating History</h3>
        <p className="home-stats-desc">
          Promoting and preserving Sanskrit through modern digital education technologies since {VYOMA_FOUNDED_YEAR}.
        </p>
        <div className="home-stats-tags">
          <Tag value={`Since ${VYOMA_FOUNDED_YEAR}`} rounded className="home-stats-tag home-stats-tag--strong" />
        </div>
      </Card>
    </div>
  );
}

export default HomeStats;
