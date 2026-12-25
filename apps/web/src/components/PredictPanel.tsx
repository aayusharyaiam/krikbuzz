import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { BUCKETS, type Bucket, type MatchState, type Prediction, type PublicUser } from "@krikbuzz/shared";
import { api, ApiError } from "../lib/api";
import {
  openOverFor,
  predictionOutcomeClass,
  predictionOutcomeLabel,
} from "../lib/format";

interface PredictPanelProps {
  matchId: string;
  state: MatchState;
  myPredictions: Prediction[];
  token: string | null;
  user: PublicUser | null;
  onPredicted: (prediction: Prediction) => void;
  onSignInRequired: () => void;
}

const BUCKET_HINTS: Record<Bucket, string> = {
  "0-5": "Quiet",
  "6-10": "Steady",
  "11+": "Expensive",
};

export function PredictPanel({
  matchId,
  state,
  myPredictions,
  token,
  user,
  onPredicted,
  onSignInRequired,
}: PredictPanelProps) {
  const info = openOverFor(state);
  const [selected, setSelected] = useState<Bucket | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Clear transient state when the open over changes (a ball was bowled).
  useEffect(() => {
    setError(null);
    setSelected(null);
  }, [info.over, info.innings, info.cycle]);

  const existing = myPredictions.find(
    (item) => item.cycle === info.cycle && item.innings === info.innings && item.over === info.over,
  );

  const history = useMemo(
    () => [...myPredictions].sort((a, b) => b.cycle - a.cycle || b.innings - a.innings || b.over - a.over),
    [myPredictions],
  );

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!token || !user) {
      onSignInRequired();
      return;
    }
    if (!selected) {
      setError("Choose a range first.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const { prediction } = await api.predict(matchId, token, {
        innings: info.innings,
        over: info.over,
        bucket: selected,
      });
      onPredicted(prediction);
      setSelected(null);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) onSignInRequired();
        else if (err.code === "prediction_locked") {
          setError("That over has just started. You can predict the next one.");
        } else if (err.code === "prediction_exists") {
          setError("You already have a prediction for that over.");
        } else {
          setError(err.message);
        }
      } else {
        setError("Could not save your prediction. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="panel-stack">
      <section className="box">
        <h2 className="box__title">
          How many runs in over {info.over}
          {info.cycle !== state.cycle ? " of the next match" : info.innings !== state.currentInnings ? " of the chase" : ""}?
        </h2>
        <p className="box__intro">{info.reason} 10 points for the right range, 3 for the one next to it.</p>

        {existing ? (
          <p className="locked-in" role="status">
            You said <strong>{existing.bucket}</strong>. Points are added when the over ends.
          </p>
        ) : !user || !token ? (
          <div className="signin">
            <Link className="btn btn--primary" to={`/login?next=/match/${matchId}`}>
              Sign in to predict
            </Link>
            <Link to={`/signup?next=/match/${matchId}`}>Create an account</Link>
          </div>
        ) : (
          <form onSubmit={submit} className="predict-form">
            <div className="buckets" role="radiogroup" aria-label="Runs in the over">
              {BUCKETS.map((bucket) => (
                <label
                  key={bucket}
                  className={`bucket${selected === bucket ? " bucket--selected" : ""}`}
                >
                  <input
                    type="radio"
                    name="bucket"
                    value={bucket}
                    checked={selected === bucket}
                    onChange={() => setSelected(bucket)}
                    className="sr-only"
                  />
                  <span className="bucket__runs">{bucket}</span>
                  <span className="bucket__hint">{BUCKET_HINTS[bucket]}</span>
                </label>
              ))}
            </div>
            {error ? (
              <p className="form-error" role="alert">
                {error}
              </p>
            ) : null}
            <button
              type="submit"
              className="btn btn--primary"
              disabled={submitting || selected === null}
            >
              {submitting ? "Saving…" : selected ? `Predict ${selected} runs` : "Choose a range"}
            </button>
            <p className="box__note">You get one prediction per over and cannot change it.</p>
          </form>
        )}
      </section>

      {user && history.length > 0 ? (
        <section className="box" aria-label="Your predictions this match">
          <h2 className="box__title">Your predictions</h2>
          <ul className="prediction-list">
            {history.map((prediction) => (
              <li key={prediction.id} className="prediction-row">
                <span className="prediction-row__over">{prediction.cycle > state.cycle ? "Next match, " : prediction.innings === 1 ? "1st inns, " : "2nd inns, "}over {prediction.over}</span>
                <span className="prediction-row__bucket">
                  {prediction.bucket} runs
                </span>
                <span className={`pill pill--${predictionOutcomeClass(prediction)}`}>
                  {predictionOutcomeLabel(prediction)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
