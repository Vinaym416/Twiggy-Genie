import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  Leaf,
  MessageCircle,
  MapPin,
  ShieldCheck,
  Utensils,
} from "lucide-react";
import { Brand } from "./ui";
import { useGenie } from "@/hooks/genie-context";
export function WelcomePage() {
  const { auth } = useGenie();
  const signedIn = auth?.status === "authenticated" && Boolean(auth?.user);
  return (
    <div className="welcome-page">
      <header className="welcome-nav">
        <Link to="/" aria-label="Twiggy Genie home">
          <Brand />
        </Link>
        <div>
          <Link to={signedIn ? "/genie" : "/login"} className="welcome-signin">
            {signedIn ? "Open Genie" : "Sign in"}
            <ArrowRight size={15} />
          </Link>
        </div>
      </header>
      <main>
        <section className="welcome-intro">
          <div className="welcome-copy">
            <span className="welcome-label">
              <Leaf size={14} />A LITTLE LESS DECIDING. A LOT MORE ENJOYING.
            </span>
            <h1>
              Good food.
              <br />
              Your mood.
              <br />
              <em>Just ask Genie.</em>
            </h1>
            <p>
              A comforting dinner? A lighter lunch? Tell Genie what sounds good.
              Discover food ideas shaped around your city, tastes, and budget.
            </p>
            <Link
              to={signedIn ? "/genie" : "/signup"}
              className="btn btn-primary welcome-cta"
            >
              {signedIn ? "Open your Genie" : "Get started"}
              <ArrowRight size={18} />
            </Link>
            <span className="welcome-assurance">
              <ShieldCheck size={14} />
              Your preferences. Your approval. Every step is yours.
            </span>
          </div>
          <div
            className="welcome-visual"
            aria-label="An illustration of how Genie helps"
          >
            <div className="visual-heading">
              <span className="brand-mark">
                <Leaf size={20} />
              </span>
              <div>
                <strong>A little food magic</strong>
                <p>Made for your kind of day</p>
              </div>
              <span className="visual-dot" />
            </div>
            <div className="visual-question">
              Something warm, vegetarian,
              <br />
              and easy on the budget.
            </div>
            <div className="visual-answer">
              <span className="prompt-icon">
                <Utensils size={19} />
              </span>
              <h2>Let's find your kind of comfort.</h2>
              <p>
                Start with your city and dietary preferences. Genie helps you
                explore ideas, then you decide.
              </p>
              <div className="flex flex-wrap gap-2 mt-5">
                <span className="tag">Your city</span>
                <span className="tag">Your diet</span>
                <span className="tag">Your budget</span>
              </div>
            </div>
            <div className="visual-input">
              <MessageCircle size={17} />
              <span>What sounds good today?</span>
              <span className="send-button">
                <ArrowRight size={16} />
              </span>
            </div>
            <p className="visual-caption">
              A little inspiration for your next meal.
            </p>
          </div>
        </section>
        <section className="welcome-details" aria-label="How Genie helps">
          {[
            [
              MessageCircle,
              "Start with a craving",
              "Speak naturally. A mood, a meal, or a little inspiration.",
            ],
            [
              MapPin,
              "Make it yours",
              "Food ideas for six Indian cities, shaped around your preferences.",
            ],
            [
              ShieldCheck,
              "Stay in control",
              "Review every order. Nothing happens without your approval.",
            ],
          ].map(([Icon, title, text]) => (
            <article key={title}>
              <span className="prompt-icon">
                <Icon size={19} />
              </span>
              <h2>{title}</h2>
              <p>{text}</p>
            </article>
          ))}
        </section>
        <div className="welcome-cities">
          <span>MADE FOR SIX CITIES</span>
          <p>Bengaluru · Mumbai · Delhi · Hyderabad · Chennai · Pune</p>
        </div>
      </main>
      <footer className="welcome-footer"><Link to="/connect">Connect your assistant</Link>
        <span>Good food. Just ask.</span>
      </footer>
    </div>
  );
}
