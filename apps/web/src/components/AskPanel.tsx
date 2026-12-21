import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { AskResponse, MatchState } from "@krikbuzz/shared";
import { api, ApiError } from "../lib/api";

interface AskPanelProps {
  matchId: string;
  state: MatchState;
}

interface AnswerItem extends AskResponse {
  id: number;
  question: string;
}

/* Minimal typing for the Web Speech API (not in the standard DOM lib). */
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const candidate = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return candidate.SpeechRecognition ?? candidate.webkitSpeechRecognition ?? null;
}

export function AskPanel({ matchId, state }: AskPanelProps) {
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<AnswerItem[]>([]);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const nextId = useRef(1);

  const suggestions = useMemo(() => {
    const base = [
      "What is the score?",
      "Who is the top scorer?",
      "How many wickets have fallen?",
      "Who is the best bowler?",
    ];
    const innings = state.innings;
    if (innings && innings.innings === 2 && innings.target !== null && state.status === "live") {
      base.splice(1, 0, "What is the required run rate?");
    }
    base.push("Who is top of the leaderboard?");
    return base;
  }, [state.innings, state.status]);

  useEffect(
    () => () => {
      recognitionRef.current?.stop();
    },
    [],
  );

  const ask = async (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      setError("Type a question about this match first.");
      return;
    }
    setAsking(true);
    setError(null);
    try {
      const response = await api.ask(matchId, trimmed);
      setAnswers((prev) => [{ ...response, id: nextId.current++, question: trimmed }, ...prev].slice(0, 8));
      setQuestion("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not get an answer right now. Please try again.");
    } finally {
      setAsking(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void ask(question);
  };

  const toggleVoice = () => {
    const Ctor = getRecognitionCtor();
    if (!Ctor) return;
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const recognition = new Ctor();
    recognition.lang = "en-IN";
    recognition.interimResults = false;
    recognition.continuous = false;
    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript ?? "";
      setQuestion(transcript);
      if (transcript.trim()) void ask(transcript);
    };
    recognition.onerror = () => {
      setListening(false);
      setError("Voice input didn't catch that. Check your microphone permission and try again.");
    };
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    setError(null);
    try {
      recognition.start();
      setListening(true);
    } catch {
      setListening(false);
      setError("Voice input is not available right now.");
    }
  };

  const canSpeak = typeof window !== "undefined" && "speechSynthesis" in window;
  const canListen = getRecognitionCtor() !== null;
  const voiceBusy = recognitionRef.current !== null && listening;

  return (
    <div className="panel-stack">
      <section className="card ask" aria-label="Ask the match">
        <header className="card__head">
          <div>
            <h2 className="card__title">Ask the match</h2>
            <p className="muted muted--sm">
              Answers are built only from this match&apos;s stored data — if it isn&apos;t in the scorecard, Krikbuzz will say so.
            </p>
          </div>
          <span className="badge badge--ai">AI · grounded</span>
        </header>

        <div className="suggestions" aria-label="Suggested questions">
          {suggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              className="chip-btn"
              onClick={() => {
                setQuestion(suggestion);
                void ask(suggestion);
              }}
              disabled={asking}
            >
              {suggestion}
            </button>
          ))}
        </div>

        <form className="ask__form" onSubmit={submit}>
          <label htmlFor="ask-input" className="sr-only">
            Ask a question about the match
          </label>
          <div className="ask__row">
            <input
              id="ask-input"
              className="input"
              type="text"
              value={question}
              onChange={(event) => {
                setQuestion(event.target.value);
                if (error) setError(null);
              }}
              placeholder={listening ? "Listening…" : "e.g. How many runs did Virat Kohli score?"}
              maxLength={500}
              autoComplete="off"
              disabled={asking}
              aria-describedby="ask-error"
            />
            {canListen ? (
              <button
                type="button"
                className={`btn btn--icon${listening ? " btn--recording" : ""}`}
                onClick={toggleVoice}
                aria-pressed={listening}
                aria-label={listening ? "Stop voice input" : "Ask by voice"}
                title={listening ? "Stop listening" : "Ask by voice"}
              >
                <span aria-hidden="true">{listening ? "⏹" : "🎙"}</span>
              </button>
            ) : null}
            <button type="submit" className="btn btn--primary" disabled={asking || question.trim().length === 0}>
              {asking ? "Thinking…" : "Ask"}
            </button>
          </div>
          <div id="ask-error" aria-live="assertive">
            {error ? (
              <p className="form-error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
          {voiceBusy ? <p className="muted muted--sm">Listening… speak your question.</p> : null}
        </form>

        <div className="answers" aria-live="polite">
          {asking ? (
            <div className="answer answer--loading" aria-busy="true">
              <span className="typing-dots" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
              <span className="muted">Checking the scorecard…</span>
            </div>
          ) : null}
          {answers.length === 0 && !asking ? (
            <div className="empty empty--compact">
              <p className="empty__title">Ask anything about this match</p>
              <p className="muted">
                Score, run rate, top scorer, best bowler, last wicket, player stats or the fan leaderboard. Questions
                outside the stored data are refused.
              </p>
            </div>
          ) : null}
          {answers.map((answer) => (
            <article key={answer.id} className="answer">
              <p className="answer__question">{answer.question}</p>
              <p className="answer__text">{answer.answer}</p>
              <div className="answer__meta">
                <span className={`pill ${answer.grounded ? "pill--grounded" : "pill--missed"}`}>
                  {answer.grounded ? "Grounded in match data" : "Not grounded"}
                </span>
                <span className="pill pill--neutral">intent: {answer.intent}</span>
                {canSpeak ? (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => {
                      try {
                        window.speechSynthesis.cancel();
                        window.speechSynthesis.speak(new SpeechSynthesisUtterance(answer.answer));
                      } catch {
                        // Speech is a progressive enhancement.
                      }
                    }}
                  >
                    Read aloud
                  </button>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
