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
  "0-5": "Tight over",
  "6-10": "Steady scoring",
  "11+": "Big over",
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
  const info = openOverFor(state, state.innings);
  const [selected, setSelected] = useState<Bucket | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Clear transient state when the open over changes (a ball was bowled).
  useEffect(() => {
    setError(null);
    setSelected(null);
  }, [info.over, state.cycle, state.currentInnings]);

  const existing = useMemo(
    () =>
      info.over === null
        ? undefined
        : myPredictions.find((item) => item.innings === state.currentInnings && item.over === info.over),
    [myPredictions, info.over, state.currentInnings],
  );

  const history = useMemo(
    () => [...myPredictions].sort((a, b) => b.over - a.over),
    [myPredictions],
  );

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!info.open || info.over === null) return;
    if (!token || !user) {
      onSignInRequired();
      return;
    }
    if (!selected) {
      setError("Pick a run bucket first.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const { prediction } = await api.predict(matchId, token, {
        innings: state.currentInnings,
        over: info.over,
        bucket: selected,
      });
      onPredicted(prediction);
      setSelected(null);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) onSignInRequired();
        else if (err.code === "prediction_locked") {
          setError("That over just locked — the next ball has been bowled. Pick the new open over.");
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
      <section className="card">
        <header className="card__head">
          <div>
            <h2 className="card__title">Predict the over</h2>
            <p className="muted muted--sm">
              Call how many runs will be scored. <strong>10 pts</strong> exact · <strong>3 pts</strong> adjacent bucket.
            </p>
          </div>
          {info.open && info.over !== null ? (
            <span className="badge badge--open">
              {info.startsNext ? `Ov ${info.over} open` : `Ov ${info.over} open`}
            </span>
          ) : (
            <span className="badge badge--ghost">Locked</span>
          )}
        </header>

        {!info.open || info.over === null ? (
          <div className="notice notice--info">
            <p>{info.reason}</p>
            <p className="muted muted--sm">Keep watching — the next over opens for predictions when this innings moves on.</p>
          </div>
        ) : existing ? (
          <div className="locked-in" role="status">
            <div className="locked-in__icon" aria-hidden="true">🔒</div>
            <div>
              <p className="locked-in__title">
                Locked in: <strong>{existing.bucket}</strong> runs for over {existing.over}
              </p>
              <p className="muted muted--sm">
                {info.reason} Results appear the moment the over is complete.
              </p>
            </div>
          </div>
        ) : !user || !token ? (
          <div className="notice notice--auth">
            <p>
              <strong>Sign in as a fan</strong> to predict overs and climb the leaderboard.
            </p>
            <Link className="btn btn--primary" to={`/login?next=/match/${matchId}`}>
              Sign in to play
            </Link>
            <p className="muted muted--sm">
              New here? <Link to={`/signup?next=/match/${matchId}`}>Create a fan account</Link> — takes a few seconds.
            </p>
          </div>
        ) : (
          <form onSubmit={submit} className="predict-form">
            <p className="predict-form__hint" id="predict-hint">
              Over {info.over} · innings {state.currentInnings}. {info.reason}
            </p>
            <div className="buckets" role="radiogroup" aria-labelledby="predict-hint">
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
                  {bucket === "0-5" ? <span className="bucket__pts">10 pts exact</span> : null}
                  {bucket === "6-10" ? <span className="bucket__pts">10 pts exact</span> : null}
                  {bucket === "11+" ? <span className="bucket__pts">10 pts exact</span> : null}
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
              className="btn btn--primary btn--block"
              disabled={submitting || selected === null}
            >
              {submitting ? "Locking in…" : selected ? `Lock in ${selected} for over ${info.over}` : "Pick a bucket"}
            </button>
            <p className="muted muted--sm">
              One prediction per fan per over. The over locks the instant its first ball is bowled.
            </p>
          </form>
        )}
      </section>

      <section className="card" aria-label="Your predictions this innings">
        <header className="card__head">
          <h2 className="card__title">Your calls · innings {state.currentInnings}</h2>
          <span className="muted muted--sm">{history.length} made</span>
        </header>
        {!user ? (
          <p className="muted">Sign in to see your predictions.</p>
        ) : history.length === 0 ? (
          <p className="muted">No predictions yet this innings. Pick a bucket above before the over starts.</p>
        ) : (
          <ul className="prediction-list">
            {history.map((prediction) => (
              <li key={prediction.id} className="prediction-row">
                <span className="prediction-row__over">Ov {prediction.over}</span>
                <span className="prediction-row__bucket">
                  <span className="muted muted--sm">You called</span> {prediction.bucket}
                </span>
                <span className={`pill pill--${predictionOutcomeClass(prediction)}`}>
                  {predictionOutcomeLabel(prediction)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
