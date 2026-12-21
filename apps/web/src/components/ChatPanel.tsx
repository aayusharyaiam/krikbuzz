import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import type { ChatMessage, PublicUser } from "@krikbuzz/shared";
import { api, ApiError } from "../lib/api";
import { clockTime, timeAgo } from "../lib/format";

interface ChatPanelProps {
  matchId: string;
  token: string | null;
  user: PublicUser | null;
  messages: ChatMessage[];
}

const MAX_LENGTH = 280;

export function ChatPanel({ matchId, token, user, messages }: ChatPanelProps) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const listRef = useRef<HTMLOListElement | null>(null);

  // Keep the newest message in view as the fan list scrolls.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length]);

  // Refresh relative timestamps while the panel is open.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);

  // Rate-limit countdown.
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!token || !user || sending || cooldown > 0) return;
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      setError("Type a message first.");
      return;
    }
    setSending(true);
    setError(null);
    try {
      await api.chat(matchId, token, trimmed);
      setText("");
      setNow(Date.now());
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 429) {
          const seconds = Math.max(1, Math.ceil((err.retryAfterMs ?? 10_000) / 1000));
          setCooldown(seconds);
          setError(`You're sending messages too fast — limit is 5 every 10 seconds. Try again in ${seconds}s.`);
        } else if (err.status === 422) {
          setError(`Blocked by AI moderation: ${err.message}`);
        } else {
          setError(err.message);
        }
      } else {
        setError("Message not sent. Check your connection and try again.");
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="card chat" aria-label="Fan chat">
      <header className="card__head">
        <div>
          <h2 className="card__title">Fan chat</h2>
          <p className="muted muted--sm">Live with every ball · AI-moderated · 5 messages per 10 seconds.</p>
        </div>
        <span className="badge badge--ghost" aria-live="polite">
          {messages.length} msg{messages.length === 1 ? "" : "s"}
        </span>
      </header>

      <ol className="chat__list" ref={listRef} aria-label="Chat messages" aria-live="polite" aria-relevant="additions">
        {messages.length === 0 ? (
          <li className="chat__empty muted">
            No messages yet. Be the first to react to the match!
          </li>
        ) : (
          messages.map((message) => {
            const mine = user?.id === message.userId;
            return (
              <li key={message.id} className={`chat-msg${mine ? " chat-msg--mine" : ""}`}>
                <div className="chat-msg__head">
                  <span className="chat-msg__name">
                    {message.name}
                    {mine ? <span className="chat-msg__you">you</span> : null}
                  </span>
                  <time className="chat-msg__time" dateTime={message.createdAt} title={clockTime(message.createdAt)}>
                    {timeAgo(message.createdAt, now)}
                  </time>
                </div>
                <p className="chat-msg__text">{message.text}</p>
              </li>
            );
          })
        )}
      </ol>

      {!user || !token ? (
        <div className="notice notice--auth">
          <p>
            <strong>Join the chat.</strong> Sign in with a fan account to send messages.
          </p>
          <Link className="btn btn--primary" to={`/login?next=/match/${matchId}`}>
            Sign in to chat
          </Link>
        </div>
      ) : (
        <form className="chat__form" onSubmit={submit}>
          <label htmlFor="chat-input" className="sr-only">
            Chat message
          </label>
          <div className="chat__compose">
            <textarea
              id="chat-input"
              className="input chat__input"
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                if (error) setError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder={cooldown > 0 ? `Cooling down… ${cooldown}s` : "Say something about the match…"}
              maxLength={MAX_LENGTH}
              rows={2}
              disabled={sending || cooldown > 0}
              aria-describedby="chat-counter chat-error"
              aria-invalid={error ? true : undefined}
            />
            <button
              type="submit"
              className="btn btn--primary chat__send"
              disabled={sending || cooldown > 0 || text.trim().length === 0}
            >
              {sending ? "Sending…" : cooldown > 0 ? `${cooldown}s` : "Send"}
            </button>
          </div>
          <div className="chat__meta">
            <span id="chat-counter" className={`muted muted--sm${text.length > MAX_LENGTH - 30 ? " counter--warn" : ""}`}>
              {text.length}/{MAX_LENGTH}
            </span>
            <span className="muted muted--sm">Enter to send · Shift+Enter for a new line</span>
          </div>
          <div id="chat-error" aria-live="assertive">
            {error ? (
              <p className="form-error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
        </form>
      )}
    </section>
  );
}
